"""Plan tests, read results and rewire workflows. Nothing here can call a provider or spend money."""
from functools import lru_cache
import re
from typing import Literal

from fastapi import HTTPException
from pydantic import Field

from . import adapters, graphs, planner, runner, tiers
from .agent import Arguments, Final, InvalidSelection, Result, Tool, honest, run_agent
from .spec import Model
from .store import transaction, require


class Question(Model):
    prompt: str = Field(min_length=1, max_length=500)
    context: str = Field(default="", max_length=500)
    runId: str | None = None
    workflow: graphs.Workflow | None = None


class Inspect(Arguments):
    workload: str


class Estimate(Inspect):
    providers: list[str] = Field(min_length=2, max_length=25)
    monthlyInputs: int = Field(default=10000, ge=1, le=10**9)


class Draft(Estimate, Final):
    qualityPercent: int = Field(default=90, ge=50, le=100)
    objective: Literal["cost", "quality"] = "cost"


class Done(Final):
    pass


class Compare(Arguments):
    metric: Literal["latency", "quality", "cost"]


class Choose(Final):
    route: str


class Pick(Final):
    id: str


class Build(Final):
    name: str = Field(max_length=80, description="Two to five words on what it is for.")
    per: Literal["run", "day", "week", "month"] = "month"
    components: list[str] = Field(min_length=3, max_length=80, description='One line each, like "cache: cache 30%".')
    connections: list[str] = Field(min_length=2, max_length=160, description='One line each, like "cache.miss > ecb".')


class Training(Arguments):
    evidence: Literal["training"] = "training"


def listed(names):
    names = list(names)
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1] if names else ""


def usd(amount):
    """Cents, and only as much more as a small amount needs."""
    text = f"{amount:,.2f}"
    return "$" + (text if amount >= 0.1 or abs(float(text) - amount) < 1e-9 else f"{amount:,.{4 if amount >= 0.0001 else 6}f}".rstrip("0"))


def reply(steps, source, suffix="", asked=""):
    visible = [(name, title, result) for name, title, result in steps if result.text]
    name, _, result = visible[-1]
    said = " ".join(steps[-1][2].message.split())
    # The model's own words are used only when every number in them is one it was given.
    written = bool(source == "Groq" and len(said) > 20 and honest(said, [asked, *(r.text for _, _, r in steps), *(r.data for _, _, r in steps)]))
    return dict(source=source, tool=name, answer=said if written else result.text + suffix, written=written,
                steps=[dict(tool=k, title=t, detail=r.text) for k, t, r in visible], **(result.action or {}))


# ---------------------------------------------------------------- Building a workflow

GUIDE = (
    "A workflow is written as lines. A component is `id: type setting`. A connection is `id.port > id`. Items still need an answer, and answers are answers. The types:\n"
    "input 1000: how many items go in. .items gives items.\n"
    "source SERVICE: asks one service. Takes items, .data gives answers.\n"
    "check RULE: takes answers. .pass gives good answers, .fail gives the items to ask again elsewhere.\n"
    "cache 30%: remembers. Takes items. .hit gives answers, .miss gives items.\n"
    "vote 90%: compares two or more sources that were each asked the same items. Takes answers. .pass gives answers, .fail gives items.\n"
    "review 98%: a person. Takes items, .data gives answers.\n"
    "filter 70% FIELD equal VALUE: takes items, .items gives the ones that match.\n"
    "limit 500: takes items. .items gives those within it, .over the rest.\n"
    "split 50%: takes items. .a and .b each get a share. Only for trying services side by side, never for a backup.\n"
    "merge: joins different facts from several sources. Takes answers, .data gives answers.\n"
    "output: takes answers.\n"
    "Items only go to what takes items, and answers only to what takes answers. Every .data, .pass and .hit must lead to an output. "
    "A source never feeds a source or a review. Put a check between them and use its .fail. "
    'Example with a cache and a backup, for services A and B: components ["in: input 1000", "cache: cache 30%", "a: source A", "ok: check", "b: source B", "out: output"], '
    'connections ["in.items > cache", "cache.hit > out", "cache.miss > a", "a.data > ok", "ok.pass > out", "ok.fail > b", "b.data > out"].\n'
    "Pick services of one kind by id, ready ones first. Use only the components the request calls for. If you are told something is wrong, fix it and send the whole workflow again. ")
