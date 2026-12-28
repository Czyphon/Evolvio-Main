"""Plan benchmarks and analyze training evidence without dispatching provider calls."""
from functools import lru_cache
from itertools import chain
import re
from typing import Literal

from pydantic import Field

from . import adapters, runner
from .agent import Arguments, InvalidSelection, Result, Tool, run_agent
from .spec import Model
from .store import transaction, require
from .workflow import BenchmarkDraft, simulate


class Question(Model):
    prompt: str = Field(min_length=1, max_length=500)
    context: str = Field(default="", max_length=500)
    runId: str | None = None


class Inspect(Arguments):
    workload: str


class Estimate(Inspect):
    providers: list[str] = Field(min_length=2, max_length=3)
    monthlyInputs: int = Field(default=10000, ge=1, le=10**9)


class Draft(Estimate):
    qualityPercent: int = Field(default=90, ge=50, le=100)
    objective: Literal["cost", "quality"] = "cost"


class Compare(Arguments):
    metric: Literal["latency", "quality", "cost"]


class Choose(Arguments):
    route: str


class Training(Arguments):
    evidence: Literal["training"] = "training"


def reply(steps, source, suffix=""):
    visible = [(name, title, result) for name, title, result in steps if result.text]
    name, _, result = visible[-1]
    return dict(source=source, tool=name, answer=result.text + suffix,
                steps=[dict(tool=k, title=t, detail=r.text) for k, t, r in visible], **(result.action or {}))


def setup(question, providers, agent):
    groups = {g: [p["id"] for p in providers if p["workload"] == g] for g in adapters.GROUPS}
    by_id = {p["id"]: p for p in providers}
    requested = [pid for pid, pattern in [("yahoo-finance", "yfinance|yahoo"), ("google-finance", "google finance|serpapi")]
                 if re.search(pattern, question.prompt, re.I)]
    if any(pid not in by_id for pid in requested):
        return dict(source="Rules", tool="list_workloads", answer="Run npm run dev to enable the Yahoo and Google Finance development adapters.")

    def inspect(workload):
        if workload not in groups:
            raise InvalidSelection()
        choices = [by_id[pid] for pid in groups[workload]]
        summary = [dict(id=p["id"], needsKey=p["credential"] == "missing", usdPerCall=p["pricePerCall"],
                        fields=list(p["mapping"])) for p in choices]
        detail = " · ".join(p["name"] + (" (key needed)" if p["credential"] == "missing" else " (ready)") for p in choices)
        return Result({"sources": summary}, detail)

    def estimate(workload, providers, monthlyInputs):
        if len(set(providers)) != len(providers) or not set(providers).issubset(groups.get(workload, [])):
            raise InvalidSelection()
        rows = len(adapters.GROUPS[workload][3])
        price = sum(by_id[pid]["pricePerCall"] for pid in providers)
        missing = [pid for pid in providers if by_id[pid]["credential"] == "missing"]
        note = " Add a key for " + ", ".join(by_id[pid]["name"] for pid in missing) + "." if missing else ""
        return Result(dict(sampleCalls=rows * len(providers), sampleUSD=round(price * rows, 6),
                           monthlyUSD=round(monthlyInputs * price, 6), needsKey=missing),
                      f"{rows * len(providers)} sample calls at {price * rows:,.6f} USD. "
                      f"Calling every selected API for {monthlyInputs:,} monthly inputs would cost {price * monthlyInputs:,.2f} USD at configured rates." + note)

    def draft(workload, providers, monthlyInputs, qualityPercent, objective):
        quote = estimate(workload, providers, monthlyInputs)
        if not set(requested).issubset(providers):
            raise InvalidSelection()
        label, _, _, _, warning = adapters.GROUPS[workload]
        names = " and ".join(by_id[pid]["name"] for pid in providers)
        action = dict(workload=workload, providers=providers, target=qualityPercent, objective=objective, monthlyInputs=monthlyInputs)
        return Result({}, f"{names} on {label.lower()} with a {qualityPercent}% usable target. {quote.text} {warning}", {"draft": action})

    tools = {
        "inspect_sources": Tool("Checked available sources", "Check credential readiness, rates and fields for a workload.", Inspect, inspect),
        "estimate_benchmark": Tool("Estimated usage", "Price a sample and monthly volume for two or three compatible sources.", Estimate, estimate),
        "draft_benchmark": Tool("Prepared a benchmark", "Finish with a proposal for the user to review. Include requested providers.", Draft, draft, True),
    }
    steps = agent(groups, "First inspect_sources for the relevant workload. Next estimate_benchmark, then draft_benchmark. "
                  "Prefer ready providers except when the user specifies providers. Preserve requested volume, objective and quality. "
                  "Use monthlyInputs 10000 and qualityPercent 90 by default.", tools)
    if steps and steps[-1][0] == "draft_benchmark":
        return reply(steps, "Groq")

    aliases = {
        "tech_news": r"hacker\s?news|algolia|\bhn\b|tech news",
        "english_definitions": "dictionar|definition|word meaning",
        "news": "news|headline|journalism",
        "fx_daily_reference_rate": r"\bfx\b|eur|ecb|frankfurter|exchange rate",
        "crypto_usd": "crypto|bitcoin|kraken|coinbase|bitstamp|btc",
        "equity_daily_bars": "equit|stock|bars|alpaca|alpha vantage|twelve data|yahoo|yfinance|google finance|serpapi",
        "current_weather": "weather|temperature|meteo",
        "paper_metadata": "paper|doi|research|crossref|openalex",
    }
    group = next((g for text in [question.prompt, *reversed(question.context.splitlines())]
                  for g, pattern in aliases.items() if re.search(pattern, text, re.I)), None)
    if not group:
        if steps:
            return reply(steps, "Groq", " Planning stopped before a draft was ready.")
        return dict(source="Rules", tool="list_workloads", answer="Try Hacker News stories, news headlines, English definitions, EUR/USD, crypto, equity bars, weather or research titles.")
    if requested:
        group = "equity_daily_bars"
    ids = groups[group]
    ready = [pid for pid in ids if by_id[pid]["credential"] != "missing"]
    selected = list(dict.fromkeys(requested + ready + ids))[:2]
    prompt = question.prompt + " " + question.context
    match = re.search(r"(\d{2,3})\s*%", prompt)
    target = int(match[1]) if match and 50 <= int(match[1]) <= 100 else 90
    monthly = re.search(r"\b([\d,]+)\s+(?:monthly|inputs per month)", prompt, re.I)
    volume = int(monthly[1].replace(",", "") or 0) if monthly else 10000
    volume = volume if 0 < volume <= 10**9 else 10000
    objective = "quality" if "quality first" in prompt.lower() else "cost"
    return reply([("inspect_sources", tools["inspect_sources"].title, inspect(group)),
                  ("draft_benchmark", tools["draft_benchmark"].title, draft(group, selected, volume, target, objective))], "Rules")


