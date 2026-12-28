from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

ProviderId = Annotated[str, Field(min_length=1, max_length=100)]
Intraday = Literal["alpaca", "twelve-data"]
Daily = Literal["alpaca", "twelve-data", "alpha-vantage", "yahoo-finance", "google-finance"]
RateSource = Literal["ecb", "frankfurter"]
OutputSource = Literal["native", "rollup", "off"]
INTERVALS = {"five": ("5 min", 78), "thirty": ("30 min", 13), "daily": ("Daily", 1)}
PAGE_SIZE = 500
ROLLUP_MICROS = 10_000


class InputModel(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)


class EquityDraft(InputModel):
    kind: Literal["equity"]
    symbols: int = Field(ge=1, le=10_000)
    sessions: int = Field(ge=1, le=1_000)
    unit_micros: int = Field(ge=0, le=10_000_000)
    five: bool
    thirty: OutputSource
    daily: OutputSource
    five_provider: Intraday
    thirty_provider: Intraday
    daily_provider: Daily


class FxDraft(InputModel):
    kind: Literal["fx"]
    dates: int = Field(ge=1, le=10_000)
    primary: RateSource
    fallback: bool
    failure_percent: int = Field(ge=0, le=100)


class ObservationSummary(InputModel):
    id: ProviderId
    name: str = Field(min_length=1, max_length=60)
    passed: int = Field(ge=0, le=1_000)
    usable: int = Field(ge=0, le=1_000)
    calls: int = Field(ge=0, le=2_000)
    spend_micros: int = Field(ge=0, le=10_000_000_000_000)


class Recovery(InputModel):
    first: ProviderId
    then: ProviderId
    usable: int = Field(ge=0, le=1_000)
    calls: int | None = Field(default=None, ge=0, le=2000)
    spend_micros: int | None = Field(default=None, ge=0, le=10_000_000_000_000)


class BenchmarkDraft(InputModel):
    kind: Literal["benchmark"]
    run_id: ProviderId
    sample_size: int = Field(ge=1, le=1_000)
    inputs: int = Field(ge=1, le=10_000_000)
    providers: list[ObservationSummary] = Field(min_length=2, max_length=3)
    recovery: list[Recovery] = Field(max_length=6)
    primary: ProviderId
    fallback: ProviderId | None

    @model_validator(mode="after")
    def check_evidence(self):
        providers = {provider.id: provider for provider in self.providers}
        if len(providers) != len(self.providers):
            raise ValueError("A provider can be included only once.")
        if self.primary not in providers or self.fallback == self.primary:
            raise ValueError("Choose a primary and a different fallback.")
        if self.fallback is not None and self.fallback not in providers:
            raise ValueError("The fallback needs matching benchmark evidence.")
        for provider in self.providers:
            if not (0 <= provider.usable <= provider.passed <= self.sample_size <= provider.calls <= 2 * self.sample_size):
                raise ValueError("Provider metrics must describe the same matched sample.")
        pairs = set()
        for recovery in self.recovery:
            pair = (recovery.first, recovery.then)
            if recovery.first not in providers or recovery.then not in providers or recovery.first == recovery.then or pair in pairs:
                raise ValueError("The recovery evidence has an invalid provider pair.")
            if recovery.usable > min(providers[recovery.then].usable, self.sample_size - providers[recovery.first].passed):
                raise ValueError("The recovery count cannot exceed the eligible sample.")
            pairs.add(pair)
        if self.fallback is not None and (self.primary, self.fallback) not in pairs:
            raise ValueError("This provider pair needs matched recovery evidence.")
        return self


REUSE = {
    "news": (("gnews", "the-news-api", "newsapi"), "Headline", "Publisher",
             "Read source metadata", "Reuse the publisher field on the same article. Separate searches may return different stories. Check free-plan delays and usage rights."),
    "definitions": (("dictionary-dev", "free-dictionary"), "Definition", "Part of speech",
                    "Read the word class", "Match the part of speech to the selected sense. Credit Wiktionary and the dictionary provider."),
    "weather": (("open-meteo", "weatherapi", "openweather"), "Celsius", "Fahrenheit",
                "Convert °C × 1.8 + 32", "Use the same location, timestamp, forecast model and rounding."),
    "papers": (("crossref", "openalex"), "Paper title", "Author list",
               "Extract authors", "Check author completeness and ordering. A missing author list still needs a separate lookup."),
    "books": (("open-library", "google-books"), "Edition title", "Publisher",
              "Extract publisher", "Match the ISBN and edition before reusing metadata. Confirm the payload actually contains the publisher."),
}


