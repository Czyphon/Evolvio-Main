# Benchmark Studio MVP

The built-in workspace serves one private demo project per browser. It uses the [Railway configuration](railway.md) or local SQLite and Python. The [product plan](backend-plan.md) and [workflow design](workflow-planner.md) also contain future work.

## What can be tested

The [catalog](../catalog/finance.sql) contains 61 public or free-tier entries. In local development, 22 have live integrations and 39 support discovery. The hosted image enables 19 by default. NewsAPI Developer is local only. Yahoo and Google Finance are available locally or with the [hosted demo flag](railway.md).

| Comparison | APIs | Input columns | Output and comparison limits |
| --- | --- | --- | --- |
| Daily FX | [ECB](https://data.ecb.europa.eu/help/api/data), [Frankfurter](https://frankfurter.dev/providers/ecb/) | date | USD per EUR on an ECB publication date. A shared source lets you test delivery and parity. |
| Crypto | [Coinbase](https://docs.cdp.coinbase.com/coinbase-app/track-apis/prices), [Kraken](https://docs.kraken.com/api/docs/rest-api/get-ticker-information/), [Bitstamp](https://www.bitstamp.net/api/) | asset | USD quote. Spot and last-trade prices differ. Allow for timing and venue. |
| Daily bars | [Alpaca](https://docs.alpaca.markets/us/reference/stockbarsingle-1), [Twelve Data](https://twelvedata.com/docs), [Alpha Vantage](https://www.alphavantage.co/documentation/), [Yahoo Finance](https://pypi.org/project/yfinance/), [Google Finance via SerpApi](https://serpapi.com/google-finance-api) | symbol, date | Compare close on recent completed US sessions with compatible feeds. Full bars are optional. All except Yahoo require a key. |
| Current weather | [Open-Meteo](https://open-meteo.com/en/docs), [WeatherAPI](https://www.weatherapi.com/pricing.aspx), [OpenWeather](https://openweathermap.org/price) | lat, lon | Celsius. Confirm plan eligibility and align observations or models. The latter two require keys. |
| Research | [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/), [OpenAlex](https://docs.openalex.org/how-to-use-the-api/rate-limits-and-authentication) | doi | Title for a Crossref DOI. The OpenAlex adapter uses an account key. Formatting may differ. |
| Hacker News | [Hacker News](https://github.com/HackerNews/API), [Algolia](https://hn.algolia.com/api) | story | Public story ID such as 8863. Compare title, submitter and score. The search index may lag. |
| Headlines | [NewsAPI](https://newsapi.org/pricing), [GNews](https://gnews.io/pricing), [The News API](https://www.thenewsapi.com/pricing) | topic | Free keys. The first English headline, publisher or domain, and UTC publication date. Ranking and publication delays vary. Use delivery checks when stories differ. NewsAPI Developer is for development and GNews Free is for non-commercial use. |
| English definitions | [DictionaryAPI.dev](https://dictionaryapi.dev/), [FreeDictionaryAPI.com](https://freedictionaryapi.com/) | word | Public first sense and part of speech. Sense order and wording may vary. Preserve Wiktionary attribution and license information when sharing. |

A free tier may have credit limits or restrictions on display, redistribution, commercial use and retention. Prices start at zero for testing. Enter actual billing assumptions explicitly. Changes to configuration apply to new evaluations. Replacing or revoking a key invalidates earlier bindings at the next dispatch. Store restricted test keys only. The browser never receives the stored value.

## Live finance demo

Start with **Providers → Configure → Approve one lookup**. The lookup uses saved settings, counts against quota and shows normalized fields. For a comparison, ask the agent to **Compare Yahoo and Google Finance** or pick both nodes in **New evaluation → US daily equity bars**. Use a recent trading date and `AAPL` for NASDAQ or `IBM:NYSE` for NYSE. Keep close as the required field.

- The unofficial Python `yfinance` library retrieves unadjusted intraday, daily and multi-session bars. In **Providers**, choose a bar interval and a recent date or **Latest session**. Intraday results cover one regular session in exchange time. Review [Yahoo's terms](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) and obtain necessary permissions. **Add a simulated result** remains a separate, synthetic exercise.
- The Python `serpapi` client uses the Google Finance engine with a one-month chart. Save a [SerpApi key](https://serpapi.com/pricing) in Providers or import `SERPAPI_API_KEY` from the [local development file](../.env.example). The adapter maps a unique USD point on the requested date to close, plus volume when available. A missing or ambiguous date returns no match. Verify [data usage rights](https://www.google.com/googlefinance/disclaimer/) and any adjustments before comparing prices.
- Each reservation covers one logical SDK lookup. A library can make several network requests. Successful SDK lookups have no reported HTTP status. The demo caps Google Finance at 250 reservations per workspace per UTC calendar month, including individual tests. The provider may count cached searches and usage from other clients differently.

## Stock pipelines

Ask the agent to build a stock pipeline with symbols, source names, a recent trading date and a bar interval. Example request — “Get NVDA, AAPL, MSFT and ORCL at 5m using Yahoo with Alpaca as backup. Derive 15m and 1h candles and compare to native daily data.” Use **Open on the canvas** to save it, then **Edit tickers and bars** to change the settings. A new graph using only these adapters offers **Set tickers and bars**. Dates are inclusive. Use the period start date for weekly and monthly bars.

- The [yfinance history interface](https://raw.githubusercontent.com/ranaroussi/yfinance/main/yfinance/scrapers/history.py) offers 1m, 2m, 5m, 15m, 30m, 60m, 90m, 1h, 1d, 5d, 1wk, 1mo and 3mo. Yahoo can restrict history or return no bars for a given date.
- [Alpaca historical bars](https://docs.alpaca.markets/us/reference/stockbarsingle-1) offer 1–59 minutes, 1–23 hours, daily, weekly and 1, 2, 3, 4, 6 or 12 months. Configure the ID and secret together in **Providers** or use `ALPACA_CREDENTIAL` with `ID:secret`. Trials and pipelines use IEX. The separate matched daily benchmark uses SIP. Different feeds can produce different prices and volume.
- A graph can check both adapters for every ticker, or route failed and incomplete series to a fallback. Locked sources are skipped. Every real request requires a reservation against the approved budget, including the optional daily comparison. A batch allows up to 25 symbols on Free or 100 on Pro, with a 20,000 input-bar budget across sources and 10,000 per symbol and source. Shorten long ranges to stay within the single-page limit. A Yahoo 1m window is capped at eight days.
- Each result checks OHLCV integrity and time order. Intraday rollups require the expected sequence from the US exchange open through the close, accounting for holidays and early closes. Provider buckets crossing the open can include extended hours. Misaligned or incomplete sessions remain visible and are excluded from rollups. The final hourly bucket on a full session is 30 minutes. Multi-session periods follow the provider's calendar and may still be open.
- Daily reconciliation shows derived minus native differences. Open and close use the first and last reported prices, high and low use extrema, and volume is summed. Auction trades and feed differences can make the native series materially different. Exported rows distinguish the source and kind of bar.

## Acceptance and evidence

| Brief | Implemented behavior |
| --- | --- |
| M1 | Select two to three compatible services on Free or up to 25 on Pro. Map file columns to request fields. Edit response paths, marginal prices, failure billing, timeout and monthly capacity. Approve one optional preview per provider and spec separately. Only normalized values are shown. |
| M2 | Import CSV or JSON, map optional truth columns, choose comparisons, required fields and segment tags. Freeze inputs and rule versions before dispatch. Identical normalized inputs collapse. Conflicting duplicates are rejected. Time splits keep equal timestamps together within a segment. Equity entity splits group by symbol. |
| M3 | The Python worker rotates provider order on matched rows. The service persists jobs, progress, reservations, attempt status, normalized evidence and cost. Call and USD caps are hard limits against configured prices. Cancellation lets a reserved call settle. A 429 records the attempt, backs off and ends the run. No automatic retry or extra charge. An ambiguous dispatch after a restart retains the reservation and requires review. |
| M4 | Shared offline analysis enumerates all valid single and ordered pairs per segment. The fallback sees only observable failures. The search checks quality, cost, cumulative latency, monthly call capacity and provider eligibility. It uses the empirical training mix to project monthly volume. Fewer than 30 training rows in a segment prevent a recommendation. |
| M5 | Compare alternatives and uncertainty on the route graph. Freeze a feasible policy. Test once on withheld matched outcomes and compare against training-selected single and uniform fallback baselines when allowed. Re-reading returns the same test. Export policy, report, checks, case-level JSON and CSV. |
| M6 | The checks report records run, version, scope, denominators and pass counts. It provides conformance evidence for the tested workload only. |

The automatic policy optimizer tries individual services and ordered pairs per segment. It checks every combination up to 60,000 assignments, including the entire Free search space. Above that it tests all uniform policies, local cost, coverage and threshold choices, every single-segment substitution around those choices, and any manual selection. The result includes a warning and the count actually compared. A bounded search may miss a feasible or cheaper assignment. Fallback chains on the workflow canvas support all 3 or 25 services. For third and later attempts, compare the assumed rates with a rehearsal using recorded inputs.

## Demo plans

See the [Free and Pro comparison](../README.md#try-free-and-pro). `GET /info` returns `subscription` and the current limits. `POST /subscription` accepts `{"tier":"free"}` or `{"tier":"pro"}`. The plan belongs to the workspace identified by the browser cookie. This is an unrestricted demo switch. A commercial launch needs authenticated ownership, verified billing events and removal of the self-service entitlement endpoint.

The server enforces limits on new benchmarks, launches, additions, workflow saves and live tests. Both assistant endpoints atomically reserve one request per accepted question in the workspace database, including rule-based replies. Resets happen at 00:00 UTC. A plan violation returns HTTP 403, and exhausted agent access returns 429. Local rehearsals and outage projections run in the editor. They make no provider requests. Previously saved work survives a downgrade. Existing approved jobs keep their original call and spend ceilings.

## Adding services after a run

A finished run can be compared with services that weren't part of it. `backend/additions.py` starts a run with the one new provider and exactly the same cases and rules, so caps, reservations, quotas and cancelling work as they always do. The original run and its evaluation are never written to. An addition that stops early counts for nothing. Simulated results can't be mixed with real ones.

A route wired by hand goes through the same optimizer, told which route to measure. It can only be frozen when it meets the goal with measured answers. A branch copies recorded answers into a new evaluation without calls. If the original's set-aside inputs have been used for a test, the branch counts them as training and has nothing left to test on, and says so.

**Your own APIs.** People can add an endpoint when the service runs locally or `EVOLVIO_OWN_APIS=1` is set. Leave it off where strangers can reach the site, because it lets them point this service at addresses they choose. Every call is a `GET` to `https` on port 443. The host is looked up, must be public, and is the address actually connected to. Redirects aren't followed, and bodies over 1 MB are dropped. Inputs are filled into the path or query by name, never into the host. A test call shows up to 4,000 characters of the reply with the key removed. Keys go to the same encrypted vault as the others.

## Agent and workflow

The agent uses [Groq local tool calls](https://console.groq.com/docs/tool-use/local-tool-calling) to choose a sequence of actions. Each validated tool result informs the next choice. A workspace request can take several model steps. With `progress: true`, the NDJSON stream includes `progress` events for work in flight, `step` events for finished tools, then a `reply` or `error`. The UI shows elapsed time when the duration is unknown. Benchmarks report completed calls against total calls. The workflow tester shows usage of the approved call budget, which can exceed the number of calls needed when a fallback never fires.

Type `/tools` in the agent, expand the tool list above the composer, or visit **Agents** to see the available in-app tools. The [base prompt](../backend/agent_prompt.py) includes a list generated from the functions available in the current view, their prerequisites and the step budget. Groq gets the schema for each currently callable function. The Python service validates every proposed call, and each turn has a deadline. Free and Pro limits still apply.

- **API database.** Try “Find news APIs without a key” or “Recommend weather APIs and explain their coverage gaps.” The catalog comes from the seeded SQLite table and workspace provider registrations. Expand a match to see access, fields, configured prices and documentation where available. Catalog-only entries can be placed on a graph for modeling. A missing-key entry needs configuration before a live trial. A zero price reflects the current workspace setting.
- **Benchmark graph.** With **New evaluation** open, ask “Which providers are ready?” or “Disconnect Frankfurter”. The agent can select ready services for this workload and price the current sample. Changing sources clears permission to send inputs. You review the selection and approve the benchmark separately.
- **Single lookups.** Ask “Fetch the latest S&P 500 price with yfinance” for the index, or “Define planet with dictionary-dev” for an English definition. Groq chooses the tools and can prepare a lookup from the conversation. Local fallback applies when the model is unavailable. For example, after an S&P 500 request try “Make that 15-minute bars instead”. Only clicking **Approve 1 lookup** dispatches a provider trial. This rechecks the input, mapping version, price, key and rate limit. Model output alone cannot launch it. A Yahoo trial with `date=latest` uses the newest returned period. The daily option shows one bar. Intraday intervals include 1m, 2m, 5m, 15m, 30m, 60m, 90m and 1h. Available history depends on the interval and symbol. It can be delayed or still changing. Benchmark rows still require explicit completed dates.

- **Planning.** It works out the kind of data from an ordinary description, checks which services are ready, prices the test and returns a complete draft. The draft includes public inputs from `backend/samples.py`. Their number comes from the target: enough to choose from (at least 30) and enough set aside for a verdict, within what is left of each provider’s daily allowance. The time estimate uses how fast each provider has been answering.
- **Reading a result.** It compares training metrics, replays the goal offline and prices single and fallback routes for a month. It can only propose a route returned by the pricing tool.
- **Canvas edits.** With a workflow open, try “Insert a 35% cache before ECB”, “Set input volume to 5000”, or select a node and ask “Rename this node to Daily rates”. The editor applies validated direct edits together in one undo step and autosaves them. It checks the original graph before applying the result. If the graph changed, ask again. Use “Preview” for suggestions, price comparisons or wholesale redesigns. Only **Use it** commits a preview.
- **Simulation.** Ask “Show the nodes and connections” for IDs. Pro users can try “Simulate 5x traffic with ecb down”. The offline scenario shares the editor’s pricing engine. Projections assume the configured prices and pass rates. The application checks direct changes against connection types, cycles and plan limits. A disconnected node does not contribute to the cost of a complete path.
- **A larger example.** On Pro, try “Build a workflow for daily equity bars, 2000 inputs per day. Split traffic 80/20 between Yahoo Finance and Alpaca, with Twelve Data backing up Yahoo and Alpha Vantage backing up Alpaca.” Open the result and select the split to adjust its percentage.
- **What next.** “What should I do next?” reviews current evaluations. “Show my workflows” lists up to ten recent workflows with links.
- **Conversation memory.** Each workspace thread retains up to 12 exchanges, including redacted prompts, replies or action summaries, and the provider, date, symbol and interval of a Yahoo or Alpaca request. After approval, its receipt records outcome, trading date, latest close, and the count and last timestamp of intraday bars. Approved agent batches save call counts, skipped sources, and normalized summaries for up to ten returned series, including latest values and daily deltas. Full series stay out of chat history. Expand **Conversation memory** to inspect or clear a thread. Guided, workspace, benchmark and workflow conversations have separate histories.
- Groq may receive the question, saved exchanges and stock lookup summaries, recent search result IDs, public catalog summaries, source IDs, readiness flags, field names, rates, aggregate training metrics, graph IDs and wiring, selected IDs, numeric settings and option IDs with their totals. Names typed into a workflow, uploaded cases, key values, raw provider responses and holdout outcomes stay out. Keep prompts free of secrets.

The **Guided** view is the same planner with other words. It freezes and tests an answer by itself, but only for plans started there. Neither step calls a provider.

[backend/mcp.py](../backend/mcp.py) offers the planner, results and saved workflows to other agents over standard input and output. It takes the workspace digest that **Agents** shows in local development, and works on that workspace alone. Treat the digest like a password.

Workflow quotes from a benchmark use matched recovery and conditional charges where they were recorded, with average costs for older evidence. Templates are editable assumptions. Before implementing a five-minute rollup, confirm permissions, market calendar, timezone, session, feed and adjustment, then verify complete buckets and compare first open, max high, min low, last close and summed volume against independent native bars. The editor exports a graph and does not deploy a trading or production router.

## Interface and tests

Next forwards the paths below under `/api/demo` to private FastAPI. Start with `GET /info` and retain the private session cookie. Use same-origin JSON for mutations. The existing [HTTP contract](../API.md) describes the common response shapes and the separate fixture server.

- `GET /catalog`, `GET /studio`, `GET /providers`, `POST /providers/{id}/settings`, `POST /providers/{id}/trial`. The write-only `POST /providers/{id}/credential` takes a JSON body with a single `key` property and returns HTTP 409 if a key is already stored.
- `GET|POST /projects/private/evaluations`, `GET /evaluations/{id}`, `POST /evaluations/{id}/preview/{provider}`, `POST /evaluations/{id}/runs`. Approval carries `spendCap` in USD and integer `callCap`.
- `GET /runs/{id}`, `POST /runs/{id}/cancel`, `GET /runs/{id}/cases`, `POST /runs/{id}/optimize`, `GET /policies/{id}`, `POST /policies/{id}/validate`.
- `POST /providers`, `POST /providers/test-call`, `POST /providers/{id}/remove` manage your own APIs. `GET|POST /runs/{id}/additions`, `POST /runs/{id}/branch` and `POST /benchmarks` are described in [the contract](../API.md#providers-added-after-a-run).
- `POST /plans` works out a test without saving it. `POST /assistant` answers one turn, and `POST /assistant/stream` sends the same turn as one JSON document per line: `step`, then `reply` or `error`. Both take `prompt`, `context` and either `runId` or `workflow`.
- `GET /workflows`, `POST /workflows/save`, `POST /workflows/delete`, `POST /example`, `POST /workspace/clear`.

~~~sh
npm run typecheck
npm test -- --maxWorkers=1
python -m unittest discover -s test -p "test_*.py"
~~~

Set `EVOLVIO_LIVE_TEST=1` to include a two-call public ECB and Frankfurter check. Other provider tests use controlled responses. Model tests mock the Groq API. Use disposable local data for development. Browser-cookie access is suitable for this demo. Before a customer pilot, add durable identities, recovery, automatic retention, managed secret rotation and independent data-rights review.
