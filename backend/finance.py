"""Development SDK adapters for US daily and intraday bars. One reservation per SDK lookup."""
from datetime import date, datetime, timedelta
from functools import lru_cache
import logging
import os
from pathlib import Path
import time


from . import market

YAHOO_INTERVALS = market.INTERVALS[market.YAHOO]
YAHOO_HISTORY = "Yahoo Finance via yfinance supports intraday and historical bars (" + ", ".join(YAHOO_INTERVALS) + "). " \
    "Use one ticker or ^GSPC for a trial, or an equity pipeline for multiple symbols and date ranges. " \
    "Availability varies by symbol and interval. Daily benchmarks use 1d bars only."


@lru_cache(maxsize=1)
def yahoo_client():
    import yfinance as yf
    cache = Path(os.environ.get("EVOLVIO_DB") or ".evolvio/studio.sqlite").parent / "yfinance"
    cache.mkdir(parents=True, exist_ok=True)
    yf.set_tz_cache_location(str(cache))
    yf.config.debug.hide_exceptions = False
    yf.config.network.retries = 0
    logging.getLogger("yfinance").setLevel(logging.CRITICAL)
    return yf


def yahoo(symbol, session, timeout, interval="1d", end=None, series=False):
    yf = yahoo_client()
    from yfinance.exceptions import YFRateLimitError, YFTickerMissingError
    try:
        ticker = yf.Ticker(symbol)
        period = {"1wk": "1mo", "5d": "1mo", "1mo": "6mo", "3mo": "1y"}.get(interval, "5d")
        window = (dict(start=session.isoformat(), end=((end or session) + timedelta(days=1)).isoformat())
                  if session else dict(period=period))
        frame = ticker.history(**window,
                               interval=interval, actions=False, auto_adjust=False, back_adjust=False,
                               repair=False, prepost=False, timeout=timeout)
    except YFRateLimitError:
        return 429, None
    except YFTickerMissingError:
        return 200, None
    if frame.empty:
        return 200, None
    if series or interval != "1d":
        if session:
            rows = frame.loc[(frame.index.date >= session) & (frame.index.date <= (end or session))]
        else:
            rows = frame.loc[frame.index.date == frame.index[-1].date()]
        if rows.empty:
            return 200, None
        bars = [dict(timestamp=stamp.isoformat(), **{key: row.get(key) for key in ("Open", "High", "Low", "Close", "Volume")})
                for stamp, row in rows.iterrows()]
        return 200, dict(bars[-1], sessionDate=bars[-1]["timestamp"][:10], bars=bars)
    rows = frame.loc[frame.index.date == session] if session else frame.tail(1)
    if len(rows) != 1:
        return 200, None
    row = rows.iloc[0]
    bar = {key: row.get(key) for key in ("Open", "High", "Low", "Close", "Volume")}
    if not session:
        bar["sessionDate"] = rows.index[0].date().isoformat()
    return 200, bar


def daily_point(data, symbol, exchange, session):
    """Match the market-local calendar date. Never substitute today's quote or an adjacent day."""
    summary = data.get("summary", {})
    if summary.get("stock") != symbol or summary.get("exchange") != exchange:
        return None
    graph = data["graph"]
    if not isinstance(graph, list):
        raise ValueError()
    matches = []
    for point in graph:
        if point.get("currency", summary.get("currency")) != "USD":
            continue
        day = datetime.strptime(point["date"].split(",")[0], "%b %d %Y").date()
        if day == session:
            matches.append(point)
    if len(matches) != 1:
        return None
    return {k: matches[0].get(k) for k in ("price", "volume")}


def google(symbol, exchange, session, secret, timeout):
    import serpapi
    if not secret:
        raise PermissionError()
    client = serpapi.Client(api_key=secret, timeout=timeout)
    client.session.trust_env = False
    client.session.max_redirects = 0
    try:
        result = client.search(engine="google_finance", q=f"{symbol}:{exchange}", window="1M", hl="en")
    except serpapi.TimeoutError:
        raise TimeoutError() from None
    except serpapi.HTTPError as error:
        if 400 <= error.status_code < 600:
            return error.status_code, None
        raise OSError() from None
    finally:
        client.session.close()
    if result.get("error"):
        raise PermissionError()
    return 200, daily_point(result, symbol, exchange, session)


def lookup(pid, inputs, secret, timeout):
    symbol, _, exchange = inputs["symbol"].partition(":")
    session = None if pid == "yahoo-finance" and inputs["date"] == "latest" else date.fromisoformat(inputs["date"])
    started = time.monotonic()
    try:
        if pid == "yahoo-finance":
            result = yahoo(symbol, session, timeout, inputs.get("interval", "1d"),
                           date.fromisoformat(inputs["end"]) if inputs.get("end") else None, "interval" in inputs)
        elif pid == "google-finance":
            result = google(symbol, exchange or "NASDAQ", session, secret, timeout)
        else:
            raise PermissionError()
    except (ValueError, KeyError, TypeError, OSError):
        raise
    except Exception as error:
        # Third-party errors can contain URLs or response text. Never persist them.
        if "timeout" in type(error).__name__.lower():
            raise TimeoutError() from None
        raise OSError() from None
    if time.monotonic() - started > timeout:
        raise TimeoutError()
    return result
