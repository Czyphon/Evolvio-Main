"""The live registry is deliberately narrower than the discovery catalog."""
import csv
from datetime import date, datetime, timedelta, timezone
from ipaddress import ip_address
import io
import json
import logging
import math
import os
import re
import socket
import time
from urllib.parse import quote

import httpx
from . import market
from .store import now, require

# Query-authenticated requests must never appear in client diagnostics.
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)

# Input names, comparable fields, sample rows, scope warning.
GROUPS = {
    "fx_daily_reference_rate": (
        "EUR/USD reference rates", ["date"], ["rate"], [["2024-01-02"], ["2024-01-03"]],
        "Both sources deliver ECB data. Compare publication dates and delivery, not independent price discovery."),
    "crypto_usd": (
        "USD crypto quotes", ["asset"], ["price"], [["BTC"], ["ETH"], ["LTC"]],
        "Spot indications and exchange trades can differ. Use delivery checks or a time-aligned reference with tolerance."),
    "equity_daily_bars": (
        "US daily equity bars", ["symbol", "date"], ["close", "open", "high", "low", "volume"],
        [["AAPL", str(date.today() - timedelta(days=date.today().weekday() + 4))], ["MSFT", str(date.today() - timedelta(days=date.today().weekday() + 4))]],
        "Use recent completed US sessions and confirm data permissions. Google Finance uses the past month of daily USD chart prices. "
        "Use AAPL for NASDAQ or IBM:NYSE for NYSE. Compare close only across all sources. One yfinance lookup can involve several network requests."),
    "current_weather": (
        "Current temperature", ["lat", "lon"], ["celsius"], [["41.88", "-87.63"], ["51.5", "-0.12"]],
        "Modeled and observed temperatures may use different locations and timestamps. Confirm non-commercial eligibility."),
    "paper_metadata": (
        "Research titles", ["doi"], ["title"], [["10.1038/nature12373"], ["10.1038/nature14539"]],
        "Compare deposited and indexed titles for Crossref DOIs. Markup and translations can differ."),
    "tech_news": (
        "Hacker News stories", ["story"], ["title", "submitter", "points"], [["8863"], ["1"]],
        "No keys needed. Both endpoints describe the same Hacker News story. Index updates can lag and points may change."),
    "news": (
        "News headline search", ["topic"], ["headline", "publisher", "published"], [["climate"], ["robotics"]],
        "Compare the first English headline for a topic. Different publication delays and rankings can return different stories. "
        "NewsAPI Free is development only. GNews Free is non-commercial. Confirm your usage rights before testing."),
    "english_definitions": (
        "English definitions", ["word"], ["definition", "pos"], [["planet"], ["orchard"]],
        "No keys needed. Compare the first English sense and part of speech. Both use Wiktionary. Different wording can be valid."),
}
TEXT_FIELDS = {"title", "submitter", "headline", "publisher", "published", "definition", "pos"}
FIELD_LABELS = {"pos": "Part of speech", "published": "Publication date (UTC)", "submitter": "Submitted by"}
NEWS = {"newsapi", "gnews", "the-news-api"}
# Mapping paths are read only after selecting the correct instrument and date.
MAPPINGS = {
    "ecb": ["OBS_VALUE"], "frankfurter": ["rate"],
    "coinbase": ["data.amount"], "kraken": ["c.0"], "bitstamp": ["last"],
    "open-meteo": ["current.temperature_2m"], "weatherapi": ["current.temp_c"], "openweather": ["main.temp"],
    "crossref": ["message.title.0"], "openalex": ["title"],
    "yahoo-finance": ["Close", "Open", "High", "Low", "Volume"],
    "google-finance": ["price", "", "", "", "volume"],
    "hacker-news": ["title", "by", "score"], "hn-algolia": ["title", "author", "points"],
    "newsapi": ["title", "source.name", "publishedAt"], "gnews": ["title", "source.name", "publishedAt"],
    "the-news-api": ["title", "source", "published_at"],
    "dictionary-dev": ["meanings.0.definitions.0.definition", "meanings.0.partOfSpeech"],
    "free-dictionary": ["entries.0.senses.0.definition", "entries.0.partOfSpeech"],
    "alpaca": ["c", "o", "h", "l", "v"], "twelve-data": ["close", "open", "high", "low", "volume"],
    "alpha-vantage": ["4. close", "1. open", "2. high", "3. low", "5. volume"],
}
TEMPLATES = {
    "ecb": "/D.USD.EUR.SP00.A?startPeriod={date}&endPeriod={date}&format=csvdata",
    "frankfurter": "?base=EUR&quotes=USD&date={date}",
    "alpaca": "?start={date}&end={date}&timeframe=1Day&adjustment=raw&feed=sip",
    "twelve-data": "?symbol={symbol}&interval=1day&start_date={date}&end_date={date}&adjust=none",
    "alpha-vantage": "&symbol={symbol}&outputsize=compact",
    "newsapi": "?q={topic}&language=en&searchIn=title&sortBy=publishedAt&pageSize=1",
    "gnews": "?q={topic}&lang=en&in=title&sortby=publishedAt&max=1",
    "the-news-api": "?search={topic}&language=en&search_fields=title&sort=published_on&limit=1",
}
KEY_NAMES = {"openalex": "api_key", "alpha-vantage": "apikey", "weatherapi": "key", "openweather": "appid",
             "google-finance": "api_key",
             "newsapi": "X-Api-Key", "gnews": "X-Api-Key", "the-news-api": "api_token",
             "twelve-data": "Authorization", "alpaca": "APCA-API-KEY-ID"}


