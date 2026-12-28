"""Plan boundaries on the same API used by the web app. No external calls."""
from datetime import date, timedelta
from hashlib import sha256
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import adapters, store
from backend.app import app


def workflow(n):
    sources = [dict(id=f"s{i}", name=f"Source {i}", type="source", provider="ecb", gives=[], perItem=1,
                    unitMicros=0, passRate=1) for i in range(n)]
    return dict(schemaVersion=2, name="Test", per="run", evidence=None, note="",
                components=[dict(type="input", id="start", name="Items", items=100), *sources,
                            dict(type="output", id="result", name="Result", takes=[])],
                connections=[{"from": "start", "port": "items", "to": "s0"}, {"from": "s0", "port": "data", "to": "result"}])


class TierTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, EVOLVIO_LOCAL_DEV="1", EVOLVIO_DB=str(Path(folder.name) / "db"), DATABASE_URL="")
        env.start()
        self.addCleanup(env.stop)
        store.initialize()
        self.client = TestClient(app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        self.assertEqual(self.state()["tier"], "free")

    def state(self):
        return self.client.get("/info").json()["subscription"]

    def switch(self, tier):
        result = self.client.post("/subscription", json={"tier": tier})
        self.assertEqual(result.status_code, 200, result.text[:200])
        self.assertEqual(result.json()["tier"], tier)
        return result.json()

    def test_limits_apply_on_save_and_downgrade_keeps_work(self):
        def save(graph, status):
            response = self.client.post("/workflows/save", json=dict(id="wf-1234", workflow=graph))
            self.assertEqual(response.status_code, status, response.text[:200])

        save(workflow(3), 200)
        save(workflow(4), 403)
        split = workflow(2)
        split["components"].append(dict(type="split", name="Divide", id="divide", share=.4))
        save(split, 403)
        self.switch("pro")
        self.assertEqual(self.client.get("/info").json()["limits"]["providers"], 25)
        with TestClient(app, base_url="https://testserver") as other:
            self.assertEqual(other.get("/info").json()["subscription"]["tier"], "free")
        save(split, 200)
        save(workflow(25), 200)
        save(workflow(26), 403)
        self.switch("free")
        save(workflow(25), 403)
        self.assertEqual(len(self.client.get("/workflows").json()["workflows"][0]["workflow"]["components"]), 27)
        self.assertGreaterEqual(self.client.post("/subscription", json={"tier": "custom"}).status_code, 400)
        self.assertEqual(self.state()["tier"], "free")

    def test_shared_turn_counter_rolls_over_only_at_midnight(self):
        user = sha256(self.client.cookies["evolvio_session"].encode()).hexdigest()
        with store.transaction(True) as db:
            db.put(user, "quota", "agent-turns", dict(date=store.now()[:10], count=11))
        with patch("backend.app.GROQ_KEY", ""):
            def ask(path, status):
                response = self.client.post(path, json=dict(prompt="What is next?"))
                self.assertEqual(response.status_code, status, response.text[:160])

            ask("/assistant", 200)
            ask("/assistant/stream", 429)
            self.assertEqual(self.switch("pro")["agentUsed"], 12)
            ask("/assistant/stream", 200)
            self.assertEqual(self.switch("free")["agentUsed"], 13)
            ask("/assistant", 429)
            with patch("backend.tiers.now", return_value="2080-05-01T00:00:00+00:00"):
                self.assertEqual(self.state()["agentUsed"], 0)
                ask("/assistant/stream", 200)
                self.assertEqual(self.state()["agentUsed"], 1)

    def test_agent_build_respects_plan(self):
        question = dict(prompt="Build a workflow for stock prices with Yahoo, Alpaca, Twelve Data and Alpha Vantage")
        with patch("backend.app.GROQ_KEY", ""):
            free = self.client.post("/assistant", json=question).json()
            self.assertEqual(free["tool"], "plan_limit", free)
            self.switch("pro")
            pro = self.client.post("/assistant", json=question).json()
        graph = pro["build"]["workflow"]
        self.assertEqual(sum(c["type"] == "source" for c in graph["components"]), 4)
        self.assertEqual(sum(x["port"] == "fail" for x in graph["connections"]), 3)

    def test_live_test_items(self):
        def start(count, status, **kw):
            response = self.client.post("/tests", json=dict(workflow=workflow(1), count=count, callCap=count, spendCap=0, **kw))
            self.assertEqual(response.status_code, status, response.text[:200])
        start(26, 403)
        start(1, 400, inputs=[["2024-01-01"], ["2024-01-02"]])
        self.switch("pro")
        start(100, 200)

    def test_large_benchmark_and_rerun(self):
        template = next(p for p in self.client.get("/providers").json()["providers"] if p["id"] == "ecb")
        providers = [template | dict(id=f"fx-{i}", name=f"Rates {i}") for i in range(25)]
        ids = [p["id"] for p in providers]
        rows = [dict(id=str(i), input=dict(date=str(date(2015, 1, 1) + timedelta(days=i))),
                     segment=f"Group {i % 8}", truth=None, at=None) for i in range(3000)]
        body = dict(name="Rates", useCase="", providerIds=ids, fields=adapters.fields("fx_daily_reference_rate"),
                    acceptance="checks", monthlyInputs=10000, splitBy="entity", segmentBy="kind", holdoutShare=0.25,
                    goal=dict(objective="cost", minUsable=.7, maxCostPer1k=None, allowed=ids, maxCalls=2, deadlineMs=None), cases=rows)
        path = "/projects/private/evaluations"
        with patch("backend.adapters.providers", return_value=providers):
            self.assertEqual(self.client.post(path, json=body).status_code, 403)
            self.switch("pro")
            saved = self.client.post(path, json=body)
            self.assertEqual(saved.status_code, 200, saved.text[:160])
            self.assertEqual(saved.json()["spec"]["estimate"]["calls"], 75000)
            self.switch("free")
            self.assertEqual(self.client.post("/evaluations/" + saved.json()["id"] + "/runs",
                                               json=dict(spendCap=0, callCap=75000)).status_code, 403)
