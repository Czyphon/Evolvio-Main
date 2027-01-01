"""Plan tests, read results and rewire workflows. Nothing here can call a provider or spend money."""
from functools import lru_cache
import re
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import Field

from . import adapters, conversation, discovery, equity_tool, finance, market, graph_tools, graphs, lookups, planner, runner, tiers
from .agent import Arguments, Final, InvalidSelection, Result, Tool, honest, redact, run_agent, usd
from .agent_prompt import GROUPS as TOOL_GROUPS
from .spec import Model
from .store import transaction, require


class SourceGraph(Model):
    workload: str = Field(min_length=1, max_length=80)
    providers: list[Annotated[str, Field(max_length=100)]] = Field(max_length=25)
    inputs: int = Field(default=0, ge=0, le=10**7)


class Selection(Final):
    providers: list[str] = Field(max_length=25, description="Complete final selection of ready provider IDs for the current benchmark.")


class Question(Model):
    prompt: str = Field(min_length=1, max_length=500)
    context: str = Field(default="", max_length=500)
    thread: str | None = Field(default=None, min_length=1, max_length=120, pattern=r"^[a-zA-Z0-9_-]+$")
    runId: str | None = None
    workflow: graphs.Workflow | None = None
    progress: bool = False
    selected: str | None = Field(default=None, max_length=220)
    sourceGraph: SourceGraph | None = None
    recentApis: list[Annotated[str, Field(max_length=100)]] = Field(default_factory=list, max_length=12)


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



def reply(steps, source, suffix="", asked=""):
    visible = [(name, title, result) for name, title, result in steps if result.text]
    if not visible:
        visible = steps[-1:]
    name, _, result = visible[-1]
    said = " ".join(steps[-1][2].message.split())
    # The model's own words are used only when every number in them is one it was given.
    promises = re.search(r"\b(?:I|we)(?:['’]ll| will| am going to| are going to)\b|\b(?:fetching|working on it|please wait|stand by)\b", said, re.I)
    sensitive = re.search(r"\b(?:paste|share|provide|send|give me|enter)\b.{0,60}\b(?:keys?|secrets?|tokens?|passwords?|credentials?)\b", said, re.I)
    written = bool(source == "Groq" and not promises and not sensitive and name not in ("edit_graph", "select_sources", "prepare_lookup", "prepare_equity_pipeline") and len(said) > 4 and honest(said, [asked, finance.YAHOO_HISTORY, *(r.text for _, _, r in steps), *(r.data for _, _, r in steps)]))
    action = dict(result.action or {})
    for _, _, step in reversed(visible):
        if step.action and step.action.get("links"):
            action.setdefault("links", step.action["links"])
        if step.action and step.action.get("matches"):
            action.setdefault("matches", step.action["matches"])
            break
    return dict(source=source, tool=name, answer=said if written else (result.text or "I couldn’t verify that answer. Ask about a specific API or workflow.") + suffix, written=written,
                steps=[dict(tool=k, title=t, detail=r.text) for k, t, r in visible], **action)


# ---------------------------------------------------------------- Building a workflow