def fields(group):
    return [dict(id=k, label=FIELD_LABELS.get(k, k.capitalize()), required=i == 0, kind="text" if k in TEXT_FIELDS else "number",
                 compare="exact" if k in TEXT_FIELDS else "within", tolerance=0) for i, k in enumerate(GROUPS[group][2])]


def providers(db, user, catalog):
    result = []
    for pid, paths in MAPPINGS.items():
        if not enabled(pid):
            continue
        entry = catalog[pid]
        group = entry["workload"]
        key = db.get(user, "keys", pid, True)
        config = db.get(user, "settings", pid, True) or {}
        auth = "header" if pid in ("alpaca", "twelve-data", "newsapi", "gnews") else "query" if pid in KEY_NAMES else "none"
        intervals = {"intervals": list(market.INTERVALS[pid])} if pid in market.INTERVALS else {}
        result.append(dict(**intervals, id=pid, name=entry["name"], endpoint=entry["endpoint"] + TEMPLATES.get(pid, ""),
                           auth=auth, authName=KEY_NAMES.get(pid, ""), pricePerCall=0, billsFailures=True,
                           # The ECB data service can take over 20 seconds even for a single historical rate.
                           timeoutMs=30000 if pid == "ecb" else 20000 if pid in LIBRARY_VERSIONS else 12000,
                           mapping={k: v for k, v in zip(GROUPS[group][2], paths) if v}, mappingVersion=1,
                           apiVersion=LIBRARY_VERSIONS.get(pid, "catalog-v1"), workload=group, credential="not_needed" if auth == "none" else
                           "set" if key and key["ciphertext"] else "missing") | config)
    if own_apis():
        result.extend(own | dict(credential="not_needed" if own["auth"] == "none" else "set" if (db.get(user, "keys", own["id"], True) or {}).get("ciphertext") else "missing")
                      | (db.get(user, "settings", own["id"], True) or {}) for own in db.all(user, "own"))
    return result


def own_apis():
    """People may point this at any address, so it stays off where strangers can reach it."""
    return os.getenv("EVOLVIO_LOCAL_DEV") == "1" or os.getenv("EVOLVIO_OWN_APIS") == "1"


HOLE = re.compile(r"\{(\w+)\}")
# Headers a person can't set, because they would change where a request goes or who it seems to be from.
RESERVED = {"host", "content-length", "transfer-encoding", "connection", "cookie", "accept-encoding", "user-agent", "upgrade", "te", "trailer"}


