from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal
import random
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from . import adapters
from .store import now, require, uid


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_max_length=500, str_strip_whitespace=True)


class Goal(Model):
    objective: Literal["cost", "quality"]
    minUsable: float = Field(gt=0, le=1)
    maxCostPer1k: float | None = Field(ge=0, le=10**9)
    deadlineMs: int | None = Field(gt=0, le=10**8)
    allowed: list[str] = Field(min_length=1, max_length=3)
    maxCalls: Literal[1, 2]

    def check(self, ids):
        require(len(set(self.allowed)) == len(self.allowed) and set(self.allowed) <= set(ids),
                "Only approved providers may be used.")


class Rule(Model):
    id: str
    label: str
    kind: Literal["text", "number"]
    required: bool
    compare: Literal["within", "any", "exact"]
    tolerance: float = Field(ge=0, le=1)


class Input(Model):
    id: str = Field(min_length=1, max_length=120)
    input: dict[str, str]
    segment: str = Field(min_length=1, max_length=80)
    at: str | None
    truth: dict[str, float | str] | None


class Evaluation(Model):
    name: str = Field(min_length=1, max_length=80)
    useCase: str = Field(max_length=300)
    providerIds: list[str] = Field(min_length=2, max_length=3)
    monthlyInputs: int = Field(ge=1, le=10**9)
    segmentBy: str | None
    fields: list[Rule] = Field(min_length=1, max_length=5)
    acceptance: Literal["checks", "checks_and_truth"]
    cases: list[Input] = Field(min_length=1, max_length=1000)
    splitBy: Literal["entity", "time"]
    holdoutShare: float = Field(ge=0, le=0.5)
    goal: Goal


def micros(value):
    amount = Decimal(str(value)) * 1_000_000
    require(amount == int(amount), "Use at most six decimal places for USD.")
    return int(amount)


def freeze(request, available):
    by_id = {p["id"]: p for p in available}
    ids = request.providerIds
    request.goal.check(ids)
    require(len(set(ids)) == len(ids) and all(i in by_id for i in ids), "Choose two or three distinct live APIs.")
    selected = [by_id[i] for i in ids]
    group = selected[0]["workload"]
    require(all(p["workload"] == group for p in selected), "Choose providers for the same workload.")
    require(all(p["credential"] != "missing" for p in selected), "Add the missing keys in Providers first.")
    allowed = {f["id"]: f for f in adapters.fields(group)}
    required = {f.id for f in request.fields if f.required}
    require(all(required.issubset(p["mapping"]) for p in selected), "Require only fields supported by every provider.")
    require(required and len({f.id for f in request.fields}) == len(request.fields), "Choose distinct fields and require at least one.")
    checked = set()
    for field in request.fields:
        k = field.id
        require(k in allowed and field.kind == allowed[k]["kind"] and
                field.compare in ("any", allowed[k]["compare"]), "Use the field types for this workload.")
        if field.compare != "any":
            checked.add(k)
    require(request.acceptance == "checks" or required & checked, "Choose at least one required comparison for verified truth.")
    unique, case_ids = {}, set()
    groups = defaultdict(list)
    entity_segments = {}
    for case in request.cases:
        try:
            case.input = adapters.normalize(group, case.input, ids)
            if request.splitBy == "time":
                instant = datetime.fromisoformat((case.at or "").replace("Z", "+00:00"))
                case.at = (instant if instant.tzinfo else instant.replace(tzinfo=timezone.utc)).astimezone(timezone.utc).isoformat()
        except (ValueError, OverflowError):
            require(False, "Use valid ISO dates for every input and time split.")
        key = tuple(sorted(case.input.items()))
        if request.splitBy == "entity" and "symbol" in case.input:
            previous = entity_segments.setdefault(case.input["symbol"], case.segment)
            require(previous == case.segment, "For an entity split, keep the same ticker in one segment.")
        case.truth = {k: v for k, v in (case.truth or {}).items() if k in checked and v != ""} or None
        for k, v in (case.truth or {}).items():
            require(allowed[k]["kind"] == "text" or isinstance(v, float), "Known numeric answers must be numbers.")
        if key in unique:
            require((case.truth, case.segment) == (unique[key].truth, unique[key].segment),
                    "Repeated lookups have conflicting answers or segments.")
            continue
        require(case.id not in case_ids, "Give each distinct input a unique ID.")
        unique[key] = case
        case_ids.add(case.id)
        groups[case.segment].append(case)
    require(len(groups) <= 5 and (len(groups) == 1 or request.segmentBy), "Use up to five labeled segments.")
    records, segments, preview = [], [], []
    for index, (label, rows) in enumerate(groups.items()):
        sid = f"s{index+1}"
        if request.splitBy == "time":
            rows.sort(key=lambda r: r.at)
        elif "symbol" in rows[0].input:
            symbols = list(dict.fromkeys(row.input["symbol"] for row in rows))
            random.SystemRandom().shuffle(symbols)
            rank = {ticker: i for i, ticker in enumerate(symbols)}
            rows.sort(key=lambda r: rank[r.input["symbol"]])
        else:
            random.SystemRandom().shuffle(rows)
        n = len(rows)
        cut = max(1, n - round(n * request.holdoutShare))
        if request.splitBy == "time" and cut < n:
            while cut < n and rows[cut].at == rows[cut - 1].at:
                cut += 1
        elif "symbol" in rows[0].input and cut < n:
            boundaries = [i for i in range(1, n) if rows[i].input["symbol"] != rows[i-1].input["symbol"]]
            cut = min(boundaries, key=lambda i: abs(cut-i)) if boundaries else n
        segments.append(dict(id=sid, label=label, inputs=n, training=cut, holdout=n-cut))
        for i, row in enumerate(rows):
            if i < cut and len(preview) < 5:
                preview.append(row.model_dump())
            records.append(dict(id=row.id, input=row.input, truth=row.truth, segmentId=sid,
                                split="training" if i < cut else "holdout", observations=[]))
    random.SystemRandom().shuffle(records)
    size = len(records)
    training = sum(s["training"] for s in segments)
    spec = request.model_dump(exclude={"providerIds", "cases", "holdoutShare"})
    spec.update(version=1, frozenAt=now(), providers=selected, segments=segments, inputs=size,
                training=training, holdout=size-training, preview=preview, duplicatesRemoved=len(request.cases)-size,
                withoutTruth=sum(not (required & checked).issubset(r["truth"] or {}) for r in records),
                estimate=dict(calls=size*len(ids), usd=size*sum(micros(p["pricePerCall"]) for p in selected)/1e6))
    return dict(id=uid(), projectId="private", createdAt=now(), result="ready", spec=spec, runId=None, policies=[]), records
