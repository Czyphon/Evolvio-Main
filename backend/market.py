"""Native US stock bar intervals and exchange-local time handling."""
from datetime import date, datetime, time, timedelta
from functools import lru_cache
import re
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
YAHOO = "yahoo-finance"
INTERVALS = {
    YAHOO: ("1m", "2m", "5m", "15m", "30m", "60m", "90m", "1h", "1d", "5d", "1wk", "1mo", "3mo"),
    "alpaca": (*[f"{n}m" for n in range(1, 60)], *[f"{n}h" for n in range(1, 24)],
               "1d", "1wk", "1mo", "2mo", "3mo", "4mo", "6mo", "12mo"),
}
ALPACA_HISTORY = ("Alpaca stock bars support 1–59 minutes, 1–23 hours, daily, weekly, and 1, 2, 3, 4, 6 or 12 months. "
                  "Trials use the IEX feed and require an Alpaca key pair.")


def canonical(value):
    text = re.sub(r"\s+", "", value)
    text = text[:-1] + "mo" if re.fullmatch(r"\d+M", text) else text.lower()
    text = {"daily": "1d", "weekly": "1wk", "monthly": "1mo", "hourly": "1h"}.get(text, text)
    match = re.fullmatch(r"([1-9]\d{0,3})([a-z]+)", text)
    if not match:
        return ""
    for suffix, names in (("m", ("m", "min", "mins", "minute", "minutes", "t")),
                          ("h", ("h", "hr", "hrs", "hour", "hours")), ("d", ("d", "day", "days")),
                          ("wk", ("w", "wk", "week", "weeks")), ("mo", ("mo", "month", "months"))):
        if match[2] in names:
            return match[1] + suffix
    return ""


def native(pid, value):
    key = canonical(value)
    if pid == "alpaca" and key == "60m":
        key = "1h"
    if key not in INTERVALS[pid]:
        raise ValueError(f"Unsupported interval for {pid}.")
    return key


def minutes(key):
    if key.endswith(("m", "h")):
        return int(key[:-1]) * (60 if key.endswith("h") else 1)
    return 0


def alpaca_query(inputs):
    key = native("alpaca", inputs.get("interval", "1d"))
    unit = re.search("[a-z]+", key)[0]
    frame = key[:-len(unit)] + {"m": "Min", "h": "Hour", "d": "Day", "wk": "Week", "mo": "Month"}[unit]
    latest = inputs["date"] == "latest"
    today = datetime.now(ET).date()
    end = today if latest else date.fromisoformat(inputs.get("end", inputs["date"]))
    days = 800 if key.endswith("mo") else 21 if key == "1wk" else 6
    start = end - timedelta(days=days) if latest else date.fromisoformat(inputs["date"])
    # Send explicit local boundaries. A date-only end can be interpreted as midnight.
    first = datetime.combine(start, time.min, ET)
    last = min(datetime.combine(end, time(23, 59, 59), ET), datetime.now(ET))
    return dict(timeframe=frame, start=first.isoformat(), end=last.isoformat(), feed="iex",
                adjustment="raw", limit="10000", sort="asc")


class TruncatedPage(ValueError):
    """Never silently spend another call on pagination."""


def alpaca_rows(doc, inputs):
    """Keep raw field names until the configured provider mapping is applied."""
    if doc.get("next_page_token"):
        raise TruncatedPage()
    if doc.get("symbol") != inputs["symbol"].split(":")[0]:
        raise ValueError()
    interval = inputs.get("interval", "1d")
    bars = []
    for row in doc["bars"] or []:
        stamp = datetime.fromisoformat(row["t"])
        if stamp.tzinfo is None:
            raise ValueError()
        stamp = stamp.astimezone(ET)
        # Minute bars outside regular hours are extended-hours data. Larger
        # native buckets can straddle the open and are kept as reported.
        if minutes(interval):
            day = stamp.date().isoformat()
            window = session(day)
            if not window or stamp >= window[1] or stamp + timedelta(minutes=minutes(interval)) <= window[0]:
                continue
        bars.append(dict(row, timestamp=stamp.isoformat()))
    if not bars:
        return None
    day = bars[-1]["timestamp"][:10]
    if inputs["date"] == "latest":
        bars = [bar for bar in bars if bar["timestamp"][:10] == day]
    return dict(bars[-1], sessionDate=day, bars=bars)


def validate_times(bars, inputs):
    if not bars or len(bars) > 10000:
        raise ValueError()
    previous = None
    for bar in bars:
        stamp = datetime.fromisoformat(bar["timestamp"])
        if stamp.tzinfo is None or previous and stamp <= previous:
            raise ValueError()
        stamp = stamp.astimezone(ET)
        day = stamp.date().isoformat()
        if inputs["date"] != "latest" and not inputs["date"] <= day <= inputs.get("end", inputs["date"]):
            raise ValueError()
        if inputs["date"] == "latest" and day > datetime.now(ET).date().isoformat():
            raise ValueError()
        bar["timestamp"] = stamp.isoformat()
        previous = stamp

@lru_cache(maxsize=1)
def calendar():
    import exchange_calendars
    return exchange_calendars.get_calendar("XNYS", start="1900-01-01", end=f"{date.today().year + 1}-12-31")


@lru_cache(maxsize=64)
def sessions(start, end):
    schedule = calendar().schedule.loc[start:end]
    return {row.Index.date().isoformat(): (row.open.to_pydatetime().astimezone(ET), row.close.to_pydatetime().astimezone(ET))
            for row in schedule.itertuples()}


@lru_cache(maxsize=512)
def session(day):
    return sessions(day, day).get(day)


def latest_session():
    now = datetime.now(ET)
    days = sessions((now.date() - timedelta(days=14)).isoformat(), now.date().isoformat())
    return max(day for day, (opening, _) in days.items() if opening <= now)

