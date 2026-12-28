from contextlib import closing
from datetime import date
import os
from pathlib import Path
import sqlite3
from threading import Lock

from fastapi import FastAPI, Request, HTTPException, Depends
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse

from .studio import studio, lifespan
from .store import owner
from .agent import trouble
from .tiers import reserve_turn
from .assistant import Question, respond, stream

ROOT = Path(__file__).resolve().parents[1]


def load_catalog():
    with closing(sqlite3.connect(":memory:")) as connection:
        connection.row_factory = sqlite3.Row
        connection.executescript((ROOT / "catalog" / "finance.sql").read_text(encoding="utf-8"))
        return {row["id"]: dict(row) for row in connection.execute("SELECT * FROM api_catalog ORDER BY name")}


CATALOG = load_catalog()
GROQ_KEY = os.environ.get("GROQ_API_KEY")
# The second one stands in when the first is busy. Groq counts their limits separately.
GROQ_MODEL = ",".join(dict.fromkeys([os.environ.get("GROQ_MODEL") or "openai/gpt-oss-20b", os.environ.get("GROQ_FALLBACK_MODEL", "openai/gpt-oss-120b")])).strip(",")
GROQ_LIMIT = max(0, min(5000, int(os.environ.get("EVOLVIO_GROQ_DAILY_LIMIT") or "300")))
groq_lock = Lock()
groq_date = date.today()
groq_calls = 0

app = FastAPI(title="Evolvio", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.include_router(studio(CATALOG))


@app.exception_handler(HTTPException)
async def refused(_: Request, error: HTTPException):
    return JSONResponse(status_code=error.status_code, content={"error": {"message": error.detail}})


@app.exception_handler(RequestValidationError)
async def invalid_input(_: Request, _error: RequestValidationError):
    return JSONResponse(status_code=422, content={"error": {"message": "Check the input values and required fields."}})


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/catalog")
def catalog():
    return {"providers": list(CATALOG.values())}


def claim_groq_call():
    global groq_date, groq_calls
    with groq_lock:
        today = date.today()
        if groq_date != today:
            groq_date, groq_calls = today, 0
        if not GROQ_KEY or groq_calls >= GROQ_LIMIT:
            return False
        groq_calls += 1
        return True


def why_not():
    """Why the last answer came from the rules, when it did."""
    if not GROQ_KEY:
        return "No Groq key is set, so built-in rules answered. Add GROQ_API_KEY to use the model."
    if groq_calls >= GROQ_LIMIT and groq_date == date.today():
        return f"Today’s limit of {GROQ_LIMIT} model requests is used up, so built-in rules answered. Raise EVOLVIO_GROQ_DAILY_LIMIT, or wait until tomorrow."
    return trouble["text"] and trouble["text"] + " Built-in rules answered instead."


@app.get("/agent")
def agent_status():
    used = groq_calls if groq_date == date.today() else 0
    model, *others = GROQ_MODEL.split(",")
    return dict(configured=bool(GROQ_KEY), model=model, standIn=others[0] if others else None, used=used, limit=GROQ_LIMIT, trouble=why_not())


@app.post("/assistant")
def assistant(question: Question, user=Depends(owner)):
    reserve_turn(user, question)
    return respond(question, user, CATALOG, GROQ_KEY, GROQ_MODEL, claim_groq_call, why_not)


@app.post("/assistant/stream")
def assistant_stream(question: Question, user=Depends(owner)):
    reserve_turn(user, question)
    return StreamingResponse(stream(question, user, CATALOG, GROQ_KEY, GROQ_MODEL, claim_groq_call, why_not), media_type="application/x-ndjson")
