"""Development SDK adapters for completed US sessions. One reservation per SDK lookup."""
from datetime import date, datetime, timedelta
from functools import lru_cache
import logging
import os
from pathlib import Path
import time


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


def yahoo(symbol, session, timeout):
    yf = yahoo_client()
    from yfinance.exceptions import YFRateLimitError, YFTickerMissingError
    try:
        ticker = yf.Ticker(symbol)
        frame = ticker.history(start=session.isoformat(), end=(session + timedelta(days=1)).isoformat(),
                               interval="1d", actions=False, auto_adjust=False, back_adjust=False,
                               repair=False, prepost=False, timeout=timeout)
    except YFRateLimitError:
        return 429, None
    except YFTickerMissingError:
        return 200, None
    if frame.empty:
        return 200, None
    rows = frame.loc[frame.index.date == session]
    if len(rows) != 1:
        return 200, None
    row = rows.iloc[0]
    return 200, {key: row.get(key) for key in ("Open", "High", "Low", "Close", "Volume")}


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
    session = date.fromisoformat(inputs["date"])
    started = time.monotonic()
    try:
        if pid == "yahoo-finance":
            result = yahoo(symbol, session, timeout)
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
