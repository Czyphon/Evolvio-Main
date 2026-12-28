"""No network access. Use real graph routing, HTTP contracts and background job reservations."""
import json
import os
from datetime import date, timedelta
from pathlib import Path
import tempfile
from threading import Event
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import httpx

from backend import adapters, dev_env, equities, market, runner, store
from backend.app import app


def recent_session():
    end = date.today() - timedelta(days=1)
    return max(d for d, (a, b) in market.sessions((end - timedelta(days=10)).isoformat(), end.isoformat()).items()
               if b - a == timedelta(minutes=390))


def response(day, interval):
    stamp = market.session(day)[0]
    bars = [dict(timestamp=(stamp + timedelta(minutes=i * 5)).isoformat(), Open=101, High=104, Low=99,
                 Close=102 if interval == "5m" else 103, Volume=10) for i in range(78 if interval == "5m" else 1)]
    return 200, dict(bars[-1], bars=bars, sessionDate=day)


def tool(name, **kw):
    return httpx.Response(200, request=httpx.Request("POST", "https://example.org"),
                          json={"choices": [{"message": {"tool_calls": [{"function": dict(name=name, arguments=json.dumps(kw))}]}}]})


class EquityPipeline(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, EVOLVIO_LOCAL_DEV="1", EVOLVIO_DB=str(Path(folder.name) / "test.sqlite"),
                         DATABASE_URL="", EVOLVIO_VAULT_KEY=Fernet.generate_key().decode(),
                         **{key: "" for key in dev_env.PROVIDER_VARS})
        env.start()
        self.addCleanup(env.stop)
        store.initialize()
        self.client = TestClient(app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        self.client.get("/info")
        self.day = recent_session()
        self.symbols = ["NVDA", "AAPL", "MSFT", "ORCL"]

    def post(self, path, **body):
        result = self.client.post("/" + path, json=body)
        self.assertEqual(result.status_code, 200, result.text[:250])
        return result.json()

    def run_batch(self, build, calls, spend=0):
        test = self.post("tests", workflow=build["workflow"], count=len(build["workflow"]["equity"]["symbols"]),
                         receipt=build["receipt"], callCap=calls, spendCap=spend)
        self.assertEqual(test["calls"], 0)
        with patch("backend.runner.quota", return_value=0):
            runner.execute(*runner.claim(), Event())
        return self.client.get("/tests/" + test["id"]).json()

    def test_groq_corrects_dropped_symbols_and_uses_real_checked_results(self):
        args = dict(symbols=self.symbols, providers=["yahoo-finance", "alpaca"], start=self.day, interval="5m",
                    derive=["15m", "1h"], reconcileDaily=True)
        steps = [tool("prepare_lookup", provider="yahoo-finance", values=["NVDA", self.day], interval="5m"),
                 tool("prepare_equity_pipeline", **args)]
        with patch("backend.app.GROQ_KEY", "test"), patch("backend.app.claim_groq_call", return_value=True), \
                patch("backend.agent.httpx.post", side_effect=steps) as groq, patch("backend.adapters.fetch") as fetch:
            reply = self.post("assistant", prompt=f"Compare 5m NVDA, AAPL, MSFT, ORCL with Yahoo and Alpaca on {self.day}. Roll to 15m, 1h and check daily.")
            self.assertEqual(reply["source"], "Groq")
            self.assertEqual(groq.call_count, 2)
            build = reply["build"]
            self.assertEqual(build["workflow"]["equity"]["symbols"], self.symbols)
            fetch.assert_not_called()
            self.post("workflows/save", id="batch", workflow=build["workflow"], positions={})
            fetch.side_effect = lambda p, v, s: response(self.day, v["interval"])
            result = self.run_batch(build, 8)
        self.assertEqual((result["status"], result["calls"], result["skipped"], result["pretended"]), ("done", 8, ["alpaca"], []))
        self.assertTrue(all(t["state"] == "usable" and not t["made"] for t in result["trace"]["items"]))
        self.assertEqual(len(result["series"]), 4)
        for series in result["series"]:
            self.assertEqual({i: len(b) for i, b in series["derived"].items()}, {"15m": 26, "1h": 7, "1d": 1})
            self.assertEqual(series["comparisons"][0]["delta"]["close"], -1)
            self.assertEqual(series["comparisons"][0]["delta"]["volume"], 770)
        turn = self.post("assistant/history", thread="workspace")["turns"][-1]
        self.assertEqual(turn["proposal"]["result"]["usable"], 4)
        self.assertNotIn("receipt", turn)

    def test_approval_limits_include_native_comparison(self):
        build = self.post("assistant", prompt=f"Make a 5m stock pipeline for AAPL on {self.day}. Compare with native daily.")["build"]
        with patch("backend.adapters.fetch", return_value=response(self.day, "5m")) as fetch:
            result = self.run_batch(build, 1)
            self.assertEqual((result["status"], result["calls"], fetch.call_count), ("stopped", 1, 1))
            self.assertFalse(result["series"][0]["comparisons"])

    def test_missing_candle_routes_only_affected_symbol_to_alpaca(self):
        self.post("providers/alpaca/credential", key="user:fixture")
        build = self.post("assistant", prompt=f"Build a 5m workflow for AAPL and ORCL on {self.day} with Yahoo and Alpaca as backup.")["build"]
        def fetch(provider, values, key):
            _, result = response(self.day, "5m")
            if provider["id"] == "alpaca":
                self.assertEqual(values["symbol"], "ORCL")
                return 200, json.dumps(dict(symbol="ORCL", bars=[dict(o=101, h=104, l=99, c=102, v=10, t=row["timestamp"]) for row in result["bars"]]))
            if values["symbol"] == "ORCL":
                result["bars"].pop(10)
            return 200, result
        with patch("backend.adapters.fetch", side_effect=fetch):
            result = self.run_batch(build, 4)
        self.assertEqual(result["calls"], 3)
        self.assertEqual([r["outcome"] for r in result["series"]], ["usable", "partial", "usable"])
        self.assertEqual(result["trace"]["items"][1]["by"], ["yahoo-finance", "alpaca"])

    def test_native_timeframes_and_secure_alpaca_transport(self):
        self.post("providers/alpaca/credential", key="user:fixture")
        seen = {p["id"]: p for p in self.client.get("/providers").json()["providers"]}
        self.assertEqual(len(seen["alpaca"]["intervals"]), 90)
        self.assertEqual(len(seen["yahoo-finance"]["intervals"]), 13)
        for pid in market.INTERVALS:
            for i in market.INTERVALS[pid]:
                inputs = dict(symbol="AAPL", date="latest", interval=i)
                self.assertEqual(adapters.normalize(equities.GROUP, inputs, [pid], trial=True)["interval"], i)
        for interval, expected in [("1M", "1Month"), ("3mo", "3Month"), ("23H", "23Hour"), ("59m", "59Min"), ("1wk", "1Week")]:
            self.assertEqual(market.alpaca_query(dict(date=self.day, interval=interval))["timeframe"], expected)
        with patch("backend.adapters.get", return_value=(200, json.dumps(dict(symbol="AAPL", bars=[
                dict(o=101, h=104, l=99, c=102, v=10, t=market.session(self.day)[0].isoformat())])))) as get:
            row = self.post("providers/alpaca/trial", inputs=dict(symbol="AAPL", date=self.day, interval="7Min"),
                            callCap=1, mappingVersion=1, spendCap=0)
            url, headers, _ = get.call_args.args
            self.assertEqual(url.params["timeframe"], "7Min")
            self.assertEqual(url.params["feed"], "iex")
            self.assertEqual(headers["APCA-API-SECRET-KEY"], "fixture")
            self.assertNotIn("fixture", str(url) + str(row))
            self.assertEqual(row["bars"][0]["values"]["close"], 102)
        for invalid in ["0m", "24h", "5mo", "1s", "1d&secret=bad"]:
            with self.assertRaises(ValueError):
                market.native("alpaca", invalid)

    def test_early_close_holidays_invalid_fields_and_duplicate_times(self):
        params = dict(start="2024-11-29", interval="5m", derive=["1d"])
        opening, cutoff = market.session(params["start"])
        self.assertIsNone(market.session("2024-11-28"))
        self.assertEqual(cutoff.hour, 13)
        rows = [dict(timestamp=(opening + timedelta(minutes=i * 5)).isoformat(),
                     values=dict(open=100, high=102, low=98, close=99, volume=10)) for i in range(42)]
        def inspect():
            return equities.inspect(params, "yahoo-finance", "MSFT", dict(bars=rows, outcome="usable", passedChecks=True, latencyMs=1))
        self.assertEqual(inspect()["derived"]["1d"][0]["values"]["volume"], 420)
        rows[0]["values"]["low"] = 101
        self.assertEqual(inspect()["outcome"], "invalid_ohlcv")
        with self.assertRaises(ValueError):
            market.validate_times(rows + rows[-1:], dict(date=params["start"]))
        with self.assertRaises(ValueError):
            market.alpaca_rows(dict(symbol="ORCL", bars=[]), dict(symbol="MSFT"))
    def test_multiple_dates_no_partial_rollups_and_budget_guard(self):
        self.post("providers/yahoo-finance/settings", pricePerCall=.05, timeoutMs=10000, billsFailures=True,
                  mapping=dict(open="Open", high="High", low="Low", close="Close", volume="Volume"))
        start = max(day for day, (a, b) in market.sessions((date.fromisoformat(self.day) - timedelta(days=7)).isoformat(),
                                                         self.day).items() if day < self.day and b - a == timedelta(minutes=390))
        build = self.post("assistant", prompt=f"Build a 5m stock pipeline for NVDA from {start} to {self.day}. Roll up to 1h and daily.")["build"]
        _, body = response(self.day, "5m")
        body["bars"] = response(start, "5m")[1]["bars"][:-1] + body["bars"]
        with patch("backend.adapters.fetch", return_value=(200, body)) as fetch:
            result = self.run_batch(build, 1, spend=.04)
            self.assertEqual(result["status"], "stopped")
            fetch.assert_not_called()
            result = self.run_batch(build, 1, spend=.05)
            self.assertEqual(fetch.call_args.args[1]["end"], self.day)
        s = result["series"][0]
        self.assertEqual(s["outcome"], "partial")
        self.assertEqual(len(s["derived"]["1d"]), 1)
        self.assertTrue(s["derived"]["1d"][0]["timestamp"].startswith(self.day))
        self.assertEqual(result["trace"]["items"][0]["state"], "failed")

    def test_live_rejections_and_cancellation_dispatch_no_traffic(self):
        build = self.post("assistant", prompt=f"Build a 5m stock pipeline for NVDA, MSFT on {self.day}.")["build"]
        w = build["workflow"]
        with patch("backend.adapters.fetch") as fetch:
            for kw in [dict(interval="7m"), dict(symbols=["NVDA", "NVDA"]), dict(derive=["7m"]), dict(end="2020-01-01")]:
                invalid = dict(w, equity=w["equity"] | kw)
                self.assertEqual(self.client.post("/tests", json=dict(workflow=invalid, count=2, callCap=2, spendCap=0)).status_code, 400)
            t = self.post("tests", workflow=w, count=2, callCap=2, spendCap=0)
            self.post("tests/" + t["id"] + "/stop")
            runner.execute(*runner.claim(), Event())
            self.assertEqual(self.client.get("/tests/" + t["id"]).json()["status"], "stopped")
            fetch.assert_not_called()

    def test_native_page_limits_and_wrong_symbol(self):
        with self.assertRaises(market.TruncatedPage):
            market.alpaca_rows(dict(symbol="NVDA", bars=[], next_page_token="more"), dict(symbol="NVDA", date=self.day))
        invalid = self.post("assistant", prompt="Get MSFT stock bars from Alpaca at 24h")
        self.assertNotIn("lookup", invalid)
        reply = self.post("assistant", prompt="Fetch MSFT with Alpaca at 23h")
        self.assertEqual(reply["lookup"]["inputs"], dict(symbol="MSFT", date="latest", interval="23h"))
        self.assertTrue(reply["lookup"]["needsKey"])