def check_own(draft):
    """A read-only https request to a public host, with this workload's inputs in its path or query."""
    group = draft["workload"]
    require(group in GROUPS, "Choose what kind of data this API gives.")
    lookups, allowed = GROUPS[group][1], {f["id"]: f for f in fields(group)}
    holes = HOLE.findall(draft["endpoint"])
    plain = HOLE.sub("x", draft["endpoint"])
    try:
        url = httpx.URL(plain)
    except (httpx.InvalidURL, ValueError):
        require(False, "Enter a full address, starting with https://.")
    require(url.scheme == "https" and url.host and not url.userinfo and url.port in (None, 443) and not url.fragment and not set(plain) & set("{}\\ \t\r\n"),
            "Use a plain https:// address, without a user name, port or fragment.")
    require("{" not in draft["endpoint"].split("/", 3)[2], "Put the changing parts after the host name.")
    require(holes and set(holes) <= set(lookups), "Mark where the input goes with braces. This kind of data has " + " and ".join("{" + k + "}" for k in lookups) + ".")
    require(draft["auth"] in ("none", "bearer") or (re.fullmatch(r"[A-Za-z0-9_-]{1,60}", draft["authName"]) and draft["authName"].lower() not in RESERVED),
            "Enter the name of the header or parameter that takes the key.")
    require(set(draft["mapping"]) <= set(allowed) and all(re.fullmatch(r"[A-Za-z0-9_. -]{1,100}", v) for v in draft["mapping"].values()), "Check the response field paths.")
    require(all(k in draft["mapping"] for k, f in allowed.items() if f["required"]), "Say where the " + next(k for k, f in allowed.items() if f["required"]) + " is in the response.")


def paths_in(doc, prefix=""):
    """Every place in a response that holds a plain value."""
    if not isinstance(doc, (dict, list)):
        return [prefix] if prefix else []
    items = doc.items() if isinstance(doc, dict) else enumerate(doc[:3])
    found = []
    for key, value in items:
        found += paths_in(value, f"{prefix}.{key}" if prefix else str(key))
        if len(found) >= 60:
            break
    return found[:60]


LIBRARY_VERSIONS = {"yahoo-finance": "yfinance 1.9.0", "google-finance": "SerpApi 1.3.0 · Google Finance"}


def enabled(pid):
    if pid == "newsapi":
        return os.getenv("EVOLVIO_LOCAL_DEV") == "1"
    if pid in LIBRARY_VERSIONS:
        return os.getenv("EVOLVIO_LOCAL_DEV") == "1" or os.getenv("EVOLVIO_FINANCE_DEMO") == "1"
    return True


def normalize(group, values, provider_ids=(), *, trial=False):
    pid = next(iter(provider_ids), "") if len(set(provider_ids)) == 1 else ""
    equity = trial and pid in market.INTERVALS and group == "equity_daily_bars"
    required = set(GROUPS[group][1]) | ({"interval"} if equity and "interval" in values else set())
    require(set(values) == required, "Match all lookup columns to this workload.")
    data = {k: v.strip() for k, v in values.items()}
    if equity and "interval" in data:
        try:
            data["interval"] = market.native(pid, data["interval"])
        except ValueError:
            require(False, f"Choose a supported bar interval for {pid}.")
    intraday = equity and market.minutes(data.get("interval", "1d"))
    if "story" in data:
        require(re.fullmatch(r"[1-9][0-9]{0,9}", data["story"]), "Enter a positive Hacker News story ID.")
    if "word" in data:
        require(re.fullmatch(r"[A-Za-z][A-Za-z'-]{0,59}", data["word"]), "Use one English word per row.")
        data["word"] = data["word"].lower()
    if "topic" in data:
        data["topic"] = " ".join(data["topic"].split()).lower()
        require(re.fullmatch(r"[\w][\w '.-]{0,99}", data["topic"]), "Enter a short news topic without search operators.")
    latest = equity and data.get("date") == "latest"
    if "date" in data and not latest:
        try:
            day = date.fromisoformat(data["date"])
        except ValueError:
            raise ValueError("Use YYYY-MM-DD dates.")
        require(day <= date.today() and (equity or group != "equity_daily_bars" or day < date.today()), "Use completed dates.")
        if intraday and pid == market.YAHOO:
            days = 30 if data["interval"] == "1m" else 730 if intraday == 60 else 60
            require(day > date.today() - timedelta(days=days), f"For this Yahoo intraday interval choose a trading day within the last {days} days.")
        if "google-finance" in provider_ids:
            require(day >= date.today() - timedelta(days=31), "Use a trading date in the past month for Google Finance.")
        data["date"] = day.isoformat()
    for k in ("asset", "symbol"):
        if k in data:
            data[k] = data[k].upper()
            if k == "symbol" and data[k] == "^GSPC" and set(provider_ids) == {"yahoo-finance"}:
                continue
            pattern = r"[A-Z][A-Z0-9]{0,9}" + (r"(?::(?:NASDAQ|NYSE))?" if k == "symbol" else "")
            require(re.fullmatch(pattern, data[k]), "Use a ticker such as AAPL or IBM:NYSE.")
            data[k] = data[k].removesuffix(":NASDAQ")
    if "doi" in data:
        data["doi"] = data["doi"].lower()
        require(re.fullmatch(r"10\.\d{4,9}/[a-z0-9._()-]{1,120}", data["doi"]) and not data["doi"].endswith("/.."),
                "Use a DOI such as 10.1038/nature12373.")
    if "lat" in data:
        for key, limit in (("lat", 90), ("lon", 180)):
            require(re.fullmatch(r"-?\d{1,3}(\.\d{1,7})?", data[key]) and abs(float(data[key])) <= limit,
                    "Use decimal coordinates in range.")
            data[key] = str(float(data[key]) or 0)
    return data