GUIDE = (
    "A workflow is written as lines. A component is `id: type setting`. A connection is `id.port > id`. Items still need an answer, and answers are answers. The types:\n"
    "input 1000: how many items go in. .items gives items.\n"
    "source SERVICE: asks one service. Takes items, .data gives answers.\n"
    "check RULE: takes answers. .pass gives good answers, .fail gives the items to ask again elsewhere.\n"
    "cache 30%: remembers. Takes items. .hit gives answers, .miss gives items.\n"
    "vote 90%: compares two or more sources that were each asked the same items. Takes answers. .pass gives answers, .fail gives items.\n"
    "transform: derive local fields. Takes answers, .data gives answers. This models processing, never executes code.\n"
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
ONGOING = r"\b(we|our)\b|\bfor an? .*\b(app|dashboard|report|site|website|product|tool|newsletter|game)\b"
ADD = r"\b(add|put|insert|include|use|remember|have)\b.{0,60}\b(cache|memory|repeat|vote|agree|cross.?check|person|human|review|limit)|\bremember\b"


def stalled(question, tool):
    """The Guided view plans a test for an ongoing need. The model sometimes asks for a date or a place first, looks up one made-up input, or draws a workflow nobody asked for."""
    prompt = question.prompt
    if question.thread != "guide" or lookups.single(prompt) or lookups.direct(prompt) or not any(re.search(p, prompt, re.I) for p in ALIASES.values()):
        return False
    if tool == "build_workflow":
        return not re.search(WISH + "|" + ADD + r"|\b(workflow|pipeline|graph|diagram|canvas)\b", prompt, re.I)
    return tool == "clarify" or tool == "prepare_lookup" and bool(re.search(ONGOING, prompt, re.I))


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


def builder(known, on=None, prompt="", plan=None):
    settings = graph_tools.explicit_settings(prompt)

    def build(name, per, components, connections):
        try:
            rough, problems = graphs.read(components, connections)
        except ValueError:
            raise InvalidSelection("Use valid component numbers and percentages.") from None
        if any(p["type"] == "source" and not p.get("service") for p in rough["components"]):
            raise InvalidSelection("Every source must reference a service ID.")
        graph_tools.pin_settings(rough, settings)
        found = graphs.assemble(dict(rough, name=name, per=settings.get("per", per)), known, on)
        problems += found["problems"]
        # One that breaks the plan's limits could be looked at but never saved.
        if not problems and plan and (over := tiers.workflow_problem(plan, found["workflow"])):
            problems = [over]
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


def inspect_tool(providers):
    groups = {g: [p["id"] for p in providers if p.get("workload") == g] for g in adapters.GROUPS}
    by_id = {p["id"]: p for p in providers}

    def inspect(workload):
        if workload not in groups:
            raise InvalidSelection()
        choices = [by_id[pid] for pid in groups[workload]]
        summary = [dict(id=p["id"], needsKey=p["credential"] == "missing", usdPerCall=p["pricePerCall"],
                        fields=list(p["mapping"]) if not p.get("own") else [],
                        **({"intervals": market.INTERVALS[p["id"]]} if p["id"] in market.INTERVALS else {})) for p in choices]
        ready, locked = ([p["name"] for p in choices if (p["credential"] == "missing") == missing] for missing in (False, True))
        return Result({"sources": summary, "inputOrder": adapters.GROUPS[workload][1]}, " ".join(filter(None, [
            ready and listed(ready) + (" is" if len(ready) == 1 else " are") + " ready to use.",
            locked and listed(locked) + (" needs" if len(locked) == 1 else " need") + " a key first."])))

    return Tool("Checked who can answer", "Check readiness, prices and input order for one workload before a lookup or benchmark.", Inspect, inspect)


def setup(question, providers, used, speed, evaluations, known, agent, plan_limits, offline):
    groups = {g: [p["id"] for p in providers if p["workload"] == g] for g in adapters.GROUPS}
    by_id = {p["id"]: p for p in providers}
    requested = [pid for pid, pattern in [("yahoo-finance", "yfinance|yahoo"), ("google-finance", "google finance|serpapi")]
                 if re.search(pattern, question.prompt, re.I)]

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
                      + (f" You can save it now. {listed(missing)} {'needs' if len(missing) == 1 else 'need'} a key before it can run." if missing else "")
                      + (" Today’s allowance for one of these is used up, so it can run tomorrow." if plan["waits"] else "") + f" {plan['warning']}",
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
        "build_workflow": builder(known, prompt=question.prompt, plan=plan_limits),
        "prepare_lookup": lookups.tool(providers),
        "inspect_sources": inspect_tool(providers),
        "estimate_benchmark": Tool("Worked out the cost", "Price a sample and monthly volume for compatible sources within the plan.", Estimate, estimate),
        "draft_benchmark": Tool("Planned the test", "Finish with a proposal for the user to review. Include requested providers.", Draft, draft, True),
        "review_workspace": Tool("Looked at your work so far", "Read existing evaluations and what each one is waiting for. Only for status or what-next questions. Then call answer.", Arguments, review),
    }
    selection = question.sourceGraph
    if selection:
        # One that still needs its key can be on the graph already. The agent keeps it there, but doesn't add another.
        ready = [p["id"] for p in providers if p["workload"] == selection.workload and (p["credential"] != "missing" or p["id"] in selection.providers)]

        if selection.workload not in groups or not set(selection.providers).issubset(ready):
            return dict(source="Rules", tool="clarify", answer="This source selection has changed. Refresh the benchmark and check provider keys.")
        def estimate_selection():
            count = selection.inputs * len(selection.providers)
            amount = selection.inputs * sum(by_id[pid]["pricePerCall"] for pid in selection.providers)
            result = Result(dict(calls=count, usd=amount), f"With {selection.inputs:,} inputs and {len(selection.providers)} connected services, this benchmark takes {count:,} calls at a configured cost of {usd(amount)}. No requests were sent.")
            return result

        tools["price_selection"] = Tool("Priced the current selection", "Exact cost and calls for the open benchmark graph and its current inputs.", Arguments, estimate_selection, True)

        def select(providers):
            if len(providers) > plan_limits["providers"] or len(set(providers)) != len(providers) or not set(providers).issubset(ready):
                raise InvalidSelection("Select unique ready IDs in the current workload, within the service limit.")
            text = "Selected " + listed(by_id[pid]["name"] for pid in providers) + "." if providers else "Cleared the selection."
            if len(providers) < 2:
                text += " Choose at least two providers to run a benchmark."
            return Result({}, text, dict(selection=dict(workload=selection.workload, providers=providers)))

        tools["select_sources"] = Tool("Checked benchmark sources", "Finish with the full new source selection on the open benchmark graph.", Selection, select, True)
    context = dict(inputOrder={g: adapters.GROUPS[g][1] for g in groups}, services=menu(known, question.prompt),
                   requestedSettings=graph_tools.explicit_settings(question.prompt))
    if selection:
        context.update(sourceGraph=selection.model_dump(), ready=ready)
    steps = yield from agent(context, "Choose the deliverable the user actually asked for. Use prepare_equity_pipeline for concrete stock requests and build_workflow for generic designs. "
                             "For benchmark planning, inspect_sources then estimate_benchmark and draft_benchmark. Default monthlyInputs 10000, qualityPercent 90. "
                             "Never substitute a benchmark for advice or a lookup. For workspace status use review_workspace then answer. "
                             "On a benchmark graph select_sources changes ready services, price_selection reports the exact sample cost. "
                             "Graph syntax: components ['in: input 1000','a: source ecb','ok: check','b: source frankfurter','out: output'], "
                             "connections ['in.items > a','a.data > ok','ok.pass > out','ok.fail > b','b.data > out']. "
                             "Items feed source, cache 30% (.hit gives answers, .miss items), review 98% (.data answers), limit 500 (.items/.over), "
                             "split 50% (.a/.b items), filter 70% (.items). Answers feed check or vote 90% (.pass answers/.fail items), "
                             "transform or merge (.data), output. Always wire every path through to an output.", tools, most=4,
                             room=1500 if plan_limits["providers"] <= 3 else 4000)
    if steps and (steps[-1][0] not in tools or tools[steps[-1][0]].terminal) and not stalled(question, steps[-1][0]):
        return reply(steps, "Groq", asked=question.prompt)
    if local := offline():
        return local
    if any(pid not in by_id for pid in requested):
        return dict(source="Rules", tool="list_workloads", answer="Run npm run dev to turn on the Yahoo and Google Finance development services.")
    if selection:
        if re.search(r"\b(cost|estimate|price|how many calls)\b", question.prompt, re.I) and not graph_tools.direct(question.prompt):
            return reply([("price_selection", tools["price_selection"].title, estimate_selection())], "Rules")
        if graph_tools.direct(question.prompt):
            wanted = [pid for pid in ready if re.search(r"\b" + re.escape(pid).replace(r"\-", "[- ]") + r"\b", question.prompt, re.I)]
            if wanted:
                ids = list(selection.providers)
                if re.search(r"\b(remove|disconnect|deselect|exclude)\b", question.prompt, re.I):
                    ids = [pid for pid in ids if pid not in wanted]
                elif re.search(r"\b(add|include|connect)\b", question.prompt, re.I):
                    ids = list(dict.fromkeys(ids + wanted))
                else:
                    ids = wanted
                try:
                    return reply([("select_sources", tools["select_sources"].title, select(ids))], "Rules")
                except InvalidSelection:
                    pass
            return dict(source="Rules", tool="clarify", answer="Which ready services should I select on this benchmark? Choose from " + listed(ready) + ".")
    if building:
        settings = graph_tools.explicit_settings(question.prompt)
        if "split" in settings and "split" in plan_limits["restricted"]:
            return dict(source="Rules", tool="plan_limit", answer="Split traffic requires Pro. Switch plans or ask for a single path with a backup.")
        group = next((g for g, pattern in ALIASES.items() if re.search(pattern, question.prompt, re.I)), None) or next((g for text in reversed(question.context.splitlines()) for g, pattern in ALIASES.items() if re.search(pattern, text, re.I)), None)
        if not group:
            return dict(source="Rules", tool="list_workloads", answer="Tell me what kind of data the workflow is for. I can use " + listed(PLAIN_NAMES) + ".")
        wish = wishes(question.prompt)
        mentions = {}
        for pid in groups[group]:
            aliases = [pid, by_id[pid]["name"], pid.replace("-", " ")]
            if pid == "yahoo-finance":
                aliases.extend(["yfinance", "Yahoo"])
            match = re.search(r"\b(?:" + "|".join(map(re.escape, aliases)) + r")\b", question.prompt, re.I)
            if match:
                mentions[pid] = match.start()
        wanted = sorted(mentions, key=mentions.get)
        if re.search(r"\ball (?:available |ready )?(?:services|providers|sources|apis)\b", question.prompt, re.I):
            wanted += [pid for pid in groups[group] if pid not in wanted and by_id[pid]["credential"] != "missing"]
        if len(wanted) > plan_limits["providers"]:
            return dict(source="Rules", tool="plan_limit", answer=f"{plan_limits['name']} allows {plan_limits['providers']} services per route. Change plans or choose fewer services.")
        ids = planner.choose(by_id.values(), group, wanted)
        if "split" in settings:
            if not 2 <= len(ids) <= 4 or wish["review"] or wish["vote"] or wish["limit"]:
                return dict(source="Rules", tool="clarify", answer="I could not verify these branches. Specify two primary sources and up to two backups in order.")
            draft = graph_tools.split_branches(ids, settings)
            result = tools["build_workflow"].execute(**draft)
            return reply([("build_workflow", tools["build_workflow"].title, result)], "Rules")
        if wish["vote"] and len(ids) == 2:
            ids += [pid for pid in groups[group] if pid not in ids and by_id[pid]["credential"] != "missing"][:1]
        draft = graphs.compose(dict(services=ids, items=settings.get("items") or volume_in(question.prompt) or 10_000,
                                    per=settings.get("per", "month"), **{k: v for k, v in wish.items() if v}), known)
        if "cache" in settings:
            for part in draft["workflow"]["components"]:
                if part["type"] == "cache":
                    part["hitRate"] = settings["cache"]
            draft["quote"] = graphs.node(dict(action="scenario", workflow=draft["workflow"], pretend=dict(multiplier=1, failed="")))
        return reply([("build_workflow", tools["build_workflow"].title, built(draft))], "Rules")
    if lookups.single(question.prompt):
        try:
            local = lookups.fallback(question.prompt, providers)
        except InvalidSelection:
            local = None
        if local:
            return reply([("prepare_lookup", tools["prepare_lookup"].title, local)], "Rules")
        return dict(source="Rules", tool="needs_inputs", answer="I couldn’t prepare a single lookup. Include a service and its input, such as “Fetch the latest AAPL price with yfinance”. No provider was called.",
                    links=[dict(label="See provider inputs", href="/app/providers")])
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
    volume = volume_in(question.prompt) or volume_in(question.context) or 10000
    objective = "quality" if re.search(r"quality first|most (accurate|reliable|usable)|best quality", text, re.I) else "cost"
    return reply([("inspect_sources", tools["inspect_sources"].title, tools["inspect_sources"].execute(group)),
                  ("draft_benchmark", tools["draft_benchmark"].title, draft(group, selected, volume, target, objective))], "Rules")


