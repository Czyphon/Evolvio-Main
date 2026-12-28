import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.app import app


EQUITY = {"kind": "equity", "symbols": 10, "sessions": 20, "unitMicros": 2000,
          "five": True, "thirty": "rollup", "daily": "rollup",
          "fiveProvider": "alpaca", "thirtyProvider": "alpaca", "dailyProvider": "alpha-vantage"}


class WorkflowApiTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def quote(self, draft, baseline=None):
        response = self.client.post("/workflows/simulate", json={"draft": draft, "baseline": baseline})
        response.raise_for_status()
        return response.json()

    def test_catalog_and_compatible_sources(self):
        self.assertEqual(self.client.get("/health").json(), {"status": "ok"})
        catalog = {provider["id"]: provider for provider in self.client.get("/catalog").json()["providers"]}
        self.assertEqual(len(catalog), 61)
        self.assertEqual(catalog["yahoo-finance"]["access"], "public")
        self.assertEqual(catalog["google-finance"]["access"], "free_key")
        invalid = self.client.post("/workflows/simulate", json={"draft": {**EQUITY, "fiveProvider": "yahoo-finance"}})
        self.assertEqual(invalid.status_code, 422)

    def test_rollup_pays_for_one_shared_fetch(self):
        priced = self.quote(EQUITY)
        self.assertEqual((priced["baseline"]["calls"], priced["baseline"]["totalMicros"]), (60, 120_000))
        self.assertEqual((priced["current"]["calls"], priced["current"]["totalMicros"]), (40, 90_000))
        self.assertEqual(
            {(edge["source"], edge["target"]) for edge in priced["current"]["edges"]},
            {("five-api", "five"), ("five-api", "rollup"), ("rollup", "thirty"), ("rollup", "daily")},
        )

    def test_daily_sdk_calls_and_close_only_output(self):
        daily = {**EQUITY, "five": False, "thirty": "off", "daily": "native"}
        for pid in ["yahoo-finance", "google-finance"]:
            priced = self.quote({**daily, "dailyProvider": pid}, baseline=daily)
            self.assertEqual(priced["current"]["calls"], 200)
            self.assertEqual(priced["current"]["totalMicros"], 400_000)
            output = next(n for n in priced["current"]["nodes"] if n["id"] == "daily")
            self.assertEqual(output["label"], "Daily close" if pid == "google-finance" else "Daily dataset")
            self.assertEqual(priced["baseline"]["calls"], 200 if pid == "google-finance" else 10)

    def test_baseline_tracks_demand_and_output_contract(self):
        daily = {**EQUITY, "five": False, "thirty": "off", "daily": "native"}
        priced = self.quote(daily, baseline=EQUITY)
        self.assertEqual(priced["current"]["totalMicros"], 20_000)
        self.assertEqual(priced["baseline"]["calls"], 10)

        priced = self.quote({**EQUITY, "symbols": 20, "thirty": "native"}, baseline=EQUITY)
        self.assertEqual(priced["baseline"]["calls"], 80)
        self.assertEqual(priced["current"]["calls"], 100)

    def test_fx_counts_conditional_requests(self):
        priced = self.quote({"kind": "fx", "dates": 20, "primary": "ecb", "fallback": True, "failurePercent": 10})
        self.assertEqual(priced["current"]["totalMicros"], 0)
        self.assertEqual(priced["current"]["calls"], 22)
        self.assertEqual(priced["current"]["callLimit"], 40)
        self.assertEqual(priced["baseline"]["calls"], 20)

    def test_benchmark_handoff_uses_matched_recovery(self):
        draft = {"kind": "benchmark", "runId": "demo-run", "sampleSize": 100, "inputs": 1000,
                 "providers": [
                     {"id": "a", "name": "First", "passed": 70, "usable": 65, "calls": 110, "spendMicros": 110_000},
                     {"id": "b", "name": "Backup", "passed": 80, "usable": 72, "calls": 115, "spendMicros": 230_000},
                 ], "recovery": [{"first": "a", "then": "b", "usable": 19}], "primary": "a", "fallback": "b"}
        priced = self.quote(draft)
        self.assertEqual(priced["current"]["usable"], 0.84)
        self.assertEqual(priced["current"]["calls"], 1445)
        self.assertEqual(priced["current"]["totalMicros"], 1_790_000)
        self.assertEqual(priced["baseline"]["calls"], 1100)

        draft["recovery"][0]["usable"] = 31
        self.assertEqual(self.client.post("/workflows/simulate", json={"draft": draft}).status_code, 422)

    def test_assistant_returns_priced_edits_without_a_key(self):
        with patch("backend.app.claim_groq_call", return_value=False):
            response = self.client.post("/workflows/suggest", json={"draft": {**EQUITY, "thirty": "native", "daily": "native"}, "goal": "Share the fetch"})
        response.raise_for_status()
        result = response.json()
        self.assertEqual(result["rankedBy"], "rules")
        self.assertEqual(result["proposals"][0]["id"], "rollup")
        self.assertEqual(result["proposals"][0]["deltaMicros"], -30_000)

    def test_groq_ranking_keeps_the_engine_prices(self):
        draft = {**EQUITY, "thirty": "native"}
        reply = httpx.Response(200, json={"choices": [{"message": {"content": "native"}}]},
                               request=httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions"))
        with patch("backend.app.claim_groq_call", return_value=True), patch("backend.app.httpx.post", return_value=reply):
            response = self.client.post("/workflows/suggest", json={"draft": draft, "goal": "Prefer native bars"})
        response.raise_for_status()
        result = response.json()
        self.assertEqual(result["rankedBy"], "groq")
        self.assertEqual(result["proposals"][0]["id"], "native")
        self.assertEqual(result["proposals"][0]["totalMicros"], 120_000)


if __name__ == "__main__":
    unittest.main()
