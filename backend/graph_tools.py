"""Atomic edits to the open workflow. Existing nodes retain their IDs and private settings."""
import re
from typing import Annotated, Literal

from pydantic import Field, ValidationError

from . import graphs, tiers
from .agent import Arguments, Final, InvalidSelection, Result, Tool, usd

Line = Annotated[str, Field(min_length=1, max_length=260)]
DIRECT = r"^\s*(?:please\s+)?(?:add|insert|connect|disconnect|link|unlink|wire|rewire|set|replace|swap|change|update|rename|remove|delete|drop|use|select|deselect|include|exclude|increase|decrease|double|halve|put|attach|switch)\b"


def direct(prompt):
    return bool(re.search(DIRECT, prompt, re.I) and not re.search(r"\?|\b(?:preview|suggest|simulate|hypothetical|what if|would|could|don.t|do not|without applying|instead of applying)\b", prompt, re.I))


class Patch(Final):
    add: list[Line] = Field(default_factory=list, max_length=80, description='New components, e.g. ["memo: cache 30%", "backup: source ecb"].')
    remove: list[Line] = Field(default_factory=list, max_length=80, description="Node IDs. Incident wires are removed too.")
    connect: list[Line] = Field(default_factory=list, max_length=160, description='New wires, e.g. ["input.items > memo", "memo.miss > ecb", "memo.hit > output"].')
    disconnect: list[Line] = Field(default_factory=list, max_length=160, description='Existing wires, e.g. ["input.items > ecb"].')
    settings: list[Line] = Field(default_factory=list, max_length=80, description='Existing node.field=value, e.g. input.items=2000, memo.hitRate=40%, a.provider=ecb, c.name=FX. Fields: name, items, provider, perItem, unitMicros, passRate, share, keepRate, max, hitRate, agreeRate, rule, takes, gives. Formats are comma separated.')
    per: Literal["run", "day", "week", "month"] | None = None


class Scenario(Arguments):
    multiplier: Literal[1, 2, 5, 10] = 1
    failed: str = Field(default="", max_length=100, description="Source node ID to simulate as unavailable, or empty.")


def wires(lines):
    result = []
    for line in lines:
        match = re.fullmatch(r"\s*([\w.-]+)\.(\w+)\s*(?:->|>)\s*([\w.-]+)\s*", line)
        if not match or match[2] not in graphs.PORTS:
            raise InvalidSelection("Write one wire per line using an explicit port, like input.items > a.")
        result.append({"from": match[1], "port": match[2], "to": match[3]})
    return result


def change_value(c, field, raw):
    if field not in c or field not in {"name", "rule", "items", "max", "unitMicros", "perItem", "hitRate",
                                        "passRate", "agreeRate", "share", "keepRate", "takes", "gives"}:
        raise InvalidSelection("Choose a supported field of this component.")
    if c.get("measured") and field != "name":
        raise InvalidSelection("Preserve measured values. Use simulate_workflow for hypothetical changes.")
    if field in ("name", "rule"):
        c[field] = raw
    elif field in ("takes", "gives"):
        c[field] = [s.strip() for s in raw.split(",") if s.strip()]
    else:
        percent = raw.endswith("%")
        if percent and field not in graphs.SHARES.values():
            raise InvalidSelection("Only rates and shares can be percentages.")
        try:
            c[field] = float(raw.rstrip("%").replace(",", "")) / (100 if percent else 1)
        except ValueError:
            raise InvalidSelection("Use a number or a rate such as 30%.") from None