PLAIN_NAMES = [title[0].lower() + title[1:] if not title.startswith(("Euro", "Hacker")) else title for title, _, _ in planner.PLAIN.values()]


# ---------------------------------------------------------------- Reading a result

def analysis(question, run, spec, rows, agent, offline):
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
    if steps:
        return reply(steps, "Groq", suffix, question.prompt)

    if local := offline():
        return local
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

def editing(question, known, agent, plan_limits, offline):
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
        "build_workflow": builder(known, question.workflow, question.prompt, plan_limits),
        "finish": Tool("Done", "Finish when no option fits, or the user only asked about the current price.", Done, lambda: Result({}, ""), True, ("price_workflow", "compare_wirings", "simulate_workflow", "inspect_graph")),
    }
    now = question.workflow.plain()
    # Names and rules a person typed stay here. The model works with ids.
    graph = dict(per=per, **graphs.lines(now))
    if now.get("equity"):
        graph["equity"] = now["equity"]
    ids = {c["id"] for c in now["components"] if c["type"] != "note"}
    if question.selected and (question.selected in ids or question.selected in [line.replace(" ", "") for line in graph["connections"]]):
        graph["selected"] = question.selected
    tools.update(graph_tools.tools(question, known, plan_limits, quote, graph))
    steps = yield from agent(dict(workflow=graph, services=menu(known, question.prompt)),
                             "Use edit_graph for targeted edits, including adding, removing, changing settings, replacing a provider, or connecting nodes. "
                             "The current graph is in workspace.workflow. Use inspect_graph for a breakdown. Only rebuild with build_workflow for a new design. "
                             "To insert a cache before a, disconnect input.items > a and connect input.items > cache, cache.miss > a, cache.hit > out. "
                             "Use the actual node IDs. For what-if questions simulate_workflow then finish. For optimization use price_workflow, compare_wirings then choose_wiring. "
                             "For current cost, price_workflow then finish. " + GUIDE, tools, most=6, room=1500 if plan_limits["providers"] <= 3 else 4000)
    if steps and steps[-1][0] in ("edit_graph", "build_workflow", "choose_wiring", "clarify", "finish", "summarize_catalog", "prepare_lookup", "prepare_equity_pipeline", "answer"):
        return reply(steps, "Groq", asked=question.prompt)
    if not steps and (fallback := offline()):
        return fallback
    local_patch = graph_tools.local_edit(question, known)
    if local_patch:
        try:
            change = tools["edit_graph"].execute(**local_patch)
        except InvalidSelection as problem:
            return dict(source="Rules", tool="clarify", answer=str(problem) + " Your graph is unchanged.")
        return reply([("edit_graph", tools["edit_graph"].title, change)], "Rules")
    if any(r.text for _, _, r in steps):
        return reply(steps, "Groq", asked=question.prompt)
    if re.search(r"\b(inspect|list|show|describe)\b.+\b(graph|canvas|connections|nodes|workflow)\b", question.prompt, re.I):
        return reply([("inspect_graph", tools["inspect_graph"].title, tools["inspect_graph"].execute())], "Rules")
    if re.search(r"\b(simulate|stress test|what if)\b", question.prompt, re.I):
        multiplier = re.search(r"\b(1|2|5|10)\s*[x×]", question.prompt, re.I)
        failed = next((c.id for c in question.workflow.components if c.type == "source" and re.search(r"\b" + re.escape(c.id) + r"\b", question.prompt, re.I)), "")
        if not failed and re.search("down|outage|fail", question.prompt, re.I):
            return dict(source="Rules", tool="clarify", answer="Which source node should I simulate as unavailable? Use its ID.")
        try:
            result = tools["simulate_workflow"].execute(multiplier=int(multiplier[1]) if multiplier else 2 if "double" in question.prompt.lower() else 1, failed=failed)
        except InvalidSelection as problem:
            return dict(source="Rules", tool="plan_limit", answer=str(problem))
        return reply([("simulate_workflow", tools["simulate_workflow"].title, result)], "Rules")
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
    if graph_tools.direct(question.prompt):
        return dict(source="Rules", tool="clarify", answer="I couldn’t validate that change. Your graph is unchanged. Try a node ID and setting, such as “Set input.items=5000”, or name the exact connection.")
    local = [("price_workflow", tools["price_workflow"].title, price())]
    if re.search(r"^\s*(what|how much|how many|why|is |does )", question.prompt, re.I) and not re.search("improve|change|cheaper|better|should", question.prompt, re.I):
        return reply(local, "Rules")
    local.append(("compare_wirings", tools["compare_wirings"].title, compare()))
    if options:
        local.append(("choose_wiring", tools["choose_wiring"].title, choose(next(iter(options)))))
    return reply(local, "Rules")


