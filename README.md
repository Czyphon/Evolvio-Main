# Evolvio web

Evolvio benchmarks matched inputs, compares single providers and ordered fallback routes, and tests a frozen policy on held-out results. The default workspace runs on Next.js and Python with a local SQLite database or Railway PostgreSQL.

## Run it

You need Node 24 or later and Python 3.10 or later.

```
python -m pip install -r backend/requirements.txt
npm ci
npm run dev
```

| What | Where |
| --- | --- |
| The site | http://localhost:3000 |
| Guided view, for people who don't build software | http://localhost:3000/app/guide |
| Technical view | http://localhost:3000/app |
| Workflow editor | http://localhost:3000/app/workflows |
| API catalog and credentials | http://localhost:3000/app/providers |
| The agent, and connecting your own | http://localhost:3000/app/assistant and http://localhost:3000/app/agents |
| Demo health | http://localhost:3000/api/demo/health |

`npm run dev` starts Next.js and the private Python API. On first start it creates a gitignored `.env` from [.env.example](.env.example) with a unique local vault key. Keep that key stable. Add `GROQ_API_KEY` and restart to enable Groq. The live workspace uses a private browser cookie. The separate company examples use browser storage. To try the separate Node HTTP fixtures, use `npm run dev:fixtures`, or run `npm run dummy` and choose its URL on the Connection page.

Use **Providers → Configure** to store an API key in the encrypted vault for this browser. To use keys from `.env`, expand **Import development keys from .env** on that page, run the displayed command in the same Python environment, then refresh. Blank values are skipped. The import replaces existing keys for the specified providers. Shell variables take precedence.

Other commands: `npm test`, `npm run typecheck`, `npm run build`, and `npm run generate`, which rewrites `contract.schema.json` and the sample file.

## Two views, one workspace

Switch between them at the top of the sidebar. Both show the same evaluations.

- **Guided** asks what data you need, in your own words. The agent picks the services, chooses enough public examples to settle the question, and says what the test costs and how long it takes. You make one decision: whether to go ahead. Then it runs the test, finds the best order, checks it on examples it kept back, and writes instructions for whoever builds your software. It only finishes evaluations that were started there, so looking at a technical one never freezes or tests it.
- **Technical** shows every input, field, cap and interval. The agent opens beside any screen with the button at the top right or Ctrl J, and knows what you are looking at.

## Run a single lookup

