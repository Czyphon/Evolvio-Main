"""Adding services after a benchmark, wiring routes by hand, and APIs people bring themselves."""
from datetime import date, timedelta
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from backend import adapters, runner, store
from backend.app import app

OWN = dict(name="Office rates", endpoint="https://rates.example.com/v1/{date}?base=EUR", auth="bearer", authName="", key="office-secret-token", pricePerCall=0.002,
           billsFailures=False, timeoutMs=2000, mapping={"rate": "result.usd"}, workload="fx_daily_reference_rate")


def fetch(p, values, key):
    day = values["date"]
    if p.get("own"):
        # It misses one day in five.
        return 200, json.dumps(dict(result=dict(usd=None if int(day[-2:]) % 5 == 0 else 1.0956), echo=key))
    if p["id"] == "ecb":
        return (404, "") if int(day[-2:]) % 4 == 0 else (200, "CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE\nUSD,EUR," + day + ",1.0956")
    return 200, json.dumps([dict(date=day, base="EUR", quote="USD", rate=1.0956)])


class AdditionTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, EVOLVIO_LOCAL_DEV="1", EVOLVIO_DB=str(Path(folder.name) / "test.sqlite"), DATABASE_URL="", EVOLVIO_VAULT_KEY=Fernet.generate_key().decode())
        env.start()
        self.addCleanup(env.stop)
        store.initialize()
        self.client = TestClient(app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        self.assertTrue(self.client.get("/info").json()["ownApis"])

    def post(self, path, body=None, status=200):
        response = self.client.post(path, json=body or {})
        self.assertEqual(response.status_code, status, response.text[:300])
        return response.json()

    def work(self):
        with patch("backend.adapters.fetch", side_effect=fetch), patch("backend.runner.quota", return_value=0):
            runner.execute(*runner.claim(), threading.Event())

    def measured(self, n=80, holdout=0.25):
        ids, first = ["ecb", "frankfurter"], date(2024, 1, 2)
        ev = self.post("/projects/private/evaluations", dict(
            name="Rates", useCase="", providerIds=ids, fields=adapters.fields("fx_daily_reference_rate"), acceptance="checks", monthlyInputs=1000, splitBy="entity", segmentBy=None, holdoutShare=holdout,
            goal=dict(objective="cost", minUsable=.7, maxCostPer1k=None, allowed=ids, maxCalls=2, deadlineMs=None),
            cases=[dict(id=str(i), input=dict(date=str(first + timedelta(days=i))), segment="All", truth=None, at=None) for i in range(n)]))
        run = self.post(f"/evaluations/{ev['id']}/runs", dict(spendCap=0, callCap=3000))
        self.work()
        return ev, self.client.get("/runs/" + run["id"]).json()

    def test_benchmarks_one_more_midway_on_the_same_inputs(self):
        ev, run = self.measured()
        own = self.post("/providers", OWN)
        url = f"/runs/{run['id']}/additions"
        self.assertEqual(self.client.get(url).json()["providers"], [])
        self.post(url, dict(providerId="ecb", spendCap=0, callCap=80), 400)
        self.post(url, dict(providerId="coinbase", spendCap=0, callCap=80), 400)
        one = self.post(url, dict(providerId=own["id"], spendCap=0.16, callCap=80))
        self.assertEqual((one["progress"]["callsTotal"], len(one["progress"]["providers"])), (80, 1))
        self.assertEqual(self.client.get(url).json()["running"]["id"], one["id"])
        self.work()

        more = self.client.get(url).json()
        self.assertEqual([p["id"] for p in more["providers"]], [own["id"]])
        self.assertIsNone(more["running"])
        # Three services on the very same training inputs, and none of the ones set aside.
        self.assertEqual((more["benchmark"]["inputs"], more["benchmark"]["setAside"], len(more["cases"])), (60, 20, 60))
        self.assertTrue(all(len(c["observations"]) == 3 and c["split"] == "training" for c in more["cases"]))
        self.assertEqual(len(more["benchmark"]["recovery"]), 6)
        self.assertEqual(self.client.get("/runs/" + run["id"]).json(), run)
        self.assertEqual([e["name"] for e in self.client.get("/projects/private/evaluations").json()["evaluations"]], ["Rates"])
        self.assertNotIn("office-secret-token", json.dumps(more))
        self.post(url, dict(providerId=own["id"], spendCap=1, callCap=80), 400)

    def test_a_cap_still_stops_an_addition(self):
        _, run = self.measured()
        own = self.post("/providers", OWN)
        one = self.post(f"/runs/{run['id']}/additions", dict(providerId=own["id"], spendCap=0.01, callCap=80))
        self.work()
        stopped = self.client.get("/runs/" + one["id"]).json()
        self.assertEqual((stopped["status"], stopped["stopReason"]), ("stopped", "spend_cap"))
        self.assertLessEqual(stopped["progress"]["spend"], 0.01)
        # An unfinished one counts for nothing, and can be tried again.
        self.assertEqual(self.client.get(f"/runs/{run['id']}/additions").json()["providers"], [])
        self.post(f"/runs/{run['id']}/additions", dict(providerId=own["id"], spendCap=1, callCap=80))

    def test_branching_keeps_unseen_inputs_unseen(self):
        ev, run = self.measured()
        own = self.post("/providers", OWN)
        self.post(f"/runs/{run['id']}/branch", dict(providerIds=["ecb", own["id"]]), 400)
        self.post(f"/runs/{run['id']}/additions", dict(providerId=own["id"], spendCap=1, callCap=80))
        self.work()
        with patch("backend.adapters.fetch") as called:
            made = self.post(f"/runs/{run['id']}/branch", dict(providerIds=["ecb", own["id"]]))
            called.assert_not_called()
        self.assertEqual((made["spec"]["name"], made["spec"]["holdout"]), ("Rates with Office rates", 20))
        copy = self.client.get("/runs/" + made["runId"]).json()
        self.assertEqual((copy["status"], copy["progress"]["callsDone"]), ("done", 160))
        self.assertEqual(self.client.get(f"/runs/{made['runId']}/cases").json()["withheld"], 20)

        # A route wired by hand is measured, frozen and tested like any other.
        sid = made["spec"]["segments"][0]["id"]
        body = dict(goal=made["spec"]["goal"], save=True, routes={sid: dict(first=own["id"], then="ecb")})
        frozen = self.post(f"/runs/{made['runId']}/optimize", body)
        self.assertEqual(frozen["segments"][0]["route"], body["routes"][sid])
        tested = self.post(f"/policies/{frozen['policy']['id']}/validate")
        self.assertEqual(tested["validation"]["measured"]["usable"]["of"], 20)
        # The holdout has been looked at now, so a branch can't pretend it is fresh.
        again = self.post(f"/runs/{made['runId']}/branch", dict(providerIds=["ecb", own["id"]]))
        self.assertEqual((again["spec"]["holdout"], again["spec"]["training"]), (0, 80))

    def test_a_route_by_hand_must_fit_the_goal(self):
        _, run = self.measured()
        ev = self.client.get("/evaluations/" + run["evaluationId"]).json()
        sid, goal, url = ev["spec"]["segments"][0]["id"], ev["spec"]["goal"], f"/runs/{run['id']}/optimize"
        weak = dict(goal=goal | dict(minUsable=.99), save=False, routes={sid: dict(first="ecb", then=None)})
        self.assertEqual(self.post(url, weak)["status"], "no_route")
        self.post(url, weak | dict(save=True), 400)
        self.assertEqual(self.client.get("/evaluations/" + ev["id"]).json()["policies"], [])
        for routes in [{}, {"nope": dict(first="ecb", then=None)}, {sid: dict(first="kraken", then=None)}, {sid: dict(first="ecb", then="ecb")}]:
            if routes:
                self.post(url, dict(goal=goal, save=False, routes=routes), 400)
        self.post(url, dict(goal=goal | dict(maxCalls=1), save=False, routes={sid: dict(first="ecb", then="frankfurter")}), 400)

    def test_benchmarks_one_by_itself_then_matches_the_next(self):
        run = self.post("/benchmarks", dict(providerId="ecb", spendCap=0, callCap=100))
        self.assertIsNone(self.client.get(f"/runs/{run['id']}/additions").json()["benchmark"])
        self.work()
        self.post(f"/runs/{run['id']}/additions", dict(providerId="frankfurter", spendCap=0, callCap=100))
        self.work()
        more = self.client.get(f"/runs/{run['id']}/additions").json()
        self.assertEqual((more["benchmark"]["inputs"], len(more["benchmark"]["providers"])), (40, 2))
        self.assertEqual(self.client.get("/projects/private/evaluations").json()["evaluations"], [])

    def test_simulated_results_are_never_mixed_with_real_ones(self):
        made = self.post("/example")
        rid = self.client.get("/evaluations/" + made["id"]).json()["runId"]
        self.assertIn("simulated", self.post(f"/runs/{rid}/additions", dict(providerId="yahoo-finance", spendCap=0, callCap=200), 400)["error"]["message"])

    def test_own_apis_only_reach_public_https_addresses(self):
        for endpoint in ["http://rates.example.com/{date}", "https://user:pass@rates.example.com/{date}", "https://rates.example.com:8443/{date}", "https://{date}.example.com/x",
                         "https://rates.example.com/fixed", "https://rates.example.com/{date}/{secret}", "https://rates.example.com/{date.__class__}", "file:///etc/{date}", "https:///{date}", "https://rates.example.com/{date}#x"]:
            self.post("/providers", OWN | dict(endpoint=endpoint), 400)
        for change in [dict(auth="header", authName="Host"), dict(auth="header", authName="X Bad"), dict(mapping={"nope": "a"}), dict(mapping={}), dict(workload="nope"), dict(mapping={"rate": "a;b"})]:
            self.post("/providers", OWN | change, 400)
        p = OWN | dict(id="own", own=True)
        for address in ["127.0.0.1", "10.0.0.8", "169.254.169.254", "::1", "192.168.1.1"]:
            with patch("backend.adapters.socket.getaddrinfo", return_value=[(0, 0, 0, "", (address, 443))]), patch("backend.adapters.httpx.Client") as client:
                seen = adapters.observe(p, dict(input=dict(date="2024-01-02"), truth=None), dict(fields=adapters.fields(OWN["workload"]), acceptance="checks"), "")
                self.assertEqual(seen["outcome"], "unavailable")
                client.assert_not_called()

    def test_own_apis_are_off_where_strangers_can_reach_them(self):
        own = self.post("/providers", OWN)
        with patch.dict(os.environ, EVOLVIO_LOCAL_DEV="", EVOLVIO_OWN_APIS=""):
            self.assertFalse(self.client.get("/info").json()["ownApis"])
            self.post("/providers", OWN | dict(name="Another"), 400)
            self.post("/providers/test-call", dict(provider=OWN, input=dict(date="2024-01-02"), fields=[]), 400)
            self.assertNotIn(own["id"], self.client.get("/providers").text)

    def test_a_test_call_never_shows_the_key(self):
        with patch("backend.adapters.fetch", side_effect=fetch):
            said = self.post("/providers/test-call", dict(provider=OWN, input=dict(date="2024-01-02"), fields=[]))
        self.assertEqual((said["values"], said["result"]), ({"rate": 1.0956}, "answered"))
        self.assertIn("result.usd", said["paths"])
        self.assertIn("[key]", said["body"])
        self.assertNotIn("office-secret-token", json.dumps(said))
        own = self.post("/providers", OWN)
        self.assertEqual((own["credential"], own["own"]), ("set", True))
        self.assertNotIn("office-secret-token", self.client.get("/studio").text)
        self.post("/providers", OWN, 400)
        self.post(f"/providers/{own['id']}/remove")
        self.assertNotIn(own["id"], self.client.get("/providers").text)
        self.post("/providers/ecb/remove", status=404)


if __name__ == "__main__":
    unittest.main()
