"""Tries a workflow on a few real items. The shared engine decides who has to be asked, so a fallback is only called once it is needed.

Every call is reserved before it goes out, under the caps a person approved, exactly like a benchmark."""
import time

from pydantic import Field

from . import adapters, conversation, equities, runner, samples, tiers
from .graphs import Workflow
from .spec import Model, micros
from .store import now, require, resolve_key, transaction, uid

MOST = 100
# Older results make room for new ones.
KEPT = 30


class Request(Model):
    workflow: Workflow
    receipt: conversation.Receipt | None = None
    count: int = Field(ge=1, le=MOST)
    # Rows of your own. Each has the values this kind of data asks for, in order.
    inputs: list[list[str]] | None = Field(default=None, max_length=MOST)
    spendCap: float = Field(ge=0, le=1000)
    callCap: int = Field(ge=1, le=MOST * 40)


def view(test):
    return {k: test[k] for k in ("id", "status", "error", "startedAt", "calls", "callCap", "spend", "spendCap", "pretended", "trace", "workflow")} | {"activity": test.get("activity"), "series": list(test.get("series", {}).values()), "skipped": test.get("skipped", [])}


def trace(test):
    return runner.node(dict(action="run", workflow=test["workflow"], items=test["items"], answers=test["answers"], pretend=test["pretend"]))


def start(db, user, body, catalog):
    require(not db.sql("SELECT 1 FROM jobs WHERE tenant=?", user).fetchone(), "Something is already running. Wait for it to finish, or stop it.")
    available = {p["id"]: p for p in adapters.providers(db, user, catalog) if p["credential"] != "missing"}
    workflow = body.workflow.plain()
    plan = tiers.limits(db, user)
    tiers.check_workflow(plan, workflow)
    require(body.inputs is None or len(body.inputs) == body.count, "The input rows must match the requested item count.")
    require(body.count <= plan["testItems"], f"{plan['name']} allows {plan['testItems']} items per live workflow test.", 403)
    parts = [c for c in workflow["components"] if c["type"] == "source"]
    called = {c["id"]: available[c["provider"]] for c in parts if c["provider"] in available}
    require(called, "None of these sources can be called from here. Rehearse the workflow instead, or add a service that is ready.")
    kinds = {p["workload"] for p in called.values()}
    require(len(kinds) == 1, "These sources give different kinds of data, so the same item can’t be sent to all of them. Test one kind at a time.")
    group = kinds.pop()
    ids = [p["id"] for p in called.values()]
    lookups = adapters.GROUPS[group][1]
    equity = workflow.get("equity")
    if equity:
        require(group == equities.GROUP and not body.inputs and body.count == len(equity["symbols"]),
                "The workflow’s tickers are the input rows. Use one item per symbol.")
        require([c["items"] for c in workflow["components"] if c["type"] == "input"] == [body.count],
                "Use one input with the same count as the ticker list.")
        require(not any(c["type"] == "review" for c in workflow["components"]), "Remove the simulated review before executing a stock pipeline.")
        try:
            equities.validate(equity, [c["provider"] for c in parts])
        except ValueError:
            require(False, "Use valid YYYY-MM-DD dates.")
        rows = [(s, equities.inputs(equity, s, ids[0])) for s in equity["symbols"]]
    elif body.inputs:
        require(all(len(row) == len(lookups) for row in body.inputs), "Each line needs " + " and ".join(lookups) + ", separated by a comma.")
        rows = [(", ".join(row), dict(zip(lookups, row))) for row in body.inputs]
    else:
        rows = samples.inputs(group)[:body.count]
    items = []
    for n, (key, values) in enumerate(rows):
        try:
            items.append(dict(id=key if key not in [i["id"] for i in items] else f"{key} ({n + 1})", input=values if equity else adapters.normalize(group, values, ids)))
        except ValueError:
            require(False, "Use valid YYYY-MM-DD dates.")
    test = dict(id=uid(), status="queued", error=None, startedAt=now(), calls=0, callCap=body.callCap, spend=0, spendCap=body.spendCap, workflow=workflow, items=items, group=group,
                providers=called, bindings={p["id"]: db.get(user, "keys", p["id"])["version"] for p in called.values() if p["auth"] != "none"},
                pretend={c["id"]: c["passRate"] for c in parts if c["id"] not in called}, pretended=[c["id"] for c in parts if c["id"] not in called], answers={})
    if equity:
        test.update(series={}, skipped=[], pretend={}, pretended=[], receipt=body.receipt.model_dump() if body.receipt else None)
        for c in parts:
            if c["id"] in called:
                continue
            test["skipped"].append(c["provider"])
            for item in items:
                test["answers"][f"{c['id']}|{item['id']}"] = dict(ok=False, values={}, ms=0, micros=0, outcome="unavailable")
    test["trace"] = trace(test)
    db.put(user, "tests", test["id"], test)
    for old in sorted(db.all(user, "tests"), key=lambda t: t["startedAt"], reverse=True)[KEPT:]:
        db.sql("DELETE FROM records WHERE tenant=? AND kind='tests' AND id=?", user, old["id"])
    db.sql("INSERT INTO jobs(tenant,id,created) VALUES(?,?,?)", user, test["id"], now())
    return view(test)


