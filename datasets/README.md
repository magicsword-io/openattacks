# Datasets

OpenAttacks Datasets publish searchable attack telemetry next to the catalog. Each dataset is a numbered case study: the logs from one documented attack or exercise, indexed so anyone can search them, open every record and compare the evidence with the published account.

| Case study | Dataset                                                               | Publisher   | License      |
| ---------- | --------------------------------------------------------------------- | ----------- | ------------ |
| 01         | [ARTEX vs Mizan Chain](artex-mizan-chain/README.md) (AIR-DS-2026-001) | Renzon Cruz | CC BY-NC 4.0 |

More case studies will follow. The site lists them at [`/datasets/`](https://openattacks.ai/datasets/).

## How it works

| Path                                                  | Purpose                                                                                                                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/lib/datasets/registry.ts`                        | The single list of datasets: case-study number, name, credit, license, sources, related tools, indexed period, default search window, stats and database variable names. |
| `src/pages/datasets/`                                 | Prerendered pages: the `/datasets/` hub, the search explorer at `/datasets/<id>/` and case notes at `/datasets/<id>/case/`.                                              |
| `src/components/datasets/`, `src/styles/datasets.css` | The explorer markup, hub cards, pill rail and case notes, with styles scoped to dataset pages.                                                                           |
| `src/lib/datasets/explorer-client.ts`                 | The explorer's browser script, loaded by `DatasetExplorer.astro`.                                                                                                        |
| `src/lib/datasets/`                                   | Query language, Postgres search, export, the inspector's record parser, starter queries and display helpers.                                                             |
| `api/datasets.ts`                                     | One Vercel Node function. `vercel.json` rewrites `/api/datasets/*` to it.                                                                                                |
| `datasets/<id>/`                                      | Documentation, case review and the database migrations, operator scripts and fixture tests for one dataset.                                                              |
| `tests/datasets/`                                     | Node tests for the query language, search, export and record parser.                                                                                                     |

The site stays static. Dataset pages are built into `dist/` with the rest of the catalog, and every internal link goes through `href()`, so `BASE_PATH` builds work. In the browser the explorer calls `/api/datasets/<id>/<endpoint>`. The function looks up `<id>` in the registry, connects as that dataset's read-only Postgres role and returns JSON, CSV or JSONL. An unknown dataset or endpoint returns 404, and any method other than GET returns 405. Each function instance runs at most six queries and one export at a time. Beyond that it returns 429 with `Retry-After`.

The function imports its modules with explicit `.ts` specifiers, so Node's type stripping can run the tests. `rewriteRelativeImportExtensions` in `tsconfig.json` makes `@vercel/node` rewrite them to `.js` when it compiles the function; without it the deployed function fails with `ERR_MODULE_NOT_FOUND`. `tests/vercel-redirects.test.mjs` checks that setting and the rewrite.

The API contract and query language for each dataset are in its own README.

## Server environment

The function needs two variables per dataset. The registry's `database` block names them. Case study 01 uses:

| Variable                      | Value                                                                                                                                                |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARTEX_SUPABASE_DATABASE_URL` | Secret. The read-only reader's connection string through the Supabase transaction pooler (port 6543, user `aftershock_vercel_reader.<project ref>`). |
| `ARTEX_SUPABASE_DATABASE_CA`  | The Supabase project's public CA certificate, PEM.                                                                                                   |

Set them in the Vercel project only. Never commit them, put them in a tracked `.env` file, or expose them to browser code. The function accepts only the reader user on a Supabase pooler host at port 6543 with a CA. A `localhost` connection string is accepted outside production for fixture databases.

Without the variables the pages still render. A Vercel deployment (or `npm run dev`) without them answers 503 with a not-configured status, and the explorer says live search is not connected. Copies with no function (GitHub Pages, `astro preview` and the static server Playwright uses) get 404, and the explorer says live search is not available here.

## Local development

```sh
npm ci
npm run dev
```

`npm run dev` serves the dataset pages and mounts the API at `/api/datasets/*`. Without the variables, search shows the unavailable state. To search real data, export the two variables in the shell that starts the dev server.

`npm test` includes `tests/datasets/*.test.ts`. Run `node --test tests/datasets/*.test.ts` on its own for the query language, export and record parser; it needs no build.

The database tests start a disposable Postgres in Docker with the dataset's real migrations and roles. They need Docker and the `postgres:17-alpine` image (`docker pull postgres:17-alpine` once; the shell scripts never pull).

```sh
bash datasets/artex-mizan-chain/supabase/test-event-index.sh    # migrations, normalizer, rollups, reader grants
bash datasets/artex-mizan-chain/supabase/test-event-search.sh   # search, paging, facets and inspector over the migrations
ARTEX_TEST_POSTGRES=1 node --test tests/datasets/query-postgres.test.ts   # compiled queries on Postgres
```

## Add a case study

1. **Review the data.** Confirm the license allows public redistribution and search, note its attribution and use terms, and confirm the release holds no live victim data or real credentials. The [sourcing rules](../CONTRIBUTING.md#sourcing-rules) apply to datasets too.
2. **Create `datasets/<id>/`.** Use a lowercase, hyphenated id. Add a `README.md` with provenance, credit, license, what is indexed, query notes, API examples and what the evidence does not establish. Put migrations and operator scripts in `datasets/<id>/supabase/`. Never edit a migration that has been applied.
3. **Load and index the data.** Give the site a dedicated reader role that can read only the search index and records, never the raw import schemas. The search code expects the event index in [`artex-mizan-chain/supabase/migrations/`](artex-mizan-chain/supabase/migrations/). Reuse that shape, or extend `src/lib/datasets/` and its tests for a different one. Verify counts before publishing.
4. **Add a registry entry** in `src/lib/datasets/registry.ts` with the next `caseStudy` number, credit, license, sources, tools, period, default window, stats and `database` variable names. The hub card, pill rail, dataset pages and tool-page links come from it. The "Coming soon" pill and hub card move to the next number automatically (`dataset-format.ts`); update the "case study 02" expectations in `tests/browser/datasets.spec.ts`.
5. **Set the variables in Vercel** for Production and Preview. Do not commit them.
6. **Check the result.** Run `npm run check`, `npm run build`, `npm test` and `npm run test:browser`, plus the dataset's database tests. Open `/datasets/<id>/` at phone width in light and dark themes, with and without the variables.

## Licensing and attribution

Each dataset keeps its publisher's license. The Apache 2.0 license on OpenAttacks covers the site code, not the telemetry.

- Credit the publisher by name on the dataset's pages, in its registry entry and in its README, with links to the original release and write-up.
- State the license wherever the data is offered, including the API documentation. Set `license.terms` in the registry: every API response body and every exported row carries the credit and terms (`datasetLicense()` in `registry.ts`), not only the README.
- Exports are samples of at most 500 rows with no cursor. Do not add a bulk download: publishers may license commercial use of the full dataset separately.
- Follow the license's conditions. Case study 01 is CC BY-NC 4.0: attribution required, non-commercial use only.
- Say what OpenAttacks changed. The site normalizes fields for search and shows each original record unchanged in the inspector.
- Publish only data the publisher released for public use. If the terms are unclear, ask the publisher before indexing.
