# Deploy Evolvio on Railway

Use **one application service and one PostgreSQL service** in the same Railway project and environment. Only the application needs a public domain. The [Dockerfile](../Dockerfile) builds both languages. The [launcher](../backend/serve_demo.py) starts the Next.js standalone server and the Python API. The API starts the worker and uses Node 24 to run the shared TypeScript engine.

```text
Browser over HTTPS
  └─ Evolvio service · Next.js on 0.0.0.0:$PORT
      └─ /api/demo/* → FastAPI on 127.0.0.1:8789
          ├─ Worker and TypeScript benchmark engine
          ├─ Groq and configured data providers
          └─ PostgreSQL over the Railway private network
```

The launcher moves the private API to port 8790 if Railway assigns 8789 to Next.js. The browser always uses the same domain for the UI and API.

## 1. Publish the complete Git revision

Railway builds the selected GitHub branch. Check for new, untracked source files before pushing. Run these commands from the repository root in PowerShell.

```powershell
git status --short --branch
git check-ignore .env .evolvio/studio.sqlite
git ls-files -- .env .env.example
```

The ignore check should list both paths. The tracked-file check should list only `.env.example`. Review the files below before committing. Keep any unrelated work out of the deployment.

```powershell
git add -- README.md app backend catalog contract.schema.json docs dummy package.json package-lock.json src test Dockerfile railway.toml .dockerignore
git diff --cached --stat
git diff --cached --check
git diff --cached
```

Confirm the new agent, equity pipeline and UI files are included. If the staged changes are the intended release and the current branch is `main`, publish it.

```powershell
git commit -m "Prepare Evolvio workflows and equity pipelines for Railway"
git push origin main
```

