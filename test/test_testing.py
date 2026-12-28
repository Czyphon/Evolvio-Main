"""Trying a workflow for real, and having the agent build one."""
from contextlib import contextmanager
from datetime import date, timedelta
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend import agent, graphs, runner, store
from backend.app import CATALOG, app
from backend.mcp import Server

RATES = dict(components=["in: input 1000", "ecb: source ecb", "ok: check", "backup: source frankfurter", "out: output"],
             connections=["in.items > ecb", "ecb.data > ok", "ok.pass > out", "ok.fail > backup", "backup.data > out"])
CACHED = dict(components=["in: input 5000", "cache: cache 30%", *RATES["components"][1:]], connections=["in.items > cache", "cache.hit > out", "cache.miss > ecb", *RATES["connections"][1:]])


def workflow(draft, **more):
    rough, problems = graphs.read(draft["components"], draft["connections"])
    found = graphs.assemble(dict(rough, name="Rates", per="month"), graphs.services([dict(id=s, name=s, workload=g, pricePerCall=0, credential="not_needed") for s, g in SERVICES], {}))
    assert not problems + found["problems"], problems + found["problems"]
    return found["workflow"] | more


SERVICES = [("ecb", "fx_daily_reference_rate"), ("frankfurter", "fx_daily_reference_rate"), ("gnews", "news"), ("the-news-api", "news"), ("kraken", "crypto_usd"), ("coinbase", "crypto_usd")]


def fetch(p, values, key):
    day = values["date"]
    if p["id"] == "ecb":
        return (404, "") if day.endswith("5") else (200, "CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE\nUSD,EUR," + day + ",1.0956")
    return 200, json.dumps([dict(date=day, base="EUR", quote="USD", rate=1.0956)])


def said(tool, /, **arguments):
    call = dict(id="id_" + tool, type="function", function=dict(name=tool, arguments=json.dumps(arguments)))
    return httpx.Response(200, request=httpx.Request("POST", "https://example.org"), json={"choices": [{"message": {"tool_calls": [call]}}]})


def refused(status, headers=None, **error):
    return httpx.Response(status, headers=headers, request=httpx.Request("POST", "https://example.org"), json=dict(error=error))