class ReuseDraft(InputModel):
    kind: Literal["reuse"]
    domain: Literal["weather", "papers", "books", "news", "definitions"]
    source: ProviderId
    alternative: ProviderId
    inputs: int = Field(ge=1, le=1000000)
    shared: bool
    unit_micros: int = Field(ge=0, le=10000000)
    other_micros: int = Field(ge=0, le=10000000)
    transform_micros: int = Field(ge=0, le=10000000)

    @model_validator(mode="after")
    def compatible(self):
        if not {self.source, self.alternative}.issubset(REUSE[self.domain][0]):
            raise ValueError("Choose compatible providers for these outputs.")
        return self


Draft = Annotated[EquityDraft | FxDraft | BenchmarkDraft | ReuseDraft, Field(discriminator="kind")]


class SimulationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    draft: Draft
    baseline: Draft | None = None


class SuggestionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    draft: Draft
    goal: str = Field(default="", max_length=400)


def node(key, label, kind, column, row, detail, active=True):
    return {"id": key, "label": label, "kind": kind, "column": column, "row": row,
            "detail": detail, "active": active}


def edge(source, target, label=""):
    return {"source": source, "target": target, "label": label}


def estimate(nodes, edges, calls, call_limit, api_cost, transform_cost, note, usable=None):
    return {
        "nodes": nodes, "edges": edges, "calls": round(calls, 2), "callLimit": call_limit,
        "apiMicros": api_cost, "transformMicros": transform_cost, "totalMicros": api_cost + transform_cost,
        "note": note, "usable": usable,
    }


def daily_output(draft: EquityDraft):
    if draft.daily == "off":
        return None
    return "close" if draft.daily_provider == "google-finance" else "bars"


def equity(draft: EquityDraft, catalog):
    routes = {"five": "native" if draft.five else "off", "thirty": draft.thirty, "daily": draft.daily}
    providers = {"five": draft.five_provider, "thirty": draft.thirty_provider, "daily": draft.daily_provider}
    rolled_up = "rollup" in routes.values()
    single_session = draft.daily_provider in ("yahoo-finance", "google-finance")
    nodes = [node("rollup", "Session rollup", "transform", 1, 1.5,
                  "Derive coarser bars within each session", rolled_up)]
    edges = [edge("five-api", "rollup", "5 min bars")] if rolled_up else []
    calls = 0
    for row, (interval, (label, rows)) in enumerate(INTERVALS.items()):
        key = interval + "-api"
        source = routes[interval]
        active = source == "native" or (interval == "five" and rolled_up)
        close_only = interval == "daily" and draft.daily_provider == "google-finance"
        pages = (draft.sessions * rows + PAGE_SIZE - 1) // PAGE_SIZE
        lookups = draft.sessions if interval == "daily" and single_session else pages
        count = draft.symbols * lookups if active else 0
        calls += count
        nodes.extend([
            node(key, catalog[providers[interval]]["name"], "source", 0, row,
                 f"{label} {'price' if close_only else 'bars'} · {count:,} calls", active),
            node(interval, "Daily close" if close_only else f"{label} dataset", "output", 2, row,
                 {"native": "Chart price" if close_only else "Native bars", "rollup": "From 5 min bars", "off": "Excluded"}[source],
                 source != "off"),
        ])
        if source != "off":
            edges.append(edge("rollup" if source == "rollup" else key, interval))
    note = "Illustrative workload. One symbol per request, 500 rows per page, 390 minutes per session and a cold cache."
    if single_session and draft.daily == "native":
        note += " The daily demo adapter counts one lookup per symbol and session."
        if draft.daily_provider == "google-finance":
            note += " Google Finance covers recent closes in the past month. Check your SerpApi allowance."
    return estimate(nodes, edges, calls, calls, calls * draft.unit_micros, ROLLUP_MICROS if rolled_up else 0, note)


