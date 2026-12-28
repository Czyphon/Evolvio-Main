"""Bounded, cancellable matched runs. Never retry an ambiguous dispatch."""
import json
import logging
import os
from pathlib import Path
import subprocess
import threading
import time
from fastapi import HTTPException

from . import adapters, tiers
from .spec import micros
from .store import transaction, uid, now, resolve_key, require

ROOT = Path(__file__).resolve().parents[1]
slots = threading.BoundedSemaphore(2)
LEASE_SECONDS = 120


# Calls each provider allows in a day, and the seconds to leave between them.
DAILY = {"alpha-vantage": 25, "twelve-data": 800, "newsapi": 100, "gnews": 100, "the-news-api": 25}
PACE = {"twelve-data": 8, "alpha-vantage": 15, "kraken": 1.1, "crossref": 1.1,
        "free-dictionary": 3.7, "gnews": 1.1, "newsapi": 1.1, "the-news-api": 1.1,
        "google-finance": 2, "yahoo-finance": 2}
daily_limit = lambda pid: DAILY.get(pid, 2000)
pace = lambda pid: PACE.get(pid, 0.6)


def node(payload):
    """Runs the shared TypeScript engine once. It has no network or credential access."""
    with slots:
        process = subprocess.run(
            ["node", str(ROOT / "backend" / "replay.mjs")],
            input=json.dumps(payload, allow_nan=False).encode(), capture_output=True, timeout=18, check=True,
            env={k: v for k, v in os.environ.items() if k.upper() in ("PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP")})
    return json.loads(process.stdout)


def analyze(action, spec, cases, goal=None, policy=None, routes=None):
    if action != "validate":
        cases = [r for r in cases if r["split"] == "training"]
    return node(dict(action=action, spec=spec, cases=cases, goal=goal or spec["goal"], policy=policy, routes=routes, at=now()))


def evidence(db, user, run):
    rows = db.get(user, "cases", run["evaluationId"])
    for record in db.all(user, "observations/" + run["id"]):
        rows[record["index"]]["observations"].append(record["observation"])
    return rows


def summary(db, user, ev, run=None):
    spec = ev["spec"]
    if ev.get("aside"):
        # It belongs to a workflow or another run, so it isn't listed.
        db.put(user, "evaluations", ev["id"], ev)
        return
    db.put(user, "summaries", ev["id"], dict(id=ev["id"], name=spec["name"], createdAt=ev["createdAt"],
           result=ev["result"], headline=ev["result"].replace("_", " ").capitalize(),
           providers=[dict(id=p["id"], name=p["name"]) for p in spec["providers"]],
           inputs=spec["inputs"], spend=run["progress"]["spend"] if run else None))
    db.put(user, "evaluations", ev["id"], ev)


def show_keys(db, user, providers):
    """Marks the ones that were saved without a key and have one now."""
    for p in providers:
        if p["credential"] == "missing" and (db.get(user, "keys", p["id"], True) or {}).get("ciphertext"):
            p["credential"] = "set"


def bind_keys(db, user, ev, providers):
    """Ties an evaluation saved without a key to the one there is now. A key that is already bound never changes."""
    waiting = [p for p in providers if p["credential"] == "missing"]
    if not waiting:
        return
    show_keys(db, user, waiting)
    missing = [p["name"] for p in waiting if p["credential"] == "missing"]
    require(not missing, "Add a key for " + " and ".join(filter(None, [", ".join(missing[:-1]), *missing[-1:]])) + " to run this. The evaluation is saved.")
    db.put(user, "bindings", ev["id"], db.get(user, "bindings", ev["id"]) | {p["id"]: db.get(user, "keys", p["id"])["version"] for p in waiting})
    db.put(user, "evaluations", ev["id"], ev)


