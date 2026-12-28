# Evolvio web

The frontend for the Evolvio MVP, Part I of the product brief. It takes someone from a file of their own inputs to a tested route: which data provider to call first, which one steps in when that fails, and what it costs.

Every company, provider and result in this project is made up. The arithmetic is real.

## Run it

You need Node 24 or later.

```
npm install
npm run dev
```

| What | Where |
| --- | --- |
| The site | http://localhost:3000 |
| The workspace | http://localhost:3000/app |
| The dummy backend | http://localhost:8787 |
| The fake provider APIs | http://localhost:8788 |

`npm run dev` starts all three. To run them apart, use `npm run dev:web` and `npm run dummy`. All of them listen on this computer only.

Other commands: `npm test`, `npm run typecheck`, `npm run build`, and `npm run generate`, which rewrites `contract.schema.json` and the sample file.

## Try the whole flow

1. Open the workspace and choose **New evaluation**.
2. Pick Larkfield, Mossbank and Ternway, then **Use the sample file**.
3. Confirm you may send the inputs, and save. Saving makes no calls.
4. Agree a spend cap and start. Watch the run, or cancel it.
5. On **Route**, move the target and see the cheapest route change in the picture. Select a stop to see its numbers, or a choice in the strip below to look at another route. Freeze one.
6. On **Evidence**, test it on the inputs that were set aside, and download the policy, the report and every attempt.

A fourth fake API, Quillgate, is running but not set up, so you can add a provider by hand under **Providers**.

The list starts with eight evaluations, one for each way things can turn out: a route that holds, one that misses, one not tested yet, no route that fits, too few inputs, a run stopped by its cap, one ready to run, and the two-provider example from section 5 of the brief.

## Where the data comes from

The screens only know the `Backend` interface in `src/backend/contract.ts`. Two adapters implement it:

| Adapter | File | What it does |
| --- | --- | --- |
| Sample | `src/backend/sample.ts` | Runs the dummy service inside the browser. No server needed. |
| HTTP | `src/backend/http.ts` | Talks to any server that follows [API.md](API.md), and checks every response against the contract. |

Choose one on the **Connection** page. The default is `NEXT_PUBLIC_API_URL` when it is set, and sample data when it isn't. If a backend fails, the site shows the error. It never swaps in sample data.

**To connect the real backend**, build the 14 endpoints in API.md, allow this site's origin, and enter the address on the Connection page. No screen needs to change. If your API looks different, write a third adapter that returns the same types, add it to `createBackend` in `src/backend/index.ts`, and add it to the list at the top of `test/contract.test.ts`.

## How it is laid out

```
app/                 Pages. Thin: each one renders a screen from src.
src/backend/         The contract, both adapters, and the saved connection
src/workspace/       The screens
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

The dummy backend keeps its work in memory, so restarting it brings back the eight starting evaluations. The sample adapter keeps work until the tab is closed. There is no sign-in, and one project. Those belong to the real backend.

The site is limited to three providers, five segments and 1,000 inputs, as the brief asks. The limits come from `GET /info`.

## Look

The design follows the Aegis site: flat charcoal, square corners, wide headlines, a graph at the center of the workspace. The logo, the teal and the words are Evolvio's own.

The colors are named once, at the top of `app/globals.css`. The logo is `public/logo.svg`, with `public/logo-dark.svg` for light backgrounds, and the browser tab icon is `app/icon.svg`. All three were redrawn from a picture of the brand card, so replace them with the official artwork if you have it.

Headlines are set in Anybody and everything else in Special Gothic, both under the SIL Open Font License. See `src/fonts/OFL-anybody.txt` and `src/fonts/OFL-special-gothic.txt`. The parcels on the landing page are drawn with three.js, which only loads there. With reduced motion turned on, that page is a still one with the same content.
