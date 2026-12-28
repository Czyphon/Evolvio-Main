# Workflows

A workflow is a list of components and a list of connections. Nothing else is stored, so the picture and the price can’t disagree.

| Component | In | Out | What it does |
| --- | --- | --- | --- |
| Input | | items | Says how much goes through each run or month. |
| Source | items | data | Asks a service. Has a price, requests for one item, and a pass rate that is measured or assumed. |
| Check | data | passes, fails | Sorts answers. What fails can only go to another source. |
| Transform | data | data | Works something out locally, such as rolling up bars. |
| Output | data | | What you need at the end, and in which form. |

`dummy/engine/workflow.ts` prices a workflow by following items along its connections. A source is charged once for a request however many outputs share it, and a fallback only for what failed. The quote gives expected calls, the most calls if every check failed, cost, and the usable share of the least complete output. A graph seeded from a benchmark uses the measured recovery for each pair of providers, never two separate scores multiplied together, and never offers a pair that wasn’t measured. The browser runs this file, so prices change as you drag and work offline. Python runs the same file through Node for the agent.

A connection is refused, with the reason, when the ports don’t fit, when it would make a loop, or when an output needs a different form of data. Anything that is allowed but doubtful, such as asking the same service again or sending items twice, is listed under **Needs attention**.

Drag from a dot to a dot, or select one and then the other with a keyboard or touch. Escape cancels. Arrow keys move a selected component. Delete removes what is selected. Ctrl Z undoes. **Tidy up** restores the automatic layout, which gives long connections a lane of their own so they never run behind a card. Workflows save themselves, in the service when there is one and in the browser otherwise.

A source can rest on a benchmark or on an estimate. One that can really be called has **Approve … calls** in its details. The first gets ordinary public inputs, and each one after that gets the same ones, so they can be compared as pairs. **Ignore this benchmark** puts your own numbers in its place and keeps the benchmark for later. A pair only uses measured recovery when both sides are measured.

**Other ways to connect these** prices simple rewirings of the components already there: share a request, split it, add or drop a fallback, change the order, or use another source. Selecting one previews it on the canvas. The agent chooses from the same list.

The rest of this page is the longer plan the editor was built from. It still describes work that hasn’t been done, such as joins, schedules and shared revisions.

## Where each finance API fits

Use these as initial capability descriptions. The graph labels a provider a good fit for a workload when the benchmark supports that conclusion and shows the linked evidence.

