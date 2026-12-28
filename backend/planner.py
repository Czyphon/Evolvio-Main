"""Turns a plain need into a complete, ready-to-approve test. It reads the workspace and calls nobody."""
from math import sqrt
from typing import Literal

from pydantic import Field

from . import adapters, runner, samples
from .spec import Model
from .store import require

# What each kind of data is called by someone who doesn't build software.
PLAIN = {
    "fx_daily_reference_rate": ("Euro to dollar rates", "the official exchange rate on a given day", "dates"),
    "crypto_usd": ("Crypto prices", "what a cryptocurrency costs in dollars right now", "currencies"),
    "equity_daily_bars": ("Stock prices", "a company’s closing share price", "companies"),
    "current_weather": ("Current temperatures", "how warm it is in a place right now", "cities"),
    "paper_metadata": ("Research papers", "the title of a published paper", "papers"),
    "tech_news": ("Hacker News stories", "the title and score of a story", "stories"),
    "news": ("News headlines", "the newest headline about a topic", "topics"),
    "english_definitions": ("Word definitions", "what an English word means", "words"),
}
ABOUT = {
    "ecb": "The bank that sets the official rate", "frankfurter": "A free service that passes on the bank’s rate",
    "coinbase": "A large US exchange", "kraken": "A US exchange", "bitstamp": "A European exchange",
    "alpaca": "US stock data for apps", "twelve-data": "Stock data for many countries", "alpha-vantage": "Stock data with a small free plan",
    "yahoo-finance": "Yahoo’s stock pages, for development use", "google-finance": "Google’s stock pages, through SerpApi",
    "open-meteo": "A free weather service", "weatherapi": "A weather service with a free plan", "openweather": "A weather service with a free plan",
    "crossref": "The registry publishers use", "openalex": "An open index of research",
    "hacker-news": "The site itself", "hn-algolia": "The site’s search index",
    "newsapi": "News search, for development use", "gnews": "News search with a free plan", "the-news-api": "News search with a small free plan",
    "dictionary-dev": "A free dictionary", "free-dictionary": "Another free dictionary",
}


class Request(Model):
    workload: str
    providers: list[str] = Field(default_factory=list, max_length=25)
    monthlyInputs: int = Field(default=10_000, ge=1, le=10**9)
    qualityPercent: int = Field(default=90, ge=50, le=100)
    objective: Literal["cost", "quality"] = "cost"
    need: str = Field(default="", max_length=300)


def low(count, of):
    """The low end of the 95% interval, worked out the way the engine does."""
    p, z = count / of, 1.96
    return ((p + z * z / (2 * of)) - z * sqrt(p * (1 - p) / of + z * z / (4 * of * of))) / (1 + z * z / of)


def sample_size(target, available):
    """How many inputs settle the question, and how many of those to set aside. Room for one miss when there are enough."""
    for misses in (1, 0):
        aside = next((n for n in range(5, 400) if low(n - misses, n) >= target - 0.03), None)
        if aside and aside + max(30, aside) <= available:
            return aside + max(30, aside), aside
    return available, max(0, min(available // 2, available - 30))


def context(db, user, catalog):
    """What a plan depends on: the services here, what they have been asked today, and how fast they answer."""
    providers = adapters.providers(db, user, catalog)
    return providers, {p["id"]: runner.used_today(db, p["id"], user) for p in providers}, {p["id"]: runner.expected_seconds(db, p["id"]) for p in providers}


def choose(providers, workload, wanted=()):
    """Two sources: the ones asked for, then ones that work without a key."""
    ids = [p["id"] for p in providers if p["workload"] == workload]
    ready = [p["id"] for p in providers if p["id"] in ids and p["credential"] != "missing"]
    return list(dict.fromkeys([*(w for w in wanted if w in ids), *ready, *ids]))[:max(2, len(wanted))]


def plan(request: Request, providers, used, speed):
    """`used` is how many calls each provider has had today, and `speed` how many seconds one of its answers takes."""
    require(request.workload in PLAIN, "Choose one of the kinds of data this service can test.")
    by_id = {p["id"]: p for p in providers if p["workload"] == request.workload}
    ids = request.providers or choose(providers, request.workload)
    require(len(ids) == len(set(ids)) and 2 <= len(ids) <= 25 and all(i in by_id for i in ids), "Choose at least two distinct services for the same kind of data.")
    chosen = [by_id[i] for i in ids]
    title, gives, unit = PLAIN[request.workload]
    pool = samples.inputs(request.workload)
    left = min(runner.daily_limit(i) - used.get(i, 0) for i in ids)
    # With nothing left today it is planned for a fresh day, so it can be saved now and run tomorrow.
    waits = left < 1
    if waits:
        left = min(map(runner.daily_limit, ids))
    size, aside = sample_size(request.qualityPercent / 100, max(0, min(len(pool), left)))
    if "google-finance" in ids:
        size, aside = min(size, 60), min(aside, 30)
    price = sum(p["pricePerCall"] for p in chosen)
    fields = [f for f in adapters.fields(request.workload)]
    cases = [dict(id=key, input=value, segment="All", at=None, truth=None) for key, value in pool[:size]]
    return dict(
        workload=request.workload, title=title, gives=gives, unit=unit,
        providers=[dict(id=p["id"], name=p["name"], about=ABOUT.get(p["id"], ""), needsKey=p["credential"] == "missing", pricePerCall=p["pricePerCall"]) for p in chosen],
        others=[dict(id=p["id"], name=p["name"], about=ABOUT.get(p["id"], ""), needsKey=p["credential"] == "missing", pricePerCall=p["pricePerCall"]) for p in by_id.values() if p["id"] not in ids],
        inputs=size, setAside=aside, enough=size - aside >= 30 and aside > 0, waits=waits, calls=size * len(ids), usd=round(price * size, 6),
        # Calls go out one at a time, so the slowest limit is either the pace a service allows or the answers themselves.
        seconds=round(size * max(max(runner.pace(i) for i in ids), sum(speed.get(i, 1.2) for i in ids))),
        monthlyInputs=request.monthlyInputs, monthlyUsd=round(price * request.monthlyInputs, 6), target=request.qualityPercent, objective=request.objective,
        warning=adapters.GROUPS[request.workload][4],
        request=dict(
            name=title, useCase=request.need, providerIds=ids, fields=fields, acceptance="checks", segmentBy=None, monthlyInputs=request.monthlyInputs,
            holdoutShare=round(aside / size, 6), splitBy="entity", cases=cases,
            goal=dict(objective=request.objective, minUsable=request.qualityPercent / 100, maxCostPer1k=None, deadlineMs=None, allowed=ids, maxCalls=2)))
