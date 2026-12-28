import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend import store
from backend.app import app


def source(id, name, gives, **more):
    return dict(id=id, name=name, type="source", provider=id, gives=[gives], perItem=1, unitMicros=2000, passRate=1) | more


BARS = {
    "schemaVersion": 2, "name": "Bars", "per": "run", "evidence": None, "note": "",
    "components": [
        dict(id="input", name="Symbols", type="input", items=10), source("five", "Five", "5 min bars", perItem=4), source("day", "Day", "Daily bars"),
        dict(id="rollup", name="Roll up", type="transform", takes=["5 min bars"], gives=["Daily bars"], unitMicros=1000),
        dict(id="bars", name="5 min dataset", type="output", takes=["5 min bars"]), dict(id="daily", name="Daily dataset", type="output", takes=["Daily bars"]),
    ],
    "connections": [{"from": "input", "port": "items", "to": "five"}, {"from": "input", "port": "items", "to": "day"},
                    {"from": "five", "port": "data", "to": "bars"}, {"from": "day", "port": "data", "to": "daily"}],
}


def tool(name, /, **arguments):
    call = dict(id="id_" + name, type="function", function=dict(name=name, arguments=json.dumps(arguments)))
    return httpx.Response(200, request=httpx.Request("POST", "https://example.org"), json={"choices": [{"message": {"tool_calls": [call]}}]})


class WorkflowApiTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, EVOLVIO_DB=str(Path(folder.name) / "test.sqlite"), DATABASE_URL="")
        env.start()
        self.addCleanup(env.stop)
        store.initialize()
        self.client = TestClient(app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        self.client.get("/info")

    def ask(self, prompt, **more):
        response = self.client.post("/assistant", json=dict(prompt=prompt, workflow=BARS) | more)
        self.assertEqual(response.status_code, 200, response.text[:300])
        return response.json()

    def test_catalog(self):
        self.assertEqual(self.client.get("/health").json(), {"status": "ok"})
        catalog = {provider["id"]: provider for provider in self.client.get("/catalog").json()["providers"]}
        self.assertEqual(len(catalog), 61)
        self.assertEqual((catalog["yahoo-finance"]["access"], catalog["google-finance"]["access"]), ("public", "free_key"))

    def test_directory_and_tool_help_work_without_groq(self):
        with patch("backend.agent.httpx.post") as post, patch("backend.adapters.fetch") as fetch:
            help = self.ask("What tools do you have?")
            self.assertEqual(help["capabilities"], self.client.get("/agent").json()["capabilities"])
            self.assertIn("edit_graph", help["capabilities"]["Workflow canvas"])
            result = self.ask("Which free news APIs are available without an API key?")
            self.assertTrue(any(m["id"] == "hacker-news" for m in result["matches"]))
            self.assertTrue(all(m["access"] == "public" for m in result["matches"]))
            self.assertNotIn("endpoint", str(result))
            self.assertTrue(any(m["id"] == "yahoo-finance" for m in self.ask("Find yfinance in the database")["matches"]))
            post.assert_not_called()
            fetch.assert_not_called()

    def test_catalog_then_atomic_edit_with_selected_node(self):
        secret = json.loads(json.dumps(BARS))
        secret["components"][0]["name"] = "Private client name"
        secret["components"].append(dict(id="memo", name="Private note", type="note"))
        responses = [tool("search_catalog", query="yfinance"), tool("describe_api", id="yahoo-finance"),
                     tool("inspect_graph"), tool("edit_graph", settings=["input.items=5000"], add=["yahoo: source yahoo-finance"])]
        with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.GROQ_KEY", "test"), \
                patch("backend.agent.httpx.post", side_effect=responses) as post, patch("backend.adapters.fetch") as fetch:
            result = self.ask("Set the selected input to 5000 and add yfinance as a separate node", selected="input", workflow=secret)
        self.assertEqual([s["tool"] for s in result["steps"]], ["search_catalog", "describe_api", "inspect_graph", "edit_graph"])
        self.assertTrue(result["apply"])
        self.assertEqual(result["matches"][0]["id"], "yahoo-finance")
        w = result["edits"][0]["workflow"]
        self.assertEqual(w["connections"], secret["connections"])
        self.assertEqual(w["components"][0], secret["components"][0] | dict(items=5000))
        self.assertEqual(w["components"][1:-1], secret["components"][1:])
        self.assertEqual(w["components"][-1]["provider"], "yahoo-finance")
        fetch.assert_not_called()
        messages = post.call_args.kwargs["json"]["messages"]
        self.assertIn("choose_wiring (finish after any of compare_wirings)", messages[0]["content"])
        self.assertEqual(json.loads(messages[1]["content"])["workspace"]["workflow"]["selected"], "input")
        self.assertNotRegex(str(post.call_args_list), "Private client name|Private note|yfinance://")

    def test_bad_patch_is_retried_and_preview_does_not_apply(self):
        responses = [tool("edit_graph", connect=["input.items > input"]), tool("edit_graph", add=["n: source imaginary"]),
                     tool("edit_graph", add=["s: split 50%"]), tool("edit_graph", settings=["input.items=1234"])]
        with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.GROQ_KEY", "test"), \
                patch("backend.agent.httpx.post", side_effect=responses) as post:
            result = self.ask("Preview a change to 1234 inputs")
        self.assertNotIn("apply", result)
        self.assertEqual(post.call_count, 4)
        self.assertIn("requires Pro", str(post.call_args))
        w = result["edits"][0]["workflow"]
        self.assertEqual(w["components"][1:], BARS["components"][1:])
        self.assertEqual(w["connections"], BARS["connections"])

    def test_complex_split_workflow_pins_requested_period_and_volume(self):
        prompt = ("Build a Pro workflow for daily equity bars. Use 2000 inputs per day. Split traffic 80/20 between Yahoo Finance "
                  "and Alpaca, with Twelve Data backing up Yahoo and Alpha Vantage backing up Alpaca.")
        with patch("backend.app.claim_groq_call", return_value=False), patch.dict(os.environ, EVOLVIO_LOCAL_DEV="1"):
            self.assertEqual(self.ask(prompt, workflow=None)["tool"], "plan_limit")
            self.assertEqual(self.client.post("/subscription", json={"tier": "pro"}).status_code, 200)
            w = self.ask(prompt, workflow=None)["build"]["workflow"]
            sources = {c["id"]: c["provider"] for c in w["components"] if c["type"] == "source"}
            self.assertEqual(sources, {"a": "yahoo-finance", "b": "alpaca", "backup-a": "twelve-data", "backup-b": "alpha-vantage"})
            self.assertEqual(w["per"], "day")
            self.assertEqual(len([x for x in w["connections"] if x["port"] == "fail"]), 2)
            fx = self.ask("Build an FX workflow for 12,000 monthly invoices with a 35% cache, ECB, Frankfurter and human review", workflow=None)["build"]["workflow"]
            self.assertEqual(next(c["hitRate"] for c in fx["components"] if c["type"] == "cache"), 0.35)
            self.assertEqual(next(c["items"] for c in fx["components"] if c["type"] == "input"), 12000)
            self.assertTrue(any(c["type"] == "review" for c in fx["components"]))

        wrong_defaults = tool("build_workflow", name="Stock prices", per="month",
                              components=["in: input 10000", "s: split 50%", "a: source alpaca", "b: source alpha-vantage", "out: output"],
                              connections=["in.items > s", "s.a > a", "s.b > b", "a.data > out", "b.data > out"])
        with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.GROQ_KEY", "test"), \
                patch("backend.agent.httpx.post", return_value=wrong_defaults):
            response = self.ask("Build a stock workflow for 2000 inputs per day. Split 80/20 between Alpaca and Alpha Vantage.", workflow=None)
        self.assertEqual(response["source"], "Groq")
        w = response["build"]["workflow"]
        self.assertEqual((w["per"], w["components"][0]["items"], w["components"][1]["share"]), ("day", 2000, 0.8))

    def test_offline_rewiring_and_scenario_limits(self):
        with patch("backend.app.claim_groq_call", return_value=False):
            result = self.ask("Set the input volume to 50,000")
            self.assertEqual(result["edits"][0]["workflow"]["components"][0]["items"], 50000)
            result = self.ask("Disconnect five.data from bars")
            self.assertTrue(result["apply"])
            self.assertEqual(len(result["edits"][0]["workflow"]["connections"]), 3)
            self.assertNotIn("edits", self.ask("Connect five.data to day"))
            self.assertEqual(self.ask("Simulate 2x traffic")["tool"], "plan_limit")
            self.assertEqual(self.client.post("/subscription", json={"tier": "pro"}).status_code, 200)
            sim = self.ask("Simulate 2x traffic")
            self.assertEqual(sim["tool"], "simulate_workflow")
            self.assertIn("100 calls", sim["answer"])

    def test_benchmark_graph_selects_only_ready_sources(self):
        graph = dict(workload="fx_daily_reference_rate", providers=["ecb"])
        responses = [tool("select_sources", providers=["ecb", "newsapi"]), tool("select_sources", providers=["ecb", "frankfurter"])]
        with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.GROQ_KEY", "test"), \
                patch("backend.agent.httpx.post", side_effect=responses), patch("backend.adapters.fetch") as fetch:
            selected = self.ask("Add Frankfurter", workflow=None, sourceGraph=graph)
        self.assertTrue(selected["apply"])
        self.assertEqual(selected["selection"]["providers"], ["ecb", "frankfurter"])
        fetch.assert_not_called()

    def test_rewires_what_is_on_the_canvas_without_a_key(self):
        with patch("backend.app.claim_groq_call", return_value=False):
            reply = self.ask("Make it cheaper")
        self.assertEqual((reply["source"], [s["tool"] for s in reply["steps"]]), ("Rules", ["price_workflow", "compare_wirings", "choose_wiring"]))
        best = reply["edits"][0]
        # One five-minute request serves both outputs, for the price of a rollup.
        self.assertEqual((best["calls"], best["totalMicros"], best["deltaMicros"]), (40, 90_000, -10_000))
        self.assertIn({"op": "add", "connection": {"from": "rollup", "port": "data", "to": "daily"}}, best["changes"])
        self.assertIn("$0.10 a run", reply["steps"][0]["detail"])

    def test_answers_a_plain_question_without_suggesting_changes(self):
        with patch("backend.app.claim_groq_call", return_value=False):
            self.assertNotIn("edits", self.ask("What does it cost now?"))

    def test_groq_picks_from_engine_options_and_never_sees_names(self):
        secret = json.loads(json.dumps(BARS))
        secret["components"][1]["name"] = "Internal project falcon"
        replies = [tool("price_workflow"), tool("compare_wirings"), tool("choose_wiring", id="derive-daily")]
        with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.GROQ_KEY", "test"), patch("backend.agent.httpx.post", side_effect=replies) as post:
            reply = self.ask("Reuse the shared request", workflow=secret)
        self.assertEqual((reply["source"], reply["edits"][0]["id"]), ("Groq", "derive-daily"))
        self.assertEqual(reply["edits"][0]["totalMicros"], 90_000)
        self.assertNotIn("falcon", str(post.call_args_list))
        with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.GROQ_KEY", "test"), \
                patch("backend.agent.httpx.post", side_effect=[tool("compare_wirings"), tool("choose_wiring", id="made-up"), tool("finish"), tool("finish")]):
            self.assertNotIn("edits", self.ask("Do something clever"))

    def test_streams_each_step_before_the_reply(self):
        replies = [tool("price_workflow"), tool("compare_wirings"), tool("choose_wiring", id="derive-daily")]
        with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.GROQ_KEY", "test"), patch("backend.agent.httpx.post", side_effect=replies):
            response = self.client.post("/assistant/stream", json=dict(prompt="Cheaper", workflow=BARS))
        events = [json.loads(line) for line in response.text.splitlines()]
        self.assertEqual([e["type"] for e in events], ["step", "step", "reply"])
        self.assertEqual(events[-1]["reply"]["edits"][0]["id"], "derive-daily")
        missing = self.client.post("/assistant/stream", json=dict(prompt="Which was faster?", runId="nope"))
        self.assertEqual(json.loads(missing.text), dict(type="error", message="Record not found in this workspace."))

    def test_rejects_workflows_that_are_not_well_formed(self):
        for change in [dict(schemaVersion=1), dict(components=[dict(id="x", name="X", type="robot")]), dict(connections=[{"from": "input", "port": "sideways", "to": "five"}]), dict(extra=True)]:
            self.assertEqual(self.client.post("/assistant", json=dict(prompt="Improve", workflow=BARS | change)).status_code, 422)

    def test_saved_workflows_are_private_and_can_be_deleted(self):
        entry = dict(id="wf-0123456789abcdef", workflow=BARS, positions={"five": {"x": 40, "y": 8}})
        saved = self.client.post("/workflows/save", json=entry).json()
        self.assertEqual((saved["workflow"], saved["positions"]), (BARS, entry["positions"]))
        self.client.post("/workflows/save", json=entry | dict(workflow=BARS | dict(name="Renamed")))
        self.assertEqual([w["workflow"]["name"] for w in self.client.get("/workflows").json()["workflows"]], ["Renamed"])
        other = TestClient(app, base_url="https://testserver")
        other.get("/info")
        self.assertEqual(other.get("/workflows").json()["workflows"], [])
        other.post("/workflows/delete", json=dict(id=entry["id"]))
        self.assertEqual(len(self.client.get("/workflows").json()["workflows"]), 1)
        self.client.post("/workflows/delete", json=dict(id=entry["id"]))
        self.assertEqual(self.client.get("/workflows").json()["workflows"], [])
        self.assertEqual(self.client.post("/workflows/save", json=entry | dict(id="../up")).status_code, 422)


if __name__ == "__main__":
    unittest.main()
