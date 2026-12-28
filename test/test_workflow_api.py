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


def tool(name, **arguments):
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
