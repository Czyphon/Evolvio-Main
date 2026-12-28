"""A private, reproducible practice evaluation. No network or credential access."""
from datetime import date, timedelta

from . import adapters, runner
from .spec import Evaluation, freeze
from .store import now, uid, transaction


def build(user):
    group = "equity_daily_bars"
    ids = ["sample-yahoo", "sample-alpaca"]
    names = ["Yahoo Finance · simulated", "Alpaca · simulated"]
    fields = adapters.fields(group)[:1]
    sources = [dict(id=pid, name=names[i], auth="none", authName="", pricePerCall=[.001,.002][i],
                    billsFailures=True, timeoutMs=1000, mapping={"close": ["indicators.quote.0.close.0","bars.0.c"][i]},
                    mappingVersion=1, apiVersion="synthetic-v1", workload=group,
                    credential="not_needed", endpoint="fixture://" + pid + "/{symbol}/{date}")
               for i, pid in enumerate(ids)]
    request = Evaluation(name="Simulated daily bars", useCase="Practice only. All prices, delays and failures are fictional.",
                         providerIds=ids, fields=fields, acceptance="checks_and_truth", monthlyInputs=10000,
                         segmentBy="market", splitBy="time", holdoutShare=.3,
                         goal=dict(objective="cost", minUsable=.95, deadlineMs=None, maxCostPer1k=None, allowed=ids, maxCalls=2),
                         cases=[dict(id=str(i), segment="Large caps" if i < 100 else "Small caps",
                                     input=dict(symbol="DEMO" + str(i), date=day), at=day, truth={"close":100+i})
                                for i in range(200) for day in [str(date(2024, 1, 2)+timedelta(days=i % 100))]])
    ev, rows = freeze(request, sources)
    rid = uid()
    # Inject complementary missing fields so the user can inspect conditional recovery.
    for row in rows:
        i = int(row["id"])
        for slot, p in enumerate(sources):
            missing = (i % (20 if i < 100 else 2) == 0) if slot == 0 else i % 10 == 1
            ms = 80 + slot*40 + i % 25
            cost = p["pricePerCall"]
            row["observations"].append(dict(providerId=p["id"], passedChecks=not missing,
                outcome="missing_field" if missing else "usable", values={"close": None if missing else 100+i},
                wrong=[], missing=["close"] if missing else [], latencyMs=ms, cost=cost,
                attempts=[dict(at=ev["createdAt"], httpStatus=200, result="answered", latencyMs=ms, cost=cost)]))
    result = runner.analyze("measure", ev["spec"], rows)
    result["benchmark"]["provenance"] = "sample"
    result["benchmark"]["warnings"].append("Synthetic practice data. No claim about real provider performance.")
    ev.update(runId=rid, result=result["status"])
    run = dict(id=rid, evaluationId=ev["id"], specVersion=1, status="done", startedAt=ev["createdAt"], finishedAt=now(),
               callCap=400, spendCap=.6, stopReason=None, error=None, benchmark=result["benchmark"],
               progress=dict(callsDone=400, callsTotal=400, spend=.6,
                   providers=[dict(providerId=m["providerId"], done=200, total=200, usable=m["usable"]["count"])
                              for m in result["benchmark"]["providers"]]))
    with transaction(True) as db:
        db.put(user, "cases", ev["id"], rows)
        db.put(user, "runs", rid, run)
        runner.summary(db, user, ev, run)
    return {"id": ev["id"]}