def fallback_quote(question, providers, previous, turns):
    """Offline support for unambiguous Yahoo requests. Never use a daily bar for an intraday question."""
    prompt = question.prompt
    if re.search(r"\b(build|workflow|benchmark|compare|graph|pipeline|route|design)\b", prompt, re.I):
        return
    if question.workflow and graph_tools.direct(prompt):
        return
    interval = lookups.interval_in(prompt)
    intra = interval or re.search(r"\b(intraday|intra.day|minute bars?)\b", prompt, re.I)
    yahoo = re.search(r"\b(yahoo|yfinance)\b", prompt, re.I)
    recent = any("yahoo-finance" in turn.get("apiIds", []) or "yfinance" in turn["prompt"].lower() for turn in turns[-3:])
    previous = previous if previous and previous["provider"] in market.INTERVALS else None
    direct = lookups.direct(prompt)
    if (yahoo or recent or previous or intra or "alpaca" in prompt.lower()) and re.search(r"\b(support|available|availability|possible|offer|provide|handle|capable|support[s]?|does it|can it|what intervals)\b", prompt, re.I):
        if "alpaca" in prompt.lower() or previous and previous["provider"] == "alpaca" and not yahoo:
            return dict(source="Rules", tool="describe_api", answer=market.ALPACA_HISTORY)
        if yahoo or recent or previous:
            return dict(source="Rules", tool="describe_api", answer=finance.YAHOO_HISTORY,
                        why="Read from the Yahoo adapter’s capabilities.")
    if previous and not direct and interval and not re.search(r"\b(why|what|how|explain|difference|possible|compare|instead of yahoo)\b", prompt, re.I):
        tickers = [s for s in re.findall(r"\b[A-Z]{2,5}\b", prompt) if s not in {"USD", "API", "US", "OHLC", "OHLCV", "ETF", "NYSE"}]
        specified_day = re.search(r"\b\d{4}-\d{2}-\d{2}\b", prompt)
        direct = ("alpaca" if "alpaca" in prompt.lower() else previous["provider"], [tickers[0] if len(tickers) == 1 else previous["symbol"],
                                    specified_day[0] if specified_day else previous["date"]], interval)
    if direct and previous and not interval and previous.get("interval") and not re.search(r"\bdaily\b", prompt, re.I):
        direct = (*direct[:2], previous["interval"])
    if not direct and intra and (yahoo or recent or previous):
        return dict(source="Rules", tool="clarify", answer=finance.YAHOO_HISTORY + " Which symbol and interval should I use?")
    if not direct:
        if previous and not any(re.search(pattern, prompt, re.I) for pattern in ALIASES.values()) and not question.workflow and not question.runId:
            return dict(source="Rules", tool="clarify", answer=f"The previous lookup was for {previous['symbol']} at {previous.get('interval', '1d')}. Which symbol, interval or date should change?")
        return
    if intra and not interval:
        return dict(source="Rules", tool="clarify", answer="Which intraday interval should I use, for example 5m or 15m?")
    try:
        result = lookups.prepare(providers, *direct)
    except InvalidSelection as problem:
        reason = str(problem) if any(p["id"] == direct[0] for p in providers) else "Yahoo Finance is disabled. Enable EVOLVIO_FINANCE_DEMO=1 or use the development server."
        return dict(source="Rules", tool="lookup_unavailable", answer=reason)
    return reply([("prepare_lookup", "Prepared one lookup", result)], "Rules")