def fetch(provider, inputs, secret):
    pid = provider["id"]
    if not enabled(pid):
        raise PermissionError()
    if pid in LIBRARY_VERSIONS:
        from .finance import lookup
        return lookup(pid, inputs, secret, provider["timeoutMs"] / 1000)
    values = {k: quote(v, safe="") for k, v in inputs.items()}
    if provider.get("own"):
        # Filled in by name only. A format string could reach into Python objects.
        url = httpx.URL(HOLE.sub(lambda hole: values[hole[1]], provider["endpoint"]))
        headers = {"User-Agent": "Evolvio/1.0 (matched API evaluation)", "Host": url.host, "Accept": "application/json", "Accept-Encoding": "identity"}
        if secret and provider["auth"] == "query":
            url = url.copy_add_param(provider["authName"], secret)
        elif secret:
            headers["Authorization" if provider["auth"] == "bearer" else provider["authName"]] = ("Bearer " if provider["auth"] == "bearer" else "") + secret
        return get(url, headers, provider["timeoutMs"] / 1000)
    if "symbol" in values:
        values["symbol"] = inputs["symbol"].split(":")[0]
    if pid == "bitstamp":
        values["asset"] = values["asset"].lower()
    if pid == "kraken" and values["asset"] == "BTC":
        values["asset"] = "XBT"
    url = httpx.URL(provider["endpoint"].format(**values))
    headers = {"User-Agent": "Evolvio/1.0 (matched API evaluation)", "Host": url.host, "Accept-Encoding": "identity"}
    if pid == "alpaca":
        if "interval" in inputs or inputs["date"] == "latest":
            url = url.copy_with(params=market.alpaca_query(inputs))
        headers["APCA-API-KEY-ID"], headers["APCA-API-SECRET-KEY"] = secret.split(":", 1)
    elif pid == "twelve-data":
        headers["Authorization"] = "apikey " + secret
    elif pid in ("newsapi", "gnews"):
        headers[KEY_NAMES[pid]] = secret
    elif secret:
        url = url.copy_add_param(KEY_NAMES[pid], secret)

    return get(url, headers, provider["timeoutMs"] / 1000)


def get(url, headers, timeout):
    # Connect to a validated address, keeping the original host for TLS and HTTP.
    ips = [ip_address(item[4][0]) for item in socket.getaddrinfo(url.host, 443, type=socket.SOCK_STREAM)]
    if not ips or not all(ip.is_global and not ip.is_multicast for ip in ips):
        raise OSError()
    ip = min(ips, key=lambda address: address.version)
    deadline = time.monotonic() + timeout
    with httpx.Client(trust_env=False, timeout=timeout, follow_redirects=False) as client:
        with client.stream("GET", url.copy_with(host=str(ip)), headers=headers,
                           extensions={"sni_hostname": url.host}) as response:
            body = bytearray()
            for chunk in response.iter_bytes(65536):
                if time.monotonic() > deadline:
                    raise httpx.ReadTimeout("Deadline exceeded")
                body.extend(chunk)
                if len(body) > 1_000_000:
                    raise ValueError()
            return response.status_code, body.decode("utf-8-sig")


