"""Workspace plans for the demo. Switching plans never creates a charge."""
from typing import Literal

from .spec import Model
from .store import now, require, transaction

PLANS = {
    "free": dict(name="Free", monthlyUSD=0, providers=3, components=12, connections=24,
                 inputs=1000, segments=5, rehearsal=1000, testItems=25, agentRequests=12,
                 restricted=["split", "filter", "merge"]),
    "pro": dict(name="Pro", monthlyUSD=19, providers=25, components=80, connections=160,
                inputs=3000, segments=8, rehearsal=10000, testItems=100, agentRequests=120,
                restricted=[]),
}


class Selection(Model):
    tier: Literal["free", "pro"]


def current(db, user):
    return (db.get(user, "preferences", "plan", True) or {}).get("tier", "free")


def limits(db, user):
    return PLANS[current(db, user)]


def status(db, user):
    tier = current(db, user)
    usage = db.get(user, "quota", "agent-turns", True) or {}
    day = now()[:10]
    used = usage.get("count", 0) if usage.get("date") == day else 0
    return dict(tier=tier, plans=PLANS, agentUsed=used, date=day)


def check_benchmark(plan, services, rows=0, segments=0):
    for key, count, label in [("providers", services, "services per route"), ("inputs", rows, "inputs per benchmark"),
                              ("segments", segments, "segments")]:
        require(count <= plan[key], f"{plan['name']} allows up to {plan[key]} {label}.", 403)


def check_spec(db, user, spec):
    check_benchmark(limits(db, user), len(spec["providers"]), spec["inputs"], len(spec["segments"]))


def workflow_problem(plan, workflow):
    parts = workflow["components"]
    counts = (("providers", sum(c["type"] == "source" for c in parts), "services per route"),
              ("components", len(parts), "components"), ("connections", len(workflow["connections"]), "connections"))
    for key, count, label in counts:
        if count > plan[key]:
            return f"{plan['name']} allows up to {plan[key]} {label}."
    for c in parts:
        if c["type"] in plan["restricted"]:
            return f"The {c['type']} component requires Pro."
    return None


def check_workflow(plan, workflow):
    problem = workflow_problem(plan, workflow)
    require(not problem, problem, 403)


def reserve_turn(user, question):
    # One user question costs one turn, regardless of tool calls and model retries.
    with transaction(True) as db:
        state = status(db, user)
        plan = PLANS[state["tier"]]
        if question.workflow:
            check_workflow(plan, question.workflow.plain())
        require(state["agentUsed"] < plan["agentRequests"],
                f"{plan['name']} includes {plan['agentRequests']} agent requests per UTC day. Your allowance resets at midnight UTC.", 429)
        db.put(user, "quota", "agent-turns", dict(date=state["date"], count=state["agentUsed"] + 1))