def analysis(question, run, spec, rows, agent):
    benchmark = run["benchmark"]
    metrics = benchmark["providers"]
    names = {p["id"]: p["name"] for p in spec["providers"]}
    goal = spec["goal"]
    suffix = (" Simulated training evidence." if benchmark["provenance"] == "sample" else " Training evidence only.") + " See Benchmark for uncertainty."

    def compare(metric):
        field = {"latency": "p95Ms", "cost": "costPerUsable", "quality": "usable"}[metric]
        def value(m):
            return m[field]["count"] if metric == "quality" else m[field]
        ranked = sorted((m for m in metrics if value(m) is not None), key=value, reverse=metric == "quality")
        def show(m):
            amount = {"latency": f"{value(m)} ms p95", "quality": f"{value(m)}/{m['usable']['of']} usable",
                      "cost": f"USD {value(m):.6f} per usable result"}[metric]
            return f"{names[m['providerId']]} · {amount}"
        return Result({m["providerId"]: m[field] for m in ranked},
                      " / ".join(map(show, ranked)) or "No comparable measurements for that metric.")

    @lru_cache(maxsize=1)
    def replay(evidence="training"):
        result = runner.analyze("optimize", spec, rows)
        detail = (" ".join(s["reason"] for s in result["segments"]) if result["status"] == "route_found" else
                  "No supported recommendation. Check sample sizes and constraints in Route.")
        return Result({"status": result["status"]}, detail)

    routes = {}
    def price_routes(evidence="training"):
        if not benchmark["inputs"]:
            raise InvalidSelection()
        providers = [dict(id=m["providerId"], name=names[m["providerId"]], passed=m["coverage"]["count"],
                          usable=m["usable"]["count"], calls=m["calls"], spendMicros=round(m["spend"] * 1e6)) for m in metrics]
        pairs = [dict(first=p["first"], then=p["then"], usable=p["usable"]["count"],
                      calls=p.get("calls"), spendMicros=p.get("spendMicros")) for p in benchmark["recovery"]]
        monthly = min(spec["monthlyInputs"], 10_000_000)
        for first, second in chain(((p["id"], None) for p in providers), ((p["first"], p["then"]) for p in pairs)):
            if first not in goal["allowed"] or (second and (goal["maxCalls"] < 2 or second not in goal["allowed"])):
                continue
            candidate = BenchmarkDraft(kind="benchmark", runId=run["id"], providers=providers, recovery=pairs,
                                       sampleSize=benchmark["inputs"], inputs=monthly, primary=first, fallback=second)
            quote = simulate(candidate, {})
            routes[first + ("+" + second if second else "")] = dict(primary=first, fallback=second, calls=quote["calls"],
                monthlyUSD=quote["totalMicros"] / 1e6, usable=quote["usable"], inputs=monthly)
        if not routes:
            raise InvalidSelection()
        return Result({"routes": routes}, f"Priced {len(routes)} routes for {monthly:,} inputs per month using matched training results.")

    def propose(route):
        if route not in routes:
            raise InvalidSelection()
        choice = routes[route]
        title = names[choice["primary"]] + (" → " + names[choice["fallback"]] if choice["fallback"] else " alone")
        return Result({}, f"{title} projects to {choice['calls']:,} monthly calls, USD {choice['monthlyUSD']:,.2f} and "
                      f"{choice['usable']:.1%} usable. This is a planning estimate. Check segment constraints in Route.",
                      {"workflow": choice})

    tools = {
        "compare_providers": Tool("Compared providers", "Rank training results for one metric.", Compare, compare),
        "replay_routes": Tool("Replayed constraints", "Run the offline optimizer against the original constraints and inspect feasibility.", Training, replay),
        "price_routes": Tool("Simulated monthly costs", "Compute all supported single and fallback prices. Returns route IDs.", Training, price_routes),
        "propose_workflow": Tool("Prepared a workflow", "Finish with one route ID returned by price_routes for review.", Choose, propose, True, ("price_routes",)),
        "finish": Tool("Done", "Finish once requested metrics have been compared.", Arguments, lambda: Result({}, ""), True, ("compare_providers", "replay_routes")),
    }
    context = dict(providers=list(names), sample=benchmark["inputs"], objective=goal["objective"], minUsable=goal["minUsable"])
    steps = agent(context, "For metrics use compare_providers once per requested metric, then finish. "
                  "For route advice use replay_routes, then price_routes, then propose_workflow with a returned route ID. "
                  "Prefer routes meeting minUsable. If infeasible, finish after replay.", tools)
    if any(r.text for _, _, r in steps):
        return reply(steps, "Groq", suffix)

    prompt = question.prompt.lower()
    if re.search("workflow|monthly|price routes", prompt) and benchmark["inputs"]:
        priced = price_routes()
        route = min(routes, key=lambda r: (routes[r]["usable"] < goal["minUsable"], routes[r]["monthlyUSD"], -routes[r]["usable"]))
        return reply([("price_routes", tools["price_routes"].title, priced),
                      ("propose_workflow", tools["propose_workflow"].title, propose(route))], "Rules", suffix)
    if re.search("route|fallback|optim", prompt):
        return reply([("replay_routes", tools["replay_routes"].title, replay())], "Rules", suffix)
    metric = "latency" if re.search("fast|latency|speed", prompt) else "cost" if re.search("cost|cheap", prompt) else "quality"
    return reply([("compare_providers", tools["compare_providers"].title, compare(metric))], "Rules", suffix)


def respond(question, user, catalog, key, model, claim):
    def agent(context, instructions, tools):
        prompt = f"Previous questions: {question.context}\nCurrent request: {question.prompt}"
        return run_agent(prompt, context, instructions, tools, key, model, claim)

    with transaction() as db:
        if question.runId:
            run = db.get(user, "runs", question.runId)
            require(run["status"] == "done", "Finish the benchmark before asking for analysis.")
            spec = db.get(user, "evaluations", run["evaluationId"])["spec"]
            rows = runner.evidence(db, user, run)
        else:
            providers = adapters.providers(db, user, catalog)
    if question.runId:
        return analysis(question, run, spec, rows, agent)
    return setup(question, providers, agent)