def fx(draft: FxDraft, catalog):
    fallback = "frankfurter" if draft.primary == "ecb" else "ecb"
    extra = draft.dates * draft.failure_percent / 100 if draft.fallback else 0
    nodes = [
        node("primary", catalog[draft.primary]["name"], "source", 0, 0, f"{draft.dates:,} dates"),
        node("backup", catalog[fallback]["name"], "source", 1, 2, f"{extra:g} expected fallback calls", draft.fallback),
        node("check", "Validate the fixing", "check", 1, 0, "Check currency direction and publication date"),
        node("output", "Daily EUR/USD", "output", 2, 0, "ECB reference rate"),
    ]
    edges = [edge("primary", "check"), edge("check", "output")]
    if draft.fallback:
        edges.extend([edge("check", "backup", "Failed dates"), edge("backup", "output", "After validation")])
    return estimate(nodes, edges, draft.dates + extra, draft.dates * (2 if draft.fallback else 1),
                    0, 0, "Both sources use the same ECB fixing. The fallback can recover delivery failures. The miss rate is an assumption.")


def benchmark(draft: BenchmarkDraft):
    primary = next(provider for provider in draft.providers if provider.id == draft.primary)
    backup = next((provider for provider in draft.providers if provider.id == draft.fallback), None)
    failure_fraction = (draft.sample_size - primary.passed) / draft.sample_size
    primary_calls = draft.inputs * primary.calls / draft.sample_size
    pair = next((p for p in draft.recovery if p.first == draft.primary and p.then == draft.fallback), None)
    backup_calls, extra, recovered = 0, 0, 0
    basis = "Uses observed calls and charges on the matched cases."
    if backup and pair:
        recovered = pair.usable
        if pair.calls is not None and pair.spend_micros is not None:
            backup_calls = draft.inputs * pair.calls / draft.sample_size
            extra = pair.spend_micros
        else:
            backup_calls = draft.inputs * failure_fraction * backup.calls / draft.sample_size
            extra = failure_fraction * backup.spend_micros
            basis = "Fallback calls use the provider’s average cost and retry rate."
    spend = draft.inputs * (primary.spend_micros + extra) / draft.sample_size
    usable = (primary.usable + recovered) / draft.sample_size
    nodes = [
        node("check", "Check the response", "check", 1, 0, "Route on the observable benchmark checks"),
        node("output", "Accepted results", "output", 2, 0, f"{usable:.1%} usable in the matched sample"),
    ]
    edges = [edge("check", "output")]
    spare_row = 1
    for index, provider in enumerate(draft.providers):
        key = f"api-{index}"
        if provider == primary:
            nodes.append(node(key, primary.name, "source", 0, 0, f"Primary · {primary_calls:,.2f} calls"))
            edges.append(edge(key, "check"))
        elif provider == backup:
            nodes.append(node(key, backup.name, "source", 1, 2, f"Fallback · {backup_calls:,.2f} calls"))
            edges.extend([edge("check", key, "Failed checks"), edge(key, "output", "After validation")])
        else:
            nodes.append(node(key, provider.name, "source", 0, spare_row, "Available", False))
            spare_row += 1
    return estimate(nodes, edges, primary_calls + backup_calls, draft.inputs * (4 if backup else 2),
                    round(spend), 0, f"Projected from {draft.sample_size:,} matched training inputs. {basis}",
                    usable)


def simulate(draft: Draft, catalog):
    if isinstance(draft, ReuseDraft):
        _, first, second, transform, warning = REUSE[draft.domain]
        n, share = draft.inputs, draft.shared
        nodes = [
            node("source", catalog[draft.source]["name"], "source", 0, 0, f"{n:,} calls"),
            node("other", catalog[draft.alternative]["name"], "source", 0, 2, "Bypassed" if share else f"{n:,} calls", not share),
            node("derive", transform, "transform", 1, 1, "Reuse one response" if share else "Bypassed", share),
            node("first", first, "output", 2, 0, "Primary field"),
            node("second", second, "output", 2, 2, "Derived" if share else "Separate request"),
        ]
        edges = [edge("source", "first")] + ([edge("source", "derive"), edge("derive", "second")] if share else [edge("other", "second")])
        calls = n if share else 2*n
        return estimate(nodes, edges, calls, calls, n*(draft.unit_micros + (0 if share else draft.other_micros)),
                        n*draft.transform_micros if share else 0, "Illustrative per-input costs. " + warning)
    if isinstance(draft, EquityDraft):
        return equity(draft, catalog)
    if isinstance(draft, FxDraft):
        return fx(draft, catalog)
    return benchmark(draft)