| API | Start here | What else can cover it |
| --- | --- | --- |
| **Alpaca Market Data** | Historical US equity and ETF bars. Start with it as a candidate for 5-minute bars feeding several outputs. Pin the feed and eligibility, including the historical cutoff for SIP on Basic. | Twelve Data is a candidate for overlapping listings, sessions, adjustments and comparable feed coverage. For a daily-only sink, also compare native daily bars from Alpha Vantage. [Alpaca bars](https://docs.alpaca.markets/us/reference/stockbarsingle-1) · [Alpaca feeds](https://docs.alpaca.markets/us/docs/market-data-faq) |
| **Twelve Data** | One time-series interface for several markets and asset types. Try it for eligible listings outside the primary feed's coverage, or for intraday and daily bar comparisons on the same listing. | Alpaca can cover supported US equity workloads. Alpha Vantage can cover a compatible recent daily equity subset. Use a dedicated ECB connection for the ECB fixing. [Twelve Data time series](https://twelvedata.com/docs/market-data/time-series) · [Basic plan and credits](https://twelvedata.com/pricing) |
| **Alpha Vantage** | A small recent daily equity workload or a separate daily comparison. The free compact daily endpoint provides the latest 100 raw bars. | Native daily or validated daily rollups from Alpaca or Twelve Data can cover matching sessions. Treat Alpha Vantage's intraday endpoint as a candidate only with the relevant entitlement. [Alpha Vantage daily data](https://www.alphavantage.co/documentation/#daily) · [Intraday data](https://www.alphavantage.co/documentation/#intraday) |
| **ECB Data Portal** | Direct source for the euro daily reference rate and an anchor for rate parity checks. | Frankfurter's ECB feed can supply the same fixing when its date and precision match. The shared upstream limits recovery during an ECB publication outage. [ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) |
| **Frankfurter** | Lightweight JSON for daily reference FX. Pin the underlying institution when the workflow requires a specific fixing. | The ECB Data Portal can stand in for the pinned ECB feed. Use a separately benchmarked market FX data node when the output needs tradable or intraday quotes. [Frankfurter API](https://frankfurter.dev/) · [Frankfurter ECB feed](https://frankfurter.dev/providers/ecb/) |
| **SEC EDGAR** | US filing history and XBRL financial-statement facts. Join a filed revenue value or filing event to equity data using the filing's availability time. | A licensed fundamentals feed can cover matching reporting periods, units and point-in-time semantics after validation. The seeded catalog has one eligible direct source for this workload. [EDGAR data APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) |
| **Yahoo Finance** | Daily OHLCV through the unofficial [yfinance](https://ranaroussi.github.io/yfinance/) development adapter. Check [usage permissions](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html). | Compare compatible daily bars from Alpaca, Twelve Data or Alpha Vantage. |
| **Google Finance** | Recent daily chart prices and available volume via [SerpApi](https://serpapi.com/google-finance-api). | Compare close prices with Yahoo on matched sessions. Use a full daily bar source for open, high or low. |
| **News search** | GNews, The News API or NewsAPI can return a headline and source in a single search. | Reuse source metadata to save requests. Compare publication delays and verify that a publisher name and a source domain meet the same requirement. |
| **Definitions** | Both dictionary adapters include part of speech with the definition. | Use the same entry and sense to extract both. A second dictionary can cover gaps but may rank senses differently. |

A node's **Coverage and alternatives** panel should show its eligible output fields, workload-specific coverage, quotas, price date, upstream source and benchmark sample. Selecting an output port shows candidates that can supply all required fields, candidates that can cover an individual output or segment, and complementary sources that add fields to a join. Show the prerequisites for each choice. A shared-source badge explains why two otherwise compatible endpoints can fail together.

## The canvas and its graph

Every stage uses the same directed graph model. A benchmark materializes a workload and fans it out to candidate fetch nodes, normalization and checks, then an evidence node. The route optimizer proposes edges for eligible providers from that evidence. The workflow planner extends that graph with transforms, conditional fallbacks and outputs. Save the run that informed each decision alongside the graph revision.

| Node | What the user configures |
| --- | --- |
| Workload | Upload or preset, symbol or entity IDs, date window, runs per month and segmentation. |
| API fetch | Catalog capability, entitled project connection, fields, time granularity, date range, cache policy and budget allocation. |
| Normalize and validate | Field mapping, unit and time alignment, required fields, freshness and completeness. |
| Route and combine | Send an eligible subset to a source, retry missing windows with one compatible fallback, choose the first acceptable result, or join different datasets by key and time. |
| Transform | Use a named operation such as session rollup, filtering, projection or deduplication. Configure it with forms. |
| Output | Dataset or export with required fields, granularity, freshness and usage rights. |

Nodes have typed input and output ports. A data edge carries a dataset or requested subset. A conditional edge carries the failed items and reason for a fallback. The editor offers drag-to-connect and a keyboard-friendly source picker. Selecting an edge shows transferred items, estimated calls into the next API and the rule that sent them there. Reject cyclic or incompatible connections, and show an eligible conversion when one exists.

A bar series port includes instrument and venue, currency, interval, session/calendar, timestamp convention, feed, adjustment, source and completeness. An FX port carries currency direction and fixing definition. Filing facts carry entity, taxonomy concept, unit, reporting period and when the fact became available. For an intraday point-in-time join, use EDGAR acceptance timestamps or a conservatively delayed availability rule if exact timestamps are missing.

Persist a versioned graph with stable node IDs, edges, capability and transform revisions, workload assumptions, price and quota snapshot IDs, and links to originating benchmark evidence. Store layout with the draft. Compile the same graph on the server for validation, cost calculation, fixture replay and a portable workflow export. Hosted secrets resolve through project connections at dispatch.

Use the selected benchmark run to seed a draft through `POST /projects/{id}/workflows`. Use `POST /workflows/{id}/simulate` to validate and price a proposed draft against a named baseline, with detailed errors tied to node and port IDs. Save a new immutable revision through `POST /workflows/{id}/revisions`, using the parent revision to detect stale edits. The export includes reproducible inputs, capability revisions and pricing assumptions scoped to what the user may share.

## Example workflow with shared 5-minute bars

~~~mermaid
flowchart LR
  W["Symbols and session windows"] --> A["Alpaca · 5 min bars"]
  A --> V["Normalize and check"]
  V -->|accepted windows| P["First eligible series"]
  V -->|failed windows| B["Compatible 5 min API"]
  B -->|validated windows| P
  P --> F["5 min dataset"]
  P --> R["Session rollup"]
  R --> M["30 min dataset"]
  R --> D["Daily dataset"]
~~~

Fetch the finest resolution required by the outputs. When the user needs 5-minute bars, share that series with coarser outputs where its coverage, feed and license permit it. For OHLCV, use the first open, maximum high, minimum low, last close and summed volume in each window. Use the exchange calendar, market-local session boundaries, early closes and timestamp convention when constructing windows. Flag incomplete buckets and preserve whether a gap is a known no-trade interval or missing data. Require suitable source granularity for finer outputs.

Validate derived bars against eligible native bars over held-out symbol windows before treating them as interchangeable. Check trade eligibility, extended hours, corporate-action adjustments and provider corrections. A 5-minute fallback can repair missing 5-minute windows if it matches the required series definition. A daily fallback can satisfy a daily sink with a suitable source. [Exchange calendar and early closes](https://www.nyse.com/trade/hours-calendars) · [Example of provider aggregation rules](https://docs.alpaca.markets/us/docs/market-data-faq)

### Price the same demand through each wiring

For a synthetic example, take 10 symbols over 20 full 390-minute sessions. This yields 1,560 five-minute rows, 260 thirty-minute rows and 20 daily rows per symbol. Assume one symbol per request, 500 rows per page, $0.002 per call, and $0.01 total incremental rollup cost. The example uses full coverage, cold cache and zero retries.

| Wiring for the same three outputs | Provider calls | Estimated cost per run |
| --- | ---: | ---: |
| Fetch all three intervals directly | 60 | $0.12 |
| Fetch 5 min once and roll up 30 min and daily | 40 | $0.09 |

Rewiring saves 20 requests and $0.03 in this example. If daily becomes the only output, direct daily fetches take 10 calls and cost $0.02 under the same assumptions. In the preview, change the wiring, symbol count, window or marginal price to see the break-even move.

For live plans, the simulator counts unique eligible fetches with the provider's batch, pagination and billable unit rules. A reused source node runs once for the same eligible parameters. Reuse across runs additionally depends on freshness, plan rights and the scope of the requesting project. Estimate conditional calls using matched case-level failures and include retry, quota, compute, storage and egress. Show monthly subscription impact from the selected plan, marginal run cost, remaining credits and an authorization ceiling. Label estimated inputs and surface unknown fees or capacity as unresolved. Preserve the baseline's output contract during comparisons, and ask for a new baseline when the required outputs change.

## Groq suggestions as reviewable edits

Give the assistant tools to read the draft graph, find compatible endpoints, inspect benchmark and pricing evidence, and simulate candidate changes. Have it propose typed operations such as reconnecting an output, inserting a rollup, sharing a fetch or adding a conditional fallback. Each proposal references the exact draft revision, affected nodes, capability/price evidence, validation requirements and output trade-offs. The deterministic compiler validates and prices the proposal. The user can inspect the highlighted diff, apply it to the draft, and explicitly authorize any follow-up benchmark. Render numeric deltas from the simulator's result. [Groq local tool calling](https://console.groq.com/docs/tool-use/local-tool-calling)

| Pattern | Example suggestion | Preconditions |
| --- | --- | --- |
| Reuse a higher-resolution feed | Derive 30-minute and daily bars from the 5-minute bars already needed. Derive daily request counts and error rates from a shared event stream. | Compatible windows and metrics, complete-enough input, permission to transform and reuse. |
| Fetch once for multiple outputs | Use a single eligible bulk company-profile request for two reports, then project the fields each needs. | Same request scope and freshness, and batch pricing that improves the selected objective. |
| Fetch extra detail only where needed | Use the base company profile first and call an enrichment endpoint for rows missing a required field. | Missing fields are observable, IDs match, and the measured recovery and cost make the branch worthwhile. |
| Switch to incremental updates | Replace daily full downloads with a periodic baseline and changes since a stored watermark. | The endpoint supports a stable cursor or time filter, and the graph handles late updates and deletion signals. |

When evidence is sparse, label the suggestion for testing and propose the smallest matching benchmark. For example, test native and rolled-up daily closes on a fresh set of symbol windows that includes a missing-bar case and a shortened session.

## What to build first

1. **Start from a benchmark.** Open a two-source route or a workflow template as a draft. Ship a read-only preview of the existing route and then support rewiring compatible ports, including undo and a saved baseline.
2. **Ship two recipes.** Use ECB with Frankfurter as a shared-source delivery fallback, and 5-minute equity data with 30-minute and daily rollups. Use an equity fixture until two eligible live accounts are connected. Make add/replace, output requirements and short coverage explanations the main controls.
3. **Price as users edit.** Show billable calls per API, monthly quota pressure, cost per run and forecast spend. Add a compare view with cost, coverage and freshness for the baseline and draft, plus a trace from a cost line back to the responsible node.
4. **Review agent proposals.** Show the affected edges and their measured or estimated deltas. Use the same validator for canvas edits and Groq proposals. Save a reusable graph revision and an export with versioned assumptions and evidence links.
5. **Add joins after the two recipes work.** Start with an as-of filing fact or an ECB reference rate as a complementary input. Prioritize scheduled refreshes and drift alerts once teams save and reuse workflows.

Acceptance for the initial editor includes the 60-to-40 request example, one charge for a shared fetch, matching timezone and interval checks, rejection of cycles and incompatible ports, and pricing of fallback from matched traces. Replay against a held-out period before recommending a workflow. Show where to benchmark a changed edge when the graph lacks comparable evidence.

