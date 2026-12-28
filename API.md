# The backend contract

What a backend has to do for this site to work with it. The dummy backend in `dummy/server` follows it, so you can run that next to yours and compare.

The exact shapes are in two places that always match:

- `src/backend/contract.ts`, with a comment on every field that needs one
- `contract.schema.json`, the same thing as JSON Schema. `npm run generate` writes it from the first. Pydantic models can be generated from it.

The site checks every response against the contract before using it. If something is off, the user sees which field is wrong.

## Basics

- JSON in and out, camelCase names, UTF-8. The one exception is the policy document, which uses the snake_case names from the brief because customers deploy it.
- Dates are ISO 8601 with a time zone. Money is in US dollars. Shares run from 0 to 1. Durations are in milliseconds.
- Any 2xx status is a success.
- Errors look like `{ "error": { "message": "Set a spend cap above zero." } }`. The message is shown to the user as it is, so write it for them and leave out anything internal. Use 404 when something doesn't exist and 422 when a request can't be done.
- The browser calls the backend directly. Allow the site's origin, the `Content-Type` header, and `GET`, `POST` and `OPTIONS`.
- A request is given up after 30 seconds.

A `Rate` is always a count, what it is out of, and a 95% interval for the share: `{ "count": 582, "of": 672, "low": 0.838, "high": 0.890 }`. The dummy uses Wilson intervals.

## Endpoints

| Method and path | Takes | Returns |
| --- | --- | --- |
| `GET /info` | | `Info` |
| `GET /providers` | | `{ "providers": Provider[] }` |
| `POST /providers` | `ProviderDraft` | `Provider` |
| `POST /providers/test-call` | `TestCallRequest` | `TestCall` |
| `GET /projects/{id}/evaluations` | | `{ "evaluations": EvaluationSummary[] }`, newest first |
| `POST /projects/{id}/evaluations` | `NewEvaluation` | `Evaluation` |
| `GET /evaluations/{id}` | | `Evaluation` |
| `POST /evaluations/{id}/runs` | `{ "spendCap": 25 }` | `Run` |
| `GET /runs/{id}` | | `Run` |
| `POST /runs/{id}/cancel` | | `Run` |
| `GET /runs/{id}/cases` | | `Cases` |
| `POST /runs/{id}/optimize` | `OptimizeRequest` | `Optimization` |
| `GET /policies/{id}` | | `Policy` |
| `POST /policies/{id}/validate` | | `Policy` |
| `GET /runs/{id}/additions` | | `Additions` |
| `POST /runs/{id}/additions` | `{ "providerId": "…", "spendCap": 5 }` | `Run` |
| `POST /runs/{id}/branch` | `{ "providerIds": ["…", "…"] }` | `Evaluation` |
| `POST /benchmarks` | `{ "providerId": "…", "spendCap": 5 }` | `Run` |

The six the brief names are here under the same paths. The rest are what the screens need around them.

### `GET /info`

The first request the site makes. The site uses the first project in the list, and enforces the limits before sending anything.

`fake` must be `false` as soon as any provider behind the backend is real. When it is `true`, every screen says the results are made up.