class Testing(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for change in (patch.dict(os.environ, EVOLVIO_LOCAL_DEV="1", EVOLVIO_DB=str(Path(folder.name) / "test.sqlite"), DATABASE_URL=""), patch.dict(agent.resting, clear=True), patch.dict(agent.trouble)):
            change.start()
            self.addCleanup(change.stop)
        store.initialize()
        self.client = TestClient(app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        self.client.get("/info")

    def post(self, path, body=None, status=200):
        response = self.client.post(path, json=body or {})
        self.assertEqual(response.status_code, status, response.text[:300])
        return response.json()

    def work(self, respond=fetch):
        with patch("backend.adapters.fetch", side_effect=respond) as calls, patch("backend.runner.quota", return_value=0):
            runner.execute(*runner.claim(), threading.Event())
        return [(c.args[0]["id"], c.args[1]["date"]) for c in calls.call_args_list]

    # ---------------------------------------------------------------- Trying one

    def test_calls_the_backup_only_for_what_failed(self):
        days = [str(date(2024, 1, 2) + timedelta(days=n)) for n in range(8)]
        test = self.post("/tests", dict(workflow=workflow(RATES), count=8, inputs=[[d] for d in days], spendCap=0, callCap=16))
        self.assertEqual((test["status"], len(test["trace"]["missing"])), ("queued", 8))
        # Two at once could go over a limit someone approved.
        self.assertIn("already running", self.post("/tests", dict(workflow=workflow(RATES), count=1, spendCap=0, callCap=2), 400)["error"]["message"])
        calls = self.work()
        self.assertEqual(calls, [("ecb", d) for d in days] + [("frankfurter", "2024-01-05")])
        done = self.client.get("/tests/" + test["id"]).json()
        self.assertEqual((done["status"], done["calls"], done["spend"], done["trace"]["missing"]), ("done", 9, 0, []))
        self.assertTrue(all(i["state"] == "usable" for i in done["trace"]["items"]))
        self.assertEqual(done["trace"]["wires"]["ok.fail>backup"], 1)
        self.assertEqual(next(i for i in done["trace"]["items"] if i["id"] == "2024-01-05")["by"], ["ecb", "backup"])

    def test_stops_at_the_approved_number_of_calls_and_when_asked(self):
        test = self.post("/tests", dict(workflow=workflow(RATES), count=6, spendCap=0, callCap=2))
        self.assertEqual(len(self.work()), 2)
        stopped = self.client.get("/tests/" + test["id"]).json()
        self.assertEqual((stopped["status"], stopped["calls"]), ("stopped", 2))
        self.assertIn("limit you approved", stopped["error"])
        test = self.post("/tests", dict(workflow=workflow(RATES), count=6, spendCap=0, callCap=12))
        self.post(f"/tests/{test['id']}/stop")
        self.assertEqual(self.work(), [])
        self.assertEqual(self.client.get("/tests/" + test["id"]).json()["status"], "stopped")

    def test_only_asks_what_it_can_and_says_what_was_made_up(self):
        mixed = workflow(RATES)
        next(c for c in mixed["components"] if c["id"] == "backup").update(provider="", passRate=1)
        test = self.post("/tests", dict(workflow=mixed, count=3, inputs=[["2024-01-05"], ["2024-01-08"], ["2024-01-09"]], spendCap=0, callCap=3))
        self.assertEqual(test["pretended"], ["backup"])
        self.assertEqual({c[0] for c in self.work()}, {"ecb"})
        items = {i["id"]: i for i in self.client.get("/tests/" + test["id"]).json()["trace"]["items"]}
        self.assertEqual((items["2024-01-05"]["state"], items["2024-01-05"]["made"], items["2024-01-08"]["made"]), ("usable", True, False))
        news = workflow(dict(RATES, components=[c.replace("source ecb", "source gnews").replace("source frankfurter", "source the-news-api") for c in RATES["components"]]))
        self.assertIn("None of these sources can be called", self.post("/tests", dict(workflow=news, count=1, spendCap=0, callCap=1), 400)["error"]["message"])
        both = workflow(dict(RATES, components=[c.replace("source frankfurter", "source kraken") for c in RATES["components"]]))
        for part in both["components"]:
            part.pop("gives", None) if part["type"] == "output" else None
        self.assertIn("different kinds of data", self.post("/tests", dict(workflow=both, count=1, spendCap=0, callCap=1), 400)["error"]["message"])
        self.assertIn("valid YYYY-MM-DD", self.post("/tests", dict(workflow=workflow(RATES), count=1, inputs=[["soon"]], spendCap=0, callCap=2), 400)["error"]["message"])
        self.assertIn("Each line needs", self.post("/tests", dict(workflow=workflow(RATES), count=1, inputs=[["2024-01-05", "EUR"]], spendCap=0, callCap=2), 400)["error"]["message"])

    def test_one_person_never_sees_the_tests_of_another(self):
        test = self.post("/tests", dict(workflow=workflow(RATES), count=1, spendCap=0, callCap=2))
        other = TestClient(app, base_url="https://testserver")
        self.addCleanup(other.close)
        other.get("/info")
        self.assertEqual(other.get("/tests/" + test["id"]).status_code, 404)
        self.assertEqual(other.post(f"/tests/{test['id']}/stop").status_code, 404)

    # ---------------------------------------------------------------- Having one built

    @contextmanager
    def groq(self, *replies):
        with patch("backend.app.GROQ_KEY", "test"), patch("backend.app.GROQ_MODEL", "small,large"), patch("backend.app.claim_groq_call", return_value=True), patch("backend.agent.httpx.post", side_effect=replies) as post:
            yield post

    def test_the_model_builds_a_workflow_and_hears_what_is_wrong(self):
        wrong = dict(CACHED, connections=[c for c in CACHED["connections"] if c != "cache.hit > out"] + ["ecb.data > backup"])
        message = "This looks up 5,000 invoices a month and remembers repeats, with Frankfurter behind the central bank."
        with self.groq(said("build_workflow", name="Invoice rates", per="month", **wrong), said("build_workflow", name="Invoice rates", per="month", message=message, **CACHED)) as post, patch("backend.adapters.fetch") as calls:
            reply = self.post("/assistant", dict(prompt="Build a workflow for exchange rates on 5,000 invoices a month with a cache and a backup"))
            calls.assert_not_called()
        self.assertEqual((reply["source"], reply["written"], reply["answer"], reply["build"]["workflow"]["name"]), ("Groq", True, message, "Invoice rates"))
        self.assertIn({"from": "cache", "port": "hit", "to": "out"}, reply["build"]["workflow"]["connections"])
        # Told in words it can act on, not that something was invalid.
        told = post.call_args.kwargs["json"]["messages"][-1]["content"]
        self.assertIn("cache.hit goes nowhere", told)
        self.assertIn("Put a check after ecb", told)
        self.assertEqual(self.client.get("/workflows").json()["workflows"], [])

    def test_the_model_only_builds_what_the_plan_can_save(self):
        filtered = dict(CACHED, components=["in: input 5000", "cache: filter 30%", *RATES["components"][1:]], connections=["in.items > cache", "cache.items > ecb", *RATES["connections"][1:]])
        with self.groq(said("build_workflow", name="Rates", per="month", **filtered), said("build_workflow", name="Rates", per="month", message="Done.", **CACHED)) as post:
            reply = self.post("/assistant", dict(prompt="Build a workflow for exchange rates on 5,000 invoices a month"))
        self.assertIn("The filter component requires Pro", post.call_args.kwargs["json"]["messages"][-1]["content"])
        self.assertNotIn("filter", [c["type"] for c in reply["build"]["workflow"]["components"]])
        self.post("/workflows/save", dict(id="wf-agent", workflow=reply["build"]["workflow"], positions={}))
        self.assertEqual([w["id"] for w in self.client.get("/workflows").json()["workflows"]], ["wf-agent"])

    def test_a_number_nobody_gave_it_is_never_shown(self):
        with self.groq(said("build_workflow", name="Rates", per="month", message="This saves you 87% and costs only $12.40 a month, which is great.", **CACHED)):
            reply = self.post("/assistant", dict(prompt="Build a workflow for exchange rates on 5,000 invoices a month"))
        self.assertEqual((reply["source"], reply["written"]), ("Groq", False))
        self.assertNotIn("87%", reply["answer"])
        self.assertTrue(agent.honest("It takes 3,675 calls, about 99.8% usable.", [dict(calls=3675, usable=0.9982)]))
        self.assertFalse(agent.honest("It takes 4,000 calls.", [dict(calls=3675)]))

    def test_another_model_stands_in_when_the_first_is_busy(self):
        with self.groq(refused(429, {"retry-after": "30"}), said("build_workflow", name="Rates", per="month", **CACHED)) as post:
            reply = self.post("/assistant", dict(prompt="Build a workflow for exchange rates"))
        self.assertEqual((reply["source"], [c.kwargs["json"]["model"] for c in post.call_args_list]), ("Groq", ["small", "large"]))

    def test_says_why_when_the_model_could_not_be_used(self):
        with self.groq(refused(401)):
            reply = self.post("/assistant", dict(prompt="Build a crypto price workflow where two services have to agree and a person checks the rest"))
        self.assertEqual(reply["source"], "Rules")
        self.assertIn("refused the key", reply["why"])
        self.assertTrue({"vote", "review"} <= {c["type"] for c in reply["build"]["workflow"]["components"]})
        with patch("backend.app.GROQ_KEY", "test"), patch("backend.app.GROQ_LIMIT", 3), patch("backend.app.groq_calls", 3), patch("backend.app.groq_date", date.today()):
            status = self.client.get("/agent").json()
            self.assertEqual((status["configured"], status["used"], status["limit"]), (True, 3, 3))
            self.assertIn("EVOLVIO_GROQ_DAILY_LIMIT", self.post("/assistant", dict(prompt="Build an exchange rate workflow"))["why"])
        with patch("backend.app.GROQ_KEY", ""):
            self.assertIn("GROQ_API_KEY", self.client.get("/agent").json()["trouble"])

    def test_changes_what_is_there_and_keeps_what_it_was_never_shown(self):
        now = workflow(RATES)
        next(c for c in now["components"] if c["id"] == "ok").update(name="Falcon check", rule="Falcon is happy.")
        now["components"].append(dict(id="memo", type="note", name="Ask Robin before changing this"))
        with self.groq(said("build_workflow", name="Rates", per="month", message="I put a cache in front, so repeated dates are not asked again.", **CACHED)) as post:
            reply = self.post("/assistant", dict(prompt="Add a cache in front", workflow=now))
        self.assertNotRegex(str(post.call_args), "Falcon|Robin")
        edit, parts = reply["edits"][0], {c["id"]: c for c in reply["edits"][0]["workflow"]["components"]}
        self.assertEqual((parts["ok"]["name"], parts["ok"]["rule"], parts["memo"]["name"]), ("Falcon check", "Falcon is happy.", "Ask Robin before changing this"))
        self.assertIn(dict(op="add", connection={"from": "cache", "port": "miss", "to": "ecb"}), edit["changes"])

    def test_lines_say_the_same_thing_as_the_graph(self):
        made = workflow(CACHED)
        self.assertEqual(graphs.lines(made), dict(CACHED, connections=graphs.lines(made)["connections"]))
        self.assertEqual(sorted(graphs.lines(made)["connections"]), sorted(CACHED["connections"]))
        rough, problems = graphs.read(["keep = filter 70% currency equal EUR", "person: review 98% $0.50", "something else"], ["a.items -> keep.items -> person", "nothing"])
        self.assertEqual(rough["components"], [dict(id="keep", type="filter", share=0.7, field="currency", value="EUR", **{"is": "equal"}), dict(id="person", type="review", share=0.98, usdPer1000=500)])
        self.assertEqual(rough["connections"], [{"from": "a", "to": "keep", "port": "items"}, {"from": "keep", "to": "person", "port": "items"}])
        self.assertEqual(len(problems), 2)

    def test_mcp_saves_a_workflow_someone_can_open(self):
        with store.transaction() as db:
            owner = db.sql("SELECT tenant FROM records LIMIT 1").fetchone()
        user = owner[0] if owner else "a" * 64
        server = Server(user, CATALOG, "http://localhost:3000")

        def call(**arguments):
            result = server.handle(dict(jsonrpc="2.0", id=1, method="tools/call", params=dict(name="build_workflow", arguments=arguments)))["result"]
            return result["isError"], result.get("structuredContent") or result["content"][0]["text"]
        failed, made = call(name="Rates", **CACHED)
        self.assertFalse(failed, made)
        self.assertEqual(made["open"], "http://localhost:3000/app/workflows?open=" + made["id"])
        failed, why = call(name="Rates", **dict(CACHED, connections=CACHED["connections"][1:]))
        self.assertTrue(failed)
        self.assertIn("Nothing was saved", why)
        with store.transaction() as db:
            self.assertEqual([w["id"] for w in db.all(user, "workflows")], [made["id"]])


if __name__ == "__main__":
    unittest.main()
