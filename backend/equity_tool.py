"""Prepare an executable stock workflow. No market data is requested here."""
import re
from typing import Literal

from fastapi import HTTPException
from pydantic import Field, ValidationError

from . import equities, graphs, lookups, market, runner
from .agent import Arguments, InvalidSelection, Result, Tool, usd


class Pipeline(Arguments):
    symbols: list[str] = Field(min_length=1, max_length=100, description="All requested ticker symbols in order.")
    providers: list[Literal["yahoo-finance", "alpaca"]] = Field(min_length=1, max_length=2)
    interval: str = Field(description="Native input interval such as 5m, 1h, 1d, 1wk, 3mo.")
    start: str = Field(default="latest", description="YYYY-MM-DD or latest for one session.")
    end: str | None = Field(default=None, description="Inclusive YYYY-MM-DD for a range.")
    mode: Literal["compare", "fallback"] | None = Field(default=None, description="Compare all or call the second only if needed.")
    derive: list[str] = Field(default_factory=list, max_length=6, description="Coarser intervals to synthesize locally, e.g. 15m, 1h, 1d.")
    reconcileDaily: bool = Field(default=False, description="Compare derived OHLCV with native daily bars for each complete session.")


def symbols_in(prompt):
    prompt = re.sub(r"\bS\s*&\s*P\s*500\b", "GSPC", prompt, flags=re.I)
    excluded = set("I USD US ET API APIS OHLC OHLCV ETF NYSE CSV JSON UTC YF EST EDT GET FOR USE WITH THE AND THEN OR FROM TO ALL".split())
    return list(dict.fromkeys("^GSPC" if s in ("GSPC", "SPX") else s for s in re.findall(r"\b[A-Z]{1,5}\b", prompt) if s not in excluded))


def periods_in(prompt):
    return [market.canonical(m[0].replace("-", "")) for m in re.finditer(
        r"\b\d+\s*[- ]?\s*(?:minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wk|w|months?|mo)\b", prompt, re.I)]


def check_request(prompt, params):
    """Reject a lossy tool call so the model can fix it within the current turn."""
    symbols = symbols_in(prompt)
    if len(symbols) > 1 and not set(symbols).issubset(params["symbols"]):
        raise InvalidSelection("Keep all requested tickers in prepare_equity_pipeline.")
    dates = re.findall(r"\b\d{4}-\d\d-\d\d\b", prompt)
    if dates and not set(dates).issubset({params["start"], params.get("end")}):
        raise InvalidSelection("Keep the requested dates in prepare_equity_pipeline.")
    requested = set(periods_in(prompt))
    actual = {params["interval"], *params.get("derive", [])}
    if "1h" in actual or "60m" in actual:
        actual.update(["1h", "60m"])
    if requested - actual:
        raise InvalidSelection("Use the requested input interval and include requested rollups in derive.")


def graph(params, ids, mode, sources, on):
    count = len(params["symbols"])
    if on and on.equity and not mode and [c.provider for c in on.components if c.type == "source"] == ids:
        workflow = on.plain()
    else:
        components = [dict(id="symbols", type="input", name="Tickers", items=count)]
        connections = []
        def connect(a, port, b):
            connections.append({"from": a, "port": port, "to": b})
        for i, pid in enumerate(ids):
            source = sources[pid]
            components.append(dict(id=pid, name=source["name"], type="source", provider=pid, perItem=1,
                                   gives=[], unitMicros=round(source["pricePerCall"] * 1e6), passRate=0.95))
            if not i or mode != "fallback":
                connect("symbols", "items", pid)
            if mode == "fallback" and i == 0 and len(ids) > 1:
                components.append(dict(id="valid", name="Complete series?", type="check", rule="Valid OHLCV and trading-session coverage"))
                connect(pid, "data", "valid")
                connect("valid", "fail", ids[1])
                connect("valid", "pass", "bars")
            else:
                connect(pid, "data", "bars")
        components.append(dict(id="bars", type="output", name="Bar series", takes=[]))
        workflow = dict(schemaVersion=2, name="Equity bars · " + ", ".join(params["symbols"])[:60], per="run",
                        components=components, connections=connections, evidence=None, note="")
    workflow["equity"] = params
    for part in workflow["components"]:
        if part["type"] == "input":
            part["items"] = count
        if part["type"] == "source":
            part.update(gives=[params["interval"] + " bars"], perItem=2 if params["reconcileDaily"] else 1)
    return graphs.Workflow.model_validate(workflow).plain()


