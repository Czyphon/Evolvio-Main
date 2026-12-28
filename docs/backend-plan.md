# Evolvio backend plan

## Implemented scope

See the [MVP implementation and acceptance guide](studio.md) for the current product and [Railway guide](railway.md) for deployment. FastAPI now runs matched benchmarks with a durable queue, SQLite or PostgreSQL, browser-scoped encrypted provider credentials, a Groq assistant and shared route analysis. The 61 catalog entries include 22 live adapters in development and 19 by default on Railway. The original design below describes the initial finance subset and the direction for a hosted pilot. Managed Azure storage, user accounts, multi-worker orchestration and richer assistant threads remain future work.

## Initial finance catalog and first test

The local SQLite catalog lives at `.evolvio/catalog.sqlite`. The tracked seed in [catalog/finance.sql](../catalog/finance.sql) records endpoint metadata, access, documentation and usage links. Re-running the seed refreshes rows by stable ID.

~~~sh
npm run catalog -- seed
npm run catalog -- list
npm run catalog -- show ecb
npm run catalog -- show frankfurter
~~~

| Catalog entries | Workload | Access |
| --- | --- | --- |
| European Central Bank and Frankfurter | Daily FX reference rates | Public. The Frankfurter endpoint is scoped to the ECB series. [ECB API](https://data.ecb.europa.eu/help/api/data) · [Frankfurter ECB feed](https://frankfurter.dev/providers/ecb/) |
| Alpaca, Twelve Data and Alpha Vantage | Daily US equity bars | Free accounts with provider credentials, quotas and account-specific usage rights. [Alpaca Basic](https://docs.alpaca.markets/us/docs/about-market-data-api) · [Twelve Data Basic](https://twelvedata.com/pricing) · [Alpha Vantage limits](https://www.alphavantage.co/support/) |
| Yahoo Finance | Daily equity bars | Unofficial development adapter using [yfinance](https://ranaroussi.github.io/yfinance/). Review [Yahoo terms](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) and obtain required permissions. |
| Google Finance | Daily chart price | Development adapter using the [SerpApi Python client](https://serpapi.com/google-finance-api). Matches one USD chart point by session from the last month. |
| SEC EDGAR | Company financial-statement facts | Public endpoint with an identifying User-Agent and fair-access limits. [EDGAR API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) · [SEC developer resources](https://www.sec.gov/about/developer-resources) |

Use the `sample_url` values for a single-day smoke check or run these commands in PowerShell.

~~~powershell
(Invoke-WebRequest -Uri 'https://api.frankfurter.dev/v2/providers/ecb/rates?base=EUR&quotes=USD&date=2024-01-02' -TimeoutSec 30).Content
(Invoke-WebRequest -Uri 'https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?startPeriod=2024-01-02&endPeriod=2024-01-02&format=csvdata' -TimeoutSec 30).Content
~~~

Frankfurter's `rate` and the ECB's `OBS_VALUE` both returned 1.0956 USD per EUR for January 2, 2024. This pairing measures delivery and parity with a shared source. The first runner smoke test should use a small set of ECB publication dates, followed by a larger sample with a frozen date holdout before recommending a route. [ECB reference rate series](https://data.ecb.europa.eu/data/datasets/EXR/EXR.D.USD.EUR.SP00.A)

Start the keyed equity comparison with Alpaca and Twelve Data, subject to feed and usage eligibility, and add Alpha Vantage as a third candidate when the request plan fits its quota. Compare completed historical sessions, beginning with raw USD daily close on the same listing and date. Check feed compatibility before launch and pin the exchange, session boundary, currency, adjustment and feed in the spec. Count a mismatched response after launch as a failed check. Alpha Vantage returns recent bars together on the free compact endpoint, so use a symbol and date window as the unit of work, with per-date quality observations. Split the first equity holdout by symbol to keep each requested window on one side of the split. Count actual HTTP requests for latency, spend and quotas. Use a licensed reference dataset for verified equity accuracy. [Alpaca feed FAQ](https://docs.alpaca.markets/us/docs/market-data-faq) · [Alpha Vantage daily endpoint](https://www.alphavantage.co/documentation/#daily)

## Services and storage

Use Next.js and Zod for the workspace and FastAPI, Pydantic and HTTPX for the API and later Python worker. Use [API.md](../API.md) and [the TypeScript contract](../src/backend/contract.ts) as the compatibility baseline. Port the benchmark, replay and validation behavior from [dummy/engine](../dummy/engine) with parity fixtures. Introduce authenticated storage, durable jobs and approved finance adapters as the runner moves beyond sample benchmarks.

~~~mermaid
flowchart LR
  Studio["Graph-based studio"] --> API["FastAPI"]
  Chat["Benchmark assistant"] --> Agent["Assistant orchestrator"]
  Agent --> Groq["GroqCloud"]
  Agent --> API
  API --> DB[("PostgreSQL")]
  API --> Vault["Secret store for the pilot"]
  Worker["Benchmark worker"] --> DB
  Worker --> Vault
  Worker --> Providers["Approved finance APIs"]
~~~

| Storage | Records |
| --- | --- |
| Global catalog | Stable API IDs, versioned endpoint and adapter metadata, capability groups, published limits and source links. Import the tracked seed into the first hosted PostgreSQL migration. |
| Project configuration | Tenant memberships, provider connections, credential references and usage grants. Record which plans allow tests, retention, display, export or disclosure to the LLM. |
| Frozen evaluations | Spec versions, provider and mapping revisions, workload, normalized input IDs, assertions, authorized fields and deterministic training/holdout membership. |
| Execution and evidence | Runs, leases, attempt and quota ledgers, normalized observations, metric snapshots, frozen policies, validation and audit events. Keep private assistant thread references and proposed actions scoped to the project. |

Use PostgreSQL for hosted persistence and a PostgreSQL job table with row locking, leases and idempotency keys. Enqueue a run and its frozen authorization in one transaction. The worker reserves the worst-case charge in integer microdollars and reserves quota before each dispatch, including retries and pagination. Track provider quota per connection and applicable shared limits across workers. Offer an explicit call cap and allow a zero-dollar spend cap for free workloads. If dispatch may have happened before a worker crashed, retain the reservation and record an uncertain attempt for reconciliation. Cancellation closes new reservations and settles calls already in flight. [PostgreSQL locking clauses](https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE)

The initial adapters expose versioned input and output schemas, method and allowlisted host/path, auth placement, credit weights and normalized error outcomes. FX starts with `base`, `quote` and `date`, with the rate, observation date and source in the result. The ECB adapter parses SDMX CSV and Frankfurter parses JSON. Both validate currency direction and date. Detect provider error envelopes inside successful HTTP statuses, set time and response-size limits, and retry a rate limit once when its delay, remaining quota and run deadline allow it.

Benchmark matched inputs and interleave provider calls. Report sample sizes, coverage, verified accuracy, latency p50/p95, failures and cost per accepted result. In a checks-only run, label the acceptance basis and leave accuracy unverified. Compare each provider and each allowed ordered fallback with case-level cost and timing. A fallback triggers on an observable failed check. Training data selects the route and independent frozen holdout data validates it against both the best single provider and the best uniform fallback. Allow one primary holdout validation per evaluation version, with immutable results on repeated reads. Once exposed, those cases can support exploration, and a fresh holdout is required for a new unseen test.

## Technical benchmarking UI and Groq assistant

Both views open the same project, evaluation, run and evidence. Add a workload selector to replace the company-only field defaults when a finance workload is chosen.

| View | Workflow |
| --- | --- |
| **Benchmark Studio** | Keep the existing setup, benchmark, route and evidence screens. Select an API pair and workload, review inputs and cap, run it, then inspect matched provider charts, the fallback graph, the cost–quality frontier and held-out results. Selecting a node opens the provider's measurements and case evidence. |
| **Benchmark Assistant** | Add a conversation view for requests such as “Compare ECB and Frankfurter on daily EUR/USD and show me the faster one.” The assistant drafts providers, dates, metric definitions and limits. A review card shows the allowed workload, provider data use, request count and spend. After confirmation, the chat follows the run and links its conclusions to the run, charts and evidence. |

Use GroqCloud for inference with `openai/gpt-oss-20b` as the initial configurable model. The server owns a bounded local tool loop. Tools can search eligible catalog entries, draft a spec, inspect run status and read allowlisted evidence. They can also request a deterministic route comparison from stored training data. Zod validates arguments and the service rechecks tenant permissions and run state on every call. Starting outbound work, freezing a policy or exposing the holdout uses an explicit UI action and the same backend mutation as the Studio. Bind confirmations to the actor, exact draft or policy version, action and approved limits, and expire them after use. [Groq local tool calling](https://console.groq.com/docs/tool-use/local-tool-calling) · [GPT OSS 20B on Groq](https://console.groq.com/docs/model/openai/gpt-oss-20b)

Render reported numbers from typed metric records shared by both views. Groq explains the trade-offs using those records and evidence links, including low coverage and infeasible constraints. Pass only permitted aggregates and necessary user text, with secret and sensitive-data redaction. Apply a tool-round limit, per-project usage limits, token and time budgets and audited tool calls. The Studio remains usable during a Groq failure. [Groq data handling](https://console.groq.com/docs/your-data)

### After the benchmark

Open the benchmarked route in a [graph-based workflow planner](workflow-planner.md). Users connect API capabilities, checks, transforms and outputs, then compare the cost, quota and coverage of each wiring. The same Groq assistant proposes reviewable graph edits such as reusing a 5-minute source to produce coarser intervals.

### API additions

- Add `GET /catalog?workload=…` for discovery. Project provider connections are enabled through a separate authenticated action against a catalog ID and grant.
- Add project-scoped provider connection and write-only credential endpoints. Return credential status using the existing `set`, `missing` and `not_needed` values.
- Extend run creation to carry the approved provider-call cap alongside spend, and make launch idempotent. Keep the run polling, optimization and validation shapes from [API.md](../API.md).
- Add project-scoped assistant threads and a streamed turn endpoint. Stream assistant text and progress references. Read benchmark progress and metrics through the same run service used by the graph view.
- Update the existing HTTP adapter for same-origin authenticated requests and deployment-configured API origin. Extend [the Zod contract](../src/backend/contract.ts) first, then use [the existing generator](../scripts/generate.ts) to publish the revised JSON Schema.

## Credentials and data access

Set the Groq service key in Railway Variables for the demo. Introduce Azure Key Vault for provider credentials in the authenticated pilot. PostgreSQL holds a scoped credential reference, status, version and audit metadata. The browser submits a key once over same-origin HTTPS and clears the input after the write. The worker resolves only the authorized secret version at dispatch and inserts the credential for that connection's endpoint. [Railway variables](https://docs.railway.com/variables) · [Key Vault secrets and access control](https://learn.microsoft.com/en-us/azure/key-vault/secrets/about-secrets)

Scope each credential to its tenant, project and provider connection. Support replacing it with a new version, revoking it and auditing access. Runs record which binding was used. Revocation blocks new dispatch immediately. Restrict keys to permitted endpoint hosts, scrub header and query values before logging or tracing, and keep secret-bearing requests out of diagnostics, assistant context and exports. [OWASP secrets management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)

Require sign-in and project roles on every resource, with owner checks in database queries and tenant isolation tests. During the pilot the worker can reach only registered HTTPS destinations. Enforce bounded input substitutions, resolved public destinations and redirects disabled at the transport. Store normalized evidence permitted by the provider grant, with raw bodies off by default. Enforce project retention and deletion on evidence, uploads and transcripts. Apply the same export and disclosure permissions to both views. [OWASP egress guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)

## Build order and acceptance

| Milestone | Completion check |
| --- | --- |
| **0. Seed catalog** | Local database loads all original finance records and the expanded catalog from source. Re-seeding preserves stable IDs. FX, Hacker News and dictionary pairs have no-key samples. |
| **Demo on Railway** | The workspace serves the sample benchmark flow and the themed planner. Python serves the seeded catalog and prices editable workflow graphs. The Railway healthcheck reaches the private Python service through the web origin. |
| **1. Connect the API and worker** | Authenticated workspace reads the catalog. Project, spec, run and attempt evidence survive a restart. Fixtures and an approved no-key ECB/Frankfurter run cover both payload formats, failed responses, retry, cancellation, concurrent caps and worker recovery. |
| **2. Add keyed equity providers** | Credentials are write-only, rotate correctly and stay out of logs and evidence. Two permitted equity accounts return comparable historical data on a bounded workload. |
| **3. Deliver the graph workflow** | Both sample and live contract tests pass. Frozen policies, graphs and JSON/CSV exports reproduce the matched results. Holdout reports include denominators and both baselines. |
| **4. Deliver the Groq workflow** | From a plain-language prompt, a user can review, authorize and monitor the same benchmark. A scripted assistant test checks chart and chat agreement, expired approval, project isolation and model outage behavior. |
| **5. Plan the downstream workflow** | A user can open a benchmark-backed draft, rewire compatible ports, compare cost scenarios and review a Groq edit. The shared equity rollup and the ECB delivery fallback are the first recipes. |
| **6. Run a finance pilot** | Confirm usage rights, quota accounting, replayable evidence, verified accuracy where available and a decision the user can reproduce from a frozen holdout. Use repeat demand to prioritize scheduled rebenchmarks and conformance reports. |

For fixture acceptance, reuse the repository's existing contract and engine tests. Add targeted integration coverage for the new persistence, finance schema and quota boundaries. Use small approved live runs for end-to-end validation. Increase cases, date blocks and quota headroom before treating tail latency or cost estimates as decision-grade.