The built-in demo includes an optional `subscription` in `Info`. It contains the active `tier`, the two `plans`, the UTC `date` and `agentUsed`. `POST /subscription` with `{"tier":"pro"}` or `{"tier":"free"}` returns the updated subscription and preserves daily usage. This demo toggle never charges a payment method. See [plan limits](README.md#try-free-and-pro).

### Providers

`ProviderDraft` is the only place a key ever appears. Store it as a secret, and answer with `credential: "set"`, `"missing"` or `"not_needed"`.

`endpoint` is a GET address with the changing parts in braces, such as `https://api.example.com/companies?domain={domain}`. `mapping` says where each field sits in the response, with dots for nesting: `company.name`.

`POST /providers/test-call` makes one real call and saves nothing. `paths` lists every place in the response that holds a value, which the site uses to suggest a mapping.

### Creating an evaluation

This freezes everything a result depends on: providers with their prices and mappings, the rules, the inputs and the split. It makes no paid calls. Later changes to a provider must not reach an evaluation that exists.

- Remove repeated inputs and report how many in `duplicatesRemoved`.
- Split by `entity`, taking the same share at random from every segment, or by `time`, setting the newest aside.
- `estimate` is what a full run costs if every call is charged once. The user agrees a cap based on it.
- Refuse `checks_and_truth` when no input has a known answer.

### Runs

`POST /evaluations/{id}/runs` starts paid calls and returns at once. The site asks `GET /runs/{id}` every second until the status is `done`, `stopped` or `failed`.

```
queued -> running -> done
                  -> stopped   (stopReason: cancelled or spend_cap)
                  -> failed    (error: what went wrong)
```

- Every provider gets every input. Record every attempt, including the ones that fail.
- Reserve the price of a call before sending it, and count calls in flight. A run must never spend more than `spendCap`.
- Retry once, and only after a rate limit. Both attempts count toward time and cost.
- Cancelling stops new calls, and answers once the ones already out have finished.
- `benchmark` must be there when the status is `done`. It covers the training inputs only.
- Refuse a second run once one has finished. A stopped or failed run can be started again.

### Cases

`Cases` holds one record per input, with what each provider said. Until a frozen route has been tested, leave out the set-aside inputs and give their number in `withheld`. The site can't enforce this, so the backend has to.

Two fields on each observation are easy to mix up:

- `passedChecks` uses only what a production system would know: it answered, it was readable, and the required fields are filled in. It alone decides whether a second provider is called.
- `outcome` also uses the known answer. Only `usable` counts toward a target. When the answer isn't known, the outcome is `unverified`, not `usable`.

### Optimize

Works on recorded answers and makes no calls, so it can be asked again with any goal. The site asks each time a slider settles, so aim for well under a second.

- Compare each allowed provider alone and each ordered pair, for every segment, using the training inputs only.
- `best` and `segments` are always there. With `no_route` they describe the closest choice, and `nearest` lists single changes that would make the goal reachable.
- Use `not_enough_data` when a segment is too small. The dummy needs 30 inputs in each.
- Time for a pair is measured per input, both calls together. Don't add up two providers' 95th percentiles.
- `routes` holds a route for every segment, chosen by hand. Work everything out for that one instead. Refuse to save it when it misses the goal.
- With `save: true`, freeze the route as a new policy version and return it. Saving the same route again returns the same policy. Refuse when no route was found.

### Policies

A policy never changes once it is frozen, except that testing it fills in `validation` and `status`.

`POST /policies/{id}/validate` replays the route on the set-aside inputs, from recorded answers, without new calls. Testing twice returns the first result.

- `holds`: every limit was met, and the interval doesn't reach far below the target
- `missed`: at least one limit was not met
- `inconclusive`: the limits were met, but there were too few inputs to be sure

`reasons` are shown as they are, most important first. `comparisons` set the route against the best single provider and the best fallback used everywhere, on the same inputs, with paired intervals.

`document` is what the customer downloads and deploys. The backend never switches any traffic.

### Providers added after a run

These let people try another provider without running everything again. A backend can leave them out. If `GET /runs/{id}/additions` answers 404, the site hides them, and wiring by hand still works.

- `POST /runs/{id}/additions` benchmarks one more provider on exactly the inputs a finished run used, set-aside ones included. It is a `Run` of its own, with its own cap, and can be watched and cancelled like any other. Leave it out of the list of evaluations. The finished run must not change.
- `GET /runs/{id}/additions` puts the run and its finished additions together. `benchmark` covers all of them on the same training inputs. `cases` never includes a set-aside input.
- `POST /runs/{id}/branch` makes a new evaluation from recorded answers, without calls. Set-aside inputs stay set aside and withheld. If they have already been used for a test, they can't be a fair one again, so count them as training and set nothing aside.
- `POST /benchmarks` does one provider by itself, on inputs the backend chooses, for a workflow that has no run behind it.

`ownApis` in `Info` says whether `POST /providers` is open to people.

## Before real providers are connected

The dummy backend skips these, because it can only reach its own fake APIs.

- **Sign-in.** The contract has none yet. Add it to the HTTP adapter's `call` function and to every endpoint, and check that each id belongs to the person asking.
- **Outgoing addresses.** Users type in provider addresses, so a real backend will be asked to call them. Allow `https` only, refuse private and local addresses after looking up the name, and don't follow redirects.
- **Keys.** Keep them in a secret store, and out of logs, errors and traces.
- **Customer data.** Inputs and known answers can be personal data. Decide how long they are kept and who may see them.
- **HTTPS**, and a limit on how often each person can start runs.

## Testing yours

`test/contract.test.ts` runs the same checks against both adapters. They create evaluations, start runs and use the dummy's starting data, so point them only at a test system, never at one with real providers.