def select(pid, inputs, body, own=False):
    if own:
        doc = json.loads(body)
        if not isinstance(doc, (dict, list)):
            raise ValueError()
        return doc or None
    if pid in LIBRARY_VERSIONS:
        return body
    if pid == "ecb":
        rows = csv.DictReader(io.StringIO(body))
        if not {"TIME_PERIOD", "OBS_VALUE", "CURRENCY", "CURRENCY_DENOM"}.issubset(rows.fieldnames or []):
            raise ValueError()
        return next((r for r in rows if r["TIME_PERIOD"] == inputs["date"] and r["CURRENCY"] == "USD"
                     and r["CURRENCY_DENOM"] == "EUR"), None)
    doc = json.loads(body)
    if pid in ("hacker-news", "hn-algolia"):
        if doc is None:
            return None
        if not isinstance(doc, dict):
            raise ValueError()
        if doc.get("deleted") or doc.get("dead") or doc.get("type") != "story" or str(doc.get("id")) != inputs["story"]:
            return None
        return {k: doc.get(k) for k in MAPPINGS[pid]}
    if pid in ("dictionary-dev", "free-dictionary"):
        if pid == "dictionary-dev":
            if not isinstance(doc, list):
                raise ValueError()
            if not doc:
                return None
            doc = doc[0]
        if not isinstance(doc, dict):
            raise ValueError()
        if doc.get("word", "").lower() != inputs["word"]:
            return None
        return doc
    if pid == "frankfurter":
        if not isinstance(doc, list):
            raise ValueError()
        return next((r for r in doc if r["date"] == inputs["date"] and r["base"] == "EUR" and r["quote"] == "USD"), None)
    if not isinstance(doc, dict):
        raise ValueError()
    if pid in NEWS:
        if doc.get("code") == "rateLimited" or doc.get("error", {}).get("code") == "usage_limit_reached":
            raise OverflowError()
        if doc.get("status") == "error" or doc.get("errors") or doc.get("error"):
            raise PermissionError()
        articles = doc["data" if pid == "the-news-api" else "articles"]
        if not isinstance(articles, list):
            raise ValueError()
        if not articles:
            return None
        article = articles[0]
        if not isinstance(article, dict):
            raise ValueError()
        if article.get("title") == "[Removed]":
            return None
        # Only headline metadata can be mapped. Article bodies never enter evidence.
        source = article.get("source")
        return {"title": article.get("title"), "source": {"name": source.get("name")} if isinstance(source, dict) else source,
                "publishedAt": article.get("publishedAt"), "published_at": article.get("published_at")}
    if doc.get("Note") or doc.get("code") == 429 or "rate limit" in str(doc.get("Information", "")).lower():
        raise OverflowError()
    if doc.get("Information"):
        raise PermissionError()
    if doc.get("error") or doc.get("Error Message") or doc.get("status") == "error":
        return None
    if pid == "kraken":
        return next(iter(doc["result"].values()), None)
    if pid == "alpha-vantage":
        return doc["Time Series (Daily)"].get(inputs["date"])
    if pid == "twelve-data":
        return next((r for r in doc["values"] if r["datetime"][:10] == inputs["date"]), None)
    if pid == "alpaca":
        if "interval" in inputs or inputs["date"] == "latest":
            return market.alpaca_rows(doc, inputs)
        return next((r for r in doc["bars"] or [] if r["t"][:10] == inputs["date"]), None)
    return doc