WISH = r"\b(build|make|create|design|draft|set up|sketch|put together)\b.{0,60}\b(workflow|pipeline|flow|graph)\b|\bworkflow (for|that|to|with)\b"
ADD = r"\b(add|put|insert|include|use|remember|have)\b.{0,60}\b(cache|memory|repeat|vote|agree|cross.?check|person|human|review|limit)|\bremember\b"


def volume_in(text):
    monthly = re.search(r"\b(\d[\d,]*)\s+(?:monthly|(?:\w+ ){1,3}(?:a|per|each|every) month)", text, re.I)
    daily = re.search(r"\b(\d[\d,]*)\s+(?:daily|(?:\w+ ){1,3}(?:a|per|each|every) day)", text, re.I)
    volume = int((monthly or daily)[1].replace(",", "") or 0) * (1 if monthly else 30) if monthly or daily else 0
    return volume if 0 < volume <= 10**7 else None


def wishes(text):
    most = re.search(r"(?:at most|no more than|limit (?:of|to)|up to)\s+(\d[\d,]*)", text, re.I)
    return dict(cache=bool(re.search("cache|remember|repeat|memory", text, re.I)), vote=bool(re.search(r"vote|agree|cross.?check|consensus|double.?check", text, re.I)),
                review=bool(re.search(r"\b(person|human|manual|review|someone)", text, re.I)), limit=int(most[1].replace(",", "")) if most else None)


def built(found, on=None):
    """What the engine made of a draft, as something to look at. Nothing is saved or called."""
    workflow, quote = found["workflow"], found["quote"]
    names = {c["id"]: c["name"] for c in workflow["components"]}
    sources = [c["name"] for c in workflow["components"] if c["type"] == "source"]
    extra = [label for kind, label in [("cache", "remembers repeated items"), ("vote", "compares answers"), ("filter", "leaves out what isn’t needed"), ("limit", "stops at a limit"), ("split", "splits the traffic"), ("review", "asks a person last")]
             if any(c["type"] == kind for c in workflow["components"])]
    text = (f"{workflow['name']} asks {listed(sources)}" + (f". It also {listed(extra)}" if extra else "") + f". It would take about {quote['calls']:,.0f} calls and {usd(quote['totalMicros'] / 1e6)} a {workflow['per']}"
            + (f", with {quote['usable']:.1%} usable" if quote["usable"] is not None else "") + ". Pass rates are estimates until each service is benchmarked.")
    figures = dict(calls=quote["calls"], totalMicros=quote["totalMicros"], usable=quote["usable"])
    if on:
        edit = dict(id="built", title="The agent’s version", reason=text, workflow=workflow, changes=found["changes"], deltaMicros=quote["totalMicros"] - found["was"]["totalMicros"], **figures)
        return Result(dict(calls=quote["calls"], usd=quote["totalMicros"] / 1e6, usable=quote["usable"]), text, {"edits": [edit]})
    return Result(dict(calls=quote["calls"], usd=quote["totalMicros"] / 1e6, usable=quote["usable"], sources=list(names)), text, {"build": dict(workflow=workflow, **figures)})


def builder(known, on=None):
    def build(name, per, components, connections):
        rough, problems = graphs.read(components, connections)
        found = graphs.assemble(dict(rough, name=name, per=per), known, on)
        problems += found["problems"]
        if problems:
            raise InvalidSelection("Fix this and call build_workflow again with the whole workflow. " + " ".join(problems[:6]))
        return built(found, on)
    return Tool("Built the workflow", "Finish with a complete workflow for the user to review. Send the whole of it every time.", Build, build, True)


def menu(known, text):
    """The services a model may use. Ids speak for themselves, and a small request leaves room for the answer."""
    ready, locked, more = {}, {}, {}
    wanted = {g for g, pattern in ALIASES.items() if re.search(pattern, text, re.I)}
    for s in known:
        if s["live"]:
            ready.setdefault(s["workload"], []).append(s["id"])
        elif s["workload"] in planner.PLAIN and s["workload"] in (wanted or planner.PLAIN):
            locked.setdefault(s["workload"], []).append(s["id"])
        elif any(word in text.lower() for word in {s["id"], s["name"].lower(), s["workload"].replace("_", " ")}):
            more.setdefault(s["workload"], []).append(s["id"])
    return {"ready": ready, "needsKey": locked, "estimateOnly": more}


