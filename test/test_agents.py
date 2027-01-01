"""The planner behind the Guided view, and the server other agents connect to."""
from datetime import date
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import httpx

from backend import adapters, planner, runner, samples, store
from backend.app import app, CATALOG
from backend.mcp import Server

ROOT = Path(__file__).resolve().parents[1]


class AgentTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = str(Path(folder.name) / "test.sqlite")
        env = patch.dict(os.environ, EVOLVIO_LOCAL_DEV="1", EVOLVIO_DB=self.db, DATABASE_URL="", EVOLVIO_VAULT_KEY=Fernet.generate_key().decode())
        env.start()
        self.addCleanup(env.stop)
        store.initialize()
        self.client = TestClient(app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        self.client.get("/info")
        self.owner = self.client.get("/studio").json()["devWorkspace"]

    def post(self, path, body, status=200):
        response = self.client.post(path, json=body)
        self.assertEqual(response.status_code, status, response.text[:300])
        return response.json()

    def ask(self, prompt):
        with patch("backend.app.claim_groq_call", return_value=False):
            return self.post("/assistant", dict(prompt=prompt))

    def test_understands_how_people_describe_a_need(self):
        for prompt, workload in [("Exchange rates for our invoices", "fx_daily_reference_rate"), ("The weather where our stores are", "current_weather"),
                                 ("Share prices for a weekly report", "equity_daily_bars"), ("News about our industry", "news"),
                                 ("Word definitions for a learning app", "english_definitions"), ("Crypto prices for a dashboard", "crypto_usd")]:
            self.assertEqual(self.ask(prompt)["plan"]["workload"], workload, prompt)
        self.assertEqual(self.ask("We put the exchange rate on about 5,000 invoices a month")["plan"]["monthlyInputs"], 5000)
        self.assertEqual(self.ask("Bitcoin prices, 200 lookups per day at 95%")["plan"]["monthlyInputs"], 6000)
        reply = self.ask("Book me a flight to Lisbon")
        self.assertNotIn("plan", reply)
        self.assertIn("can’t test that yet", reply["answer"])

    def model_call(self, tool, **args):
        return httpx.Response(200, request=httpx.Request("POST", "https://example.org"),
                              json={"choices": [{"message": {"tool_calls": [{"function": dict(name=tool, arguments=json.dumps(args))}]}}]})

    def ask_model(self, prompt, reply, **more):
        with patch("backend.app.GROQ_KEY", "test"), patch("backend.app.claim_groq_call", return_value=True), \
                patch("backend.agent.httpx.post", return_value=reply):
            return self.post("/assistant", dict(prompt=prompt) | more)

    def test_guided_needs_become_plans_when_the_model_stalls(self):
        call, ask = self.model_call, self.ask_model
        clarify = call("clarify", message="What date do you need?")
        lookup = call("prepare_lookup", provider="dictionary-dev", values=["example"])
        for prompt, stalled, workload in [("Exchange rates for our invoices", clarify, "fx_daily_reference_rate"),
                                          ("The weather where our stores are", clarify, "current_weather"),
                                          ("Share prices for a weekly report", clarify, "equity_daily_bars"),
                                          ("News about our industry", clarify, "news"),
                                          ("Crypto prices for a dashboard", clarify, "crypto_usd"),
                                          ("Word definitions for a learning app", lookup, "english_definitions")]:
            self.assertEqual(ask(prompt, stalled, thread="guide").get("plan", {}).get("workload"), workload, prompt)
        # A real single lookup, a real question and the technical view keep what the model chose.
        self.assertEqual(ask("Define example with dictionary-dev", lookup, thread="guide")["tool"], "prepare_lookup")
        self.assertEqual(ask("Book me a flight to Lisbon", clarify, thread="guide")["tool"], "clarify")
        self.assertEqual(ask("Exchange rates for our invoices", clarify)["tool"], "clarify")

    def test_guided_needs_become_plans_when_the_model_draws_a_workflow(self):
        call, ask = self.model_call, self.ask_model
        workflow = call("build_workflow", name="FX", components=["in: input 1000", "a: source ecb", "ok: check", "b: source frankfurter", "out: output"],
                        connections=["in.items > a", "a.data > ok", "ok.pass > out", "ok.fail > b", "b.data > out"])
        self.assertEqual(ask("Exchange rates for our invoices", workflow, thread="guide").get("plan", {}).get("workload"), "fx_daily_reference_rate")
        for prompt in ("Build a workflow for exchange rates", "Draw a diagram for our exchange rates"):
            self.assertEqual(ask(prompt, workflow, thread="guide")["tool"], "build_workflow", prompt)
        self.assertEqual(ask("Exchange rates for our invoices", workflow)["tool"], "build_workflow")

    def test_every_plan_can_be_saved_as_it_is(self):
        with patch("backend.adapters.fetch") as fetch:
            for workload in adapters.GROUPS:
                plan = self.post("/plans", dict(workload=workload))
                self.assertTrue(plan["enough"] or workload == "news" or any(p["needsKey"] for p in plan["providers"]), workload)
                self.assertEqual(plan["calls"], plan["inputs"] * len(plan["providers"]))
                spec = self.post("/projects/private/evaluations", plan["request"])["spec"]
                self.assertEqual((spec["inputs"], spec["holdout"], spec["duplicatesRemoved"]), (plan["inputs"], plan["setAside"], 0), workload)
                self.assertGreaterEqual(spec["training"], 30 if plan["enough"] else 1)
            self.assertEqual(len(self.client.get("/projects/private/evaluations").json()["evaluations"]), len(adapters.GROUPS))
            fetch.assert_not_called()

    def test_sample_is_large_enough_for_a_verdict(self):
        for target in (0.8, 0.9, 0.95):
            size, aside = planner.sample_size(target, 100)
            self.assertGreaterEqual(size - aside, 30)
            self.assertGreaterEqual(planner.low(aside, aside), target - 0.03)
        self.assertEqual(planner.sample_size(0.9, 24), (24, 0))

    def test_plans_respect_what_is_left_of_a_daily_allowance(self):
        with store.transaction(True) as db:
            db.put(self.owner, "quota", "ecb", dict(date=store.now()[:10], count=runner.daily_limit("ecb") - 12))
        plan = self.post("/plans", dict(workload="fx_daily_reference_rate"))
        self.assertEqual((plan["inputs"], plan["enough"]), (12, False))
        with store.transaction(True) as db:
            db.put(self.owner, "quota", "ecb", dict(date=store.now()[:10], count=runner.daily_limit("ecb")))
        plan = self.post("/plans", dict(workload="fx_daily_reference_rate"))
        self.assertEqual((plan["waits"], plan["enough"]), (True, True))
        # It can be saved today and run tomorrow.
        ev = self.post("/projects/private/evaluations", plan["request"])
        refused = self.post(f"/evaluations/{ev['id']}/runs", dict(spendCap=0, callCap=plan["calls"]), 400)
        self.assertIn("allowance for European Central Bank is used up", refused["error"]["message"])
        self.assertEqual(self.client.get("/evaluations/" + ev["id"]).json()["result"], "ready")
        for bad in [dict(workload="nope"), dict(workload="crypto_usd", providers=["ecb", "kraken"]), dict(workload="crypto_usd", providers=["kraken"])]:
            self.post("/plans", bad, 400)

    def test_time_estimate_learns_from_slow_services(self):
        before = self.post("/plans", dict(workload="fx_daily_reference_rate"))["seconds"]
        with store.transaction(True) as db:
            for _ in range(3):
                runner.note_latency(db, "ecb", 3300)
        self.assertGreater(self.post("/plans", dict(workload="fx_daily_reference_rate"))["seconds"], before * 1.5)

    def test_sample_dates_skip_days_without_a_rate(self):
        days = samples.rate_dates(300, date(2026, 12, 29))
        self.assertFalse({"2026-12-25", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-26", "2026-12-27"} & set(days))
        self.assertIn("2026-12-24", days)

    def test_says_what_to_do_next(self):
        self.assertIn("Nothing is here yet", self.ask("What should I do next?")["answer"])
        ev = self.post("/projects/private/evaluations", self.post("/plans", dict(workload="crypto_usd"))["request"])
        reply = self.ask("What should I do next?")
        self.assertIn("needs your approval", reply["answer"])
        self.assertEqual(reply["links"][0]["href"], f"/app/evaluations/{ev['id']}/setup")

    def call(self, server, tool, **arguments):
        result = server.handle(dict(jsonrpc="2.0", id=1, method="tools/call", params=dict(name=tool, arguments=arguments)))["result"]
        return result["isError"], result.get("structuredContent") or result["content"][0]["text"]

    def test_mcp_prepares_work_but_cannot_start_it(self):
        server = Server(self.owner, CATALOG, "http://localhost:3000")
        self.assertFalse([name for name in server.tools if any(word in name for word in ("run", "start", "approve", "key", "freeze"))])
        with patch("backend.adapters.fetch") as fetch:
            failed, plan = self.call(server, "plan_test", workload="english_definitions", monthlyInputs=500)
            self.assertFalse(failed)
            self.assertNotIn("request", plan)
            _, made = self.call(server, "create_test", workload="english_definitions", name="Words")
            self.assertEqual(made["approve"], f"http://localhost:3000/app/evaluations/{made['id']}/setup")
            self.assertEqual(self.call(server, "list_tests")[1]["tests"][0]["result"], "ready")
            self.assertIn("approve", self.call(server, "get_result", id=made["id"])[1]["next"])
            fetch.assert_not_called()
        # It is the same test the person sees, and nobody else's.
        self.assertEqual(self.client.get("/evaluations/" + made["id"]).json()["spec"]["name"], "Words")
        self.assertTrue(self.call(Server("b" * 64, CATALOG, ""), "get_result", id=made["id"])[0])
        self.assertTrue(self.call(server, "plan_test", workload="english_definitions", spend=5)[0])

    def test_mcp_reads_a_finished_result(self):
        made = self.post("/example", {})
        _, result = self.call(Server(self.owner, CATALOG, ""), "get_result", id=made["id"])
        self.assertEqual(result["provenance"], "sample")
        self.assertEqual({s["route"]["first"] for s in result["recommendation"]["segments"]}, {"sample-yahoo"})
        self.assertNotIn("policy", result)

    def test_mcp_never_shows_a_key(self):
        self.post("/providers/gnews/credential", dict(key="fixture-secret-value"))
        server = Server(self.owner, CATALOG, "")
        said = json.dumps([self.call(server, name) for name in ("list_data_kinds", "list_tests", "list_workflows")]) + json.dumps(self.call(server, "plan_test", workload="news"))
        self.assertIn("GNews", said)
        self.assertNotIn("fixture-secret-value", said)

    def test_mcp_speaks_the_protocol_over_standard_input(self):
        lines = [dict(jsonrpc="2.0", id=1, method="initialize", params=dict(protocolVersion="2025-06-18", capabilities={})), dict(jsonrpc="2.0", method="notifications/initialized"),
                 dict(jsonrpc="2.0", id=2, method="tools/list"), dict(jsonrpc="2.0", id=3, method="resources/list")]
        process = subprocess.run([sys.executable, "-m", "backend.mcp", "--workspace", self.owner], cwd=tempfile.gettempdir(), env=os.environ | dict(PYTHONPATH=str(ROOT)),
                                 input="\n".join(map(json.dumps, lines)) + "\nnot json\n", capture_output=True, text=True, encoding="utf-8", timeout=30)
        replies = [json.loads(line) for line in process.stdout.splitlines()]
        self.assertEqual([r.get("id") for r in replies], [1, 2, 3, None])
        self.assertEqual(replies[0]["result"]["protocolVersion"], "2025-06-18")
        self.assertTrue(all(t["inputSchema"]["type"] == "object" for t in replies[1]["result"]["tools"]))
        self.assertEqual((replies[2]["error"]["code"], replies[3]["error"]["code"]), (-32601, -32700))


if __name__ == "__main__":
    unittest.main()
