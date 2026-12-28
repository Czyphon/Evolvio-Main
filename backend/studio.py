import os
import re
from threading import Event, Thread
from contextlib import asynccontextmanager
from fastapi import APIRouter, Depends
from pydantic import Field, SecretStr

from . import adapters, runner
from .example import build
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
    callCap: int = Field(ge=1, le=3000)


class Trial(Authorization):
    inputs: dict[str, str]
    mappingVersion: int = Field(ge=1)


class Optimize(Model):
    goal: Goal
    save: bool


def studio(catalog):
    router = APIRouter()

    @router.post("/example")
    def example(user=Depends(owner)):
        return build(user)

    @router.get("/info")
    def info(user=Depends(owner)):
        return dict(name="Benchmark Studio", version="1", fake=False, projects=[dict(id="private", name="My workspace")],
                    limits=dict(inputs=1000, providers=3, segments=5))

    @router.get("/providers")
    def providers(user=Depends(owner)):
        with transaction() as db:
            return dict(providers=adapters.providers(db, user, catalog))

    @router.get("/studio")
    def settings(user=Depends(owner)):
        with transaction() as db:
            return dict(providers=adapters.providers(db, user, catalog), vault=bool(vault()),
                        devWorkspace=user if os.getenv("EVOLVIO_LOCAL_DEV") == "1" else None,
                        workloads=[dict(id=k, name=v[0], lookups=v[1], fields=adapters.fields(k),
                                        examples=[dict(zip(v[1], row)) for row in v[3]], warning=v[4])
                                   for k, v in adapters.GROUPS.items()])

    @router.post("/providers/{pid}/credential")
    def add_credential(pid: str, body: Credential, user=Depends(owner)):
        """Connect a new source without overwriting existing credentials, prices or mappings."""
        require(pid in adapters.KEY_NAMES and adapters.enabled(pid), "Choose an enabled API that requires a key.")
        key = body.key.get_secret_value()
        validate_key(pid, key)
        with transaction(True) as db:
            previous = db.get(user, "keys", pid, True)
            require(not previous or not previous["ciphertext"], "A key is already saved. Refresh or change it in Providers.", 409)
            change_key(db, user, pid, key)
        return {"saved": True}

    @router.post("/providers/{pid}/settings")
    def configure(pid: str, body: Settings, user=Depends(owner)):
        require(pid in adapters.MAPPINGS and adapters.enabled(pid), "Choose an enabled live adapter.")
        micros(body.pricePerCall)
        with transaction(True) as db:
            current = next(p for p in adapters.providers(db, user, catalog) if p["id"] == pid)
            require(body.mapping.keys() == current["mapping"].keys() and all(
                re.fullmatch(r"[A-Za-z0-9_. -]{1,100}", v) for v in body.mapping.values()), "Check the response field paths.")
            if body.revoke or body.key:
                require(pid in adapters.KEY_NAMES, "This API uses no key.")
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
                inputs = adapters.normalize(p["workload"], body.inputs, (pid,))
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
        return observation

    @router.get("/projects/private/evaluations")
    def evaluations(user=Depends(owner)):
        with transaction() as db:
            return dict(evaluations=sorted(db.all(user, "summaries"), key=lambda e: e["createdAt"], reverse=True))

    @router.post("/projects/private/evaluations")
    def create(body: Evaluation, user=Depends(owner)):
        with transaction(True) as db:
            ev, rows = freeze(body, adapters.providers(db, user, catalog))
            bindings = {p["id"]: db.get(user, "keys", p["id"])["version"] for p in ev["spec"]["providers"] if p["auth"] != "none"}
            db.put(user, "bindings", ev["id"], bindings)
            db.put(user, "cases", ev["id"], rows)
            runner.summary(db, user, ev)
        return ev

    @router.get("/evaluations/{eid}")
    def evaluation(eid: str, user=Depends(owner)):
        with transaction() as db:
            return db.get(user, "evaluations", eid)

    @router.post("/evaluations/{eid}/runs")
    def launch(eid: str, body: Authorization, user=Depends(owner)):
        with transaction(True) as db:
            return runner.launch(db, user, db.get(user, "evaluations", eid), body.spendCap, body.callCap)

    @router.post("/evaluations/{eid}/preview/{pid}")
    def preview(eid: str, pid: str, body: Authorization, user=Depends(owner)):
        with transaction(True) as db:
            ev = db.get(user, "evaluations", eid)
            spec = ev["spec"]
            p = next((p for p in spec["providers"] if p["id"] == pid), None)
            require(p and body.callCap == 1 and micros(body.spendCap) == micros(p["pricePerCall"]),
                    "Approve one call at the frozen price.")
            previous = db.get(user, "preview/" + eid, pid, True)
            if previous:
                require("observation" in previous, "This preview was already dispatched. Check your provider account.")
                return previous["observation"]
            require(not ev["runId"], "Previews are only available before the benchmark.")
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
            request.goal.check([p["id"] for p in ev["spec"]["providers"]])
            rows = runner.evidence(db, user, run)
        policy = dict(id=uid(), evaluationId=ev["id"], runId=rid, createdAt=now(), version=len(ev["policies"])+1,
                      goal=request.goal.model_dump(), validation=None, status="untested")
        result = runner.analyze("optimize", ev["spec"], rows, policy["goal"], policy if request.save else None)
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
