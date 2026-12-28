"""Bounded conversation memory. Keep action summaries, never full provider responses or graphs."""
import json
from uuid import uuid4

from pydantic import Field

from .agent import redact
from .spec import Model
from .store import transaction

WINDOW = 12


class Thread(Model):
    thread: str = Field(min_length=1, max_length=120, pattern=r"^[a-zA-Z0-9_-]+$")


def read(db, user, thread):
    return db.get(user, "conversations", thread, True) or {"generation": "", "turns": []}


def clear(user, thread):
    with transaction(True) as db:
        db.put(user, "conversations", thread, dict(generation=uuid4().hex, turns=[]))


def summarize(prompt, reply, thread):
    tool = reply["tool"]
    entry = dict(prompt=redact(prompt), tool=tool)
    # Local display text can include user-created names, private notes or custom fields.
    if reply.get("written") or tool in ("clarify", "needs_inputs", "plan_limit", "lookup_unavailable", "list_workloads", "list_tools"):
        entry["answer"] = redact(reply["answer"])[:700]
    if reply.get("lookup"):
        lookup = reply["lookup"]
        entry["lookup"] = dict(provider=lookup["provider"], requiresApproval=True)
        if lookup["provider"] in ("yahoo-finance", "alpaca"):
            entry["lookup"].update(lookup["inputs"])
            entry["receipt"] = uuid4().hex
            lookup["receipt"] = dict(thread=thread, id=entry["receipt"])
    if reply.get("matches"):
        entry["apiIds"] = [api["id"] for api in reply["matches"][:12]]
    if reply.get("draft"):
        entry["draft"] = reply["draft"]
    if reply.get("selection"):
        entry["selection"] = reply["selection"]
    built = reply.get("build") or next(iter(reply.get("edits", [])), None)
    if built:
        w = built["workflow"]
        entry["proposal"] = dict(per=w["per"], sources=[p["provider"] for p in w["components"] if p["type"] == "source"],
                                 items=[p["items"] for p in w["components"] if p["type"] == "input"],
                                 nodes=[p["type"] for p in w["components"] if p["type"] != "note"], calls=built["calls"])
        if w.get("equity"):
            entry["proposal"]["equity"] = w["equity"]
            entry["answer"] = redact(reply["answer"])[:500]
            entry["receipt"] = uuid4().hex
            built["receipt"] = dict(thread=thread, id=entry["receipt"])
    if "answer" not in entry:
        if tool in ("price_workflow", "simulate_workflow", "estimate_benchmark", "prepare_lookup", "describe_api", "compare_providers") and not reply.get("links"):
            entry["answer"] = redact(reply["answer"].split(". ")[0])[:400]
        else:
            entry["answer"] = tool.replace("_", " ").capitalize()
    return entry


def remember(user, thread, generation, entry):
    with transaction(True) as db:
        state = read(db, user, thread)
        if state["generation"] != generation:
            return
        state["turns"] = [*state["turns"], entry][-WINDOW:]
        db.put(user, "conversations", thread, state)


class Receipt(Thread):
    id: str = Field(pattern=r"^[0-9a-f]{32}$")


def record_pipeline(db, user, test):
    receipt = test["receipt"]
    state = read(db, user, receipt["thread"])
    for entry in state["turns"]:
        proposal = entry.get("proposal", {})
        if (entry.get("receipt") != receipt["id"] or proposal.get("equity") != test["workflow"]["equity"]
                or proposal.get("sources") != [c["provider"] for c in test["workflow"]["components"] if c["type"] == "source"]):
            continue
        series = list(test["series"].values())
        proposal["result"] = dict(status=test["status"], calls=test["calls"], spend=test["spend"], skipped=test["skipped"],
                                  total=len(series), usable=sum(s["outcome"] == "usable" for s in series),
                                  results=[dict(symbol=s["symbol"], provider=s["provider"], outcome=s["outcome"],
                                                barCount=len(s["bars"]), last=s["bars"][-1] if s["bars"] else None,
                                                derived={k: len(rows) for k, rows in s["derived"].items()},
                                                dailyOutcome=s.get("dailyOutcome"), comparisons=s["comparisons"][-1:]) for s in series[:10]])
        result = proposal["result"]
        if result["skipped"]:
            result["skipReason"] = "No credential configured or adapter disabled in this workspace."
        entry["answer"] = (f"Pipeline {test['status']} · {test['calls']} calls. "
                           + " ".join(f"{s['symbol']} ({s['provider']}) {s['barCount']} bars, {s['outcome']}." for s in result["results"])
                           + (" Skipped " + ", ".join(result["skipped"]) + ". " + result["skipReason"] if result["skipped"] else ""))
        db.put(user, "conversations", receipt["thread"], state)
        return


def record_trial(db, user, receipt, inputs, observation):
    """Attach only normalized stock figures to the matching, workspace-owned action."""
    state = read(db, user, receipt.thread)
    for entry in state["turns"]:
        if entry.get("receipt") != receipt.id or not entry.get("lookup"):
            continue
        action = entry["lookup"]
        if action["provider"] != observation["providerId"] or any(action.get(k) != inputs.get(k) for k in ("symbol", "date", "interval")):
            return
        summary = dict(outcome=observation["outcome"])
        if observation["outcome"] == "usable":
            summary["sessionDate"] = observation.get("sessionDate", inputs["date"])
            summary["latestClose"] = observation["values"].get("close")
            if bars := observation.get("bars"):
                summary.update(barCount=len(bars), lastTimestamp=bars[-1]["timestamp"])
        action.update(requiresApproval=False, result=summary)
        entry["answer"] = ("Yahoo Finance" if action["provider"] == "yahoo-finance" else "Alpaca") + " lookup completed with outcome " + observation["outcome"] + "."
        db.put(user, "conversations", receipt.thread, state)
        return


def messages(turns):
    result = []
    for turn in turns:
        result.append(dict(role="user", content=turn["prompt"]))
        body = {k: v for k, v in turn.items() if k not in ("prompt", "receipt")}
        result.append(dict(role="assistant", content=json.dumps(body, ensure_ascii=False)))
    return result