def patch(workflow, known, plan, original, add=(), remove=(), connect=(), disconnect=(), settings=(), per=None):
    before, next_graph = workflow.plain(), workflow.plain()
    current = {c["id"]: c for c in next_graph["components"]}
    services = {s["id"] for s in known}
    if per:
        next_graph["per"] = per
    for key in remove:
        if key not in current or current[key]["type"] == "note":
            raise InvalidSelection("Remove only existing non-note nodes.")
        del current[key]
    try:
        new, problems = graphs.read(add, [])
    except ValueError:
        raise InvalidSelection("Use valid component numbers and percentages.") from None
    if problems:
        raise InvalidSelection('Use id: type setting, for example "a: source ecb".')
    added = new["components"]
    for c in added:
        if not re.fullmatch(r"[a-z][a-z0-9-]{0,59}", c["id"]) or c["id"] in current or c["id"] in remove or c["id"] == "constructor":
            raise InvalidSelection("Choose a fresh lowercase node ID, starting with a letter. Use settings to change an existing ID.")
        if c["type"] == "source" and c.get("service") not in services:
            raise InvalidSelection("Use a source ID from search_catalog.")
        if not 0 <= c.get("share", 0) <= 1 or any(not 1 <= c.get(k, 1) <= 10_000_000 for k in ("items", "max")):
            raise InvalidSelection("Choose a rate from 0% to 100% or an item count from 1 to 10000000.")
    if len({c["id"] for c in added}) < len(added):
        raise InvalidSelection("Use each new node ID once.")
    for line in settings:
        match = re.fullmatch(r"\s*([\w.-]+)\.(\w+)\s*=\s*(.+)", line)
        if not match or match[1] not in current or current[match[1]]["type"] == "note":
            raise InvalidSelection("Set an existing node by ID, e.g. input.items=1000.")
        key, field, raw = match[1], match[2], match[3].strip()
        if field == "provider" and current[key]["type"] == "source":
            if raw not in services or current[key]["provider"] == raw:
                raise InvalidSelection("Choose a different provider ID from search_catalog.")
            added.append(dict(id=key, type="source", service=raw))
            del current[key]  # Reset rates and measurements when replacing a service.
        else:
            change_value(current[key], field, raw)
    next_graph["components"] = list(current.values())
    links = next_graph["connections"]
    for wire in wires(disconnect):
        if wire not in links:
            raise InvalidSelection("Disconnect only an existing wire. Read inspect_graph for exact IDs.")
        links.remove(wire)
    links[:] = [w for w in links if w["from"] not in remove and w["to"] not in remove]
    for wire in wires(connect):
        if wire in links:
            raise InvalidSelection("This connection already exists.")
        links.append(wire)
    problem = tiers.workflow_problem(plan, next_graph | dict(components=[*current.values(), *added]))
    if problem:
        raise InvalidSelection(problem)
    try:
        next_graph = graphs.Workflow.model_validate(next_graph).plain()
        found = graphs.node(dict(action="patch", workflow=before, rough=dict(workflow=next_graph, add=added), services=known))
        if found["problems"]:
            raise InvalidSelection(" ".join(found["problems"][:2]))
        after = graphs.Workflow.model_validate(found["workflow"]).plain()
    except ValidationError:
        raise InvalidSelection("Invalid component setting. Check the type, length and numeric range.") from None
    if before == after:
        raise InvalidSelection("The graph is already in that state.")
    quote = found["quote"]
    detached = [c["id"] for c in after["components"] if c["type"] != "note" and not quote["parts"].get(c["id"], {}).get("on")]
    summary = [f"Added {c['id']}" for c in added] + [f"Removed {key}" for key in remove] + list(settings)
    summary += [f"Disconnected {line}" for line in disconnect] + [f"Connected {line}" for line in connect]
    if per:
        summary.append("Priced per " + per)
    text = ". ".join(summary) + f". Estimated {quote['calls']:,.0f} calls and {usd(quote['totalMicros'] / 1e6)} per {after['per']}."
    delta = quote["calls"] - original["calls"]
    if delta:
        text += f" That’s {abs(delta):,.0f} {'more' if delta > 0 else 'fewer'} calls."
    if detached:
        text += " Outside a complete path: " + ", ".join(detached) + "."
    inactive = {s["id"] for s in known if not s["live"]}
    if any(c.get("service") in inactive for c in added):
        text += " A source needs setup or is available for modeling only. Check its price before relying on this estimate."
    edit = dict(id="patch", title="Graph changes", reason=text, workflow=after, changes=found["changes"],
                deltaMicros=quote["totalMicros"] - original["totalMicros"], calls=quote["calls"],
                totalMicros=quote["totalMicros"], usable=quote["usable"])
    return Result(dict(calls=quote["calls"]), text, dict(edits=[edit]))