def finish(db, user, test, status, error=None):
    test.pop("reservation", None)
    test.pop("activity", None)
    test.update(status=status, error=error)
    if test.get("receipt"):
        conversation.record_pipeline(db, user, test)
    db.put(user, "tests", test["id"], test)
    db.sql("DELETE FROM jobs WHERE tenant=? AND id=?", user, test["id"])


def execute(user, tid, lease, stop):
    while not stop.is_set():
        with transaction(True) as db:
            if not runner.holds(db, user, tid, lease):
                return
            db.sql("UPDATE jobs SET expires=? WHERE id=?", time.time() + runner.LEASE_SECONDS, tid)
            test = db.get(user, "tests", tid)
            if test.get("reservation"):
                return finish(db, user, test, "failed", "A call was interrupted. It may have been charged. Start the test again.")
            if test.get("cancel"):
                return finish(db, user, test, "stopped", "You stopped it.")
            missing = test["trace"]["missing"]
            if not missing:
                return finish(db, user, test, "done")
            step = next((m for m in missing if f"{m['source']}|{m['item']}" not in test["answers"]), None)
            if step:
                provider = test["providers"][step["source"]]
                amount = micros(test["spend"]) + micros(provider["pricePerCall"])
                if test["calls"] >= test["callCap"] or amount > micros(test["spendCap"]):
                    return finish(db, user, test, "stopped", "It reached the limit you approved.")
                key = resolve_key(db, user, provider["id"], test["bindings"].get(provider["id"]))
                delay = runner.quota(db, provider["id"], user)
                if delay:
                    activity = f"Waiting for {provider['name']}’s rate limit"
                    if test.get("activity") != activity:
                        test["activity"] = activity
                        db.put(user, "tests", tid, test)
                else:
                    test["activity"] = f"Calling {provider['name']}"
                    if params := test["workflow"].get("equity"):
                        series_id = f"{step['source']}|{step['item']}"
                        previous = test["series"].get(series_id)
                        interval = "native daily check" if previous else params["interval"]
                        test["activity"] += f" · {step['item']} · {interval}"
                    test.update(status="running", spend=amount / 1e6, calls=test["calls"] + 1, reservation=step)
                    db.put(user, "tests", tid, test)
            else:
                test["activity"] = "Checking answers and routing fallbacks"
                db.put(user, "tests", tid, test)
        if not step:
            # Everyone asked so far has answered. See who that leaves.
            latest = trace(test)
            with transaction(True) as db:
                if not runner.holds(db, user, tid, lease):
                    return
                test = db.get(user, "tests", tid)
                test["trace"] = latest
                db.put(user, "tests", tid, test)
            continue
        if delay:
            stop.wait(min(delay, 0.5))
            continue
        item = next(i for i in test["items"] if i["id"] == step["item"])
        values = item["input"]
        if params:
            day = previous["bars"][-1]["timestamp"][:10] if previous and params["start"] == "latest" else None
            values = equities.inputs(params, step["item"], provider["id"], bool(previous), day)
        seen = adapters.observe(provider, dict(input=values, truth=None), dict(fields=[f for f in adapters.fields(test["group"]) if f["id"] in provider["mapping"]], acceptance="checks"), key)
        if params:
            if previous:
                equities.reconcile(previous, seen)
                record = previous
            else:
                record = equities.inspect(params, provider["id"], step["item"], seen)
        with transaction(True) as db:
            if not runner.holds(db, user, tid, lease):
                return
            test = db.get(user, "tests", tid)
            test.pop("reservation", None)
            test["spend"] = (amount - micros(provider["pricePerCall"]) + micros(seen["cost"])) / 1e6
            runner.note_latency(db, provider["id"], seen["latencyMs"])
            answer = dict(ok=seen["passedChecks"], values=seen["values"], ms=seen["latencyMs"], micros=micros(seen["cost"]), outcome=seen["outcome"])
            if params:
                record["micros"] = record.get("micros", 0) + answer["micros"]
                test["series"][series_id] = record
                if not previous and params["reconcileDaily"] and record["derived"].get("1d"):
                    # Leave this item outstanding. The next loop must reserve the
                    # native daily call under the same cap before sending it.
                    record["dailyOutcome"] = "pending"
                    db.put(user, "tests", tid, test)
                    continue
                ok = record["outcome"] == "usable"
                answer.update(ok=ok, values=record["bars"][-1]["values"] if ok else {},
                              ms=record["latencyMs"], micros=record["micros"], outcome=record["outcome"])
            test["answers"][f"{step['source']}|{step['item']}"] = answer
            db.put(user, "tests", tid, test)
