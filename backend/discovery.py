"""Search the loaded SQLite catalog and the current workspace's registered sources."""
import re
from typing import Literal

from pydantic import Field

from . import adapters, finance, market
from .agent import Arguments, Final, InvalidSelection, Result, Tool

TOPICS = {
    "finance financial markets": "equity_daily_bars fx_daily_reference_rate fx_latest company_facts economic_series crypto_usd",
    "stocks stock equities prices ohlcv candles": "equity_daily_bars",
    "fx forex currencies currency": "fx_latest fx_daily_reference_rate",
    "crypto bitcoin ethereum": "crypto_usd",
    "weather temperature forecast": "current_weather us_forecast",
    "news headlines articles qualitative journalism": "news tech_news",
    "science research papers scholarly citations": "paper_metadata",
    "geography location address": "geocoding postal_codes country_profile",
    "words dictionary definitions language": "english_definitions word_associations",
    "earthquakes": "seismic_events",
}
IGNORE = set("""i we you the for me are is a an do can have has which what any from with on to and or about there
show tell find list search available look up lookup give suggest recommend some all my our in of by that need want
api apis data sources source providers provider service services free tier key keys no without required require
catalog database only details info ready public enabled live does support access get please using usable""".split())


class Search(Arguments):
    query: str = Field(max_length=160, description="Topic, workload, exact ID or name. Empty lists all.")
    access: Literal["all", "ready", "no_key", "needs_key", "catalog_only"] = "all"
    limit: int = Field(default=6, ge=1, le=12)
    offset: int = Field(default=0, ge=0, le=1000)


class Details(Arguments):
    id: str = Field(min_length=1, max_length=100)


def words(text):
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def tools(catalog, providers, saved_workflows):
    live = {p["id"]: p for p in providers}
    records = {}
    for pid in dict.fromkeys([*catalog, *live]):
        public, p = catalog.get(pid, {}), live.get(pid, {})
        group = public.get("workload") or p.get("workload") or "custom"
        access = public.get("access") or ("public" if p.get("auth") == "none" else "key")
        status = "catalog_only" if not p else "needs_key" if p["credential"] == "missing" else "ready"
        records[pid] = dict(id=pid, name=public.get("name") or p["name"], workload=group, status=status,
                            access=access, usdPerCall=p.get("pricePerCall"), fields=list(p.get("mapping", {})),
                            inputs=adapters.GROUPS[group][1] if group in adapters.GROUPS else [],
                            summary=public.get("notes", "Registered in your workspace."), docs=public.get("documentation_url"))

    def result(found, total, detail=False):
        if not found:
            return Result(dict(total=total, matches=[]), "No matching APIs on this page. Try a broader topic or change the access filter.")
        # Keep private names, custom field labels, endpoints, documentation links and credentials local.
        safe = []
        for row in found:
            item = {k: row[k] for k in ("id", "workload", "status", "access", "usdPerCall")}
            if row["id"] in catalog:
                item.update({k: row[k] for k in ("name", "inputs", "fields")})
                item["summary"] = row["summary"][:400 if detail else 120]
            if item["id"] in market.INTERVALS:
                item["intervals"] = market.INTERVALS[item["id"]]
                item["intradayIntervals"] = [i for i in item["intervals"] if market.minutes(i)]
                item["benchmarkInterval"] = "1d"
            safe.append(item)
        names = ", ".join(x["name"] for x in found)
        text = f"{total} matching APIs. Showing {names}." if total != 1 else f"Found {names}."
        if detail and found[0]["id"] == "yahoo-finance":
            text = finance.YAHOO_HISTORY
        if detail and found[0]["id"] == "alpaca":
            text = market.ALPACA_HISTORY
        return Result(dict(total=total, matches=safe), text, dict(matches=found))

    def search(query, access="all", limit=6, offset=0, workload=None):
        terms = words(query) - IGNORE
        groups = {g for aliases, kinds in TOPICS.items() if terms & words(aliases) for g in kinds.split()}
        ranked = []
        for row in records.values():
            if workload and row["workload"] != workload:
                continue
            if access == "no_key":
                if row["access"] != "public":
                    continue
            elif access != "all" and access != row["status"]:
                continue
            direct = words(row["id"] + " " + row["name"])
            score = 10 * len(terms & direct) + 4 * len(terms & words(row["workload"]))
            score += 4 * (row["workload"] in groups)
            if terms and not score:
                if groups or not terms.intersection(words(row["summary"])):
                    continue
                score = 1
            ranked.append((score, row))
        ranked.sort(key=lambda pair: (-pair[0], pair[1]["status"] != "ready", pair[1]["name"]))
        return result([row for _, row in ranked[offset:offset + limit]], len(ranked))

    def describe(id):
        if id not in records:
            raise InvalidSelection("Unknown API ID. Use search_catalog to find an exact ID.")
        return result([records[id]], 1, True)

    def workflows():
        saved = saved_workflows()
        recent = sorted(saved, key=lambda entry: entry["updatedAt"], reverse=True)[:10]
        summaries = [dict(components=len(e["workflow"]["components"]), connections=len(e["workflow"]["connections"])) for e in recent]
        return Result(dict(total=len(saved), recent=summaries), "Open a saved workflow to edit it here." if saved else "There are no saved workflows yet.",
                      dict(links=[dict(label=e["workflow"]["name"], href="/app/workflows?open=" + e["id"]) for e in recent]))

    return {
        "search_catalog": Tool("Searched the API database", "Search the complete API database across related workloads. Required for listing services. Use access=no_key to find public APIs.", Search, search),
        "describe_api": Tool("Checked API details", "Inspect one API by ID for coverage, key status, inputs, fields and price.", Details, describe),
        "list_workflows": Tool("Found saved workflows", "List recent workflow links in this workspace. Open one to edit it.", Arguments, workflows),
        "summarize_catalog": Tool("Summarized sources", "Finish a discovery or workflow list request with the facts returned.", Final,
                                  lambda: Result({}, ""), True, ("search_catalog", "describe_api", "list_workflows")),
    }


def local_search(prompt):
    """Recognize explicit directory requests without interpreting benchmark or edit instructions as searches."""
    if re.search(r"\b(add|insert|replace|change|build|create|connect|remove|edit|make|benchmark|compare|test|draft|plan|fetch|simulate|wire|select|disconnect)\b", prompt, re.I):
        return
    if re.search(r"\b(show|list|find|open|my)\b.*\b(workflows|graphs|pipelines)\b", prompt, re.I):
        return "list_workflows", {}
    if not re.search(r"\b(catalog|database|apis?|sources?|providers?|services?)\b", prompt, re.I):
        return
    if not re.search(r"\b(what|which|show|tell|search|list|look ?up|find|available|recommend|suggest|database|catalog|details)\b", prompt, re.I):
        return
    access = "no_key" if re.search(r"\b(public|no|without|don.t need|don.t require)[ -](?:an? )?(?:api[ -])?keys?\b|\bpublic\b", prompt, re.I) else (
        "ready" if re.search(r"\b(ready|enabled|live)\b", prompt, re.I) else "all")
    return "search_catalog", dict(query=prompt, access=access, limit=100)