# ---------------------------------------------------------------- Planning a test

ALIASES = {
    "tech_news": r"hacker\s?news|algolia|\bhn\b|tech news",
    "english_definitions": r"dictionar|definition|word meaning|what words mean|vocabulary|word game",
    "news": "news|headline|journalism|press coverage",
    "fx_daily_reference_rate": r"\bfx\b|\beur|\becb\b|frankfurter|exchange rate|currenc(y|ies) (rate|conver)|euro|invoice|dollars? to",
    "crypto_usd": "crypto|bitcoin|kraken|coinbase|bitstamp|btc|ethereum",
    "equity_daily_bars": "equit|stock|share price|\\bbars\\b|alpaca|alpha vantage|twelve data|yahoo|yfinance|google finance|serpapi",
    "current_weather": r"weather|temperature|meteo|how (warm|cold|hot)|forecast",
    "paper_metadata": r"\bpapers?\b|\bdoi\b|research|crossref|openalex|citation|journal article",
}
STATUS = r"\b(status|what('s| is) next|what should i do|waiting on|progress|where (am|are) (i|we)|catch me up|my (plans|tests|evaluations|benchmarks))\b"
NEXT = {
    "ready": ("is ready to run. It needs your approval.", "setup", "Review and approve"),
    "running": ("is running.", "benchmark", "Watch it"),
    "route_found": ("has a route to freeze.", "route", "See the route"),
    "untested": ("has a frozen route that hasn’t been tested on unseen inputs.", "evidence", "Test it"),
    "holds": ("is done, and its route held up.", "evidence", "Open the evidence"),
    "missed": ("missed its target on unseen inputs.", "evidence", "See why"),
    "no_route": ("has no route that meets its goal.", "route", "Adjust the goal"),
    "not_enough_data": ("needs more inputs before anything can be recommended.", "benchmark", "See what there is"),
    "stopped": ("stopped before it finished.", "setup", "Run it again"),
    "failed": ("failed.", "benchmark", "See what happened"),
}
URGENT = ["ready", "untested", "route_found", "no_route", "failed", "stopped", "not_enough_data", "missed", "running", "holds"]


