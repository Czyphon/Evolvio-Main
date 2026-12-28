import json
import os
import re
import secrets
from typing import Literal
from threading import Event, Thread
from contextlib import asynccontextmanager
from fastapi import APIRouter, Depends
from pydantic import Field, SecretStr

from . import adapters, additions, conversation, planner, runner, testing, tiers
from .example import build
from .graphs import Workflow
from .spec import Evaluation, Goal, Model, freeze, micros
from .store import change_key, initialize, now, owner, require, resolve_key, transaction, uid, vault


@asynccontextmanager
async def lifespan(_app):
    initialize()
    stop = Event()
    thread = Thread(target=runner.worker, args=(stop,), daemon=True)
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join(timeout=2)


class Settings(Model):
    pricePerCall: float = Field(ge=0, le=1000)
    billsFailures: bool
    timeoutMs: int = Field(ge=100, le=30000)
    mapping: dict[str, str]
    capacity: int | None = Field(default=None, ge=1, le=10**9)
    key: SecretStr | None = None
    revoke: bool = False


class Credential(Model):
    key: SecretStr


def validate_key(pid, key):
    require(re.fullmatch(r"[\x21-\x7e]{4,500}", key), "Use a valid API credential.")
    require(pid != "alpaca" or re.fullmatch(r"[^:]+:[^:]+", key), "Enter the Alpaca ID and secret separated by a colon.")


class Authorization(Model):
    spendCap: float = Field(ge=0, le=3_000_000)
    callCap: int = Field(ge=1, le=75000)


class Trial(Authorization):
    inputs: dict[str, str]
    receipt: conversation.Receipt | None = None
    mappingVersion: int = Field(ge=1)


class SavedWorkflow(Model):
    id: str = Field(pattern=r"^[a-z0-9-]{4,64}$")
    workflow: Workflow
    positions: dict[str, dict[str, float]] = Field(default_factory=dict, max_length=80)
    locked: bool | None = None


class WorkflowId(Model):
    id: str = Field(max_length=64)


class Route(Model):
    first: str
    then: str | None


class Optimize(Model):
    goal: Goal
    save: bool
    routes: dict[str, Route] | None = Field(default=None, max_length=8)


class OneMore(Authorization):
    providerId: str = Field(min_length=1, max_length=60)


class Branch(Model):
    providerIds: list[str] = Field(min_length=2, max_length=25)


class OwnApi(Model):
    name: str = Field(min_length=1, max_length=60)
    endpoint: str = Field(min_length=8, max_length=500)
    auth: Literal["none", "bearer", "header", "query"]
    authName: str = Field(max_length=60)
    pricePerCall: float = Field(ge=0, le=1000)
    billsFailures: bool
    timeoutMs: int = Field(ge=100, le=30000)
    mapping: dict[str, str] = Field(max_length=10)
    workload: str
    key: SecretStr | None = None


class TestCall(Model):
    provider: OwnApi
    input: dict[str, str] = Field(max_length=5)
    fields: list[dict[str, str]] = Field(default_factory=list, max_length=20)


def save_workflow(db, user, wid, workflow, positions=None, locked=None):
    tiers.check_workflow(tiers.limits(db, user), workflow)
    require(db.get(user, "workflows", wid, True) or len(db.all(user, "workflows")) < 100, "Delete a saved workflow before adding another.")
    entry = dict(id=wid, updatedAt=now(), workflow=workflow, positions=positions or {}, **({} if locked is None else dict(locked=locked)))
    db.put(user, "workflows", wid, entry)
    return entry


def create_evaluation(db, user, body, catalog):
    """Freezes a new evaluation. Nothing is called until someone approves a run, so a key can still be missing here."""
    tiers.check_benchmark(tiers.limits(db, user), len(body.providerIds), len(body.cases), len({row.segment for row in body.cases}))
    ev, rows = freeze(body, adapters.providers(db, user, catalog))
    bindings = {p["id"]: db.get(user, "keys", p["id"])["version"] for p in ev["spec"]["providers"] if p["credential"] == "set"}
    db.put(user, "bindings", ev["id"], bindings)
    db.put(user, "cases", ev["id"], rows)
    runner.summary(db, user, ev)
    return ev


def make_plan(db, user, body, catalog):
    tiers.check_benchmark(tiers.limits(db, user), len(body.providers))
    return planner.plan(body, *planner.context(db, user, catalog))


