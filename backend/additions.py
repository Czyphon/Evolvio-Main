"""One more provider on inputs that were already used. The run it is compared with never changes."""
from . import adapters, planner, runner, samples, tiers
from .spec import micros
from .store import now, require, transaction, uid


def _start(db, user, provider, spec, rows, base, body):
    """A run of its own with a single provider, so caps, reservations, quotas and cancelling all work as they always do."""
    n = len(rows)
    spec = spec | dict(frozenAt=now(), providers=[provider], goal=spec["goal"] | dict(allowed=[provider["id"]]),
                       estimate=dict(calls=n, usd=n * micros(provider["pricePerCall"]) / 1e6))
    ev = dict(id=uid(), projectId="private", createdAt=now(), result="ready", spec=spec, runId=None, policies=[], aside=dict(base=base))
    db.put(user, "bindings", ev["id"], {provider["id"]: db.get(user, "keys", provider["id"])["version"]} if provider["auth"] != "none" else {})
    db.put(user, "cases", ev["id"], [{k: r[k] for k in ("id", "input", "truth", "segmentId", "split")} | dict(observations=[]) for r in rows])
    run = runner.launch(db, user, ev, body.spendCap, body.callCap)
    if base:
        db.put(user, "additions", base, [*(db.get(user, "additions", base, True) or []), dict(evaluation=ev["id"], run=run["id"])])
    return run


def start(db, user, body, catalog, rid=None):
    provider = next((p for p in adapters.providers(db, user, catalog) if p["id"] == body.providerId), None)
    require(provider, "This provider isn’t available here.")
    require(provider["credential"] != "missing", f"Add a key for {provider['name']} first.")
    if not rid:
        # Nothing to match yet, so it gets ordinary public inputs. Everything added later is given the same ones.
        group = provider["workload"]
        left = runner.daily_limit(provider["id"]) - runner.used_today(db, provider["id"], user)
        inputs = samples.inputs(group)[:max(0, min(40, left))]
        require(inputs, "Today’s allowance for this service is used up. Try again tomorrow.")
        size = len(inputs)
        rows = [dict(id=key, input=adapters.normalize(group, value, [provider["id"]]), truth=None, segmentId="s1", split="training") for key, value in inputs]
        spec = dict(version=1, name=provider["name"], useCase="", fields=adapters.fields(group), acceptance="checks", segmentBy=None, monthlyInputs=10_000, splitBy="entity",
                    segments=[dict(id="s1", label="All", inputs=size, training=size, holdout=0)], inputs=size, training=size, holdout=0, duplicatesRemoved=0, withoutTruth=size,
                    preview=[dict(id=r["id"], input=r["input"], segment="All", at=None, truth=None) for r in rows[:5]],
                    goal=dict(objective="cost", minUsable=planner.Request.model_fields["qualityPercent"].default / 100, maxCostPer1k=None, deadlineMs=None, maxCalls=1))
        return _start(db, user, provider, spec, rows, None, body)
    found = load(db, user, rid)
    require(found["run"]["status"] == "done", "Finish the benchmark before adding to it.")
    require(found["run"]["benchmark"]["provenance"] == "measured", "This result is simulated, so a real service can’t be compared with it. Run a real benchmark first.")
    require(not found["running"], "Another service is being benchmarked. Wait for it to finish, or stop it.")
    require(all(p["id"] != provider["id"] for p in found["providers"]), f"{provider['name']} has already been benchmarked on these inputs.")
    tiers.check_benchmark(tiers.limits(db, user), len(found["providers"]) + 1, found["spec"]["inputs"], len(found["spec"]["segments"]))
    require(provider["workload"] == found["spec"]["providers"][0].get("workload"), "Choose a service for the same kind of data.")
    needed = [f["label"] for f in found["spec"]["fields"] if f["required"] and f["id"] not in provider["mapping"]]
    require(not needed, f"{provider['name']} doesn’t give {', '.join(needed).lower()}, which this evaluation requires.")
    return _start(db, user, provider, found["spec"], found["rows"], rid, body)


