"""Lets a coding agent plan tests and read results in one local workspace, over MCP on standard input and output.

It can prepare work but never start it. Calling a provider, spending money, freezing a route and keys all stay in the app,
where a person approves them.

    python -m backend.mcp --workspace WORKSPACE
"""
import argparse
import json
import logging
import os
import re
import secrets
import sys
from typing import Literal

from fastapi import HTTPException
from pydantic import Field, ValidationError

from . import adapters, graphs, planner, runner
from .assistant import GUIDE
from .spec import Evaluation, Model
from .store import transaction
from .studio import create_evaluation, make_plan, save_workflow

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
INSTRUCTIONS = ("Evolvio tests data APIs on matched inputs and finds the cheapest order to call them in. Plan with plan_test, save it with "
                "create_test, then give the user the approval link. You can't start a run: the user approves calls and spending in the app. "
                "Afterwards read it with get_result, and use its policy to write the fallback code. "
                "To lay out caches, votes, fallbacks and reviews, use build_workflow, and give the user the link.")


class Nothing(Model):
    pass


class ById(Model):
    id: str = Field(description="From list_tests or create_test.", min_length=1, max_length=64)


class Create(planner.Request):
    name: str | None = Field(default=None, max_length=80, description="Shown in the app. Optional.")


class Rewire(Model):
    id: str = Field(description="From list_workflows.", min_length=1, max_length=64)
    goal: str = Field(default="", max_length=400, description="What to improve, such as cost, fewer requests or reliability.")


class BuildWorkflow(Model):
    name: str = Field(max_length=80)
    per: Literal["run", "day", "week", "month"] = "month"
    components: list[str] = Field(min_length=3, max_length=80, description='One line each: id, a colon, the type and its setting, like "cache: cache 30%".')
    connections: list[str] = Field(min_length=2, max_length=160, description='One line each, like "cache.miss > ecb".')


