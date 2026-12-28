from datetime import date
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import json

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import httpx

from backend import adapters, dev_env, finance, runner, store
from backend.app import app, CATALOG


class LocalDevelopment(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.db = self.root / "test.sqlite"
        env = patch.dict(os.environ, EVOLVIO_LOCAL_DEV="1", EVOLVIO_DB=str(self.db),
                         DATABASE_URL="", EVOLVIO_VAULT_KEY=Fernet.generate_key().decode(),
                         **{key: "" for key in dev_env.PROVIDER_VARS})
        env.start()
        self.addCleanup(env.stop)
        store.initialize()
        self.client = TestClient(app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        self.client.get("/info")
        self.studio = self.client.get("/studio").json()
        self.owner = self.studio["devWorkspace"]
        self.providers = {p["id"]: p for p in self.studio["providers"]}

    def test_bootstrap_preserves_existing_settings(self):
        (self.root / ".env.example").write_text("EVOLVIO_VAULT_KEY=\nGROQ_API_KEY=\n")
        with patch.dict(os.environ, {}, clear=True):
            settings = dev_env.load_development(self.root)
            self.assertIsNotNone(store.vault())
            self.assertEqual(settings, dev_env.load_development(self.root))
            current = "GROQ_API_KEY=local-placeholder\nPORT=4001\n"
            (self.root / ".env").write_text(current)
            os.environ["PORT"] = "4002"
            dev_env.load_development(self.root)
            self.assertEqual(os.environ["PORT"], "4002")
            self.assertEqual(os.environ["GROQ_API_KEY"], "local-placeholder")
            self.assertEqual((self.root / ".env").read_text(), current)

    def test_keys_are_scoped_and_not_exported(self):
        os.environ.pop("SERPAPI_API_KEY")
        value = "example-provider-token"
        self.assertEqual(dev_env.import_keys(self.owner, {"SERPAPI_API_KEY":value}), ["google-finance"])
        self.assertNotIn(value.encode(), self.db.read_bytes())
        self.assertNotIn(value, self.client.get("/studio").text)
        with store.transaction() as db:
            version = db.get(self.owner, "keys", "google-finance")["version"]
            self.assertEqual(store.resolve_key(db, self.owner, "google-finance", version), value)
            self.assertIsNone(db.get("other", "keys", "google-finance", True))
        with patch.dict(os.environ, EVOLVIO_LOCAL_DEV="", EVOLVIO_FINANCE_DEMO=""):
            self.assertIsNone(self.client.get("/studio").json()["devWorkspace"])
            disabled = {p["id"] for p in self.client.get("/providers").json()["providers"]}
            self.assertFalse(disabled.intersection({"newsapi", "yahoo-finance", "google-finance"}))
            self.assertEqual(self.client.post("/providers/yahoo-finance/trial", json=self.trial()).status_code, 400)

    def test_connect_source_preserves_settings_and_prevents_replacement(self):
        endpoint = "/providers/google-finance"
        settings = dict(mapping={"close": "price", "volume": "volume"}, pricePerCall=.002,
                        timeoutMs=2000, capacity=120, billsFailures=False)
        self.assertEqual(self.client.post(endpoint + "/settings", json=settings).status_code, 200)
        key = "fake-local-only-secret"
        for pid in ("yahoo-finance", "unknown", "alpaca"):
            self.assertEqual(self.client.post("/providers/" + pid + "/credential", json={"key":key}).status_code, 400)
        with patch("backend.adapters.fetch") as fetch:
            reply = self.client.post(endpoint + "/credential", json={"key":key})
            self.assertEqual(reply.json(), {"saved":True})
            fetch.assert_not_called()
        self.assertEqual(self.client.post(endpoint + "/credential", json={"key":"replacement"}).status_code, 409)
        updated = self.client.get("/studio")
        source = next(p for p in updated.json()["providers"] if p["id"] == "google-finance")
        self.assertEqual(source["credential"], "set")
        self.assertEqual(source["mappingVersion"], 2)
        self.assertEqual({k: source[k] for k in settings}, settings)
        self.assertNotIn(key, updated.text)
        self.assertNotIn(key.encode(), self.db.read_bytes())
        with patch.dict(os.environ, EVOLVIO_VAULT_KEY=""):
            self.assertEqual(self.client.post("/providers/gnews/credential", json={"key":key}).status_code, 400)

    def test_agent_feedback_and_secret_isolation(self):
        secret = "sample-private-token"
        self.client.post("/providers/gnews/credential", json={"key":secret})
        params = dict(workload="news", providers=["gnews","the-news-api"], monthlyInputs=600)
        def call(name, args):
            fn = dict(name=name, arguments=json.dumps(args))
            return httpx.Response(200, request=httpx.Request("POST", "https://example.org"),
                json={"choices":[{"message":{"tool_calls":[{"id":"id_" + name, "function":fn}]}}]})
        results = [call("inspect_sources", {"workload":"news"}), call("estimate_benchmark", params),
                   call("draft_benchmark", params | dict(qualityPercent=96))]
        with patch("backend.app.GROQ_KEY", "test"), patch("backend.app.claim_groq_call", return_value=True) as claim, \
                patch("backend.agent.httpx.post", side_effect=results) as post, patch("backend.adapters.fetch") as fetch:
            reply = self.client.post("/assistant", json={"prompt":"Compare news", "context":"key=do-not-forward"}).json()
            self.assertEqual(len(reply["steps"]), 3)
            self.assertEqual(reply["draft"]["monthlyInputs"], 600)
            self.assertEqual(reply["source"], "Groq")
            self.assertEqual(claim.call_count, 3)
            messages = post.call_args.kwargs["json"]["messages"]
            self.assertEqual(messages[-1]["tool_call_id"], "id_estimate_benchmark")
            self.assertEqual(json.loads(messages[-1]["content"])["needsKey"], ["the-news-api"])
            self.assertNotIn(secret, str(messages))
            self.assertNotIn("do-not-forward", str(messages))
            fetch.assert_not_called()

        failure = httpx.Response(400, request=httpx.Request("POST","https://example.org"),
                                 json={"error":{"code":"tool_use_failed"}})
        with patch("backend.app.GROQ_KEY", "test"), patch("backend.app.claim_groq_call", return_value=True), \
                patch("backend.agent.httpx.post", side_effect=[failure, *results]) as post:
            reply = self.client.post("/assistant", json={"prompt":"Compare news"}).json()
            self.assertEqual(reply["source"], "Groq")
            self.assertEqual(post.call_count, 4)
            self.assertTrue(all(not c.kwargs["json"]["parallel_tool_calls"] for c in post.call_args_list))

        for invalid in [call("dispatch_call", {}), call("draft_benchmark", params | dict(providers=["ecb","gnews"]))]:
            with patch("backend.app.GROQ_KEY", "test"), patch("backend.app.claim_groq_call", return_value=True), patch("backend.agent.httpx.post", return_value=invalid) as post:
                reply = self.client.post("/assistant", json={"prompt":"Compare news"}).json()
                self.assertLessEqual(post.call_count, 4)
                self.assertEqual(reply["source"], "Rules")
                self.assertNotIn("ecb", reply["draft"]["providers"])

    def test_assistant_and_catalog(self):
        self.assertEqual(len(self.providers), 22)
        self.assertTrue(all(p["access"] in ("public", "free_key") for p in CATALOG.values()))
        self.assertEqual(set(dev_env.PROVIDER_VARS.values()), set(adapters.KEY_NAMES))
        with patch("backend.app.claim_groq_call", return_value=False):
            for prompt, group in [("Hacker News", "tech_news"), ("news", "news"),
                                  ("Compare dictionary definitions", "english_definitions"),
                                  ("Compare Yahoo and Google Finance", "equity_daily_bars")]:
                result = self.client.post("/assistant", json={"prompt": prompt, "context":"Compare ECB"}).json()
                self.assertEqual(result["draft"]["workload"], group)
            self.assertEqual(result["draft"]["providers"], ["yahoo-finance","google-finance"])

    def test_new_text_sources(self):
        for pid, data, values, expected in [
            ("dictionary-dev", [{"word":"planet", "meanings":[{"definitions":[{"definition":"a world"}]}]}], {"word":"planet"}, "a world"),
            ("free-dictionary", {"word":"planet","entries":[{"senses":[{"definition":"a world"}]}]}, {"word":"planet"}, "a world"),
            ("hacker-news", {"id":12, "type":"story", "title":"A story"}, {"story":"12"}, "A story"),
            ("hn-algolia", {"id":12, "type":"story", "title":"A story"}, {"story":"12"}, "A story"),
            ("newsapi", {"articles":[{"title":"A story","content":"unused content","source":{"name":"Press"}}]}, {"topic":"climate"}, "A story"),
            ("gnews", {"articles":[{"title":"A story","source":{"name":"Press"}}]}, {"topic":"climate"}, "A story"),
            ("the-news-api", {"data":[{"title":"A story","source":"press.test"}]}, {"topic":"climate"}, "A story"),
        ]:
            p = self.providers[pid]
            fields = adapters.fields(p["workload"])
            with self.subTest(pid=pid), patch("backend.adapters.fetch", return_value=(200, json.dumps(data))):
                result = adapters.observe(p, dict(input=values, truth=None), dict(fields=fields, acceptance="checks"), "")
                self.assertEqual(result["outcome"], "usable")
                self.assertEqual(result["values"][fields[0]["id"]], expected)
                self.assertNotIn("unused content", json.dumps(result))
        self.assertIsNone(adapters.select("gnews", {}, '{"articles":[]}'))
        self.assertIsNone(adapters.select("hacker-news", {"story":"1"}, '{"type":"comment","id":1}'))
        self.assertEqual(adapters.read({"date":"2024-01-02T01:00:00+02:00"}, "date", "published"), "2024-01-01")
        with self.assertRaises(Exception):
            adapters.normalize("tech_news", {"story":"123?url=x"})

    def trial(self):
        return dict(inputs=dict(symbol="AAPL", date="2024-01-02"), callCap=1, spendCap=0, mappingVersion=1)

    def test_trial_requires_cap_and_exact_date(self):
        import pandas as pd
        frame = pd.DataFrame([dict(Open=11,High=13,Low=10,Close=12,Volume=300)], index=pd.to_datetime(["2024-01-02"]))
        with patch("backend.finance.yahoo_client") as yf:
            url = "/providers/yahoo-finance/trial"
            yf.return_value.Ticker.return_value.history.return_value = frame
            self.assertEqual(self.client.post(url, json=self.trial() | {"callCap":2}).status_code, 400)
            yf.assert_not_called()
            response = self.client.post(url, json=self.trial())
            self.assertEqual(response.json()["values"]["close"], 12)
            args = yf.return_value.Ticker.return_value.history.call_args.kwargs
            self.assertEqual(args["end"], "2024-01-03")
            self.assertFalse(args["auto_adjust"])
            self.assertEqual(finance.yahoo("AAPL", date(2024,1,3), 1), (200, None))
        self.assertEqual(self.client.post("/providers/google-finance/trial", json=self.trial()).status_code, 400)

    def test_google_sdk_and_mismatches(self):
        session = date(2024,1,2)
        point = {"date":"Jan 02 2024, 04:00 PM UTC-05:00", "price":100, "currency":"USD", "volume":12}
        data = {"summary":{"stock":"IBM","exchange":"NYSE"}, "graph":[point]}
        with patch("serpapi.Client") as sdk:
            sdk.return_value.search.return_value = data
            status, row = finance.lookup("google-finance", dict(symbol="IBM:NYSE",date="2024-01-02"), "test", 4)
            self.assertEqual((status, row["price"]), (200,100))
            sdk.return_value.search.assert_called_once_with(engine="google_finance", q="IBM:NYSE", window="1M", hl="en")
            sdk.return_value.session.close.assert_called_once()
        self.assertIsNone(finance.daily_point(data,"IBM","NASDAQ",session))
        self.assertIsNone(finance.daily_point(data,"IBM","NYSE",date(2024,1,1)))
        self.assertIsNone(finance.daily_point(data | dict(graph=[point,point]),"IBM","NYSE",session))
        self.assertIsNone(finance.daily_point(data | dict(graph=[point | dict(currency="CAD")]),"IBM","NYSE",session))
        with store.transaction(True) as db:
            db.put(self.owner, "quota", "serpapi-month", {"month":store.now()[:7], "count":250})
            with self.assertRaisesRegex(Exception, "allowance"):
                runner.quota(db, "google-finance", self.owner)

    def test_reuse(self):
        for group, source, other in [("news","gnews","the-news-api"), ("definitions","dictionary-dev","free-dictionary")]:
            draft = dict(kind="reuse", domain=group, source=source, alternative=other, inputs=20,
                         shared=False, unitMicros=0, otherMicros=0, transformMicros=0)
            plan = self.client.post("/workflows/suggest", json=dict(draft=draft, goal="")).json()["proposals"][0]
            self.assertEqual(plan["calls"], 20)
            self.assertTrue(plan["draft"]["shared"])