def launch(db, user, ev, cap, call_cap):
    spec = ev["spec"]
    tiers.check_spec(db, user, spec)
    if ev["runId"]:
        current = db.get(user, "runs", ev["runId"])
        if current["status"] in ("queued", "running", "done"):
            return current
    require(not db.sql("SELECT 1 FROM jobs WHERE tenant=?", user).fetchone(), "A run is already active.")
    require(db.sql("SELECT count(*) FROM jobs").fetchone()[0] < 20, "The queue is full. Try again later.")
    micros(cap)
    bind_keys(db, user, ev, spec["providers"])
    for pid, version in db.get(user, "bindings", ev["id"]).items():
        resolve_key(db, user, pid, version)
    spent = [p["name"] for p in spec["providers"] if used_today(db, p["id"], user) >= daily_limit(p["id"])]
    require(not spent, f"Today’s allowance for {', '.join(spent)} is used up. Try again tomorrow.")
    total = spec["estimate"]["calls"]
    progress = dict(callsDone=0, callsTotal=total, spend=0,
                    providers=[dict(providerId=p["id"], done=0, total=spec["inputs"], usable=0)
                               for p in spec["providers"]])
    rid = uid()
    run = dict(id=rid, evaluationId=ev["id"], specVersion=1, status="queued", stopReason=None, spendCap=cap,
               callCap=min(total, call_cap), startedAt=now(), finishedAt=None, progress=progress, benchmark=None, error=None)
    ev.update(result="running", runId=rid)
    db.put(user, "runs", rid, run)
    summary(db, user, ev, run)
    db.sql("INSERT INTO jobs(tenant,id,created) VALUES(?,?,?)", user, rid, now())
    return run


def finish(db, user, run, status, reason=None, error=None, result=None):
    run["progress"].pop("activity", None)
    run.update(status=status, stopReason=reason, finishedAt=now(), error=error)
    db.put(user, "runs", run["id"], run)
    ev = db.get(user, "evaluations", run["evaluationId"])
    ev.update(result=result or status)
    summary(db, user, ev, run)
    db.sql("DELETE FROM jobs WHERE tenant=? AND id=?", user, run["id"])


def claim():
    with transaction(True) as db:
        row = db.sql("SELECT tenant,id FROM jobs WHERE expires<? ORDER BY created LIMIT 1", time.time()).fetchone()
        if not row:
            return None
        user, rid = row
        lease = uid()
        db.sql("UPDATE jobs SET lease=?,expires=? WHERE id=?", lease, time.time()+LEASE_SECONDS, rid)
        return user, rid, lease


def holds(db, user, rid, lease):
    return db.sql("SELECT 1 FROM jobs WHERE tenant=? AND id=? AND lease=?", user, rid, lease).fetchone()


def expected_seconds(db, pid):
    """How long one answer tends to take. A cautious guess until this service has seen a few."""
    seen = db.get("_service", "latency", pid, True)
    return seen["ms"] / 1000 if seen else 1.2


def note_latency(db, pid, ms):
    seen = db.get("_service", "latency", pid, True)
    db.put("_service", "latency", pid, {"ms": round(ms if not seen else seen["ms"] * 0.8 + ms * 0.2, 1)})


def used_today(db, pid, user):
    usage = db.get(user, "quota", pid, True) or {}
    return usage.get("count", 0) if usage.get("date") == now()[:10] else 0


def quota(db, pid, user):
    # A single shared pace across jobs, and daily ceilings per credential workspace.
    at = time.time()
    day = now()[:10]
    global_usage = db.get("_service", "pace", pid, True) or {}
    wait = global_usage.get("next", 0) - at
    if wait > 0:
        return wait
    count = used_today(db, pid, user)
    require(count < daily_limit(pid), "Daily demo quota reached. Try a smaller workload tomorrow.")
    if pid == "google-finance":
        month = day[:7]
        monthly = db.get(user, "quota", "serpapi-month", True) or {}
        searches = monthly["count"] if monthly.get("month") == month else 0
        require(searches < 250, "Monthly SerpApi demo allowance reached.")
        db.put(user, "quota", "serpapi-month", dict(month=month, count=searches+1))
    db.put("_service", "pace", pid, {"next": at + pace(pid)})
    db.put(user, "quota", pid, dict(date=day, count=count+1))
    return 0


