"""Checked, parameterized stock series for live workflow tests."""
from collections import defaultdict
from datetime import date, datetime, timedelta
from math import ceil, isfinite

from . import adapters, market
from .store import require

GROUP = "equity_daily_bars"
FIELDS = ("open", "high", "low", "close", "volume")


def validate(params, providers):
    symbols, start, end = params["symbols"], params["start"], params.get("end")
    require(len(set(symbols)) == len(symbols), "Use each ticker once.")
    require(providers and all(pid in market.INTERVALS for pid in providers), "Use Yahoo Finance or Alpaca for an equity pipeline.")
    require(len(providers) == len(set(providers)), "Use each adapter once. Add output branches to reuse a source.")
    interval = market.canonical(params["interval"])
    require(interval, "Specify the bar interval, for example 5m.")
    params["interval"] = interval
    days = 1
    if end == start:
        params["end"] = end = None
    if end:
        require(start != "latest" and end >= start, "Use an inclusive end date on or after the start.")
        days += (date.fromisoformat(end) - date.fromisoformat(start)).days
        require(date.fromisoformat(end) <= date.today(), "End the range by today.")
    require(start == "latest" or start >= "1900-01-01", "Use a date from 1900 onward.")
    for pid in providers:
        for symbol in symbols:
            adapters.normalize(GROUP, dict(symbol=symbol, date=start, interval=interval), [pid], trial=True)
    base = market.minutes(interval)
    targets = list(dict.fromkeys(market.canonical(i) for i in params.get("derive", [])))
    if params.get("reconcileDaily") and "1d" not in targets:
        targets.append("1d")
    require(len(targets) <= 6, "Choose up to six output intervals including daily reconciliation.")
    for target in targets:
        width = market.minutes(target)
        require(base and (target == "1d" or (base < width <= 390 and width % base == 0)),
                "Roll up intraday bars into daily bars or a larger whole multiple, such as 5m to 15m.")
    params["derive"] = targets
    if base:
        require("yahoo-finance" not in providers or interval != "1m" or days <= 8, "Use up to eight days for a Yahoo 1m request.")
        if "alpaca" in providers:
            require(days * ceil(960 / base) <= 9000, "Shorten the range so Alpaca can return one page per symbol.")
    rows = days * (ceil(390 / base) if base else 1)
    require(rows <= 10000 and rows * len(symbols) * len(providers) <= 20000,
            "Use a shorter date range or fewer symbols. A batch allows up to 20,000 input bars and 10,000 per source and symbol.")


def inputs(params, symbol, pid, daily=False, day=None):
    values = dict(symbol=symbol, date=day or params["start"], interval=market.native(pid, "1d" if daily else params["interval"]))
    if params.get("end") and not day:
        values["end"] = params["end"]
    return values


def valid(bar):
    v = bar["values"]
    return (all(isinstance(v.get(k), (float, int)) and isfinite(v[k]) for k in FIELDS)
            and 0 < v["low"] <= min(v["open"], v["close"]) <= max(v["open"], v["close"]) <= v["high"]
            and v["volume"] >= 0)


def aggregate(group):
    values = [bar["values"] for bar in group]
    return dict(timestamp=group[0]["timestamp"], values=dict(
        open=values[0]["open"], high=max(v["high"] for v in values), low=min(v["low"] for v in values),
        close=values[-1]["close"], volume=sum(v["volume"] for v in values)))


def inspect(params, provider, symbol, seen):
    interval = params["interval"]
    bars = seen.get("bars") or []
    record = dict(symbol=symbol, provider=provider, interval=interval, outcome=seen["outcome"],
                  bars=bars, derived={}, warnings=[], comparisons=[], latencyMs=seen["latencyMs"])
    if seen.get("warning"):
        record["warnings"].append(seen["warning"])
    if not bars or not seen["passedChecks"]:
        if seen["passedChecks"]:
            record["outcome"] = "no_match"
        return record
    if not all(valid(bar) for bar in bars):
        record["outcome"] = "invalid_ohlcv"
        return record
    base = market.minutes(interval)
    if not base and interval != "1d":
        record["warnings"].append("Native multi-session bars. Period boundaries follow the provider and the last period may still be open.")
        return record
    start = params["start"] if params["start"] != "latest" else market.latest_session()
    opening_hours = market.sessions(start, params.get("end") or start)
    by_day = defaultdict(list)
    for bar in bars:
        by_day[bar["timestamp"][:10]].append(bar)
    if not opening_hours or set(by_day) - set(opening_hours):
        record["outcome"] = "unexpected_session"
        record["warnings"].append(f"Received bars outside the requested trading sessions starting {start}.")
        return record
    gaps = sorted(set(opening_hours) - set(by_day))
    if gaps:
        record["warnings"].append(f"{len(gaps)} missing sessions including {gaps[0]}.")
        record["outcome"] = "partial"
    for day, rows in by_day.items():
        opening, close = opening_hours[day]
        if not base:
            if len(rows) != 1:
                record["outcome"] = "duplicate_session"
            if close > datetime.now(market.ET):
                record["warnings"].append(f"{day} is still trading.")
            continue
        expected = ceil((close - opening).total_seconds() / 60 / base)
        stamps = [datetime.fromisoformat(bar["timestamp"]) for bar in rows]
        aligned = all(stamp == opening + timedelta(minutes=i * base) for i, stamp in enumerate(stamps))
        if provider == "alpaca" and stamps[0] < opening and not params["derive"]:
            # Some native aggregations straddle the opening auction.
            aligned = all(stamp == stamps[0] + timedelta(minutes=i * base) for i, stamp in enumerate(stamps))
            expected = ceil((close - stamps[0]).total_seconds() / 60 / base)
            record["warnings"].append(f"{day} uses Alpaca's native boundaries, including extended hours.")
        if len(rows) != expected or not aligned or close > datetime.now(market.ET):
            record["outcome"] = "partial"
            if len(record["warnings"]) < 5:
                record["warnings"].append(f"{day} has {len(rows)} of {expected} expected bars. Session open, incomplete or misaligned. Rollups skipped.")
            continue
        for target in params["derive"]:
            size = market.minutes(target) // base or expected
            record["derived"].setdefault(target, []).extend(aggregate(rows[i:i + size]) for i in range(0, expected, size))
    return record


def reconcile(record, seen):
    record["dailyOutcome"] = seen["outcome"]
    native = {bar["timestamp"][:10]: bar["values"] for bar in seen.get("bars", []) if valid(bar)}
    for bar in record["derived"]["1d"]:
        day = bar["timestamp"][:10]
        if day not in native or not seen["passedChecks"]:
            record["warnings"].append(f"No valid native daily bar for {day}.")
            record["dailyOutcome"] = "unverified"
            continue
        delta = {k: round(bar["values"][k] - native[day][k], 8) for k in FIELDS}
        record["comparisons"].append(dict(date=day, native=native[day], delta=delta))
    if record["comparisons"]:
        max_close = max(abs(c["delta"]["close"]) for c in record["comparisons"])
        max_volume = max(abs(c["delta"]["volume"]) for c in record["comparisons"])
        if max_close or max_volume:
            record["warnings"].append(f"Daily bars differ. Largest absolute close difference {max_close:.4f} USD, volume difference {max_volume:,.0f}.")
    record["latencyMs"] += seen["latencyMs"]