def baseline_for(draft: Draft, saved: Draft | None):
    if isinstance(draft, ReuseDraft):
        previous = saved if isinstance(saved, ReuseDraft) and saved.domain == draft.domain else draft.model_copy(update={"shared": False})
        return previous.model_copy(update={"inputs": draft.inputs})
    if isinstance(draft, EquityDraft):
        outputs = (draft.five, draft.thirty != "off", daily_output(draft))
        if isinstance(saved, EquityDraft) and outputs == (saved.five, saved.thirty != "off", daily_output(saved)):
            return saved.model_copy(update={"symbols": draft.symbols, "sessions": draft.sessions, "unit_micros": draft.unit_micros})
        return draft.model_copy(update={
            "thirty": "off" if draft.thirty == "off" else "native",
            "daily": "off" if draft.daily == "off" else "native",
        })
    if isinstance(draft, FxDraft):
        return draft.model_copy(update={
            "primary": saved.primary if isinstance(saved, FxDraft) else draft.primary,
            "fallback": isinstance(saved, FxDraft) and saved.fallback,
        })
    if isinstance(saved, BenchmarkDraft) and saved.run_id == draft.run_id and saved.providers == draft.providers and saved.recovery == draft.recovery:
        return draft.model_copy(update={"primary": saved.primary, "fallback": saved.fallback})
    return draft.model_copy(update={"fallback": None})


def options(draft: Draft, catalog):
    current = simulate(draft, catalog)
    candidates = []
    if isinstance(draft, EquityDraft):
        for mode, title, explanation in [
            ("rollup", "Share the 5 min fetch", "Roll up coarser outputs from the same complete, eligible 5-minute series."),
            ("native", "Fetch the native intervals", "Request only the intervals that the enabled outputs need."),
        ]:
            change = {key: mode for key in ("thirty", "daily") if getattr(draft, key) != "off"}
            candidates.append((mode, title, explanation, draft.model_copy(update=change)))
    elif isinstance(draft, ReuseDraft):
        _, _, second, transform, warning = REUSE[draft.domain]
        candidates.append(("separate" if draft.shared else "reuse", "Fetch " + second.lower() + " separately" if draft.shared else transform,
                           warning, draft.model_copy(update={"shared": not draft.shared})))
    elif isinstance(draft, FxDraft):
        candidates.append(("fallback", "Add the other delivery endpoint" if not draft.fallback else "Use one delivery endpoint",
                           "Both endpoints still depend on the same ECB publication.", draft.model_copy(update={"fallback": not draft.fallback})))
    else:
        candidates.extend(("single-" + str(index), "Use " + p.name + " alone", "Check the price and usable share without a fallback.",
                           draft.model_copy(update={"primary": p.id, "fallback": None})) for index, p in enumerate(draft.providers))
        candidates.extend(("pair-" + str(index), "Try " + next(p.name for p in draft.providers if p.id == pair.first),
                           "Replay the order using the matched recovery evidence.",
                           draft.model_copy(update={"primary": pair.first, "fallback": pair.then}))
                          for index, pair in enumerate(draft.recovery))

    proposals = []
    for key, title, explanation, candidate in candidates:
        if candidate == draft:
            continue
        quote = simulate(candidate, catalog)
        proposals.append({"id": key, "title": title, "reason": explanation,
                          "draft": candidate.model_dump(by_alias=True, exclude_unset=True), "calls": quote["calls"],
                          "totalMicros": quote["totalMicros"], "usable": quote["usable"],
                          "deltaMicros": quote["totalMicros"] - current["totalMicros"]})
    return sorted(proposals, key=lambda item: (
        item["usable"] is not None and item["usable"] < current["usable"], item["totalMicros"], item["calls"]))
