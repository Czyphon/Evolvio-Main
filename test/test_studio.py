from datetime import date, timedelta
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
import httpx
from fastapi.testclient import TestClient
from backend import runner, adapters, store
from backend.app import app


def request(n=2):
    return dict(name="Daily FX", useCase="Delivery", providerIds=["ecb", "frankfurter"], fields=adapters.fields("fx_daily_reference_rate"),
                acceptance="checks_and_truth", monthlyInputs=1000, splitBy="time", segmentBy=None, holdoutShare=0.25,
                goal=dict(objective="cost", minUsable=.8, maxCostPer1k=None, allowed=["ecb", "frankfurter"], maxCalls=2, deadlineMs=None),
                cases=[dict(id=str(i), input=dict(date=str(date(2024, 1, 2)+timedelta(days=i))), segment="All",
                            truth=dict(rate=1.0956), at=str(date(2024, 1, 2)+timedelta(days=i))) for i in range(n)])


def fx(p, values, key):
    day = values["date"]
    if p["id"] == "ecb":
        return 200, "CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE\nUSD,EUR," + day + ",1.0956"
    return 200, json.dumps([dict(date=day, base="EUR", quote="USD", rate=1.0956)])


def settings(pid, **kwargs):
    return dict(pricePerCall=0, timeoutMs=12000, billsFailures=True,
                mapping=dict(zip(["rate"] if pid == "ecb" else ["close","open","high","low","volume"], adapters.MAPPINGS[pid]))) | kwargs


class StudioTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "studio.db"
        config = patch.dict(os.environ, EVOLVIO_DB=str(self.path), DATABASE_URL="", EVOLVIO_VAULT_KEY=Fernet.generate_key().decode())
        config.start()
        self.addCleanup(config.stop)
        store.initialize()
        self.client = TestClient(app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        self.assertEqual(self.client.get("/info").status_code, 200)

    def post(self, path, body=None):
        response = self.client.post(path, json=body or {})
        self.assertEqual(response.status_code, 200, response.text[:350])
        return response.json()

    def start(self, spec=None, cap=0, calls=3000):
        ev = self.post("/projects/private/evaluations", spec or request())
        return self.post("/evaluations/" + ev["id"] + "/runs", dict(spendCap=cap, callCap=calls))

    def work(self, run):
        with patch("backend.adapters.fetch", side_effect=fx), patch("backend.runner.quota", return_value=0):
            runner.execute(*runner.claim(), threading.Event())
        return self.client.get("/runs/" + run["id"]).json()

    def test_measured_round_trip_and_holdout(self):
        body = request(80)
        body["cases"].append(body["cases"][0])
        run = self.work(self.start(body))
        path = "/runs/" + run["id"]
        self.assertEqual(run["status"], "done")
        self.assertEqual(run["progress"]["callsDone"], 160)
        self.assertEqual(run["benchmark"]["providers"][0]["accuracy"]["count"], 60)
        self.assertEqual(self.client.get(path + "/cases").json()["withheld"], 20)
        other = TestClient(app)
        other.get("/info")
        self.assertEqual(other.get(path).status_code, 404)
        first, second = [self.post(path + "/optimize", dict(save=True, goal=body["goal"]))["policy"] for _ in range(2)]
        validate = "/policies/" + first["id"] + "/validate"
        policy = self.post(validate)
        self.assertEqual(policy["status"], "holds")
        self.assertEqual(len(policy["validation"]["comparisons"]), 2)
        self.assertEqual(self.post(validate), policy)
        self.assertEqual(self.client.post("/policies/" + second["id"] + "/validate").status_code, 400)
        self.assertEqual(len(self.client.get(path + "/cases").json()["cases"]), 80)
        with patch("backend.app.claim_groq_call", return_value=False):
            self.assertIn("60/60", self.post("/assistant", dict(prompt="Compare quality", runId=run["id"]))["answer"])

    def test_caps_and_cancellation(self):
        run = self.start()
        self.post("/runs/" + run["id"] + "/cancel")
        self.assertEqual(self.work(run)["progress"]["callsDone"], 0)
        self.assertEqual(self.work(self.start(calls=1))["stopReason"], "call_cap")
        self.post("/providers/ecb/settings", settings("ecb", pricePerCall=.01))
        result = self.work(self.start(cap=.009))
        self.assertEqual(result["stopReason"], "spend_cap")
        self.assertEqual(result["progress"]["spend"], 0)

    def test_synthetic_equities_and_preview(self):
        with patch("backend.adapters.fetch", side_effect=fx) as fetch:
            example = self.post("/example")
            ev = self.client.get("/evaluations/" + example["id"]).json()
            run = self.client.get("/runs/" + ev["runId"]).json()
            self.assertEqual(run["benchmark"]["provenance"], "sample")
            with patch("backend.app.claim_groq_call", return_value=False):
                proposal = self.post("/assistant", dict(runId=run["id"], prompt="Propose a monthly workflow"))
                self.assertEqual(proposal["workflow"]["inputs"], 10000)
                self.assertIn("Simulated", proposal["answer"])
                self.assertEqual(proposal["steps"][0]["tool"], "price_routes")
            calls = [dict(name="replay_routes", arguments="{}"), dict(name="price_routes", arguments="{}"),
                     dict(name="propose_workflow", arguments=json.dumps({"route":"sample-yahoo+sample-alpaca"}))]
            replies = [httpx.Response(200, request=httpx.Request("POST", "https://example.org"),
                                      json={"choices":[{"message":{"tool_calls":[{"function":call}]}}]}) for call in calls]
            with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.GROQ_KEY", "test"), \
                    patch("backend.agent.httpx.post", side_effect=replies) as post:
                proposal = self.post("/assistant", dict(runId=run["id"], prompt="Plan a fallback workflow"))
                self.assertEqual(proposal["source"], "Groq")
                self.assertEqual(proposal["workflow"]["fallback"], "sample-alpaca")
                self.assertNotIn("DEMO", str(post.call_args_list))
                self.assertNotIn(run["id"], str(post.call_args_list))
            replay = self.post("/runs/" + run["id"] + "/optimize", dict(goal=ev["spec"]["goal"], save=True))
            self.assertEqual(replay["status"], "route_found")
            self.assertEqual(replay["compared"], 16)
            fetch.assert_not_called()
            actual = self.post("/projects/private/evaluations", request(5))
            url = "/evaluations/" + actual["id"] + "/preview/ecb"
            for _ in range(2):
                self.assertEqual(self.post(url, dict(callCap=1, spendCap=0))["values"]["rate"], 1.0956)
            fetch.assert_called_once()

    def test_capacity_excludes_an_otherwise_feasible_route(self):
        self.post("/providers/ecb/settings", settings("ecb", capacity=10))
        run = self.work(self.start(request(45)))
        goal = request()["goal"] | dict(allowed=["ecb"])
        result = self.post("/runs/"+run["id"]+"/optimize", dict(goal=goal, save=True))
        self.assertEqual(result["status"], "no_route")
        self.assertIn("capacity", result["best"]["misses"])
        self.assertIsNone(result["policy"])

    def test_missing_timeout_malformed_rate_limit(self):
        for response, expected in [((200, '[{"date":"2024-01-02","base":"EUR","quote":"USD"}]'), "missing_field"),
                                   (httpx.ReadTimeout("timeout"), "timeout"), ((200, "<html>"), "malformed"),
                                   ((429, "{}"), "rate_limited")]:
            spec = request()
            p = settings("ecb", id="frankfurter", mapping={"rate": "rate"})
            with patch("backend.adapters.fetch", side_effect=[response]):
                result = adapters.observe(p, spec["cases"][0], spec, "")
            self.assertEqual(result["outcome"], expected)
            self.assertFalse(result["passedChecks"])

    def test_encrypted_key_rotation_and_revoke(self):
        url = "/providers/alpha-vantage/settings"
        for secret in ["fake-token-first", "fake-token-second"]:
            self.post(url, settings("alpha-vantage", key=secret))
            self.assertNotIn(secret, self.client.get("/studio").text)
            self.assertNotIn(secret.encode(), self.path.read_bytes())
        self.post(url, settings("alpha-vantage", revoke=True))
        self.assertNotIn('"credential":"set"', self.client.get("/providers").text)
        self.assertEqual(self.client.post(url, json=settings("alpha-vantage", endpoint="http://example.com")).status_code, 422)

    def test_groq_tool_and_local_fallback(self):
        call = dict(name="draft_benchmark", arguments=json.dumps(dict(workload="crypto_usd", providers=["coinbase","kraken"], qualityPercent=94)))
        mock = httpx.Response(200, request=httpx.Request("POST", "https://example.org"),
                              json=dict(choices=[dict(message=dict(tool_calls=[dict(function=call)]))]))
        with patch("backend.app.GROQ_KEY", "test"), patch("backend.app.claim_groq_call", return_value=True), patch("backend.agent.httpx.post", return_value=mock):
            reply = self.post("/assistant", dict(prompt="Check quotes"))
            self.assertEqual(reply["draft"]["target"], 94)
            self.assertEqual(reply["source"], "Groq")
        with patch("backend.app.claim_groq_call", return_value=False):
            self.assertEqual(self.post("/assistant", dict(prompt="Compare ECB"))["draft"]["providers"], ["ecb","frankfurter"])

    def test_registry_and_bad_lookups(self):
        with patch.dict(os.environ, EVOLVIO_LOCAL_DEV="", EVOLVIO_FINANCE_DEMO=""):
            self.assertEqual(len(self.client.get("/providers").json()["providers"]), 19)
        body = request()
        body["cases"][0]["input"]["date"] = "../unknown"
        self.assertEqual(self.client.post("/projects/private/evaluations", json=body).status_code, 400)
        body = request()
        body["providerIds"] = ["ecb", "coinbase"]
        self.assertEqual(self.client.post("/projects/private/evaluations", json=body).status_code, 400)

    def test_live_registry_response_shapes(self):
        day = "2024-01-02"
        payloads = {
            "coinbase": ({"data": {"amount":"12.5"}}, 12.5),
            "kraken": ({"error":[], "result":{"XXBTZUSD":{"c":["12.5","1"]}}}, 12.5),
            "bitstamp": ({"last":"12.5"}, 12.5),
            "open-meteo": ({"current":{"temperature_2m":-4}}, -4),
            "openweather": ({"main":{"temp":0}}, 0),
            "weatherapi": ({"current":{"temp_c":8.2}}, 8.2),
            "openalex": ({"title":"Example work"}, "Example work"),
            "crossref": ({"message":{"title":["Example work"]}}, "Example work"),
            "alpha-vantage": ({"Time Series (Daily)": {day: {"4. close":"112"}}}, 112),
            "twelve-data": ({"values":[{"datetime":day, "close":"112"}]}, 112),
            "alpaca": ({"bars":[{"t":day+"T05:00:00Z", "c":112}]}, 112),
        }
        for p in self.client.get("/providers").json()["providers"]:
            if p["id"] not in payloads:
                continue
            payload, expected = payloads[p["id"]]
            with self.subTest(provider=p["id"]), patch("backend.adapters.fetch", return_value=(200,json.dumps(payload))):
                fields = adapters.fields(p["workload"])
                result = adapters.observe(p, dict(input={"date":day}, truth=None), dict(fields=fields, acceptance="checks"), "")
                self.assertEqual(result["outcome"], "usable")
                self.assertEqual(result["values"][fields[0]["id"]], expected)

    @patch.dict(os.environ, EVOLVIO_LOCAL_DEV="1")
    def test_finance_sdk_benchmark(self):
        import pandas as pd
        import requests

        self.post("/providers/google-finance/settings",
                  settings("google-finance", key="test-serpapi-key", mapping={"close": "price", "volume": "volume"}))
        spec = request(1)
        spec["providerIds"] = spec["goal"]["allowed"] = ["yahoo-finance", "google-finance"]
        spec.update(acceptance="checks", fields=adapters.fields("equity_daily_bars"), holdoutShare=0)
        spec["cases"][0].update(input=dict(symbol="AAPL", date="2024-01-02"), truth=None)
        rejected = self.client.post("/projects/private/evaluations", json=spec)
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("past month", rejected.text)
        session = date.today() - timedelta(days=date.today().weekday()+4)
        spec["cases"][0]["input"]["date"] = spec["cases"][0]["at"] = str(session)
        run = self.start(spec)
        response = requests.Response()
        response.status_code = 200
        response._content = json.dumps({
            "summary": {"stock": "AAPL", "exchange": "NASDAQ"},
            "graph": [{"date": session.strftime("%b %d %Y, 04:00 PM UTC-05:00"), "price": 123, "currency": "USD"}],
        }).encode()
        frame = pd.DataFrame([dict(Open=120, High=130, Low=114, Close=123, Volume=9000)],
                             index=pd.to_datetime([str(session)]))
        with patch("backend.finance.yahoo_client") as yf, patch("requests.Session.request", return_value=response) as http:
            yf.return_value.Ticker.return_value.history.return_value = frame
            runner.execute(*runner.claim(), threading.Event())
            self.assertEqual(http.call_args.kwargs["params"]["q"], "AAPL:NASDAQ")
            self.assertEqual(http.call_args.kwargs["params"]["api_key"], "test-serpapi-key")
        path = "/runs/" + run["id"]
        finished = self.client.get(path).json()
        self.assertEqual(finished["status"], "done")
        self.assertEqual([p["usable"] for p in finished["progress"]["providers"]], [1, 1])
        evidence = self.client.get(path + "/cases")
        self.assertNotIn("test-serpapi-key", evidence.text)
        self.assertIn('"open":null', evidence.text)

    def test_saves_before_a_key_is_added_and_runs_once_it_is(self):
        plan = self.post("/plans", dict(workload="news"))
        self.assertTrue(all(p["needsKey"] for p in plan["providers"]))
        with patch("backend.adapters.fetch") as fetch:
            ev = self.post("/projects/private/evaluations", plan["request"])
            path = "/evaluations/" + ev["id"]
            self.assertEqual([e["id"] for e in self.client.get("/projects/private/evaluations").json()["evaluations"]], [ev["id"]])
            self.assertEqual({p["credential"] for p in self.client.get(path).json()["spec"]["providers"]}, {"missing"})
            approval = dict(spendCap=0, callCap=plan["calls"])
            refused = self.client.post(path + "/runs", json=approval)
            self.assertEqual((refused.status_code, refused.json()["error"]["message"]), (400, "Add a key for GNews and The News API to run this. The evaluation is saved."))
            first = plan["providers"][0]["id"]
            self.assertIn("Add a key for", self.client.post(f"{path}/preview/{first}", json=dict(spendCap=0, callCap=1)).json()["error"]["message"])
            fetch.assert_not_called()
        self.assertIsNone(self.client.get(path).json()["runId"])
        for pid in ("gnews", "the-news-api"):
            self.post(f"/providers/{pid}/credential", dict(key="fixture-" + pid))
        self.assertEqual({p["credential"] for p in self.client.get(path).json()["spec"]["providers"]}, {"set"})
        run, sent = self.post(path + "/runs", approval), {}

        def answer(provider, _inputs, key):
            sent[provider["id"]] = key
            return 200, json.dumps(dict(articles=[]))

        with patch("backend.adapters.fetch", side_effect=answer), patch("backend.runner.quota", return_value=0):
            runner.execute(*runner.claim(), threading.Event())
        self.assertEqual(sent, {"gnews": "fixture-gnews", "the-news-api": "fixture-the-news-api"})
        self.assertEqual(self.client.get("/runs/" + run["id"]).json()["status"], "done")
        self.assertNotIn("fixture-", self.client.get(path).text)

    def test_key_binding_blocks_dispatch_after_rotation(self):
        for pid in ("alpha-vantage","twelve-data"):
            self.post("/providers/"+pid+"/settings", settings(pid, key="fixture-secret-"+pid))
        spec = request(1)
        spec["providerIds"] = spec["goal"]["allowed"] = ["alpha-vantage","twelve-data"]
        spec["cases"][0].update(input=dict(symbol="AAPL", date="2024-01-02"), truth=None)
        spec.update(acceptance="checks", fields=adapters.fields("equity_daily_bars"))
        ev = self.post("/projects/private/evaluations", spec)
        self.assertNotIn("fixture-secret", json.dumps(ev))
        with patch("backend.adapters.fetch", return_value=(200,json.dumps({"Time Series (Daily)":{"2024-01-02":{"4. close":"100"}}}))) as fetch:
            observation = self.post("/evaluations/"+ev["id"]+"/preview/alpha-vantage", dict(spendCap=0,callCap=1))
            self.assertEqual(fetch.call_args.args[2], "fixture-secret-alpha-vantage")
            self.assertNotIn("fixture-secret", json.dumps(observation))
            self.post("/providers/alpha-vantage/settings", settings("alpha-vantage", key="replacement-key"))
            response = self.client.post("/evaluations/"+ev["id"]+"/runs", json=dict(spendCap=0, callCap=2))
            self.assertEqual(response.status_code, 400)
            fetch.assert_called_once()

    @unittest.skipUnless(os.getenv("EVOLVIO_LIVE_TEST") == "1", "Opt in to two public FX requests")
    def test_live_fx(self):
        body = request(1)
        body["acceptance"] = "checks"
        body["cases"][0]["truth"] = None
        run = self.start(body, 0, 2)
        runner.execute(*runner.claim(), threading.Event())
        rows = self.client.get("/runs/" + run["id"] + "/cases").json()["cases"]
        self.assertEqual([o["values"].get("rate") for o in rows[0]["observations"]], [1.0956, 1.0956])
        self.assertEqual(self.client.get("/runs/" + run["id"]).json()["benchmark"]["providers"][0]["accuracy"]["of"], 0)