def tools(question, known, plan, quote, graph):
    workflow = question.workflow

    def inspect():
        settings = {c["id"]: {k: c[k] for k in ("perItem", "unitMicros", "passRate", "usableRate", "measured", "capacity") if k in c}
                    for c in workflow.plain()["components"]}
        data = dict(graph, nodes={k: dict(on=v["on"], calls=v["calls"], usd=v["micros"] / 1e6, **settings[k])
                                  for k, v in quote["parts"].items()})
        return Result(data, f"Found {len(graph['components'])} nodes and {len(graph['connections'])} connections. "
                      + " ".join(graph["components"]) + ". " + ", ".join(graph["connections"]))

    def simulate(multiplier=1, failed=""):
        if failed and not any(c.type == "source" and c.id == failed for c in workflow.components):
            raise InvalidSelection("Choose the node ID of a source on the canvas.")
        if plan["name"] != "Pro" and (failed or multiplier != 1):
            raise InvalidSelection("Traffic and outage stress tests require Pro.")
        result = graphs.node(dict(action="scenario", workflow=workflow.plain(), pretend=dict(multiplier=multiplier, failed=failed)))
        data = dict(calls=result["calls"], usd=result["totalMicros"] / 1e6, usable=result["usable"], multiplier=multiplier, failed=failed)
        detail = f" with {failed} down" if failed else ""
        coverage = f", {result['usable']:.1%} usable" if result["usable"] is not None else ""
        cap = " Each input is capped at 10 million items." if any(c.type == "input" and c.items * multiplier > 10_000_000 for c in workflow.components) else ""
        return Result(data, f"Simulation at {multiplier}× volume{detail} projects {result['calls']:,.0f} calls and {usd(data['usd'])} per {workflow.per}{coverage}. No live calls." + cap)

    return {
        "inspect_graph": Tool("Read the canvas", "Inspect nodes, settings, connections, selection and per-node calls and costs.", Arguments, inspect),
        "edit_graph": Tool("Validated the graph changes", "Finish with one atomic change to the open graph. Only send changed parts. Keep unrelated IDs and wires. New nodes need connections unless explicitly standalone.",
                           Patch, lambda **args: patch(workflow, known, plan, quote, **args), True),
        "simulate_workflow": Tool("Simulated traffic", "Offline what-if with a traffic multiplier and optional source outage. Pro required beyond baseline.", Scenario, simulate),
    }


def local_edit(question, known):
    """Small unambiguous changes still work when the model is offline."""
    w, prompt = question.workflow, question.prompt.strip().lower().rstrip(".")
    parts = {c.id: c for c in w.components}
    selected = parts.get(question.selected)
    if not direct(prompt):
        return
    volume = re.fullmatch(r"(?:please )?(?:change|set|update|increase|decrease) (?:the )?(?:input |monthly )?(?:items|volume|inputs|input count|traffic|input volume) (?:to )?(\d[\d,]*)(?: items)?", prompt)
    inputs = [c for c in w.components if c.type == "input"]
    if volume and len(inputs) == 1:
        return dict(settings=[f"{inputs[0].id}.items={volume[1]}"])
    setting = re.fullmatch(r"(?:please )?set ([\w.-]+)\.(\w+)\s*(?:to|=)\s*(.+)", question.prompt.strip(), re.I)
    if setting:
        return dict(settings=[f"{setting[1]}.{setting[2]}={setting[3]}"])
    edge = re.fullmatch(r"(?:please )?(connect|disconnect) ([\w.-]+)\.(\w+) (?:to|from|>|->) ([\w.-]+)", prompt)
    if edge:
        return {edge[1]: [f"{edge[2]}.{edge[3]} > {edge[4]}"]}
    if prompt in ("remove this connection", "disconnect this", "delete selected edge") and question.selected:
        return dict(disconnect=[question.selected])
    node = re.fullmatch(r"(?:please )?(remove|delete|drop) (?:the )?(?:node )?([\w.-]+|this node|selected node)", prompt)
    if node:
        key = selected.id if selected and node[2] in ("this", "this node", "selected node") else node[2]
        if key in parts:
            return dict(remove=[key])
    cache = re.fullmatch(r"(?:please )?(?:add|insert|put) (?:a )?(?:(\d+)% )?cache(?: in front| before ([\w.-]+))?(?: (?:with |at )?(\d+)%?(?: hit rate)?)?", prompt)
    if cache:
        to = cache[2] if cache[2] != "this" else question.selected
        edges = [e for e in w.connections if e.to == to] if to else [e for e in w.connections if any(i.id == e.source for i in inputs)]
        outputs = [c for c in w.components if c.type == "output"]
        if len(edges) == 1 and len(outputs) == 1:
            wire = edges[0]
            candidates = ["cache", *(f"cache-{i}" for i in range(2, 82))]
            key = next(candidate for candidate in candidates if candidate not in parts)
            return dict(add=[f"{key}: cache {cache[1] or cache[3] or 30}%"],
                        disconnect=[f"{wire.source}.{wire.port} > {wire.to}"],
                        connect=[f"{wire.source}.{wire.port} > {key}", f"{key}.miss > {wire.to}", f"{key}.hit > {outputs[0].id}"])
    source = re.fullmatch(r"(?:please )?(?:add|insert) (?:a |the )?(?:source )?(.+?)(?: (?:node|source|api))?(?: to (?:the )?(?:canvas|graph|workflow))?", prompt)
    if source:
        label = {"yfinance": "yahoo-finance"}.get(source[1], source[1].replace(" ", "-"))
        pid = next((s["id"] for s in known if label == s["id"] or source[1] == s["name"].lower()), None)
        if pid and pid not in parts:
            outputs = [c for c in w.components if c.type == "output"]
            links = []
            if len(inputs) == len(outputs) == 1 and not w.connections:
                links = [f"{inputs[0].id}.items > {pid}", f"{pid}.data > {outputs[0].id}"]
            return dict(add=[f"{pid}: source {pid}"], connect=links)