def read(row, path, key):
    if path in row:
        value = row[path]
    else:
        value = row
        for part in path.split("."):
            value = (value[int(part)] if isinstance(value, list) and part.isdigit() and int(part) < len(value)
                     else value.get(part) if isinstance(value, dict) else None)
    if key == "published":
        if not isinstance(value, str):
            return None
        try:
            stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return (stamp.astimezone(timezone.utc) if stamp.tzinfo else stamp).date().isoformat()
        except (ValueError, OverflowError):
            return None
    if key in TEXT_FIELDS:
        return value.strip()[:500] or None if isinstance(value, str) else None
    try:
        number = float(value)
        return number if math.isfinite(number) and not isinstance(value, bool) else None
    except (ValueError, TypeError, OverflowError):
        return None


def sample_input(group):
    return dict(zip(GROUPS[group][1], GROUPS[group][3][0]))


def observe(p, case, spec, secret, call=None):
    started, stamp, status, values, session_date = time.monotonic(), now(), None, {}, None
    series = {}
    try:
        status, body = (call or fetch)(p, case["input"], secret)
        if status == 200:
            row = select(p["id"], case["input"], body, bool(p.get("own")))
            result = "no_match" if row is None else "answered"
            if result == "answered":
                if p["id"] in market.INTERVALS and (case["input"].get("date") == "latest" or "interval" in case["input"]):
                    session_date = date.fromisoformat(row["sessionDate"]).isoformat()
                def mapped(bar):
                    return {f["id"]: read(bar, p["mapping"][f["id"]], f["id"]) if f["id"] in p["mapping"] else None
                            for f in spec["fields"]}
                if p["id"] in market.INTERVALS and "interval" in case["input"]:
                    bars = [dict(timestamp=datetime.fromisoformat(bar["timestamp"]).isoformat(), values=mapped(bar)) for bar in row["bars"]]
                    market.validate_times(bars, case["input"])
                    series = dict(interval=case["input"]["interval"], bars=bars)
                values = mapped(row)
                if secret and any(secret in str(v) for v in values.values()):
                    values, result = {}, "rejected"
        else:
            result = {404: "no_match", 429: "rate_limited", 402: "rate_limited" if p["id"] == "the-news-api" else "rejected", 408: "timeout", 504: "timeout"}.get(
                status, "unavailable" if status >= 500 else "rejected")
    except (httpx.TimeoutException, TimeoutError):
        result = "timeout"
    except PermissionError:
        result = "rejected"
    except (OSError, httpx.HTTPError):
        result = "unavailable"
    except OverflowError:
        result = "rate_limited"
    except market.TruncatedPage:
        result = "malformed"
        series = dict(warning="Alpaca returned a partial page. Shorten the range and try again.")
    except (LookupError, ValueError, TypeError, AttributeError, RecursionError, csv.Error):
        result = "malformed"
    elapsed = round(1000 * (time.monotonic() - started), 2)
    cost = p["pricePerCall"] if result == "answered" or p["billsFailures"] else 0
    attempt = dict(at=stamp, httpStatus=None if p["id"] in LIBRARY_VERSIONS and status == 200 else status,
                   result=result, latencyMs=elapsed, cost=cost)
    truth = case["truth"] or {}
    missing = [k for k, v in values.items() if v is None]
    wrong, unknown = [], []
    required = {f["id"] for f in spec["fields"] if f["required"]}
    for f in spec["fields"]:
        k = f["id"]
        if values.get(k) is None or f["compare"] == "any":
            continue
        if k not in truth or truth[k] == "":
            unknown.append(k)
        elif f["kind"] == "number":
            if abs(values[k] - truth[k]) > abs(truth[k]) * f["tolerance"] + 1e-9:
                wrong.append(k)
        elif re.sub(r"[\W_]+", " ", values[k].lower()).strip() != re.sub(r"[\W_]+", " ", str(truth[k]).lower()).strip():
            wrong.append(k)
    passed = result == "answered" and not required.intersection(missing)
    outcome = result if result != "answered" else "missing_field" if not passed else "usable"
    if passed and spec["acceptance"] == "checks_and_truth":
        if required.intersection(unknown):
            outcome = "unverified"
        elif required.intersection(wrong):
            outcome = "wrong_value"
    return dict(providerId=p["id"], passedChecks=passed, outcome=outcome, values=values, missing=missing,
                wrong=wrong, latencyMs=elapsed, cost=cost, attempts=[attempt], **series, **({"sessionDate": session_date} if session_date else {}))
