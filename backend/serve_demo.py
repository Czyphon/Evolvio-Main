"""Run the demo's Next.js web server and private FastAPI service together."""

from pathlib import Path
import argparse
import os
import shutil
import signal
import subprocess
import sys
import threading

ROOT = Path(__file__).resolve().parents[1]


def web_entry(dev, port, host):
    if dev:
        return ["node", "node_modules/next/dist/bin/next", "dev", "-p", str(port), "-H", host]
    container = ROOT / "server.js"
    if container.is_file():
        return ["node", str(container)]
    standalone = ROOT / ".next" / "standalone"
    server = standalone / "server.js"
    if not server.is_file():
        raise SystemExit("Build the web app first with npm run build.")
    for source, dest in ((".next/static", ".next/static"), ("public", "public")):
        shutil.copytree(ROOT / source, standalone / dest, dirs_exist_ok=True)
    return ["node", str(server)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dev", action="store_true", help="Start Next.js in development mode.")
    mode.add_argument("--local", action="store_true", help="Serve the built app on localhost with development adapters and .env.")
    args = parser.parse_args()
    local = args.dev or args.local
    if local:
        from .dev_env import load_development
        load_development(ROOT)
        os.environ["EVOLVIO_LOCAL_DEV"] = "1"
    else:
        os.environ.pop("EVOLVIO_LOCAL_DEV", None)
    port = int(os.environ.get("PORT", "3000"))
    host = "localhost" if local else "0.0.0.0"
    api_port = 8790 if port == 8789 else 8789
    web = web_entry(args.dev, port, host)
    api = [sys.executable, "-m", "uvicorn", "backend.app:app", "--host", "127.0.0.1", "--port", str(api_port)]
    web_env = {**os.environ, "HOSTNAME": host, "PORT": str(port), "EVOLVIO_API_URL": f"http://127.0.0.1:{api_port}"}
    from .dev_env import PROVIDER_VARS
    for secret in ("GROQ_API_KEY", "EVOLVIO_VAULT_KEY", "DATABASE_URL", "PGPASSWORD", "DATABASE_PUBLIC_URL", *PROVIDER_VARS):
        # Next also reads .env. An existing empty value prevents reloading secrets.
        web_env[secret] = ""
    stopped = threading.Event()

    def stop(_signal, _frame):
        stopped.set()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    children = []
    try:
        children.append(subprocess.Popen(api, cwd=ROOT))
        children.append(subprocess.Popen(web, cwd=ROOT, env=web_env))
        while not stopped.wait(0.2):
            for child in children:
                code = child.poll()
                if code is not None:
                    return code or 1
        return 0
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
        for child in children:
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    raise SystemExit(main())
