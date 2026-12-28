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
| The workspace | http://localhost:3000/app |
| API catalog and credentials | http://localhost:3000/app/providers |
| Benchmark assistant | http://localhost:3000/app/assistant |
| Workflow planner | http://localhost:3000/app/workflows |
| Demo health | http://localhost:3000/api/demo/health |

`npm run dev` starts Next.js and the private Python API. On first start it creates a gitignored `.env` from [.env.example](.env.example) with a unique local vault key. Keep that key stable. Add `GROQ_API_KEY` and restart to enable Groq. The live workspace uses a private browser cookie. The separate company examples use browser storage. To try the separate Node HTTP fixtures, use `npm run dev:fixtures`, or run `npm run dummy` and choose its URL on the Connection page.

Use **Providers → Configure** to store an API key in the encrypted vault for this browser. To use keys from `.env`, expand **Import development keys from .env** on that page, run the displayed command in the same Python environment, then refresh. Blank values are skipped. The import replaces existing keys for the specified providers. Shell variables take precedence.

Other commands: `npm test`, `npm run typecheck`, `npm run build`, and `npm run generate`, which rewrites `contract.schema.json` and the sample file.

## Deploy the demo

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
- For [Google Finance via SerpApi](https://serpapi.com/google-finance-api), save your [free-tier key](https://serpapi.com/pricing) under **Configure** or import `SERPAPI_API_KEY`. Ask the assistant to **Compare Yahoo and Google Finance**. Use a date within the past month and compare the close. Google chart points lack full OHLC data. Both integrations use Python libraries and require permission to use the data.
- For qualitative data without credentials, ask the assistant to **Compare Hacker News stories** or **Compare dictionary definitions**. The **News** and **Definitions** workflow templates show how to reuse metadata from one response.

## Try the live workspace

In **New evaluation**, drag a data source onto the graph or select it. **Save key and connect** stores a new key in this browser workspace’s encrypted vault. You can also add keys under **Workflows → Workload and sources**. Use **Providers → Configure** to test, replace or revoke an existing key.

Ask **Assistant** to “Compare Hacker News sources for 2,500 monthly inputs at 95% usable.” Groq can check readiness, estimate usage and build a draft. Check the actions in the answer, then open **Review benchmark draft**. On a completed benchmark, try “Price the routes and propose a monthly workflow.” Review the proposal before applying it to your graph.

In **Workflows**, drag cards to arrange them. Drag a teal dot to a highlighted destination to rewire the graph. Try connecting **Session rollup** to the 30-minute and daily outputs. The request count and estimate update automatically.

1. In **Evaluations**, choose **Simulate Yahoo and Alpaca** for a synthetic 200-row exercise with 60 held-out rows. Open **Route**, freeze the result and test it in **Evidence**. No keys or external calls are involved.
2. For public data, choose **New evaluation** or ask **Assistant** to compare ECB and Frankfurter. The default two dates require four requests at a configured cost of $0. Confirm input permissions, save, review spending and call limits, then approve. A smoke sample is too small for a recommendation.
3. To test a larger sample, upload CSV or JSON. Use a `date` column in YYYY-MM-DD format for FX. Optional fields include `segment`, `id` and an independent `truth_rate`. Set a holdout and allow at least 30 training inputs per segment. Check usage rights and quotas first.
4. Compare matched results in **Benchmark**, open **Workflow** to price alternative paths, and export reports and evidence. **Workflows** also includes weather, research, news, dictionary and book recipes with editable assumptions.

## Try the offline company examples

1. In **Connection**, select **Sample data in this browser**, then choose **New evaluation**.
2. Pick Larkfield, Mossbank and Ternway, then **Use the sample file**.
3. Confirm you may send the inputs, and save. Saving makes no calls.
4. Agree a spend cap and start. Watch the run, or cancel it.
5. On **Route**, move the target and see the cheapest route change in the picture. Select a stop to see its numbers, or a choice in the strip below to look at another route. Freeze one.
6. On **Evidence**, test it on the inputs that were set aside, and download the policy, the report and every attempt.

A fourth fake API, Quillgate, is running but not set up, so you can add a provider by hand under **Providers**.

The list starts with eight evaluations, one for each way things can turn out: a route that holds, one that misses, one not tested yet, no route that fits, too few inputs, a run stopped by its cap, one ready to run, and the two-provider example from section 5 of the brief.

After a finished benchmark, open **Workflow** to price a provider route with its evidence. The standalone workspace also includes equity and FX templates, editable wiring, baseline comparisons, workflow suggestions and JSON export. [Local planner](http://localhost:3000/app/workflows) · [Workflow design](docs/workflow-planner.md)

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
src/workspace/       The screens
src/workflow/        The graph planner and Python API client
backend/             FastAPI catalog, workflow engine and demo launcher
src/home/            The landing page
src/ui/              The route picture, charts and small shared parts
src/fields.ts        The fields providers are compared on
src/inputs.ts        Reads CSV and JSON files, in the browser
src/exports.ts       The report and the evidence file
dummy/engine/        Scoring, routes and the test on unseen inputs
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
- Keys go to the backend once and are in no response, report or file.
- Observed, estimated and production evidence are kept apart. There is no production evidence yet, and the site says so.

## Limits

The built-in demo isolates one private project per browser cookie. It has no account recovery or team roles. The dummy backend keeps its work in memory and the sample adapter keeps work until the tab closes.

The site is limited to three providers, five segments and 1,000 inputs, as the brief asks. The limits come from `GET /info`.

## Look

The design follows the Aegis site: flat charcoal, square corners, wide headlines, a graph at the center of the workspace. The logo, the teal and the words are Evolvio's own.

The colors are named once, at the top of `app/globals.css`. The logo is `public/logo.svg`, with `public/logo-dark.svg` for light backgrounds, and the browser tab icon is `app/icon.svg`. All three were redrawn from a picture of the brand card, so replace them with the official artwork if you have it.

Headlines are set in Anybody and everything else in Special Gothic, both under the SIL Open Font License. See `src/fonts/OFL-anybody.txt` and `src/fonts/OFL-special-gothic.txt`. The parcels on the landing page are drawn with three.js, which only loads there. With reduced motion turned on, that page is a still one with the same content.