If you use pull requests, merge the reviewed branch into the branch Railway watches. Subsequent pushes can trigger [GitHub autodeploys](https://docs.railway.com/deployments/github-autodeploys).

## 2. Create the services

1. In the [Railway dashboard](https://railway.com/dashboard), choose **New Project → GitHub Repo**. Connect GitHub if prompted, select **Evolvio-Main**, and choose **Add Variables** so you can configure the app before first use. [Railway quick start](https://docs.railway.com/quick-start)
2. On the project canvas, choose **+ New → Database → PostgreSQL**. Keep it in the app's environment. Wait for the database to come up. [Railway PostgreSQL](https://docs.railway.com/databases/postgresql)
3. Open the application service settings. Use the repository root and the branch containing the reviewed release. Clear any custom build, pre-deploy or start commands. The root [Dockerfile](https://docs.railway.com/builds/dockerfiles) and [railway.toml](../railway.toml) supply the build, startup command and healthcheck. The Python service initializes its tables on startup.
4. Keep one app replica. Leave [Serverless](https://docs.railway.com/deployments/serverless) off for the continuously polling worker. An active run may be interrupted by a deployment. Let it finish or stop it before redeploying.

## 3. Set the application variables

Open **Evolvio → Variables**. Skip bulk importing development defaults from `.env.example`. Use Railway's [reference variable picker](https://docs.railway.com/variables) to connect the app to the database. The example assumes a service named `Postgres`.

| App variable | Value | What it enables |
| --- | --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | Persistent workflows, tests, encrypted credentials, plan and chat history. Reference the database's private URL. |
| `EVOLVIO_VAULT_KEY` | A new Fernet key generated once | Enables the Providers screen to store credentials. |
| `GROQ_API_KEY` | Your Groq API key | Enables the model to select tools. Local rules remain available when the model cannot respond. |
| `EVOLVIO_FINANCE_DEMO` | `1` | Enables the Yahoo and Google Finance demo adapters. Use only where permitted. |
| `EVOLVIO_GROQ_DAILY_LIMIT` | Optional, defaults to `300` | Shared model calls per Python process per day. One user request can take several calls. |
| `GROQ_MODEL` | Optional, defaults to `openai/gpt-oss-20b` | Primary model. The default fallback is `openai/gpt-oss-120b`. |

Generate a fresh [Fernet key](https://cryptography.io/en/latest/fernet/) in a private terminal with the project's Python dependencies installed. This command prints a secret. Keep it out of chat, screenshots and Git.

```powershell
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Save a backup of the key in a password manager before sealing it. Seal `EVOLVIO_VAULT_KEY` and `GROQ_API_KEY` in Railway. The same vault key must be present on every deployment using that database. Replacing or losing it makes earlier credentials unreadable. If the database already contains provider keys, use its original vault key.

Leave `PORT`, `EVOLVIO_DB`, `EVOLVIO_LOCAL_DEV`, `EVOLVIO_API_URL`, `NEXT_PUBLIC_API_URL` and `EVOLVIO_OWN_APIS` unset. Railway supplies the public port. The launcher configures the internal API address. The default SQLite fallback lives inside the disposable container. A missing or empty `DATABASE_URL` can therefore look healthy while data is temporary. The versioned [catalog](../catalog/finance.sql) is seeded on each boot. Local SQLite data and local `.env` credentials do not migrate automatically.

## 4. Deploy and generate the domain

1. Review staged changes and click **Deploy**. Confirm the build log uses the repository Dockerfile and the deployment shows both Next.js and Uvicorn starting.
2. Railway checks `/api/demo/health` with a 120-second timeout. This route passes through Next.js to Python. It checks that the services respond. It does not exercise provider credentials or prove persistence. [Railway healthchecks](https://docs.railway.com/deployments/healthchecks)
3. In the app service, choose **Settings → Networking → Public Networking → Generate Domain**. Use the automatically detected web port. Keep the database on the [private network](https://docs.railway.com/networking/private-networking). [Public networking](https://docs.railway.com/networking/public-networking)

**Before sharing the link**, remember this is a demo. Anyone who can reach the app can create a workspace, use shared Groq capacity and switch their workspace to Pro. The plan switch does not collect payment. A 30-day browser cookie controls access to each workspace. The app has no account recovery. Keep customer credentials and confidential data out of the demo. Restrict access upstream if only invited testers should use it.

## 5. Verify the hosted app

Use the same HTTPS domain and browser profile throughout. Try these paths on the generated domain.

| Path | Expected result |
| --- | --- |
| `/api/demo/health` | HTTP 200 and `{"status":"ok"}` |
| `/api/demo/agent` | `configured` is true if the key is set. Confirm it works with a real prompt below. |
| `/app/connection` | **The built-in service** is selected. |
| `/app`, `/app/guide`, `/app/workflows` | Technical, guided and workflow views load. |
| `/app/providers` | Yahoo and Google Finance appear when enabled. Saving keys is available with a valid vault key. |
| `/app/assistant` | The agent shows progress and identifies whether Groq or local rules handled the turn. |

Ask the agent to **build a five-minute Yahoo pipeline for NVDA, AAPL, MSFT and ORCL for a recent completed US trading date, roll up to 15 minutes and compare to native daily bars**. Supply an explicit date. Check that all four symbols appear. Inspect the configured cost before approving up to eight logical calls. A full regular session should have 78 five-minute bars for each ticker. Check a chart, download the CSV and choose **Save workflow**. Then open it on the canvas and try **Download** for the PDF and the pipeline schematic.

Redeploy the application service once the run is finished. Reopen the same browser and confirm the workflow and history survived. For a credential check, use a disposable test key, verify it remains configured after redeployment and remove it. Real outbound requests can still be affected by vendor terms, account permissions, quotas and the hosting network.

## If something fails

| Symptom | Check |
| --- | --- |
| Missing module or component during build | Check the deployed branch and commit, untracked source files, and root directory. |
| 502, 503 or failed healthcheck | Verify the Dockerfile was used, command overrides are empty, and Postgres is reachable. Check Python startup logs and the domain's target port. |
| Data disappears | Confirm the app references the correct PostgreSQL service and that the same cookie and domain are in use. |
| Agent uses rules | Check `GROQ_API_KEY`, deployment logs, `/api/demo/agent` and provider rate limits. |
| Key entry disabled or a stored key fails | Check that the vault key is valid and unchanged. Re-enter credentials if the old vault key was lost. |
| A finance source is missing or skipped | Check `EVOLVIO_FINANCE_DEMO=1` and redeploy. Configure Alpaca's key pair or Google's SerpApi key in **Providers**. Yahoo needs no key. |

The local provider importer, NewsAPI Developer and the external-agent connection are development-only. The current hosted demo supports 19 adapters by default and 21 with the finance flag. See [adapter and benchmark details](studio.md).

## Optional local build check

With Docker running, use an unused local port. This quick check uses disposable SQLite and requires no real secrets.

```powershell
docker build -t evolvio-demo .
docker run --rm -p 127.0.0.1:3010:3010 -e PORT=3010 -e EVOLVIO_FINANCE_DEMO=1 evolvio-demo
```

Visit [health](http://127.0.0.1:3010/api/demo/health) and [the agent](http://127.0.0.1:3010/app/assistant). Stop the process with Ctrl+C.
