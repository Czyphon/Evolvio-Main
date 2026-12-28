"""Prepare a single, reviewable provider trial. Only the trial endpoint dispatches it."""
import re

from fastapi import HTTPException
from pydantic import Field

from . import adapters, market
from .agent import Arguments, InvalidSelection, Result, Tool


class Lookup(Arguments):
    provider: str = Field(min_length=1, max_length=60)
    interval: str = Field(default="1d", description="Native Yahoo or Alpaca interval, e.g. 5m, 1h, 1d, 1wk or 3mo.")
    values: list[str] = Field(min_length=1, max_length=5, description="User-specified inputs in the exact order listed by inspect_sources. Use latest for an undated stock price.")


def prepare(providers, provider, values, interval="1d"):
    p = next((item for item in providers if item["id"] == provider), None)
    if not p:
        raise InvalidSelection("Choose an available provider.")
    fields = adapters.GROUPS[p["workload"]][1]
    if provider in market.INTERVALS:
        if len(values) == 3:
            values, interval = values[:2], values[-1]
        try:
            interval = market.native(provider, interval)
        except ValueError:
            raise InvalidSelection(f"Unsupported interval for {provider}. Check inspect_sources.") from None
        if len(values) == 1:
            values = [values[0], "latest"]
        if values and values[0].upper().replace(" ", "") in ("SPX", "GSPC", "S&P500", "SP500"):
            values = ["^GSPC", *values[1:]]
    elif interval != "1d":
        raise InvalidSelection("Use Yahoo Finance or Alpaca for this timeframe.")
    if len(values) != len(fields):
        raise InvalidSelection("Provide these inputs in order: " + ", ".join(fields))
    try:
        params = dict(zip(fields, values))
        if interval != "1d" or provider == "alpaca":
            params["interval"] = interval
        inputs = adapters.normalize(p["workload"], params, (provider,), trial=True)
    except (HTTPException, ValueError) as problem:
        raise InvalidSelection(problem.detail if isinstance(problem, HTTPException) else "Use a valid YYYY-MM-DD date.") from None
    name = p["name"]
    title = "S&P 500 index (^GSPC)" if inputs.get("symbol") == "^GSPC" else ", ".join(inputs.values())
    if interval != "1d":
        instrument = title if inputs["symbol"] == "^GSPC" else inputs["symbol"]
        day = "latest session" if inputs["date"] == "latest" else inputs["date"]
        title = f"{instrument} · {interval} bars · {day}"
    request = dict(provider=provider, name=name, inputs=inputs, title=title, mappingVersion=p["mappingVersion"],
                   spendCap=p["pricePerCall"], needsKey=p["credential"] == "missing")
    return Result(dict(interval=interval), f"Prepared a single lookup for {title} using {name}.", {"lookup": request})


def tool(providers):
    return Tool("Prepared one lookup", "Prepare one lookup for approval, including an interval change to a previous one. Yahoo example: provider yahoo-finance, values [^GSPC, latest], interval 5m. Never guess missing inputs.",
                Lookup, lambda provider, values, interval: prepare(providers, provider, values, interval), True)


def single(prompt):
    if re.search(r"\b(benchmark|compare|comparison|plan|workflow|pipeline|route|evaluate|batch|providers|per (day|month|week)|daily report)\b", prompt, re.I):
        return False
    return bool(re.search(r"\b(fetch|retrieve|look ?up|pull|define|single (?:word|quote|request)|latest (?:price|news|headline)|current (?:price|temperature)|price of|definition of)\b", prompt, re.I))


def fallback(prompt, providers):
    """Only infer identifiers explicitly supplied by the user."""
    groups = {}
    for p in providers:
        if p["credential"] != "missing":
            groups.setdefault(p["workload"], []).append(p["id"])
    word = re.search(r"\b(?:define|definition of|(?:english )?word)\s*[, ]\s*[\"'“]?([a-zA-Z'-]+)", prompt, re.I)
    asset = re.search(r"\b(BTC|ETH|bitcoin|ethereum)\b", prompt, re.I)
    if word:
        workload, value = "english_definitions", word[1]
    elif asset:
        workload, value = "crypto_usd", {"bitcoin": "BTC", "ethereum": "ETH"}.get(asset[1].lower(), asset[1].upper())
    else:
        return None
    choices = groups.get(workload, [])
    if not choices:
        return None
    wanted = next((pid for pid in choices if pid in prompt.lower()), choices[0])
    return prepare(providers, wanted, [value])


def interval_in(prompt):
    setting = re.search(r"\b(\d+)\s*[- ]?\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wk|w|months?|mo)\b", prompt, re.I)
    if setting:
        return market.canonical(setting[1] + setting[2])
    if re.search(r"\bweekly\b", prompt, re.I):
        return "1wk"
    if re.search(r"\bmonthly\b", prompt, re.I):
        return "1mo"
    if re.search(r"\b(hourly|one.hour)\b", prompt, re.I):
        return "1h"
    words = re.search(r"\b(one|two|five|fifteen|thirty|sixty|ninety)[ -]+(?:minutes?|mins?)\b", prompt, re.I)
    if words:
        return dict(one="1m", two="2m", five="5m", fifteen="15m", thirty="30m", sixty="60m", ninety="90m")[words[1].lower()]


def direct(prompt):
    """A named index or ticker should also work without a model, in any agent view."""
    if re.search(r"\b(benchmark|compare|comparison|workflow|pipeline|backtest|route|portfolio|constituents|members|companies|stocks in|all 500|history|historical series|chart)\b", prompt, re.I):
        return
    index = re.search(r"\b(?:s\s*(?:&|and)\s*p|sp|snp)\s*500\b|\^?GSPC\b|\bSPX\b", prompt, re.I)
    query = re.search(r"\b(price|quote|close|closing|level|fetch|get|retrieve|pull|look up|lookup|latest|current|today|now)\b", prompt, re.I)
    if index and not re.search(r"google finance|alpha vantage|twelve data|alpaca", prompt, re.I):
        symbol = "^GSPC"
    elif query and re.search(r"\b(yfinance|yahoo|alpaca|stock|ticker|share price)\b", prompt, re.I):
        tickers = [s for s in re.findall(r"\b[A-Z]{1,5}\b", prompt) if s not in {"I", "USD", "API", "US", "OHLC", "ETF", "NYSE", "YF"}]
        if len(tickers) != 1 or re.search(r"google finance|alpha vantage|twelve data", prompt, re.I):
            return
        symbol = tickers[0]
    else:
        return
    day = re.search(r"\b\d{4}-\d{2}-\d{2}\b", prompt)
    if not day and re.search(r"\byesterday\b|\blast (?:week|month|year)\b|\b(?:19|20)\d{2}\b|\b(?:on|as of) \d", prompt, re.I):
        return
    return ("alpaca" if "alpaca" in prompt.lower() else "yahoo-finance"), [symbol, day[0] if day else "latest"], interval_in(prompt) or "1d"