def setup(question, providers, used, speed, evaluations, known, agent, plan_limits):
    groups = {g: [p["id"] for p in providers if p["workload"] == g] for g in adapters.GROUPS}
    by_id = {p["id"]: p for p in providers}
    requested = [pid for pid, pattern in [("yahoo-finance", "yfinance|yahoo"), ("google-finance", "google finance|serpapi")]
                 if re.search(pattern, question.prompt, re.I)]
    if any(pid not in by_id for pid in requested):
        return dict(source="Rules", tool="list_workloads", answer="Run npm run dev to turn on the Yahoo and Google Finance development services.")

    def inspect(workload):
        if workload not in groups:
            raise InvalidSelection()
        choices = [by_id[pid] for pid in groups[workload]]
        summary = [dict(id=p["id"], needsKey=p["credential"] == "missing", usdPerCall=p["pricePerCall"],
                        fields=list(p["mapping"])) for p in choices]
        ready, locked = ([p["name"] for p in choices if (p["credential"] == "missing") == missing] for missing in (False, True))
        return Result({"sources": summary}, " ".join(filter(None, [
            ready and listed(ready) + (" is" if len(ready) == 1 else " are") + " ready to use.",
            locked and listed(locked) + (" needs" if len(locked) == 1 else " need") + " a key first."])))

    def build(workload, providers, monthlyInputs, qualityPercent=90, objective="cost"):
        if len(providers) > plan_limits["providers"] or len(set(providers)) != len(providers) or not set(providers).issubset(groups.get(workload, [])):
            raise InvalidSelection()
        return planner.plan(planner.Request(workload=workload, providers=providers, monthlyInputs=monthlyInputs, qualityPercent=qualityPercent,
                                            objective=objective, need=question.prompt[:300]), by_id.values(), used, speed)

    def estimate(workload, providers, monthlyInputs):
        plan = build(workload, providers, monthlyInputs)
        missing = [p["id"] for p in plan["providers"] if p["needsKey"]]
        note = " Add a key for " + listed(by_id[pid]["name"] for pid in missing) + " first." if missing else ""
        return Result(dict(sampleCalls=plan["calls"], sampleUSD=plan["usd"], monthlyUSD=plan["monthlyUsd"], needsKey=missing),
                      f"A test of {plan['inputs']} {plan['unit']} takes {plan['calls']} calls and costs {usd(plan['usd'])}. "
                      f"Calling every one of them for {monthlyInputs:,} inputs a month would cost {usd(plan['monthlyUsd'])} at your prices." + note)

    def draft(workload, providers, monthlyInputs, qualityPercent, objective):
        if not set(requested).issubset(providers):
            raise InvalidSelection()
        plan = build(workload, providers, monthlyInputs, qualityPercent, objective)
        action = dict(workload=workload, providers=providers, target=qualityPercent, objective=objective, monthlyInputs=monthlyInputs)
        small = "" if plan["enough"] else " That is too few to recommend a route, but it shows how they answer."
        missing = [p["name"] for p in plan["providers"] if p["needsKey"]]
        return Result({}, f"Compare {listed(p['name'] for p in plan['providers'])} on {plan['inputs']} {plan['unit']}, and find the "
                      f"{'cheapest order' if objective == 'cost' else 'order with the most usable answers'} where at least {qualityPercent}% are usable. "
                      f"It takes {plan['calls']} calls and {usd(plan['usd'])}.{small}"
                      + (f" {listed(missing)} {'needs' if len(missing) == 1 else 'need'} a key first." if missing else "") + f" {plan['warning']}",
                      {"draft": action, "plan": plan})

    def review():
        if not evaluations:
            return Result({"evaluations": [], "next": "Describe the data they need, and you plan the first test."}, "Nothing is here yet. Tell me what data you need, and I’ll plan the first test.")
        order = sorted(evaluations, key=lambda e: URGENT.index(e["result"]))
        text = " ".join(f"{e['name']} {NEXT[e['result']][0]}" for e in order[:4])
        more = f" There {'is' if len(order) == 5 else 'are'} {len(order) - 4} more." if len(order) > 4 else ""
        return Result({"evaluations": [dict(data=PLAIN_NAMES[list(planner.PLAIN).index(e["workload"])] if e.get("workload") in planner.PLAIN else "their own API", inputs=e["inputs"], state=NEXT[e["result"]][0]) for e in order[:8]]}, text + more,
                      {"links": [dict(label=f"{NEXT[e['result']][2]}: {e['name']}", href=f"/app/evaluations/{e['id']}/{NEXT[e['result']][1]}") for e in order[:3]]})

    building = bool(re.search(WISH, question.prompt, re.I))
    tools = {
        "build_workflow": builder(known),
        "inspect_sources": Tool("Checked who can answer", "Check credential readiness, rates and fields for a workload.", Inspect, inspect),
        "estimate_benchmark": Tool("Worked out the cost", "Price a sample and monthly volume for compatible sources within the plan.", Estimate, estimate),
        "draft_benchmark": Tool("Planned the test", "Finish with a proposal for the user to review. Include requested providers.", Draft, draft, True),
        "review_workspace": Tool("Looked at your work so far", "Read existing evaluations and what each one is waiting for. Only for status or what-next questions. Then call answer.", Arguments, review),
        "answer": Tool("Answered", "Finish by telling the user where things stand and the one thing to do next.", Done, lambda: Result({}, ""), True, ("review_workspace",)),
    }
    if building:
        steps = yield from agent(dict(services=menu(known, question.prompt)), GUIDE + "Finish with build_workflow.", {"build_workflow": tools["build_workflow"]}, most=5, room=1500 if plan_limits["providers"] <= 3 else 4000)
        if steps:
            return reply(steps, "Groq", asked=question.prompt)
        group = next((g for g, pattern in ALIASES.items() if re.search(pattern, question.prompt, re.I)), None) or next((g for text in reversed(question.context.splitlines()) for g, pattern in ALIASES.items() if re.search(pattern, text, re.I)), None)
        if not group:
            return dict(source="Rules", tool="list_workloads", answer="Tell me what kind of data the workflow is for. I can use " + listed(PLAIN_NAMES) + ".")
        wish = wishes(question.prompt)
        named = [pid for pid in groups[group] if any(re.search(r"\b" + re.escape(label) + r"\b", question.prompt, re.I)
                                                        for label in (pid, by_id[pid]["name"]))]
        wanted = list(dict.fromkeys(requested + named))
        if re.search(r"\ball (?:available |ready )?(?:services|providers|sources|apis)\b", question.prompt, re.I):
            wanted += [pid for pid in groups[group] if pid not in wanted and by_id[pid]["credential"] != "missing"]
        if len(wanted) > plan_limits["providers"]:
            return dict(source="Rules", tool="plan_limit", answer=f"{plan_limits['name']} allows {plan_limits['providers']} services per route. Change plans or choose fewer services.")
        ids = planner.choose(by_id.values(), group, wanted)
        if wish["vote"] and len(ids) == 2:
            ids += [pid for pid in groups[group] if pid not in ids and by_id[pid]["credential"] != "missing"][:1]
        return reply([("build_workflow", tools["build_workflow"].title, built(graphs.compose(dict(services=ids, items=volume_in(question.prompt) or 10_000, **{k: v for k, v in wish.items() if v}), known)))], "Rules")
    steps = yield from agent(groups, "For a question about existing work or what to do next, call review_workspace, then answer. For a workflow or pipeline, call build_workflow. Otherwise first inspect_sources for the relevant workload. Next estimate_benchmark, then draft_benchmark. "
                             "Users may be non-technical, so infer the workload from what they are trying to do. "
                             "Prefer ready providers except when the user specifies providers. Preserve requested volume, objective and quality. "
                             "Use monthlyInputs 10000 and qualityPercent 90 by default.", tools)
    if steps and steps[-1][0] in ("draft_benchmark", "answer", "build_workflow"):
        return reply(steps, "Groq", asked=question.prompt)
    if re.search(STATUS, question.prompt, re.I):
        return reply([("review_workspace", tools["review_workspace"].title, review())], "Rules")

    group = next((g for text in [question.prompt, *reversed(question.context.splitlines())]
                  for g, pattern in ALIASES.items() if re.search(pattern, text, re.I)), None)
    if not group:
        if steps:
            return reply(steps, "Groq", " That is as far as I got, so nothing is planned yet.")
        return dict(source="Rules", tool="list_workloads", answer="I can’t test that yet. I can plan tests for " + listed(PLAIN_NAMES) + ".")
    if requested:
        group = "equity_daily_bars"
    named = [pid for pid in groups[group] if re.search(r"\b" + re.escape(by_id[pid]["name"].split()[0]) + r"\b", question.prompt, re.I)]
    selected = planner.choose(by_id.values(), group, list(dict.fromkeys(requested + (named if len(named) > 1 else [])))[:plan_limits["providers"]])
    text = question.prompt + " " + question.context
    percent = re.search(r"(\d{2,3})\s*%", text)
    target = int(percent[1]) if percent and 50 <= int(percent[1]) <= 100 else 90
    volume = volume_in(text) or 10000
    objective = "quality" if re.search(r"quality first|most (accurate|reliable|usable)|best quality", text, re.I) else "cost"
    return reply([("inspect_sources", tools["inspect_sources"].title, inspect(group)),
                  ("draft_benchmark", tools["draft_benchmark"].title, draft(group, selected, volume, target, objective))], "Rules")


