"""Small, transactional store for a single-service demo and a Railway Postgres deployment."""
from contextlib import contextmanager, closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import secrets
import sqlite3

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, Request, Response


def now():
    return datetime.now(timezone.utc).isoformat()


def uid():
    return secrets.token_hex(16)


def require(condition, message, status=400):
    if not condition:
        raise HTTPException(status, message)


def owner(request: Request, response: Response):
    # A browser has one private demo project. Only the token digest indexes database records.
    token = request.cookies.get("evolvio_session")
    if not token or len(token) != 64 or not token.isalnum() or not token.isascii():
        require(request.url.path == "/info", "Open this workspace again to start a session.", 401)
        token = secrets.token_hex(32)
        response.set_cookie("evolvio_session", token, httponly=True, samesite="strict", max_age=2592000,
                            secure=bool(os.getenv("RAILWAY_ENVIRONMENT") or os.getenv("RAILWAY_ENVIRONMENT_ID") or os.getenv("EVOLVIO_HTTPS")))
    return sha256(token.encode()).hexdigest()


class Store:
    def __init__(self, connection, postgres):
        self.connection = connection
        self.postgres = postgres

    def sql(self, statement, *args):
        return self.connection.execute(statement.replace("?", "%s") if self.postgres else statement, args)

    def get(self, user, kind, key, optional=False):
        row = self.sql("SELECT data FROM records WHERE tenant=? AND kind=? AND id=?", user, kind, key).fetchone()
        require(row or optional, "Record not found in this workspace.", 404)
        return json.loads(row[0]) if row else None

    def put(self, user, kind, key, data):
        self.sql("""INSERT INTO records(tenant,kind,id,data) VALUES (?,?,?,?)
                    ON CONFLICT(tenant,kind,id) DO UPDATE SET data=excluded.data""",
                 user, kind, key, json.dumps(data, allow_nan=False, separators=(",", ":")))

    def all(self, user, kind):
        return [json.loads(r[0]) for r in self.sql(
            "SELECT data FROM records WHERE tenant=? AND kind=? ORDER BY id", user, kind)]


@contextmanager
def transaction(write=False):
    url = os.getenv("DATABASE_URL")
    if url:
        import psycopg
        conn = psycopg.connect(url, connect_timeout=5)
    else:
        path = Path(os.getenv("EVOLVIO_DB", ".evolvio/studio.sqlite"))
        path.parent.mkdir(exist_ok=True, parents=True)
        conn = sqlite3.connect(path, timeout=10)
    with closing(conn):
        try:
            store = Store(conn, bool(url))
            if url and write:
                # Serialize short write transactions across overlapping Railway deployments.
                store.sql("SELECT pg_advisory_xact_lock(861706)")
            if not url:
                store.sql("BEGIN IMMEDIATE" if write else "BEGIN")
            yield store
            conn.commit()
        except Exception:
            conn.rollback()
            raise


def initialize():
    with transaction(True) as db:
        db.sql("""CREATE TABLE IF NOT EXISTS records(
            tenant TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
            PRIMARY KEY(tenant,kind,id))""")
        db.sql("""CREATE TABLE IF NOT EXISTS jobs(
            tenant TEXT NOT NULL, id TEXT PRIMARY KEY, created TEXT NOT NULL,
            lease TEXT, expires DOUBLE PRECISION NOT NULL DEFAULT 0)""")


def vault():
    key = os.getenv("EVOLVIO_VAULT_KEY")
    if key:
        try:
            return Fernet(key.encode())
        except ValueError:
            pass
    return None


def change_key(db, user, pid, value):
    cipher = vault()
    require(cipher or not value, "Set a valid EVOLVIO_VAULT_KEY on the Python service first.")
    version = uid()
    ciphertext = cipher.encrypt(json.dumps([user, pid, version, value]).encode()).decode() if value else None
    db.put(user, "keys", pid, {"version": version, "ciphertext": ciphertext})
    db.put(user, "audit", version, {"at": now(), "provider": pid, "action": "set" if value else "revoked"})


def resolve_key(db, user, pid, version):
    if version is None:
        return ""
    binding = db.get(user, "keys", pid, optional=True)
    cipher = vault()
    require(cipher and binding and binding["version"] == version and binding["ciphertext"],
            "The provider key changed or was revoked. Create a new evaluation.")
    try:
        decrypted = json.loads(cipher.decrypt(binding["ciphertext"].encode()))
    except InvalidToken:
        raise HTTPException(400, "The provider key must be replaced.")
    require(decrypted[:3] == [user, pid, version], "The key binding is invalid.")
    return decrypted[3]