class Server:
    def __init__(self, workspace, catalog, app_url):
        self.workspace, self.catalog, self.app_url = workspace, catalog, app_url
        self.tools = {
            "list_data_kinds": (Nothing, self.list_data_kinds, "The kinds of data that can be tested, and which services are ready or need a key."),
            "plan_test": (planner.Request, self.plan_test, "Plan a matched test without saving anything. Leave providers empty to use ones that are ready."),
            "create_test": (Create, self.create_test, "Save a planned test. Makes no provider calls. Returns the link where the user approves the run."),
            "list_tests": (Nothing, self.list_tests, "Every test in this workspace and where it stands."),
            "get_result": (ById, self.get_result, "One test: its goal, what each service scored, the recommended order, and the frozen policy if there is one."),
            "list_workflows": (Nothing, self.list_workflows, "Saved workflows, as components and connections."),
            "build_workflow": (BuildWorkflow, self.build_workflow, "Save a new workflow, priced but not run. Service ids come from list_data_kinds. Returns the link where the user can look at it and test it. " + GUIDE),
            "improve_workflow": (Rewire, self.improve_workflow, "Price a saved workflow and other ways to connect the same components. Changes nothing."),
        }

    def list_data_kinds(self, _):
        with transaction() as db:
            providers = adapters.providers(db, self.workspace, self.catalog)
        return dict(kinds=[dict(workload=group, name=title, gives=gives, inputs=adapters.GROUPS[group][1], services=[
            dict(id=p["id"], name=p["name"], ready=p["credential"] != "missing", usdPerCall=p["pricePerCall"]) for p in providers if p["workload"] == group])
            for group, (title, gives, _) in planner.PLAIN.items()])

    def plan_test(self, body):
        with transaction() as db:
            plan = make_plan(db, self.workspace, body, self.catalog)
        plan.pop("request")
        return plan

    def create_test(self, body):
        request = planner.Request(**body.model_dump(exclude={"name"}))
        with transaction(True) as db:
            plan = make_plan(db, self.workspace, request, self.catalog)
            draft = plan["request"]
            ev = create_evaluation(db, self.workspace, Evaluation(**draft | dict(name=body.name or draft["name"])), self.catalog)
        missing = [p["name"] for p in plan["providers"] if p["needsKey"]]
        return dict(id=ev["id"], calls=plan["calls"], usd=plan["usd"], status="Saved. Nothing has been called." + (f" Before it can run, the user has to add a key for {', '.join(missing)}." if missing else ""), approve=f"{self.app_url}/app/evaluations/{ev['id']}/setup")

    def list_tests(self, _):
        with transaction() as db:
            rows = sorted(db.all(self.workspace, "summaries"), key=lambda e: e["createdAt"], reverse=True)
        return dict(tests=[{k: e[k] for k in ("id", "name", "result", "inputs", "spend", "createdAt")} | dict(services=[p["name"] for p in e["providers"]]) for e in rows])

    def get_result(self, body):
        with transaction() as db:
            ev = db.get(self.workspace, "evaluations", body.id)
            run = db.get(self.workspace, "runs", ev["runId"]) if ev["runId"] else None
            rows = runner.evidence(db, self.workspace, run) if run and run["status"] == "done" else None
            policy = db.get(self.workspace, "policies", ev["policies"][0]["id"]) if ev["policies"] else None
        spec = ev["spec"]
        names = {p["id"]: p["name"] for p in spec["providers"]}
        result = dict(id=ev["id"], name=spec["name"], result=ev["result"], goal=spec["goal"], inputs=spec["inputs"], monthlyInputs=spec["monthlyInputs"],
                      open=f"{self.app_url}/app/evaluations/{ev['id']}", services=[dict(id=p["id"], name=p["name"], request=p["endpoint"], needsKey=p["auth"] != "none", mapping=p["mapping"]) for p in spec["providers"]])
        if not run:
            return result | dict(next=f"Ask the user to approve it at {self.app_url}/app/evaluations/{ev['id']}/setup")
        result["progress"] = {k: run["progress"][k] for k in ("callsDone", "callsTotal", "spend")}
        if rows:
            best = runner.analyze("optimize", spec, rows)
            result.update(provenance=run["benchmark"]["provenance"], scores=[dict(service=names[m["providerId"]], usable=m["usable"], p95Ms=m["p95Ms"], usdPerUsable=m["costPerUsable"]) for m in run["benchmark"]["providers"]],
                          recommendation=dict(status=best["status"], segments=[dict(segment=next(x["label"] for x in spec["segments"] if x["id"] == s["segmentId"]), route=s["route"], usable=s["measured"]["usable"], reason=s["reason"]) for s in best["segments"]]))
        if policy:
            result.update(policy=policy["document"], testedOnUnseen=policy["validation"] and {k: policy["validation"][k] for k in ("verdict", "reasons")})
        return result

    def list_workflows(self, _):
        with transaction() as db:
            return dict(workflows=[dict(id=w["id"], updatedAt=w["updatedAt"], workflow=w["workflow"]) for w in db.all(self.workspace, "workflows")])

    def build_workflow(self, body):
        with transaction() as db:
            known = graphs.services(adapters.providers(db, self.workspace, self.catalog), self.catalog)
        rough, problems = graphs.read(body.components, body.connections)
        found = graphs.assemble(dict(rough, name=body.name, per=body.per), known)
        problems += found["problems"]
        if problems:
            raise HTTPException(400, "Nothing was saved. " + " ".join(problems[:8]))
        wid, quote = "wf-" + secrets.token_hex(8), found["quote"]
        with transaction(True) as db:
            save_workflow(db, self.workspace, wid, found["workflow"])
        return dict(id=wid, calls=quote["calls"], usd=quote["totalMicros"] / 1e6, usable=quote["usable"], warnings=[i["text"] for i in quote["issues"]],
                    status="Saved. Nothing has been called. Rates are estimates until each service is benchmarked.", open=f"{self.app_url}/app/workflows?open={wid}")

    def improve_workflow(self, body):
        with transaction() as db:
            saved = db.get(self.workspace, "workflows", body.id)
        found = graphs.improve(graphs.Workflow(**saved["workflow"]), body.goal)
        return dict(now={k: found["quote"][k] for k in ("calls", "totalMicros", "usable", "issues")},
                    options=[{k: p[k] for k in ("title", "reason", "calls", "totalMicros", "usable", "changes")} for p in found["proposals"][:6]])

    def handle(self, message):
        """The reply to one message, or None when it doesn't get one."""
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            return dict(jsonrpc="2.0", id=None, error=dict(code=-32600, message="Invalid request"))
        if "id" not in message or "method" not in message:
            return None
        method, params = message["method"], message.get("params") or {}
        def answer(**body):
            return dict(jsonrpc="2.0", id=message["id"], **body)
        if method == "initialize":
            asked = params.get("protocolVersion")
            return answer(result=dict(protocolVersion=asked if asked in VERSIONS else VERSIONS[0], capabilities=dict(tools={}), serverInfo=dict(name="evolvio", version="1"), instructions=INSTRUCTIONS))
        if method == "ping":
            return answer(result={})
        if method == "tools/list":
            return answer(result=dict(tools=[dict(name=name, description=about, inputSchema=schema.model_json_schema(), annotations=dict(readOnlyHint=name not in ("create_test", "build_workflow"), destructiveHint=False, openWorldHint=False))
                                             for name, (schema, _, about) in self.tools.items()]))
        if method != "tools/call":
            return answer(error=dict(code=-32601, message="Method not found"))
        if params.get("name") not in self.tools:
            return answer(error=dict(code=-32602, message="Unknown tool"))
        schema, run, _ = self.tools[params["name"]]
        try:
            data = run(schema(**(params.get("arguments") or {})))
            return answer(result=dict(content=[dict(type="text", text=json.dumps(data, ensure_ascii=False))], structuredContent=data, isError=False))
        except HTTPException as problem:
            text = problem.detail
        except (ValidationError, TypeError) as problem:
            first = problem.errors()[0] if isinstance(problem, ValidationError) else dict(loc=("arguments",), msg="must be an object")
            text = f"Check {'.'.join(map(str, first['loc'])) or 'the arguments'}: {first['msg']}"
        except Exception as problem:
            logging.error("Tool failed (%s)", type(problem).__name__)
            text = "The workspace couldn’t complete that. Try again."
        return answer(result=dict(content=[dict(type="text", text=text)], isError=True))


def main():
    parser = argparse.ArgumentParser(description="Serve one local Evolvio workspace to a coding agent.")
    parser.add_argument("--workspace", required=True, help="Copy it from Agents in the local app.")
    workspace = parser.parse_args().workspace
    if not re.fullmatch("[0-9a-f]{64}", workspace):
        raise SystemExit("Copy the workspace from Agents in the local app.")
    # Clients start this from anywhere, and the database path is relative to the project.
    os.chdir(runner.ROOT)
    from .dev_env import load_development
    load_development(runner.ROOT)
    os.environ["EVOLVIO_LOCAL_DEV"] = "1"
    logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
    from .app import CATALOG
    from .store import initialize
    initialize()
    server = Server(workspace, CATALOG, "http://localhost:" + os.environ.get("PORT", "3000"))
    for stream in (sys.stdin, sys.stdout):
        stream.reconfigure(encoding="utf-8", newline="\n")
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            reply = server.handle(json.loads(line))
        except ValueError:
            reply = dict(jsonrpc="2.0", id=None, error=dict(code=-32700, message="Parse error"))
        if reply is not None:
            print(json.dumps(reply, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