PLAIN_NAMES = [title[0].lower() + title[1:] if not title.startswith(("Euro", "Hacker")) else title for title, _, _ in planner.PLAIN.values()]


# ---------------------------------------------------------------- Reading a result

def analysis(question, run, spec, rows, agent):
    benchmark = run["benchmark"]
    metrics = benchmark["providers"]
    names = {p["id"]: p["name"] for p in spec["providers"]}
    goal = spec["goal"]
    suffix = " Simulated numbers, for practice." if benchmark["provenance"] == "sample" else " Measured on the inputs used to choose a route."

    def compare(metric):
        field = {"latency": "p95Ms", "cost": "costPerUsable", "quality": "usable"}[metric]
        def value(m):
            return m[field]["count"] if metric == "quality" else m[field]
        ranked = sorted((m for m in metrics if value(m) is not None), key=value, reverse=metric == "quality")
        def show(m):
            return names[m["providerId"]] + {"latency": f" answers 95% of calls within {value(m)} ms", "quality": f" gave {value(m)}/{m['usable']['of']} usable answers",
                                             "cost": f" costs ${value(m) or 0:.6f} for each usable answer"}[metric]
        return Result({m["providerId"]: m[field] for m in ranked},
                      ". ".join(map(show, ranked)) + "." if ranked else "There is nothing to compare for that yet.")

    @lru_cache(maxsize=1)
    def replay(evidence="training"):
        result = runner.analyze("optimize", spec, rows)
        detail = (" ".join(s["reason"] for s in result["segments"]) if result["status"] == "route_found" else
                  "Nothing can be recommended for this goal yet. Check the sample size and the limits in Route.")
        return Result({"status": result["status"]}, detail)

    routes = {}
    def price_routes(evidence="training"):
        if not benchmark["inputs"]:
            raise InvalidSelection()
        found = runner.node(dict(action="routes", allowed=goal["allowed"], maxCalls=goal["maxCalls"], evidence=dict(
            runId=run["id"], inputs=min(spec["monthlyInputs"], 10_000_000), sample=benchmark["inputs"], provenance=benchmark["provenance"],
            providers=[dict(id=m["providerId"], name=names[m["providerId"]], passed=m["coverage"]["count"], usable=m["usable"]["count"],
                            calls=m["calls"], spendMicros=round(m["spend"] * 1e6)) for m in metrics],
            recovery=[{k: v for k, v in dict(first=p["first"], then=p["then"], usable=p["usable"]["count"], calls=p.get("calls"),
                                             spendMicros=p.get("spendMicros")).items() if v is not None} for p in benchmark["recovery"]])))
        routes.update({r.pop("id"): r for r in found})
        if not routes:
            raise InvalidSelection()
        return Result({"routes": routes}, f"Priced {len(routes)} ways to handle {spec['monthlyInputs']:,} inputs a month from the matched results.")

    def propose(route):
        if route not in routes:
            raise InvalidSelection()
        choice = routes[route]
        order = names[choice["primary"]] + (f" first, then {names[choice['fallback']]} when it fails," if choice["fallback"] else " alone")
        return Result({}, f"{order} would take about {choice['calls']:,.0f} calls and {usd(choice['monthlyUSD'])} a month, with "
                      f"{choice['usable']:.1%} usable. This is an estimate. Check each segment in Route.",
                      {"workflow": choice})

    tools = {
        "compare_providers": Tool("Compared the services", "Rank training results for one metric.", Compare, compare),
        "replay_routes": Tool("Checked the goal", "Run the offline optimizer against the original constraints and inspect feasibility.", Training, replay),
        "price_routes": Tool("Priced a month", "Compute all supported single and fallback prices. Returns route IDs.", Training, price_routes),
        "propose_workflow": Tool("Chose a workflow", "Finish with one route ID returned by price_routes for review.", Choose, propose, True, ("price_routes",)),
        "finish": Tool("Done", "Finish once requested metrics have been compared.", Done, lambda: Result({}, ""), True, ("compare_providers", "replay_routes")),
    }
    context = dict(providers=list(names), sample=benchmark["inputs"], objective=goal["objective"], minUsable=goal["minUsable"])
    steps = yield from agent(context, "For metrics use compare_providers once per requested metric, then finish. "
                             "For route advice use replay_routes, then price_routes, then propose_workflow with a returned route ID. "
                             "Prefer routes meeting minUsable. If infeasible, finish after replay.", tools)
    if any(r.text for _, _, r in steps):
        return reply(steps, "Groq", suffix, question.prompt)

    prompt = question.prompt.lower()
    if re.search("workflow|monthly|month|price routes", prompt) and benchmark["inputs"]:
        priced = price_routes()
        route = min(routes, key=lambda r: (routes[r]["usable"] < goal["minUsable"], routes[r]["monthlyUSD"], -routes[r]["usable"]))
        return reply([("price_routes", tools["price_routes"].title, priced),
                      ("propose_workflow", tools["propose_workflow"].title, propose(route))], "Rules", suffix)
    if re.search("route|fallback|backup|optim|recommend", prompt):
        return reply([("replay_routes", tools["replay_routes"].title, replay())], "Rules", suffix)
    metric = "latency" if re.search("fast|slow|latency|speed|quick", prompt) else "cost" if re.search("cost|cheap|price|expens", prompt) else "quality"
    return reply([("compare_providers", tools["compare_providers"].title, compare(metric))], "Rules", suffix)


