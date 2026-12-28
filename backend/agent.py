"""Bounded local tool execution. Only validated outputs can become workspace actions."""
from dataclasses import dataclass
import json
import logging
import re
import time
from typing import Callable

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .agent_prompt import system_prompt


def redact(text):
    return re.sub(r"(?i)(?:bearer\s+|(?:\w*key|token|secret|password)\s*[:=]\s*)\S+|[\w-]{25,}", "[redacted]", text)


class Arguments(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Final(Arguments):
    """For a tool that ends the turn. The model says it in its own words, and the words are checked before anyone sees them."""
    message: str = Field(default="", max_length=700, description="Concise reply with verified figures only.")


@dataclass
class Result:
    # Only data, never the local display text or UI action, goes back to Groq.
    data: dict
    text: str
    action: dict | None = None
    message: str = ""


@dataclass
class Tool:
    title: str
    description: str
    schema: type[Arguments]
    execute: Callable[..., Result]
    terminal: bool = False
    after: tuple[str, ...] = ()

    def definition(self, name):
        schema = self.schema.model_json_schema()
        # Titles duplicate field names in every request. Validation uses the original Pydantic model.
        schema.pop("title", None)
        for field in schema.get("properties", {}).values():
            field.pop("title", None)
        return dict(type="function", function=dict(name=name, description=self.description, parameters=schema))


class InvalidSelection(Exception):
    """The arguments parsed but refer to an unavailable source, workload or route. Any text goes back to the model, so it can fix them."""


# Why the model last couldn't be used, in words a person can act on. None when it last worked.
trouble = {"text": None}


def explain(problem):
    status = problem.response.status_code if isinstance(problem, httpx.HTTPStatusError) else None
    if status in (401, 403):
        return "Groq refused the key. Check GROQ_API_KEY."
    if status == 404:
        return "Groq doesn’t have the model this service asks for. Check GROQ_MODEL."
    if status == 429:
        return "Groq’s own limit for this key was reached. It usually clears within a minute."
    if isinstance(problem, httpx.TimeoutException):
        return "Groq took too long to answer."
    return f"Groq answered with an error ({status})." if status else "Groq couldn’t be reached."


def usd(amount):
    """Cents, and only as much more as a small amount needs."""
    text = f"{amount:,.2f}"
    return "$" + (text if amount >= 0.1 or abs(float(text) - amount) < 1e-9 else f"{amount:,.{4 if amount >= 0.0001 else 6}f}".rstrip("0"))

def numbers(text):
    return {float(n.replace(",", "")) for n in re.findall(r"\d[\d,]*(?:\.\d+)?", str(text).replace(",\u202f", ","))}


def honest(message, known):
    """Whether every number in a reply comes from the engine or the person. Shares may be written as percentages, and anything may be rounded."""
    facts = numbers(known)
    facts |= {f * 100 for f in facts if f <= 1} | {f / 1e6 for f in facts if f >= 1000}
    return all(n <= 3 or any(abs(n - f) < 1e-9 or any(round(f, d) == n for d in (0, 1, 2, 4)) for f in facts) for n in numbers(message))


# When each model may be asked again. Their limits are separate, so one can stand in while another rests.
resting = {}


def post(models, key, body, deadline):
    """One request to whichever model is free. Waits only when the wait is short enough to be worth it."""
    while True:
        at = time.monotonic()
        model = min(models, key=lambda m: (max(0, resting.get(m, 0) - at), models.index(m)))
        wait = resting.get(model, 0) - at
        if wait > 0:
            if wait > 5 or at + wait > deadline - 3:
                raise httpx.HTTPStatusError("resting", request=httpx.Request("POST", "https://api.groq.com"), response=httpx.Response(429))
            time.sleep(wait)
        response = httpx.post("https://api.groq.com/openai/v1/chat/completions", headers={"Authorization": "Bearer " + key},
                              timeout=max(1, min(20, deadline - time.monotonic())), json=body | {"model": model})
        if response.status_code != 429:
            return response
        try:
            pause = float(response.headers.get("retry-after") or 5)
        except ValueError:
            pause = 5
        resting[model] = time.monotonic() + min(120, pause) + 0.2


def rejected(response):
    """What Groq said is wrong with a tool call. It only ever describes our own schema."""
    try:
        problem = response.json()["error"]
        return str(problem.get("message", ""))[-500:] if problem.get("code") == "tool_use_failed" else None
    except (ValueError, LookupError, TypeError):
        return None


def run_agent(prompt, context, instructions, tools, key, model, claim, most=4, room=1200, progress=False, history=()):
    """Yields each finished step as it happens, and returns them all."""
    messages = [
        {"role": "system", "content": system_prompt(instructions, tools, most)},
        *history,
        {"role": "user", "content": json.dumps({"request": redact(prompt), "workspace": context})},
    ]
    steps, seen = [], set()
    deadline = time.monotonic() + (22 if most <= 4 else 40)
    retries = 0
    models = [m for m in dict.fromkeys(model.split(",")) if m]
    for index in range(most):
        remaining = deadline - time.monotonic()
        completed = {name for name, _, _ in steps}
        available = {name: t for name, t in tools.items()
                     if (not t.after or completed.intersection(t.after)) and (index < most - 1 or t.terminal)}
        if remaining <= 0.5 or not available or not claim():
            break
        if progress:
            yield dict(type="progress", title="Waiting for Groq", detail=f"Selecting the next tool · step {index + 1} of up to {most}")
        try:
            response = post(models, key, {"temperature": 0, "max_completion_tokens": room, "reasoning_effort": "low", "tool_choice": "required",
                                          "parallel_tool_calls": False, "tools": [t.definition(name) for name, t in available.items()], "messages": messages}, deadline)
            wrong = rejected(response) if response.status_code == 400 else None
            if wrong is not None and retries < 2:
                retries += 1
                messages.append({"role": "user", "content": "Call exactly one available tool using its JSON schema. " + wrong})
                continue
            response.raise_for_status()
            trouble["text"] = None
            calls = response.json()["choices"][0]["message"]["tool_calls"]
            if len(calls) != 1:
                break
            call = calls[0]
            name = call["function"]["name"]
            tool = available.get(name)
            if not tool:
                messages.append({"role": "user", "content": "That tool is unavailable in this step. Use a listed tool or clarify."})
                continue
            call_id = call.get("id") or f"call_{index}"
            raw = call["function"]["arguments"]
            if not isinstance(raw, str) or len(raw) > 14000 or not isinstance(call_id, str):
                break
        except (httpx.HTTPError, LookupError, AttributeError, TypeError, ValueError) as problem:
            trouble["text"] = explain(problem) if isinstance(problem, httpx.HTTPError) else "Groq’s answer couldn’t be read."
            logging.getLogger(__name__).warning("Groq step failed. %s", trouble["text"])
            break
        try:
            args = tool.schema.model_validate_json(raw).model_dump(by_alias=False)
            signature = (name, json.dumps(args, sort_keys=True))
            if signature in seen:
                messages.append({"role": "user", "content": "That call was already made. Use its result or finish with a different tool."})
                continue
            seen.add(signature)
            message = args.pop("message", "")
            if progress:
                yield dict(type="progress", title="Running a tool", detail=name.replace("_", " ").capitalize())
            result = tool.execute(**args)
            result.message = message
        except (ValidationError, InvalidSelection) as problem:
            # Only our own words go back, never the arguments, provider payloads or error details.
            messages.append({"role": "user", "content": str(problem) if isinstance(problem, InvalidSelection) and str(problem) else "Invalid tool arguments. Check available IDs and use the exact schema."})
            continue
        steps.append((name, tool.title, result))
        if result.text and not tool.terminal:
            yield dict(type="step", tool=name, title=tool.title, detail=result.text)
        if tool.terminal:
            break
        messages.extend([
            {"role": "assistant", "content": None, "tool_calls": [
                {"id": call_id, "type": "function", "function": {"name": name, "arguments": raw}}]},
            {"role": "tool", "tool_call_id": call_id, "content": json.dumps(result.data, allow_nan=False)},
        ])
    return steps