# ---------------------------------------------------------------- One turn

def converse(question, user, catalog, key, model, claim, why=lambda: None):
    """Yields `step` events as work finishes, then one `reply`."""
    if question.progress:
        yield dict(type="progress", title="Checking your workspace", detail="Reading available services and plan limits")
    with transaction() as db:
        plan_limits = tiers.limits(db, user)
        providers = adapters.providers(db, user, catalog)

    def saved_workflows():
        with transaction() as db:
            return db.all(user, "workflows")

    directory = discovery.tools(catalog, providers, saved_workflows)

    thread = question.thread or question.runId or "workspace"
    with transaction() as db:
        memory = conversation.read(db, user, thread)
    turns = memory["turns"]
    history = conversation.messages(turns)
    if question.context and not turns:
        history = [{"role": "user", "content": redact(question.context)}]
    inspect = inspect_tool(providers)
    pipeline = equity_tool.tool(question, providers, plan_limits)

    def agent(context, instructions, tools, **room):
        tools = {**tools, **directory, "prepare_equity_pipeline": pipeline, "inspect_sources": inspect, "prepare_lookup": lookups.tool(providers),
                 "clarify": Tool("Needs clarification", "Ask for one essential missing detail in message. Never ask for keys.", Final,
                                 lambda: Result({}, "Which API, symbol or interval should I use?"), True),
                 "answer": Tool("Answered", "Explain previous messages or a reviewed workspace. Use search_catalog for any new API discovery.", Final,
                                lambda: Result({}, ""), True, () if turns else ("review_workspace", "describe_api", "search_catalog"))}
        equity_tool.guard(tools, question.prompt)
        instructions += (f" Plan: {plan_limits['name']}. Use up to {plan_limits['providers']} services and {plan_limits['components']} components."
                         f" Unavailable component types: {plan_limits['restricted']}.")
        if question.recentApis:
            ids = set(catalog).union(p["id"] for p in providers)
            context = dict(context, previousApiResultsInOrder=[pid for pid in question.recentApis if pid in ids])
        steps = yield from run_agent(question.prompt, context, instructions, tools, key, model, claim, history=history,
                                     progress=question.progress, **room)
        if steps and turns:
            # Numeric claims about earlier tool results can be checked after the model finishes.
            steps[-1][2].data["previousFacts"] = turns
        return steps

    def offline():
        """Only used after the model was unavailable or could not complete a tool call."""
        if re.search(r"\b(how many|which provider|what (?:was|were|did)|why (?:was|did))\b", question.prompt, re.I):
            receipt = next((t for t in reversed(turns) if t.get("proposal", {}).get("result")), None)
            if receipt and re.search(r"\b(bars|returned|skipped|pipeline|symbols|stocks)\b", question.prompt, re.I):
                return dict(source="Rules", tool="answer", answer=receipt["answer"])
        try:
            if batch := equity_tool.offline(question, pipeline, turns):
                return reply([("prepare_equity_pipeline", pipeline.title, batch)], "Rules")
        except InvalidSelection as problem:
            return dict(source="Rules", tool="clarify", answer=str(problem))
        search = discovery.local_search(question.prompt)
        if search:
            name, params = search
            if name == "search_catalog" and question.sourceGraph and not any(re.search(pattern, question.prompt, re.I) for pattern in ALIASES.values()):
                params["workload"] = question.sourceGraph.workload
            return reply([(name, directory[name].title, directory[name].execute(**params))], "Rules")
        previous = next((turn.get("lookup") for turn in reversed(turns) if turn.get("lookup")), None)
        return fallback_quote(question, providers, previous, turns)

    if re.fullmatch(r"\s*/?(tools|help)\s*[?.!]*\s*|\s*what (?:tools|capabilities|actions) (?:can you use|do you have|are available|does the agent have).*|\s*what can (?:you|the agent) do.*", question.prompt, re.I):
        answer = dict(source="Rules", tool="list_tools", capabilities=TOOL_GROUPS,
                      answer="I can search the API database, prepare lookups and benchmarks, analyze results and change graphs. Open a workflow or benchmark to work directly on it. You approve all live calls.",
                      why="These tools are built into Evolvio.")
    elif question.workflow:
        known = graphs.services(providers, catalog)
        answer = yield from editing(question, known, agent, plan_limits, offline)
    elif question.runId:
        with transaction() as db:
            run = db.get(user, "runs", question.runId)
            require(run["status"] == "done", "Finish the benchmark before asking about it.")
            spec = db.get(user, "evaluations", run["evaluationId"])["spec"]
            rows = runner.evidence(db, user, run)
        answer = yield from analysis(question, run, spec, rows, agent, offline)
    else:
        with transaction() as db:
            providers, used, speed = planner.context(db, user, catalog)
            evaluations = db.all(user, "summaries")
        answer = yield from setup(question, providers, used, speed, evaluations, graphs.services(providers, catalog), agent, plan_limits, offline)
    if answer["tool"] in ("edit_graph", "select_sources") and graph_tools.direct(question.prompt):
        # A request to add or configure a node cannot implicitly authorize deleting others.
        removed = set()
        if answer["tool"] == "edit_graph":
            removed = {c.id for c in question.workflow.components} - {c["id"] for c in answer["edits"][0]["workflow"]["components"]}
        elif question.sourceGraph:
            removed = set(question.sourceGraph.providers) - set(answer["selection"]["providers"])
        if not removed or re.search(r"\b(remove|delete|drop|replace|swap|switch|select|deselect|disconnect|exclude|only|just)\b", question.prompt, re.I):
            answer["apply"] = True
    proposed = [*answer.get("edits", []), *([answer["build"]] if answer.get("build") else [])]
    for option in proposed:
        problem = tiers.workflow_problem(plan_limits, option["workflow"])
        if problem:
            answer = dict(source=answer["source"], tool="plan_limit", answer=problem + " Change the plan in the sidebar or ask for a smaller workflow.")
            break
    if answer["source"] == "Rules" and "why" not in answer:
        answer["why"] = why()
    conversation.remember(user, thread, memory["generation"], conversation.summarize(question.prompt, answer, thread))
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