def load(db, user, rid):
    """The run, with every answer recorded for its inputs since."""
    run = db.get(user, "runs", rid)
    spec = db.get(user, "evaluations", run["evaluationId"])["spec"]
    rows = runner.evidence(db, user, run)
    providers, running = list(spec["providers"]), run if run["status"] in ("queued", "running") else None
    for link in db.get(user, "additions", rid, True) or []:
        other = db.get(user, "runs", link["run"])
        if other["status"] in ("queued", "running"):
            running = other
        elif other["status"] == "done":
            providers += db.get(user, "evaluations", link["evaluation"])["spec"]["providers"]
            for row, more in zip(rows, runner.evidence(db, user, other), strict=True):
                row["observations"] += more["observations"]
    return dict(run=run, spec=spec, rows=rows, providers=providers, running=running)


def answer(found):
    done = found["run"]["status"] == "done"
    training = [r for r in found["rows"] if r["split"] == "training"] if done else []
    result = dict(providers=found["providers"][len(found["spec"]["providers"]):] if done else [], running=found["running"], benchmark=None, cases=training)
    if done:
        result["benchmark"] = runner.analyze("measure", found["spec"] | dict(providers=found["providers"]), training)["benchmark"] | dict(provenance=found["run"]["benchmark"]["provenance"])
    return result


def branch(user, found, ids, used):
    """A new evaluation from recorded answers. `used` means the set-aside inputs have been looked at, so they can't be a fair test again."""
    run, spec = found["run"], found["spec"]
    require(run["status"] == "done", "Finish the benchmark first.")
    chosen = [p for p in found["providers"] if p["id"] in ids]
    require(len(chosen) == len(set(ids)) == len(ids), "Benchmark every service on these inputs first.")
    fresh = [p["name"] for p in chosen if all(p["id"] != old["id"] for old in spec["providers"])]
    n, rid = len(found["rows"]), uid()
    rows = [r | dict(split="training" if used else r["split"], observations=[next(o for o in r["observations"] if o["providerId"] == p["id"]) for p in chosen]) for r in found["rows"]]
    spec = spec | dict(frozenAt=now(), providers=chosen, name=(spec["name"] + " with " + (" and ".join(fresh) or "fewer services"))[:80], goal=spec["goal"] | dict(allowed=[p["id"] for p in chosen]),
                       estimate=dict(calls=n * len(chosen), usd=n * sum(micros(p["pricePerCall"]) for p in chosen) / 1e6))
    if used:
        spec.update(training=n, holdout=0, segments=[s | dict(training=s["inputs"], holdout=0) for s in spec["segments"]])
    measured = runner.analyze("measure", spec, rows)
    measured["benchmark"]["provenance"] = run["benchmark"]["provenance"]
    spend = sum(micros(o["cost"]) for r in rows for o in r["observations"]) / 1e6
    ev = dict(id=uid(), projectId="private", createdAt=now(), result=measured["status"], spec=spec, runId=rid, policies=[])
    copy = dict(id=rid, evaluationId=ev["id"], specVersion=1, status="done", stopReason=None, spendCap=spend, callCap=n * len(chosen), startedAt=now(), finishedAt=now(), error=None, benchmark=measured["benchmark"],
                progress=dict(callsDone=n * len(chosen), callsTotal=n * len(chosen), spend=spend, providers=[
                    dict(providerId=p["id"], done=n, total=n, usable=sum(o["outcome"] == "usable" for r in rows for o in r["observations"] if o["providerId"] == p["id"])) for p in chosen]))
    with transaction(True) as db:
        db.put(user, "cases", ev["id"], rows)
        db.put(user, "bindings", ev["id"], {})
        db.put(user, "runs", rid, copy)
        runner.summary(db, user, ev, copy)
    return ev