def tool(question, providers, plan):
    sources = {p["id"]: p for p in providers if p["id"] in market.INTERVALS}

    def prepare(providers, symbols, interval, start="latest", end=None, mode=None, derive=None, reconcileDaily=False):
        if any(pid not in sources for pid in providers):
            raise InvalidSelection("That adapter is disabled here. Enable the finance demo for Yahoo.")
        asked = question.prompt
        if (re.search(r"\b(?:yfinance|yahoo)\b", asked, re.I) and re.search(r"\balpaca\b", asked, re.I)
                and not re.search(r"\b(only|instead|remove|drop|exclude|switch|without|replace|ignore|no|not)\b", asked, re.I)
                and len(providers) < 2):
            raise InvalidSelection("Retain both requested stock adapters.")
        if len(symbols) > plan["testItems"]:
            raise InvalidSelection(f"This plan allows {plan['testItems']} symbols per live test.")
        try:
            params = graphs.Equity(symbols=[s.strip().upper() for s in symbols], interval=interval, start=start,
                                   end=end, derive=derive or [], reconcileDaily=reconcileDaily).model_dump()
            equities.validate(params, providers)
            check_request(question.prompt, params)
            if re.search(r"\b(?:both (?:adapters|providers)|different (?:API )?adapters)\b", question.prompt, re.I) and len(providers) < 2:
                raise InvalidSelection("Include Yahoo and Alpaca for the requested adapter comparison, even if one needs a key.")
            w = graph(params, providers, mode, sources, question.workflow)
        except HTTPException as error:
            raise InvalidSelection(error.detail) from None
        except (ValidationError, ValueError):
            raise InvalidSelection("Check ticker symbols, dates and intervals.") from None
        original = question.workflow.plain() if question.workflow else w
        found = runner.node(dict(action="patch", workflow=original, rough=dict(workflow=w, add=[]), services=[]))
        if found["problems"]:
            raise InvalidSelection("Check connections between the equity sources.")
        quote = found["quote"]
        ready = [sources[pid] for pid in providers if sources[pid]["credential"] != "missing"]
        skipped = [sources[pid]["name"] for pid in providers if sources[pid]["credential"] == "missing"]
        maximum = len(symbols) * (2 if reconcileDaily else 1)
        spend = maximum * sum(p["pricePerCall"] for p in ready)
        text = f"Prepared {params['interval']} bars for {', '.join(params['symbols'])} · {start}" + (f" through {end}" if end else "") + "."
        if ready:
            text += f" Approve up to {maximum * len(ready)} calls to {', '.join(p['name'] for p in ready)} for {usd(spend)}."
        if skipped:
            text += " Skipped until a key is configured — " + ", ".join(skipped) + "."
        if params["derive"]:
            text += " Complete sessions roll up locally to " + ", ".join(params["derive"]) + "."
        if reconcileDaily:
            text += " The budget includes a native daily check."
        option = dict(workflow=w, calls=quote["calls"], totalMicros=quote["totalMicros"], usable=quote["usable"])
        if question.workflow:
            before = runner.node(dict(action="scenario", workflow=original, pretend=dict(multiplier=1, failed="")))
            option.update(id="equity", title="Equity pipeline", reason=text, changes=found["changes"],
                          deltaMicros=quote["totalMicros"] - before.get("totalMicros", 0))
        return Result(dict(equity=params, calls=maximum * len(ready), usd=spend), text,
                      {"edits": [option]} if question.workflow else {"build": option})

    return Tool("Prepared an equity pipeline", "Prepare a runnable batch for one or more stock symbols, intervals, date ranges, comparisons or fallback. One approval for the entire graph.",
                Pipeline, prepare, True)


