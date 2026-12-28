# Deploy the Evolvio demo on Railway

Connect this repository to a **Railway service** with the repository root as the source. Railway uses the root [Dockerfile](../Dockerfile) and [railway.toml](../railway.toml). Deploy the service and generate its public domain in **Networking**. The service listens on Railway's assigned port and is ready when [the configured healthcheck](../railway.toml) passes. [Railway Dockerfile deployments](https://docs.railway.com/builds/dockerfiles) · [Railway healthchecks](https://docs.railway.com/deployments/healthchecks)

Open `/app` for the technical view and `/app/guide` for the Guided one. The Docker image runs the standalone Next.js server and private FastAPI process with a background worker. Next forwards allowlisted same-origin paths under `/api/demo`. FastAPI calls the shared TypeScript optimizer through Node 24 for offline analysis. Keep one service replica for this demo. [Studio overview](studio.md)

## Railway variables

The demo starts with no user-supplied variables. To let a model plan, add `GROQ_API_KEY` to the service variables. `GROQ_MODEL` defaults to `openai/gpt-oss-20b`. `EVOLVIO_GROQ_DAILY_LIMIT` defaults to 300 model calls per day per running Python process. An agent question can involve multiple model calls. Workspace request quotas are separate. Without it, or once the limit is reached, the agent works from local rules and says so. Keep prompts free of anything sensitive. Connecting an outside agent only works in local development. [Railway service variables](https://docs.railway.com/variables) · [Groq model documentation](https://console.groq.com/docs/model/openai/gpt-oss-20b)

- For persistence add [Railway PostgreSQL](https://docs.railway.com/databases/postgresql) and reference its private `DATABASE_URL` from the app service. Tables initialize on startup. The default SQLite database in `.evolvio/studio.sqlite` is ephemeral inside the container. The catalog comes from the versioned SQL seed on every boot.
- For user keys, create a [Fernet key](https://cryptography.io/en/latest/fernet/) in a trusted environment using `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`. Store it as a sealed `EVOLVIO_VAULT_KEY` service variable. Keep it separate from the database. Losing or replacing this key requires re-entering provider credentials. With no vault key the API refuses key writes. Never use a public Next variable.
- The local `.env` stays outside the image. The default image has 19 live adapters. To enable the two additional finance adapters for an authorized private demo, set `EVOLVIO_FINANCE_DEMO=1`. Yahoo uses yfinance without a key. For Google Finance, configure a SerpApi account key under **Providers** after enabling the vault. The local key importer and NewsAPI Developer adapter are available only with `npm run dev`. See [adapter limits](studio.md).
- People can't add their own API endpoints on a hosted demo. `EVOLVIO_OWN_APIS=1` turns that on, and lets anyone who can open the site make this service send `GET` requests to public addresses they choose. Only set it for a private deployment.
- Use the Railway HTTPS domain. The private project depends on an HttpOnly cookie that expires after 30 days. Railway environment detection enables the Secure attribute. Set `EVOLVIO_HTTPS=1` for other HTTPS hosts. Use **Connection → Delete workspace data** before losing access to the cookie. Avoid real customer keys or sensitive inputs in a shared demo. Account identity, automatic expiry of stored data and managed Azure Key Vault are pilot work.
- Quotas and charges depend on provider terms. Configure per-call prices, failed-call billing and capacity under **Providers** before launching any paid workload. The runner enforces the declared model. It has no access to account invoices or external usage.

The [demo plan switch](../README.md#try-free-and-pro) is enabled automatically. No billing credentials are needed. Anyone can switch their own workspace to Pro. Plan selection and quota counters use the workspace database and need persistent storage to survive redeploys.

## Verify locally

The same image can be started by a local Docker engine.

~~~sh
docker build -t evolvio-demo .
docker run --rm -p 3000:3000 -e PORT=3000 evolvio-demo
~~~

For a local production build with Node 24 and Python 3.10 or later, run these from the repository root.

~~~sh
python -m pip install -r backend/requirements.txt
npm ci
npm run build
npm start
~~~

Open [the health endpoint](http://localhost:3000/api/demo/health) and [the planner](http://localhost:3000/app/workflows). **Stock prices at three intervals** should show 60 calls and $0.12, and 40 calls and $0.09 after choosing the first suggestion. These are illustrative rates.