# ---------------------------------------------------------------- Rewiring a workflow

def editing(question, known, agent, plan_limits):
    found = graphs.improve(question.workflow, question.prompt)
    quote, options = found["quote"], {p["id"]: p for p in found["proposals"]}
    per = question.workflow.per

    def summary(q):
        return f"{q['calls']:,.0f} calls and {usd(q['totalMicros'] / 1e6)} a {per}" + (f", with {q['usable']:.1%} usable" if q["usable"] is not None else "")

    def price():
        problems = [i["text"] for i in quote["issues"]]
        return Result(dict(calls=quote["calls"], usd=quote["totalMicros"] / 1e6, usable=quote["usable"], problems=len(problems)),
                      f"Now it takes {summary(quote)}." + (" " + " ".join(problems[:2]) if problems else ""))

    def compare():
        if not options:
            return Result({"options": []}, "These components can’t be wired in a better way. Add another source or a transform to open up more.")
        return Result({"options": [dict(id=k, calls=p["calls"], usd=p["totalMicros"] / 1e6, usable=p["usable"]) for k, p in list(options.items())[:10]]},
                      f"Priced {len(options)} other way{'s' if len(options) != 1 else ''} to wire it.")

    def choose(id):
        if id not in options:
            raise InvalidSelection()
        best = options[id]
        rest = [p for k, p in options.items() if k != id][:2]
        saved = quote["totalMicros"] - best["totalMicros"]
        change = f"saves {usd(saved / 1e6)}" if saved > 0 else f"costs {usd(-saved / 1e6)} more" if saved < 0 else "costs the same"
        return Result({}, f"{best['title']}. {best['reason']} It would take {summary(best)}, which {change}.", {"edits": [best, *rest]})

    tools = {
        "price_workflow": Tool("Priced it as it is", "Read the current cost, call count, usable share and problems.", Arguments, price),
        "compare_wirings": Tool("Tried other wirings", "Price every supported rewiring. Returns option IDs. IDs start with what they do: share or derive reuses one request, "
                                "separate or fetch splits it, backup adds a fallback, alone removes one, swap changes the order, replace uses another source.", Arguments, compare),
        "choose_wiring": Tool("Chose a change", "Finish with one option ID returned by compare_wirings that best fits the request.", Pick, choose, True, ("compare_wirings",)),
        "build_workflow": builder(known, question.workflow),
        "finish": Tool("Done", "Finish when no option fits, or the user only asked about the current price.", Done, lambda: Result({}, ""), True, ("price_workflow", "compare_wirings")),
    }
    now = question.workflow.plain()
    # Names and rules a person typed stay here. The model works with ids.
    graph = dict(per=per, **graphs.lines(now))
    steps = yield from agent(dict(workflow=graph, services=menu(known, question.prompt)), "To rewire what is there, use price_workflow, then compare_wirings, then choose_wiring. "
                             "To add, remove or swap components, call build_workflow. Repeat every line of the current workflow that the request doesn’t change, word for word, so a backup stays a backup. " + GUIDE, tools, most=6, room=1500 if plan_limits["providers"] <= 3 else 4000)
    if any(r.text for _, _, r in steps):
        return reply(steps, "Groq", asked=question.prompt)
    if re.search(ADD, question.prompt, re.I):
        kinds, parts = {c["type"] for c in now["components"]}, {c["id"]: c for c in now["components"]}
        ids = [c["provider"] for c in now["components"] if c["type"] == "source" and quote["parts"].get(c["id"], {}).get("on") and any(s["id"] == c["provider"] for s in known)]
        wish = wishes(question.prompt)
        if ids and not (kinds & {"split", "filter", "merge", "transform"}):
            wish = dict(cache=wish["cache"] or "cache" in kinds, vote=(wish["vote"] or "vote" in kinds) and len(ids) > 1, review=wish["review"] or "review" in kinds, limit=wish["limit"])
            draft = graphs.compose(dict(services=ids[:plan_limits["providers"]], per=per, items=sum(c.get("items", 0) for c in parts.values() if c["type"] == "input") or 1000, **{k: v for k, v in wish.items() if v}), known)
            draft["workflow"]["name"] = now["name"]
            draft["workflow"]["evidence"] = now["evidence"]
            return reply([("price_workflow", tools["price_workflow"].title, price()), ("build_workflow", tools["build_workflow"].title, built(draft | dict(changes=graphs.node(dict(action="changes", workflow=now, rough=draft["workflow"])), was=quote), question.workflow))], "Rules")
    local = [("price_workflow", tools["price_workflow"].title, price())]
    if re.search(r"^\s*(what|how much|how many|why|is |does )", question.prompt, re.I) and not re.search("improve|change|cheaper|better|should", question.prompt, re.I):
        return reply(local, "Rules")
    local.append(("compare_wirings", tools["compare_wirings"].title, compare()))
    if options:
        local.append(("choose_wiring", tools["choose_wiring"].title, choose(next(iter(options)))))
    return reply(local, "Rules")