def offline(question, tool, turns):
    """Recover explicit batch requests if the model was unable to make a valid call."""
    prompt = question.prompt
    previous = next((t["proposal"] for t in reversed(turns) if t.get("proposal", {}).get("equity")), {})
    params = previous.get("equity", {})
    if question.workflow and question.workflow.equity:
        params = question.workflow.equity.model_dump()
        previous = dict(sources=[c.provider for c in question.workflow.components if c.type == "source"])
    tickers, periods = symbols_in(prompt), periods_in(prompt)
    dates = re.findall(r"\b\d{4}-\d\d-\d\d\b", prompt)
    if not re.search(r"\b(stock|stocks|ticker|yfinance|yahoo|alpaca|equity|ohlcv|bars?|equities)\b", prompt, re.I) and not params:
        return
    if re.search(r"\b(why|explain|support|available|benchmark|which)\b", prompt, re.I):
        return
    if not tickers and params and (periods or dates or re.search(r"\b(same|switch|instead|change)\b", prompt, re.I)):
        tickers = params["symbols"]
    if not tickers or (len(tickers) == 1 and len(dates) < 2 and not params and not re.search("pipeline|workflow|derive|roll up", prompt, re.I)):
        return
    if not periods and re.search(r"\bintraday\b", prompt, re.I) and not params and not lookups.interval_in(prompt):
        raise InvalidSelection("Which intraday interval should I use for the batch?")
    ids = list(dict.fromkeys("alpaca" if word == "alpaca" else market.YAHOO for word in re.findall("yahoo|yfinance|alpaca", prompt.lower())))
    if len(ids) < 2 and re.search(r"different (?:api )?adapters|both (?:api|provider|adapter)", prompt, re.I):
        ids = [market.YAHOO, "alpaca"]
    daily = bool(re.search(r"daily|1d\b", prompt, re.I))
    derive = periods[1:]
    if not periods and params and not re.search(r"no (?:roll|deriv)", prompt, re.I):
        derive = list(params.get("derive", []))
    if daily and periods and market.minutes(periods[0]):
        derive.append("1d")
    return tool.execute(symbols=tickers, providers=ids or previous.get("sources") or [market.YAHOO],
                        interval=(periods[0] if periods else lookups.interval_in(prompt) or params.get("interval", "1d")),
                        start=dates[0] if dates else params.get("start", "latest"),
                        end=dates[1] if len(dates) > 1 else None if dates else params.get("end"),
                        mode="fallback" if re.search("fallback|backup", prompt, re.I) else None, derive=derive,
                        reconcileDaily=bool(derive and ((daily and re.search("native|reconcile|compare", prompt, re.I))
                                                       or (not periods and params.get("reconcileDaily")))))

def guard(tools, prompt):
    """Allow the model to decide, but reject dropping tickers or dates from an equity action."""
    symbols = symbols_in(prompt)
    dates = re.findall(r"\b\d{4}-\d\d-\d\d\b", prompt)
    periods = periods_in(prompt)
    single = tools["prepare_lookup"]
    execute = single.execute

    def lookup(**kw):
        if kw["provider"] in market.INTERVALS:
            if len(symbols) > 1 or len(dates) > 1 or len(periods) > 1:
                raise InvalidSelection("Use prepare_equity_pipeline for the full batch of stock bars.")
            if periods and market.canonical(kw["interval"]) != periods[0]:
                raise InvalidSelection("Match the requested interval exactly.")
        return execute(**kw)

    single.execute = lookup
    if "build_workflow" in tools and (len(symbols) > 1 or symbols and (dates or periods)):
        builder = tools["build_workflow"]
        build = builder.execute

        def workflow(**kw):
            if any(re.search(r"source\s+(?:yahoo-finance|alpaca)\b", line) for line in kw["components"]):
                raise InvalidSelection("Use prepare_equity_pipeline to bind the symbols, date and timeframe to this graph.")
            return build(**kw)

        builder.execute = workflow

