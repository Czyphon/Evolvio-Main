"""Local development configuration. Railway receives variables from its environment."""
import argparse
import os
from pathlib import Path
import re

from cryptography.fernet import Fernet
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
SERVICE_VARS = ("PORT", "EVOLVIO_DB", "DATABASE_URL", "EVOLVIO_VAULT_KEY",
                "GROQ_API_KEY", "GROQ_MODEL", "EVOLVIO_GROQ_DAILY_LIMIT")
PROVIDER_VARS = {
    "NEWSAPI_KEY": "newsapi", "GNEWS_API_KEY": "gnews", "THE_NEWS_API_KEY": "the-news-api",
    "SERPAPI_API_KEY": "google-finance",
    "OPENALEX_API_KEY": "openalex", "OPENWEATHER_API_KEY": "openweather",
    "WEATHERAPI_KEY": "weatherapi", "ALPHA_VANTAGE_API_KEY": "alpha-vantage",
    "TWELVE_DATA_API_KEY": "twelve-data", "ALPACA_CREDENTIAL": "alpaca",
}


def load_development(root=ROOT):
    path = root / ".env"
    if not path.exists():
        template = (root / ".env.example").read_text(encoding="utf-8")
        key = Fernet.generate_key().decode()
        try:
            with open(path, "x", encoding="utf-8", opener=lambda p, flags: os.open(p, flags, 0o600)) as out:
                out.write(template.replace("EVOLVIO_VAULT_KEY=\n", f"EVOLVIO_VAULT_KEY={key}\n"))
        except FileExistsError:
            pass
    values = dotenv_values(path, interpolate=False, encoding="utf-8-sig")
    for name in SERVICE_VARS:
        if values.get(name):
            os.environ.setdefault(name, values[name])
    return values


def import_keys(workspace, values):
    # The command runs locally. The web API cannot retrieve any .env provider key.
    from .store import change_key, initialize, transaction, vault
    if not re.fullmatch("[0-9a-f]{64}", workspace):
        raise SystemExit("Copy the import command from the local Providers page.")
    if not vault():
        raise SystemExit("Configure EVOLVIO_VAULT_KEY before importing keys.")
    keys = {}
    for name, pid in PROVIDER_VARS.items():
        value = os.getenv(name, values.get(name))
        if not value:
            continue
        if not re.fullmatch(r"[\x21-\x7e]{4,500}", value) or (pid == "alpaca" and not re.fullmatch(r"[^:]+:[^:]+", value)):
            raise SystemExit(f"Check the format of {name}.")
        keys[pid] = value
    initialize()
    with transaction(True) as db:
        for pid, value in keys.items():
            change_key(db, workspace, pid, value)
    return list(keys)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--import-keys", metavar="WORKSPACE")
    args = parser.parse_args()
    values = load_development()
    if args.import_keys:
        imported = import_keys(args.import_keys, values)
        print(f"Imported {len(imported)} provider credentials. Refresh Providers.")
    else:
        print("Local .env is ready.")