# ---------------------------------------------------------------- One turn

def converse(question, user, catalog, key, model, claim, why=lambda: None):
    """Yields `step` events as work finishes, then one `reply`."""
    with transaction() as db:
        plan_limits = tiers.limits(db, user)

    def agent(context, instructions, tools, **room):
        instructions += (f" Use up to {plan_limits['providers']} services and {plan_limits['components']} components."
                         f" Unavailable component types: {plan_limits['restricted']}.")
        prompt = f"Previous questions: {question.context}\nCurrent request: {question.prompt}"
        return (yield from run_agent(prompt, context, instructions, tools, key, model, claim, **room))

    if question.workflow:
        with transaction() as db:
            known = graphs.services(adapters.providers(db, user, catalog), catalog)
        answer = yield from editing(question, known, agent, plan_limits)
    elif question.runId:
        with transaction() as db:
            run = db.get(user, "runs", question.runId)
            require(run["status"] == "done", "Finish the benchmark before asking about it.")
            spec = db.get(user, "evaluations", run["evaluationId"])["spec"]
            rows = runner.evidence(db, user, run)
        answer = yield from analysis(question, run, spec, rows, agent)
    else:
        with transaction() as db:
            providers, used, speed = planner.context(db, user, catalog)
            evaluations = db.all(user, "summaries")
        answer = yield from setup(question, providers, used, speed, evaluations, graphs.services(providers, catalog), agent, plan_limits)
    proposed = [*answer.get("edits", []), *([answer["build"]] if answer.get("build") else [])]
    for option in proposed:
        problem = tiers.workflow_problem(plan_limits, option["workflow"])
        if problem:
            answer = dict(source=answer["source"], tool="plan_limit", answer=problem + " Change the plan in the sidebar or ask for a smaller workflow.")
            break
    if answer["source"] == "Rules":
        answer["why"] = why()
    yield dict(type="reply", reply=answer)


def respond(*args):
    *_, last = converse(*args)
    return last["reply"]


def stream(*args):
    """The same turn, one JSON document per line, so each step can be shown as it finishes."""
    import json
    import logging
    try:
        for event in converse(*args):
            yield json.dumps(event, allow_nan=False) + "\n"
    except HTTPException as problem:
        yield json.dumps(dict(type="error", message=problem.detail)) + "\n"
    except Exception as problem:
        logging.getLogger(__name__).error("Agent turn failed (%s)", type(problem).__name__)
        yield json.dumps(dict(type="error", message="The agent couldn’t finish. Try again.")) + "\n"