def execute(user, rid, lease, stop):
    with transaction() as db:
        trying = bool(db.get(user, "tests", rid, True))
    if trying:
        from . import testing
        return testing.execute(user, rid, lease, stop)
    with transaction() as db:
        run = db.get(user, "runs", rid)
        eid = run["evaluationId"]
        spec = db.get(user, "evaluations", eid)["spec"]
        cases = db.get(user, "cases", eid)
        bindings = db.get(user, "bindings", eid)
    providers = spec["providers"]
    while not stop.is_set():
        with transaction(True) as db:
            if not holds(db, user, rid, lease):
                return
            db.sql("UPDATE jobs SET expires=? WHERE id=?", time.time()+LEASE_SECONDS, rid)
            run = db.get(user, "runs", rid)
            progress = run["progress"]
            n = progress["callsDone"]
            if run.get("reservation"):
                finish(db, user, run, "failed", error="A dispatch was interrupted. Its cost is reserved. Check the account before starting again.")
                return
            if run.get("cancel"):
                finish(db, user, run, "stopped", "cancelled")
                return
            if n == progress["callsTotal"]:
                progress["activity"] = "Scoring responses and checking coverage"
                db.put(user, "runs", rid, run)
                break
            index, offset = divmod(n, len(providers))
            slot = (index + offset) % len(providers)
            p = providers[slot]
            pid = p["id"]
            amount = micros(progress["spend"]) + micros(p["pricePerCall"])
            if n >= run["callCap"] or amount > micros(run["spendCap"]):
                finish(db, user, run, "stopped", "call_cap" if n >= run["callCap"] else "spend_cap")
                return
            key = resolve_key(db, user, pid, bindings.get(pid))
            delay = quota(db, pid, user)
            if delay:
                activity = f"Waiting for {p['name']}’s rate limit"
                if progress.get("activity") != activity:
                    progress["activity"] = activity
                    db.put(user, "runs", rid, run)
            else:
                progress["activity"] = f"Calling {p['name']} · input {index + 1} of {len(cases)}"
                progress["spend"] = amount / 1e6
                run.update(status="running", reservation=dict(at=now(), provider=pid, index=index))
                db.put(user, "runs", rid, run)
        if delay:
            stop.wait(min(delay, 0.5))
            continue
        observation = adapters.observe(p, cases[index], spec, key)
        with transaction(True) as db:
            if not holds(db, user, rid, lease):
                return
            run = db.get(user, "runs", rid)
            run.pop("reservation")
            progress = run["progress"]
            progress["spend"] = (amount - micros(p["pricePerCall"]) + micros(observation["cost"])) / 1e6
            progress["callsDone"] += 1
            progress["providers"][slot]["done"] += 1
            if cases[index]["split"] == "training" and observation["outcome"] == "usable":
                progress["providers"][slot]["usable"] += 1
            db.put(user, "observations/" + rid, f"{n:04}", dict(index=index, observation=observation))
            note_latency(db, pid, observation["latencyMs"])
            db.put(user, "runs", rid, run)
            if observation["outcome"] == "rate_limited":
                db.put("_service", "pace", pid, {"next": time.time()+60})
                finish(db, user, run, "failed", error="Rate limited. The attempt was recorded. Check your plan and try a smaller run later.")
                return
    else:
        return
    with transaction() as db:
        rows = evidence(db, user, run)
    measured = analyze("measure", spec, rows)
    group = providers[0]["workload"]
    measured["benchmark"]["warnings"].append(adapters.GROUPS[group][-1])
    with transaction(True) as db:
        if holds(db, user, rid, lease):
            run = db.get(user, "runs", rid)
            if run.get("cancel"):
                finish(db, user, run, "stopped", "cancelled")
            else:
                run["benchmark"] = measured["benchmark"]
                finish(db, user, run, "done", result=measured["status"])


def worker(stop):
    while not stop.is_set():
        try:
            job = claim()
            if not job:
                stop.wait(1)
                continue
            try:
                execute(*job, stop)
            except Exception as exc:
                logging.error("Benchmark interrupted (%s)", type(exc).__name__)
                message = exc.detail if isinstance(exc, HTTPException) else "Benchmark interrupted. Review the recorded attempts."
                user, rid, lease = job
                with transaction(True) as db:
                    if holds(db, *job):
                        test = db.get(user, "tests", rid, True)
                        if test:
                            from .testing import finish as finish_test
                            finish_test(db, user, test, "failed", message)
                        else:
                            finish(db, user, db.get(user, "runs", rid), "failed", error=message)
        except Exception as exc:
            logging.error("Queue unavailable (%s)", type(exc).__name__)
            stop.wait(3)