def explicit_settings(prompt):
    """Preserve user-specified quantities independently of model defaults or a provider's data frequency."""
    text = prompt.lower()
    settings = {}
    units = r"(?:inputs?|items?|invoices?|requests?|symbols?|queries|lookups?|records?|orders?|rows?|tickets?|calls?)"
    duration = re.search(r"\b(\d[\d,]*)\s+(?:" + units + r"\s+)?(?:a|per|each|every|/)\s*(day|week|month|run)\b", text)
    periodic = re.search(r"\b(\d[\d,]*)\s+(daily|weekly|monthly)\s+" + units + r"\b", text)
    if duration or periodic:
        count = int((duration or periodic)[1].replace(",", ""))
        if 1 <= count <= 10_000_000:
            settings.update(items=count, per=duration[2] if duration else {"daily": "day", "weekly": "week", "monthly": "month"}[periodic[2]])
    split = re.search(r"\b(\d{1,3})\s*%?\s*[/：:]\s*(\d{1,3})\s*%?", text)
    if "split" in text and split and int(split[1]) + int(split[2]) == 100:
        settings["split"] = int(split[1]) / 100
    cache = re.search(r"\b(\d{1,3}(?:\.\d+)?)\s*%\s*(?:hit[ -]rate\s+)?cache\b|\bcache\s+(?:at |with )?(\d{1,3}(?:\.\d+)?)\s*%", text)
    if cache and float(cache[1] or cache[2]) <= 100:
        settings["cache"] = float(cache[1] or cache[2]) / 100
    return settings


def pin_settings(rough, settings):
    for kind, key, field in [("input", "items", "items"), ("cache", "cache", "share"), ("split", "split", "share")]:
        if key not in settings:
            continue
        matches = [p for p in rough["components"] if p["type"] == kind]
        if not matches:
            raise InvalidSelection(f"Include the requested {kind} node.")
        if len(matches) == 1:
            matches[0][field] = settings[key]


def split_branches(ids, settings):
    """Model two parallel paths with an optional independent backup for each primary."""
    components = ["input: input 10000", "split: split 50%", "output: output"]
    wires = ["input.items > split"]
    if "cache" in settings:
        components.append("cache: cache 30%")
        wires = ["input.items > cache", "cache.hit > output", "cache.miss > split"]
    for i, branch in enumerate(("a", "b")):
        components.append(f"{branch}: source {ids[i]}")
        wires.append(f"split.{branch} > {branch}")
        if i + 2 < len(ids):
            components.extend([f"check-{branch}: check", f"backup-{branch}: source {ids[i + 2]}"])
            wires.extend([f"{branch}.data > check-{branch}", f"check-{branch}.pass > output",
                          f"check-{branch}.fail > backup-{branch}", f"backup-{branch}.data > output"])
        else:
            wires.append(f"{branch}.data > output")
    return dict(name="Split traffic", per=settings.get("per", "month"), components=components, connections=wires)
