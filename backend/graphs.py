"""Workflow graphs. This checks their shape. The shared TypeScript engine prices them."""
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from .runner import node

Id = Annotated[str, Field(min_length=1, max_length=100)]
Name = Annotated[str, Field(min_length=1, max_length=80)]
Formats = Annotated[list[Annotated[str, Field(min_length=1, max_length=60)]], Field(max_length=8)]
Share = Annotated[float, Field(ge=0, le=1)]
Amount = Annotated[float, Field(ge=0, le=10**10)]


class Part(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Input(Part):
    id: Id
    name: Name
    type: Literal["input"]
    items: int = Field(ge=1, le=10_000_000)


class Source(Part):
    id: Id
    name: Name
    type: Literal["source"]
    provider: str = Field(max_length=100)
    gives: Formats
    perItem: float = Field(ge=0, le=100_000)
    unitMicros: Amount
    passRate: Share
    usableRate: Share | None = None
    measured: bool | None = None
    ignored: bool | None = None
    capacity: int | None = Field(default=None, ge=1)


class Check(Part):
    id: Id
    name: Name
    type: Literal["check"]
    rule: str = Field(max_length=200)


class Transform(Part):
    id: Id
    name: Name
    type: Literal["transform"]
    takes: Formats
    gives: Formats
    unitMicros: Amount


class Output(Part):
    id: Id
    name: Name
    type: Literal["output"]
    takes: Formats


class Cache(Part):
    id: Id
    name: Name
    type: Literal["cache"]
    hitRate: Share


class Split(Part):
    id: Id
    name: Name
    type: Literal["split"]
    share: Share


class Rule(Part):
    field: str = Field(max_length=60)
    test: Literal["filled", "equal", "contains", "over", "under"] = Field(alias="is")
    value: str = Field(max_length=120)


class Filter(Part):
    id: Id
    name: Name
    type: Literal["filter"]
    keepRate: Share
    test: Rule | None


class Limit(Part):
    id: Id
    name: Name
    type: Literal["limit"]
    max: int = Field(ge=1, le=10_000_000)


class Merge(Part):
    id: Id
    name: Name
    type: Literal["merge"]


class Vote(Part):
    id: Id
    name: Name
    type: Literal["vote"]
    agreeRate: Share


class Review(Part):
    id: Id
    name: Name
    type: Literal["review"]
    unitMicros: Amount
    passRate: Share


class Note(Part):
    id: Id
    name: str = Field(min_length=1, max_length=400)
    type: Literal["note"]


Component = Input | Source | Check | Transform | Output | Cache | Split | Filter | Limit | Merge | Vote | Review | Note


class Connection(Part):
    source: Id = Field(alias="from")
    port: Literal["items", "data", "pass", "fail", "hit", "miss", "a", "b", "over"]
    to: Id


class Recovery(Part):
    first: str
    then: str
    usable: int = Field(ge=0)
    of: int = Field(ge=0)
    calls: Amount | None = None
    spendMicros: Amount | None = None


class Evidence(Part):
    runId: str = Field(max_length=100)
    sample: int = Field(ge=1)
    provenance: Literal["sample", "measured"]
    recovery: list[Recovery] = Field(max_length=600)


class Equity(Part):
    symbols: list[Annotated[str, Field(pattern=r"^(?:[A-Z][A-Z0-9]{0,9}|\^GSPC)$")]] = Field(min_length=1, max_length=100)
    start: str = Field(pattern=r"^(latest|\d{4}-\d{2}-\d{2})$")
    end: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    interval: str = Field(min_length=1, max_length=15)
    derive: list[Annotated[str, Field(max_length=15)]] = Field(default_factory=list, max_length=6)
    reconcileDaily: bool = False


class Workflow(Part):
    equity: Equity | None = None
    schemaVersion: Literal[2]
    name: Name
    per: str = Field(min_length=1, max_length=20)
    components: list[Annotated[Component, Field(discriminator="type")]] = Field(max_length=80)
    connections: list[Connection] = Field(max_length=160)
    evidence: Evidence | None
    note: str = Field(max_length=400)

    def plain(self):
        data = self.model_dump(by_alias=True, exclude_unset=True)
        if self.equity:
            data["equity"] = self.equity.model_dump()
        return data


def improve(workflow: Workflow, goal=""):
    """The current price, and every simple rewiring worth looking at, best first."""
    return node(dict(action="improve", workflow=workflow.plain(), goal=goal))


def services(providers, catalog):
    """Everything a source can be, for whoever is putting a workflow together."""
    live = {p["id"]: p for p in providers}
    return [dict(id=pid, name=p["name"], workload=p.get("workload", ""), micros=round(p["pricePerCall"] * 1e6), live=p["credential"] != "missing") for pid, p in live.items()] + [
        dict(id=e["id"], name=e["name"], workload=e["workload"], micros=0, live=False) for e in catalog.values() if e["id"] not in live]


def assemble(rough, known, on=None):
    """Completes a draft, or lists what is wrong with it. Returns the workflow, its price and the changes from `on`."""
    return node(dict(action="assemble", rough=rough, services=known, workflow=on.plain() if on else None))


# ---------------------------------------------------------------- Workflows as short lines
# "cache: cache 30%" and "cache.miss > ecb". A model or a person can write these without getting a nested schema wrong.

PORTS = ("items", "data", "pass", "fail", "hit", "miss", "a", "b", "over")
SHARES = dict(cache="hitRate", split="share", filter="keepRate", vote="agreeRate", review="passRate")


def lines(workflow):
    """A workflow as lines. Names, rules and conditions a person typed stay out of it, and `read` keeps them."""
    parts = []
    for c in workflow["components"]:
        setting = {"input": lambda: str(c["items"]), "source": lambda: c["provider"], "limit": lambda: str(c["max"])}.get(c["type"], lambda: f"{c[SHARES[c['type']]] * 100:g}%" if c["type"] in SHARES else "")()
        if c["type"] != "note":
            parts.append(f"{c['id']}: {c['type']} {setting}".strip())
    return dict(components=parts, connections=[f"{c['from']}.{c['port']} > {c['to']}" for c in workflow["connections"]])


def read(components, connections):
    """The draft those lines describe, and what couldn’t be read."""
    parts, wires, problems = [], [], []
    for line in components:
        found = re.match(r"\s*[\"'`]?([\w.-]+)[\"'`]?\s*[:=]\s*(\w+)\s*[:,(]?\s*(.*?)\)?\s*$", line, re.S)
        if not found:
            problems.append(f'"{line[:60]}" isn’t a component. Write its id, a colon, its type and its setting, like "cache: cache 30%".')
            continue
        name, kind, rest = found[1], found[2].lower(), found[3].strip("\"'` ")
        part = dict(id=name, type=kind)
        percent, plain, price = re.search(r"([\d.]+)\s*%", rest), re.search(r"\d[\d,]*(?:\.\d+)?", rest), re.search(r"\$\s*(\d+(?:\.\d+)?)", rest)
        share = float(percent[1]) / 100 if percent else float(plain[0].replace(",", "")) if plain and not price else None
        if kind == "source" and rest:
            part["service"] = rest.split()[0].strip("\"'`,")
        elif kind == "input" and plain:
            part["items"] = float(plain[0].replace(",", ""))
        elif kind == "limit" and plain:
            part["max"] = float(plain[0].replace(",", ""))
        elif kind == "check" and rest:
            part["note"] = rest
        elif kind == "note":
            part["note"] = rest
        elif kind == "filter":
            test = re.search(r"([\w ]+?)\s+(filled|equal|contains|over|under)\b\s*(.*)", re.sub(r"[\d.]+\s*%", "", rest).strip(" ,"), re.I)
            if test:
                part.update(field=test[1], value=test[3], **{"is": test[2].lower()})
            share = float(percent[1]) / 100 if percent else None
        if kind in SHARES and share is not None:
            part["share"] = share
        if kind == "review" and price:
            part["usdPer1000"] = float(price[1]) * 1000
        parts.append(part)
    for line in connections:
        stops = [re.match(r"[\"'`]?(.+?)(?:[.:\[](" + "|".join(PORTS) + r")\]?)?[\"'`]?$", x.strip()) for x in re.split(r"\s*(?:-+>|=+>|→|>)\s*|\s+to\s+", line.strip()) if x.strip()]
        if len(stops) < 2 or not all(stops):
            problems.append(f'"{line[:60]}" isn’t a connection. Write it like "cache.miss > ecb".')
            continue
        wires += [{"from": a[1], "to": b[1]} | ({"port": a[2]} if a[2] else {}) for a, b in zip(stops, stops[1:])]
    return dict(components=parts, connections=wires), problems


def compose(wish, known):
    return node(dict(action="compose", wish=wish, services=known))