def studio(catalog):
    router = APIRouter()

    @router.post("/example")
    def example(user=Depends(owner)):
        return build(user)

    @router.post("/subscription")
    def switch_plan(body: tiers.Selection, user=Depends(owner)):
        with transaction(True) as db:
            db.put(user, "preferences", "plan", {"tier": body.tier})
            return tiers.status(db, user)

    @router.get("/info")
    def info(user=Depends(owner)):
        with transaction() as db:
            state = tiers.status(db, user)
            limits = tiers.PLANS[state["tier"]]
        return dict(name="Built-in service", version="1", fake=False, projects=[dict(id="private", name="My workspace")],
                    subscription=state, limits={k: limits[k] for k in ("inputs", "providers", "segments")}, ownApis=adapters.own_apis())

    @router.get("/providers")
    def providers(user=Depends(owner)):
        with transaction() as db:
            return dict(providers=adapters.providers(db, user, catalog))

    def draft_of(body):
        require(adapters.own_apis(), "Adding your own API is turned off here. It works where Evolvio runs on your own computer.")
        draft = body.model_dump(exclude={"key"})
        adapters.check_own(draft)
        key = body.key.get_secret_value() if body.key else ""
        require(draft["auth"] == "none" or not key or re.fullmatch(r"[\x21-\x7e]{4,500}", key), "Use a valid API credential.")
        return draft, key

    @router.post("/providers")
    def add_own(body: OwnApi, user=Depends(owner)):
        draft, key = draft_of(body)
        with transaction(True) as db:
            known = adapters.providers(db, user, catalog)
            require(sum(bool(p.get("own")) for p in known) < tiers.PLANS["pro"]["providers"], "Remove one of your own APIs before adding another.")
            require(all(p["name"].lower() != draft["name"].lower() for p in known), f"There is already a provider called {draft['name']}.")
            pid = "own-" + "".join(secrets.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(16))
            db.put(user, "own", pid, draft | dict(id=pid, own=True, apiVersion="", mappingVersion=1, capacity=None))
            if key and draft["auth"] != "none":
                change_key(db, user, pid, key)
            return next(p for p in adapters.providers(db, user, catalog) if p["id"] == pid)

    @router.post("/providers/test-call")
    def test_own(body: TestCall, user=Depends(owner)):
        draft, key = draft_of(body.provider)
        try:
            inputs = adapters.normalize(draft["workload"], body.input | {k: v for k, v in adapters.sample_input(draft["workload"]).items() if k not in body.input})
        except ValueError:
            require(False, "Use a valid YYYY-MM-DD date.")
        with transaction(True) as db:
            require(not runner.quota(db, "own", user), "Wait a second before calling again.")
        p = draft | dict(id="own", own=True)
        seen = {}
        def keep(*args):
            seen["status"], seen["body"] = adapters.fetch(*args)
            return seen["status"], seen["body"]
        observed = adapters.observe(p, dict(input=inputs, truth=None), dict(fields=adapters.fields(draft["workload"]), acceptance="checks"), key, keep)
        text = seen.get("body") or ""
        # A service can echo a key back, and nothing here may ever show one.
        for form in ({key, adapters.quote(key, safe="")} if key else ()):
            text = text.replace(form, "[key]")
        try:
            paths = adapters.paths_in(json.loads(text))
        except (ValueError, RecursionError):
            paths = []
        attempt = observed["attempts"][0]
        return dict(httpStatus=seen.get("status"), result=attempt["result"], latencyMs=round(attempt["latencyMs"]), cost=attempt["cost"], body=text[:4000], paths=paths, values=observed["values"])

    @router.post("/providers/{pid}/remove")
    def remove_own(pid: str, user=Depends(owner)):
        with transaction(True) as db:
            require(db.get(user, "own", pid, True), "Only APIs you added can be removed.", 404)
            db.sql("DELETE FROM records WHERE tenant=? AND kind IN ('own','keys','settings') AND id=?", user, pid)
        return {"removed": True}

    @router.get("/studio")
    def settings(user=Depends(owner)):
        with transaction() as db:
            return dict(providers=adapters.providers(db, user, catalog), vault=bool(vault()),
                        devWorkspace=user if os.getenv("EVOLVIO_LOCAL_DEV") == "1" else None,
                        devRoot=str(runner.ROOT) if os.getenv("EVOLVIO_LOCAL_DEV") == "1" else None,
                        workloads=[dict(id=k, name=v[0], lookups=v[1], fields=adapters.fields(k),
                                        examples=[dict(zip(v[1], row)) for row in v[3]], warning=v[4])
                                   for k, v in adapters.GROUPS.items()])

    @router.post("/providers/{pid}/credential")
    def add_credential(pid: str, body: Credential, user=Depends(owner)):
        """Connect a new source without overwriting existing credentials, prices or mappings."""
        key = body.key.get_secret_value()
        validate_key(pid, key)
        with transaction(True) as db:
            own = db.get(user, "own", pid, True) if adapters.own_apis() else None
            require(own["auth"] != "none" if own else pid in adapters.KEY_NAMES and adapters.enabled(pid), "Choose an enabled API that requires a key.")
            previous = db.get(user, "keys", pid, True)
            require(not previous or not previous["ciphertext"], "A key is already saved. Refresh or change it in Providers.", 409)
            change_key(db, user, pid, key)
        return {"saved": True}

    @router.post("/providers/{pid}/settings")
    def configure(pid: str, body: Settings, user=Depends(owner)):
        micros(body.pricePerCall)
        with transaction(True) as db:
            current = next((p for p in adapters.providers(db, user, catalog) if p["id"] == pid), None)
            require(current, "Choose an enabled live adapter.")
            require(body.mapping.keys() == current["mapping"].keys() and all(
                re.fullmatch(r"[A-Za-z0-9_. -]{1,100}", v) for v in body.mapping.values()), "Check the response field paths.")
            if body.revoke or body.key:
                require(current["auth"] != "none", "This API uses no key.")
                key = "" if body.revoke else body.key.get_secret_value()
                if not body.revoke:
                    validate_key(pid, key)
                change_key(db, user, pid, key)
            config = body.model_dump(exclude={"key", "revoke", "capacity"})
            config.update(mappingVersion=current["mappingVersion"]+1, capacity=body.capacity)
            db.put(user, "settings", pid, config)
        return {"saved": True}

    @router.post("/providers/{pid}/trial")
    def trial(pid: str, body: Trial, user=Depends(owner)):
        with transaction(True) as db:
            p = next((p for p in adapters.providers(db, user, catalog) if p["id"] == pid), None)
            require(p and p["mappingVersion"] == body.mappingVersion and body.callCap == 1
                    and micros(body.spendCap) == micros(p["pricePerCall"]), "Review the current price and approve one lookup.")
            require(p["credential"] != "missing", "Configure a key before testing this provider.")
            try:
                inputs = adapters.normalize(p["workload"], body.inputs, (pid,), trial=True)
            except ValueError:
                require(False, "Use a valid YYYY-MM-DD date.")
            version = db.get(user, "keys", pid)["version"] if p["auth"] != "none" else None
            key = resolve_key(db, user, pid, version)
            require(not runner.quota(db, pid, user), "Provider rate limit. Wait before testing again.")
            attempt = uid()
            record = dict(at=now(), provider=pid, action="trial", reserved=body.spendCap)
            db.put(user, "audit", attempt, record)
        fields = [f for f in adapters.fields(p["workload"]) if f["id"] in p["mapping"]]
        observation = adapters.observe(p, dict(input=inputs, truth=None), dict(fields=fields, acceptance="checks"), key)
        with transaction(True) as db:
            if db.get(user, "audit", attempt, True):
                db.put(user, "audit", attempt, record | dict(outcome=observation["outcome"], cost=observation["cost"]))
                if body.receipt and pid in ("yahoo-finance", "alpaca"):
                    conversation.record_trial(db, user, body.receipt, inputs, observation)
        return observation

    @router.get("/projects/private/evaluations")
    def evaluations(user=Depends(owner)):
        with transaction() as db:
            return dict(evaluations=sorted(db.all(user, "summaries"), key=lambda e: e["createdAt"], reverse=True))

    @router.post("/projects/private/evaluations")
    def create(body: Evaluation, user=Depends(owner)):
        with transaction(True) as db:
            return create_evaluation(db, user, body, catalog)

    @router.post("/plans")
    def plan(body: planner.Request, user=Depends(owner)):
        with transaction() as db:
            return make_plan(db, user, body, catalog)

    @router.get("/workflows")
    def workflows(user=Depends(owner)):
        with transaction() as db:
            return dict(workflows=sorted(db.all(user, "workflows"), key=lambda w: w["updatedAt"], reverse=True))

    @router.post("/workflows/save")
    def keep_workflow(body: SavedWorkflow, user=Depends(owner)):
        with transaction(True) as db:
            return save_workflow(db, user, body.id, body.workflow.plain(), body.positions, body.locked)

    @router.post("/workflows/delete")
    def delete_workflow(body: WorkflowId, user=Depends(owner)):
        with transaction(True) as db:
            db.sql("DELETE FROM records WHERE tenant=? AND kind='workflows' AND id=?", user, body.id)
        return {"deleted": True}

    @router.post("/tests")
    def test_workflow(body: testing.Request, user=Depends(owner)):
        with transaction(True) as db:
            return testing.start(db, user, body, catalog)

    @router.get("/tests/{tid}")
    def workflow_test(tid: str, user=Depends(owner)):
        with transaction() as db:
            return testing.view(db.get(user, "tests", tid))

    @router.post("/tests/{tid}/stop")
    def stop_test(tid: str, user=Depends(owner)):
        with transaction(True) as db:
            test = db.get(user, "tests", tid)
            if test["status"] in ("queued", "running"):
                test["cancel"] = True
                db.put(user, "tests", tid, test)
            return testing.view(test)

    @router.get("/evaluations/{eid}")
    def evaluation(eid: str, user=Depends(owner)):
        with transaction() as db:
            ev = db.get(user, "evaluations", eid)
            runner.show_keys(db, user, ev["spec"]["providers"])
            return ev

    @router.post("/evaluations/{eid}/runs")
    def launch(eid: str, body: Authorization, user=Depends(owner)):
        with transaction(True) as db:
            return runner.launch(db, user, db.get(user, "evaluations", eid), body.spendCap, body.callCap)

    @router.post("/evaluations/{eid}/preview/{pid}")
    def preview(eid: str, pid: str, body: Authorization, user=Depends(owner)):
        with transaction(True) as db:
            ev = db.get(user, "evaluations", eid)
            spec = ev["spec"]
            tiers.check_spec(db, user, spec)
            p = next((p for p in spec["providers"] if p["id"] == pid), None)
            require(p and body.callCap == 1 and micros(body.spendCap) == micros(p["pricePerCall"]),
                    "Approve one call at the frozen price.")
            previous = db.get(user, "preview/" + eid, pid, True)
            if previous:
                require("observation" in previous, "This preview was already dispatched. Check your provider account.")
                return previous["observation"]
            require(not ev["runId"], "Previews are only available before the benchmark.")
            runner.bind_keys(db, user, ev, [p])
            key = resolve_key(db, user, pid, db.get(user, "bindings", eid).get(pid))
            require(not runner.quota(db, pid, user), "Provider rate limit. Try again in a minute.")
            db.put(user, "preview/" + eid, pid, dict(at=now(), reserved=body.spendCap))
        observation = adapters.observe(p, spec["preview"][0], spec, key)
        with transaction(True) as db:
            db.get(user, "evaluations", eid)
            db.put(user, "preview/" + eid, pid, dict(observation=observation))
        return observation

    @router.get("/runs/{rid}")
    def status(rid: str, user=Depends(owner)):
        with transaction() as db:
            return db.get(user, "runs", rid)

    @router.post("/runs/{rid}/cancel")
    def cancel(rid: str, user=Depends(owner)):
        with transaction(True) as db:
            run = db.get(user, "runs", rid)
            if run["status"] in ("running", "queued"):
                run["cancel"] = True
                db.put(user, "runs", rid, run)
            return run

    @router.get("/runs/{rid}/cases")
    def cases(rid: str, user=Depends(owner)):
        with transaction() as db:
            run = db.get(user, "runs", rid)
            exposed = db.get(user, "validated", rid, True)
            rows = runner.evidence(db, user, run)
            visible = [row for row in rows if exposed or row["split"] == "training"]
            return dict(cases=visible, withheld=len(rows)-len(visible))

    @router.post("/runs/{rid}/optimize")
    def optimize(rid: str, request: Optimize, user=Depends(owner)):
        with transaction() as db:
            run = db.get(user, "runs", rid)
            require(run["status"] == "done", "Complete the benchmark first.")
            ev = db.get(user, "evaluations", run["evaluationId"])
            if request.save:
                tiers.check_spec(db, user, ev["spec"])
            request.goal.check([p["id"] for p in ev["spec"]["providers"]])
            rows = runner.evidence(db, user, run)
        policy = dict(id=uid(), evaluationId=ev["id"], runId=rid, createdAt=now(), version=len(ev["policies"])+1,
                      goal=request.goal.model_dump(), validation=None, status="untested")
        routes = {k: r.model_dump() for k, r in request.routes.items()} if request.routes else None
        if routes:
            allowed = set(request.goal.allowed)
            require(routes.keys() == {s["id"] for s in ev["spec"]["segments"]}, "Choose a route for every segment.")
            require(all(r["first"] in allowed and (r["then"] is None or (r["then"] in allowed and r["then"] != r["first"] and request.goal.maxCalls == 2)) for r in routes.values()),
                    "This route uses a provider or a second call the goal doesn’t allow.")
        result = runner.analyze("optimize", ev["spec"], rows, policy["goal"], policy if request.save else None, routes)
        require(not (request.save and routes) or result["status"] == "route_found", "This route doesn’t meet the goal, so it can’t be frozen.")
        result.update(runId=rid)
        saved = result.setdefault("policy", None)
        if saved:
            with transaction(True) as db:
                ev = db.get(user, "evaluations", run["evaluationId"])
                require(len(ev["policies"])+1 == saved["version"], "Another policy was just frozen. Reload before continuing.")
                require(not db.get(user, "validated", rid, True), "The holdout has been used. Create a fresh evaluation to test another policy.")
                db.put(user, "policies", saved["id"], saved)
                ev["policies"].insert(0, {k: saved[k] for k in ("id", "createdAt", "version", "status")})
                ev["result"] = "untested"
                runner.summary(db, user, ev, run)
        return result

    @router.get("/runs/{rid}/additions")
    def added(rid: str, user=Depends(owner)):
        with transaction() as db:
            found = additions.load(db, user, rid)
        return additions.answer(found)

    @router.post("/runs/{rid}/additions")
    def add_to_run(rid: str, body: OneMore, user=Depends(owner)):
        with transaction(True) as db:
            return additions.start(db, user, body, catalog, rid)

    @router.post("/benchmarks")
    def benchmark_alone(body: OneMore, user=Depends(owner)):
        with transaction(True) as db:
            return additions.start(db, user, body, catalog)

    @router.post("/runs/{rid}/branch")
    def branch(rid: str, body: Branch, user=Depends(owner)):
        with transaction() as db:
            found = additions.load(db, user, rid)
            tiers.check_benchmark(tiers.limits(db, user), len(body.providerIds), found["spec"]["inputs"], len(found["spec"]["segments"]))
            used = bool(db.get(user, "validated", rid, True))
        return additions.branch(user, found, body.providerIds, used)

    @router.get("/policies/{pid}")
    def policy(pid: str, user=Depends(owner)):
        with transaction() as db:
            return db.get(user, "policies", pid)

    @router.post("/policies/{pid}/validate")
    def validate(pid: str, user=Depends(owner)):
        with transaction() as db:
            policy = db.get(user, "policies", pid)
            if policy["validation"]:
                return policy
            run = db.get(user, "runs", policy["runId"])
            ev = db.get(user, "evaluations", policy["evaluationId"])
            tiers.check_spec(db, user, ev["spec"])
            require(ev["spec"]["holdout"], "This evaluation has no holdout.")
            rows = runner.evidence(db, user, run)
        result = runner.analyze("validate", ev["spec"], rows, policy["goal"], policy)
        with transaction(True) as db:
            exposed = db.get(user, "validated", run["id"], True)
            if exposed == pid:
                return db.get(user, "policies", pid)
            require(not exposed, "This holdout was already used. Create a fresh evaluation.")
            db.put(user, "validated", run["id"], pid)
            policy.update(validation=result, status=result["verdict"])
            policy["document"]["status"] = policy["status"]
            db.put(user, "policies", pid, policy)
            ev = db.get(user, "evaluations", policy["evaluationId"])
            for entry in ev["policies"]:
                if entry["id"] == pid:
                    entry["status"] = policy["status"]
            ev["result"] = "not_enough_data" if policy["status"] == "inconclusive" else policy["status"]
            runner.summary(db, user, ev, run)
        return policy

    @router.post("/workspace/clear")
    def clear(user=Depends(owner)):
        with transaction(True) as db:
            require(not db.sql("SELECT 1 FROM jobs WHERE tenant=?", user).fetchone(), "Cancel the active run first.")
            db.sql("DELETE FROM records WHERE tenant=? AND kind<>'quota'", user)
        return {"cleared": True}

    return router