Open [Guided](http://localhost:3000/app/guide) or the [agent](http://localhost:3000/app/assistant). Choose **Fetch the latest S&P 500 price with yfinance**. Review the symbol and price, then click **Approve 1 lookup**. The progress bar shows when Evolvio is waiting for the provider. The response includes the trading date, values, elapsed time and configured cost. Yahoo’s latest daily bar may be delayed or still in progress.

Type `/tools` or expand **25 agent tools** in the dock. Try “Find news APIs without a key”. With a workflow open, ask “Insert a 35% cache before ECB” or “Set input volume to 5000”. Explicit edits use autosave and Undo. Ask for a preview to review the proposal first. On **New evaluation**, the agent can connect and disconnect ready sources for the active workload.

For a multi-stock test, ask “Build a 5m pipeline for NVDA, AAPL, MSFT and ORCL using Yahoo Finance and Alpaca. Use the last completed session, roll up to 15m and 1h, and compare with native daily bars.” Supply an explicit recent trading date for a repeatable test. The approval card lists usable adapters and the maximum calls and cost. Expand a result for the series and daily differences, or download the complete CSV. **Open on the canvas** saves the workflow. Change its tickers, date range, intervals and wiring before running it again.

Try “Can Yahoo Finance provide intraday data?”, “Get five-minute bars for the S&P 500” and “Make that fifteen minutes instead”. Review each lookup before running it. Intraday results include a chart, timestamped prices and a CSV download. Open **Conversation memory** to inspect or clear the latest 12 exchanges for this chat. Groq selects tools first when configured. Local rules cover some requests during outages or rate limits. Benchmark plans and workflow drafts have separate review and run controls. See [how the agent works](docs/studio.md#agent-and-workflow).

## Try Free and Pro

Open the built-in workspace at [/app/workflows](http://localhost:3000/app/workflows). Select **Free plan** in the sidebar, then **Switch to Pro**. The same switch is available in Guided view. The demo saves the selection in your browser’s workspace and never collects payment.

| Per workspace | Free | Pro |
| --- | ---: | ---: |
| Monthly price (USD) | $0 | $49 |
| Services per workflow or benchmark | 3 | 25 |
| Components / connections | 12 / 24 | 80 / 160 |
| Inputs / segments per benchmark | 1,000 / 5 | 3,000 / 8 |
| Simulated items per rehearsal | 1,000 | 10,000 |
| Items per live workflow test | 25 | 100 |
| Agent requests per UTC day | 12 | 120 |

Try **Four-source stock prices** on Pro. Simulate a Yahoo Finance outage, adjust traffic, and inspect projected calls, cost and usable results. **Test → Rehearse** works without keys. Pro also unlocks split, filter and merge components. On both plans, add at least three sources to a simple workflow and select **Chain all services** to preview sequential fallbacks.

Usage carries over when you switch. Each submitted agent question uses one request, including answers from local rules. The shared Groq call budget and each provider’s own charges, credentials and rate limits still apply. Downgrading keeps saved work available for inspection and export. Remove over-limit components or switch back to Pro to save that workflow again. The sample and external backends keep their own limits.

## Try another configuration

**Route** and **Workflow** can both be rewired by hand. The recommendation stays as it is, and nothing is called until you approve it.

- On **Route**, drag a segment to another first call, or drag **Fails** to another second call. The result is replayed from the recorded answers as you go, and set against the recommended route. Freeze it when it meets your goal.
- **Add an API** brings in a service that wasn't part of the run. Choose one that is ready, or **Connect a new API** with any `https` address that answers in JSON.
- A service without a benchmark can be benchmarked on the spot. It gets exactly the inputs the others had, so the comparison is fair, and your finished run doesn't change. The calls and the most they can cost are on the button.
- Or skip that and use your own estimate. **Ignore this benchmark** does the same for a service that has one. Anything that rests on an estimate says **est.**, and can't be frozen.
- A measured route with a service from outside the run can be kept as its own evaluation. It reuses the recorded answers, calls nobody, and keeps the set-aside inputs unseen unless they had already been looked at.

Your own APIs only work where Evolvio runs on your computer, or where `EVOLVIO_OWN_APIS=1` is set. See [the limits](docs/studio.md).

## Connect your own agent

`backend/mcp.py` serves one local workspace over the Model Context Protocol, so Claude Code, Cursor and other clients can use it while you build. Open **Agents** in the local app and copy the command. It can list what can be tested, plan and save a test, read results and policies, and price other ways to connect a saved workflow. It has no tool that calls a provider, spends money, freezes a route or reads a key. A saved test comes back with a link where a person approves the run.

After a route is tested, **Evidence** and the Guided view both offer a brief to paste into a coding agent. It gives the order, requests, checks and fallback rule, and names keys only as environment variables.

You can also download:

- **Report (PDF)** from any finished evaluation, in both views.
- **Workflow (PDF)** from the **Download** button in the workflow editor, or from a workflow the agent built.
- **Pipeline schematic (PDF or JSON)** from a frozen route or any workflow. Upload it to Codex, Cursor or Claude Code. It has every step, request, check, limit and test, and the questions to settle before building. The two files say the same.

The files are made in the browser, and keys are never in them.

## Saving

Any evaluation or workflow within your plan's limits can be saved, including the ones the agent plans and builds. Services that still need a key don't stop it: the key is asked for before the test runs.

## Deploy the demo

To run a local production build with your development settings, use `npm run build` then `npm run start:local` from the activated Python environment. This serves the compiled app on localhost with the same .env and demo adapters as development.

Railway builds a single service from the included Dockerfile. The healthcheck verifies that both the Next.js server and FastAPI respond. No keys are required for the FX example. For persistence across deployments set `DATABASE_URL`. To enable encrypted provider keys set `EVOLVIO_VAULT_KEY`. For Groq tool selection and workflow ranking set `GROQ_API_KEY`. [Railway deployment guide](docs/railway.md)

## API catalog

```sh
npm run catalog -- seed
npm run catalog -- list
npm run catalog -- show frankfurter
```

The [seed](catalog/finance.sql) includes 61 public or free-tier APIs. There are 22 live adapters across eight workloads in development and 19 in the default hosted configuration. Discovery entries include links to provider documentation. See [MVP scope, limits and API](docs/studio.md).

### Try finance and text data locally

- For a single live test, open [Providers](http://localhost:3000/app/providers), find **Yahoo Finance via yfinance**, select **Configure**, then **Approve one lookup**. Use `AAPL` and a completed US trading date. No key is needed.
- For [Google Finance via SerpApi](https://serpapi.com/google-finance-api), save your [free-tier key](https://serpapi.com/pricing) under **Configure** or import `SERPAPI_API_KEY`. Ask the agent to **Compare Yahoo and Google Finance**. Use a date within the past month and compare the close. Google chart points lack full OHLC data. Both integrations use Python libraries and require permission to use the data.
- For qualitative data without credentials, ask the agent to **Compare Hacker News stories** or **Compare dictionary definitions**. The **News** and **Definitions** workflow templates show how to reuse metadata from one response.

## Try the live workspace

In **New evaluation**, connect the inputs to a service, or select one, to add it. A service that needs a key asks for it there, and keeps it in this workspace’s encrypted vault. Use **Providers → Configure** to test, replace or revoke a key. **Use a full public sample** loads enough inputs for a recommendation.

Ask the agent to “Compare Hacker News sources for 2,500 monthly inputs at 95% usable.” It checks who can answer, works out the cost and prepares a test. **Save this test** calls nobody. On a completed benchmark, ask “What would this cost in a month?” and open its answer on the canvas.

In **Workflows**, start from a template or from nothing. Press **Add component**, drag a dot on one component to a dot on another, and the price updates as you go. Select a connection to see what it carries or to remove it. **Other ways to connect these** previews a change on the canvas before you use it. Workflows save themselves.

1. In **Evaluations**, choose **Add a simulated result** for a synthetic 200-row exercise with 60 held-out rows. Open **Route**, freeze the result and test it in **Evidence**. No keys or external calls are involved.
2. For public data, choose **New evaluation** or ask the agent to compare ECB and Frankfurter. The default two dates require four requests at a configured cost of $0. Confirm input permissions, save, review spending and call limits, then approve. A smoke sample is too small for a recommendation.
3. To test a larger sample, upload CSV or JSON. Use a `date` column in YYYY-MM-DD format for FX. Optional fields include `segment`, `id` and an independent `truth_rate`. Set a holdout and allow at least 30 training inputs per segment. Check usage rights and quotas first.
4. Compare matched results in **Benchmark**, open **Workflow** to price alternative paths, and export reports and evidence. **Workflows** also includes weather, research, news, dictionary and book recipes with editable assumptions.

## Try the offline company examples

1. In **Connection**, select **Sample data in this browser**, then choose **New evaluation**.
2. Pick Larkfield, Mossbank and Ternway, then **Use the sample file**.
3. Confirm you may send the inputs, and save. Saving makes no calls.
4. Agree a spend cap and start. Watch the run, or cancel it.
5. On **Route**, move the target and see the cheapest connections change. Select a component to see its numbers, or a choice in the strip below to look at another route. Freeze one.
6. On **Evidence**, test it on the inputs that were set aside, and download the policy, the report and every attempt.

A fourth fake API, Quillgate, is running but not set up, so you can add a provider by hand under **Providers**.

The list starts with eight evaluations, one for each way things can turn out: a route that holds, one that misses, one not tested yet, no route that fits, too few inputs, a run stopped by its cap, one ready to run, and the two-provider example from section 5 of the brief.

After a finished benchmark, open **Workflow** to rewire and price the route with what was measured. This works offline too, because the browser prices workflows itself. [Workflow design](docs/workflow-planner.md)

## Where the data comes from

The screens only know the `Backend` interface in `src/backend/contract.ts`. Two adapters implement it:

| Adapter | File | What it does |
| --- | --- | --- |
| Sample | `src/backend/sample.ts` | Runs the dummy service inside the browser. No server needed. |
| HTTP | `src/backend/http.ts` | Talks to any server that follows [API.md](API.md), and checks every response against the contract. |

Choose one on the **Connection** page. The default uses the built-in HTTP service unless a build specifies `NEXT_PUBLIC_API_URL`. If a backend fails, the site shows the error. It never swaps in sample data.

**To connect the real backend**, build the 14 endpoints in API.md, allow this site's origin, and enter the address on the Connection page. No screen needs to change. If your API looks different, write a third adapter that returns the same types, add it to `createBackend` in `src/backend/index.ts`, and add it to the list at the top of `test/contract.test.ts`.

## How it is laid out

```
app/                 Pages. Thin: each one renders a screen from src.
src/backend/         The contract, both adapters, and the saved connection
src/guide/           The Guided view
src/workspace/       The technical screens, the shell and the agent dock
src/graph/           Components and connections. Every graph in the product is this one
src/workflow/        The workflow editor, its templates and its contract
src/site/            The homepage: the 3D opening, the gradient, the cursor and the page under them
src/home/            The 3D parcels, the game and the sample numbers the homepage uses. The other sections are from an earlier version and aren't loaded
src/ui/              The route picture, charts, theme and small shared parts
backend/             FastAPI catalog, runner, agent, planner and MCP server
src/fields.ts        The fields providers are compared on
src/inputs.ts        Reads CSV and JSON files, in the browser
src/exports.ts       The report and the evidence file
src/handoff.ts       The brief for a coding agent
src/schematic.ts     The pipeline schematic, from a route or a workflow
src/services.ts      How each built-in service is called. Follows backend/adapters.py
src/pdf/             Writes the PDFs, with the logo, without a library
src/downloads.ts     Puts those files together when somebody asks for one
dummy/engine/        Scoring, routes, hand-wired routes, the test on unseen inputs, and workflow pricing. The browser and Python run the same files
dummy/runner.ts      Budget, retries and the order of calls
dummy/service.ts     Everything the contract asks for, in memory
dummy/server/        The dummy backend and the fake provider APIs, over HTTP
dummy/world.ts       The made-up companies and how each provider behaves
```

With the HTTP adapter, a run makes real HTTP calls from the dummy backend to the fake APIs. Those have delays, rate limits, hangs, error pages and wrong answers of their own.

## Rules the code keeps

- Nothing is called before someone agrees to a spend cap. Money is reserved before each call goes out, so calls in flight can't pass the cap together.
- A second provider is called only when the first answer fails checks that also work in production. Whether the answer was right never decides it.
- Set-aside inputs can't influence a route, and stay hidden until a frozen one is tested on them.
- An answer that can't be checked is never counted as correct.
- Failures stay in every total, and so does their cost.
- The built-in agent can apply reversible graph edits. Live provider calls, spending and credential changes require a person.
- Keys go to the backend once and are in no response, report or file.
- Observed, estimated and production evidence are kept apart. There is no production evidence yet, and the site says so.

## Limits

The built-in demo isolates one private project per browser cookie. It has no account recovery or team roles. The dummy backend keeps its work in memory and the sample adapter keeps work until the tab closes.

The current [workspace plan](#try-free-and-pro) determines the limits returned by `GET /info`. Automatic benchmark policies use one provider or an ordered pair per segment. For longer chains and parallel branches, open the workflow editor.

## Look

Quiet and dense, in slate and teal, with a light and a dark theme. It follows the device until someone picks one in the sidebar. Teal marks the way forward. Blue, orange and pink only ever name a provider. Depth comes from hairlines, and only things that float have a shadow. The one recurring picture is the connection: the same ports and wires draw a route, a workflow, a plan and the agent’s steps.

The homepage is where it lets go. Three parcels stamped 200 OK are drawn live with three.js, and scrolling opens them before the page slides over. The gradient behind is a small shader that mixes the brand’s teal and blue in OKLab and follows the theme. The pointer is a port that plugs into whatever can be pressed. With reduced motion turned on, all of it is a still page with the same content and your own pointer. Touch screens keep theirs too.

The colors are named once, at the top of `app/globals.css`, each with its light and dark value. The logo is `public/logo.svg`, with `public/logo-dark.svg` for light backgrounds, and the browser tab icon is `app/icon.svg`. All three were redrawn from a picture of the brand card, so replace them with the official artwork if you have it.

Everything is set in Special Gothic, under the SIL Open Font License. See `src/fonts/OFL-special-gothic.txt`. Anybody, in `src/fonts`, is only used by the sections of the earlier homepage that aren't loaded.
