# ARTEX vs Mizan Chain database

The schema, operator scripts and fixture tests for case study 01's Supabase Postgres database. The raw import stays in its own schemas (`defender_xdr`, `elastic`, `law_mizan_soc`, `entra`, `azure` and others). The site reads only `aftershock_curated`, as the `aftershock_vercel_reader` role, through `api/datasets.ts` and `src/lib/datasets/supabase-search.ts`. Object names keep the `aftershock_` prefix from the Aftershock app, where this database was first built.

Keep `aftershock_curated` out of the [Supabase Data API's exposed schemas](https://supabase.com/docs/guides/api/securing-your-api). The site uses a server-only Postgres connection. The Supabase publishable key neither provides nor is needed for access.

Files in `migrations/` are applied history. Add a new migration for any change; never edit one.

## Connection

The function connects with two Vercel variables, named in `src/lib/datasets/registry.ts`:

- `ARTEX_SUPABASE_DATABASE_URL`: the reader through the Supabase transaction pooler, `aws-<n>-<region>.pooler.supabase.com` port 6543, user `aftershock_vercel_reader.<project ref>`, database `postgres`. It is a secret.
- `ARTEX_SUPABASE_DATABASE_CA`: the project's public CA certificate, PEM.

Set them in Vercel only. The function refuses any other host, port or user, and a missing CA. A `localhost` connection string works outside production for fixture databases.

## Event index: every raw record, parsed in the inspector

The evidence is synthetic, public lab data, so the site shows every stored field. Search and the event inspector read `aftershock_curated.events`. It holds one row per raw record from the registered raw tables (149 from the Azure and Elastic exports and 32 Zeek and Suricata tables, `20261210180000`), with normalized search columns and a pointer back to the stored document. Opening a result calls `GET /api/datasets/artex-mizan-chain/event?id=<source>-<raw id>`. The server reads that one document through `aftershock_curated.event_document` and parses it with `src/lib/datasets/event-fields.ts`. There are no per-table views: every populated field is returned, labeled and grouped, and unknown fields land in "Other fields".

| Object                                | Purpose                                                                                                                                                                                                                          |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event_sources`                       | Registry of raw tables: `source` (`azure`, `elastic` or `network`), `dataset`, `family`, default `event_type`, `priority`. Add a row to index a new raw table.                                                                   |
| `events`                              | Search index. `observed_at`, `host`, `user_name`, `process`, `parent_process`, `command_line`, process IDs, IPs, `event_type`, `event_code`, `event_action`, the first 2,048 characters of `message`, and `(source_id, raw_id)`. |
| `event_counts`, `event_counts_hourly` | Minute and hour rollups. Facets use them when every filter is a rollup column.                                                                                                                                                   |
| `catalog_index`                       | Tool-name catalog leads (LOLBAS, GTFOBins, LOLRMM) by executable name.                                                                                                                                                           |
| `event_index_ranges`                  | Work queue of raw id ranges.                                                                                                                                                                                                     |
| `normalize_event`                     | The single field mapping for all shapes (Elastic ECS, Log Analytics, Defender, Graph). Zeek and Suricata records go to `normalize_network_event`.                                                                                |

The reader can select the index, its rollups and the registry, and can call `event_document`. It has no grant on any raw schema. `search_events` runs with its owner's rights (`20261210040000`). Under row-level security the planner ignores column statistics for operators that are not leakproof, such as LIKE. It then sent common words like `powershell` through the trigram index and timed out. The reader sees the same rows either way, because its policies are `USING (true)`, and the tables keep forced row-level security.

### Fill and rerun the index

Run these as the database operator in the Supabase SQL editor. Each step is idempotent and safe to repeat.

```sql
-- 1. The incident window for sources up to a registry priority (1 = Windows
--    Security, Sysmon, PowerShell, Defender device tables; 9 = everything).
--    Repeat until it returns 0.
select aftershock_curated.queue_event_window('2026-12-06 18:42+00', '2026-12-07 00:06+00', 'incident window',
  10::smallint, 20::smallint, 80, 200, 50000, 9::smallint);

-- 2. Every raw id not yet queued: the rest of each table and anything a later
--    import added. The aftershock-queue-new-rows job (20261210181000) runs this
--    every five minutes, so by hand it is only needed while that job is paused.
select aftershock_curated.queue_event_gaps(50::smallint, 'all rows', 9::smallint);

-- 3. The background job drains the queue (schedule-event-index.sql).
--    Or drain it by hand:
call aftershock_curated.refresh_event_index(50, 5000);
```

Progress:

```sql
select label, priority, count(*) filter (where done_at is null) as pending_ranges,
       sum(hi_id - next_id + 1) filter (where done_at is null) as pending_ids, sum(next_id - lo_id) as processed_ids
from aftershock_curated.event_index_ranges group by label, priority order by priority;
```

After a rerun, update `stats` (and `period` if it changed) in `src/lib/datasets/registry.ts` and the counts in [../README.md](../README.md).

**Status on 2026-12-10.** The import tracked in `meta.files` finished at 22:27 UTC on 2026-12-09: 34,800,474 rows from 497 files, plus 16 empty files. The backfill drained at 03:27 UTC on 2026-12-10, so every row with a timestamp (34,799,926) is indexed. The 548 rows without `ts` are skipped: Azure resource state, Entra `state_*` tables and Exchange mailboxes have no event time, and 27 Exchange message-trace rows carry `Received` in the document but were loaded without `ts`. The Zeek and Suricata import (533 files, 3,961,421 rows) landed at 17:12–17:44 UTC on 2026-12-10; its 3,946,380 timed rows were indexed by 19:25 UTC, for 38,746,306 events in all. Later imports into registered tables are queued by `aftershock-queue-new-rows` (below); new tables still need a registry row and a mapping.

**Compute.** Micro ran out of disk IO burst during the backfill and indexing fell to about 3,000 records a minute. The project moved to XL from 00:59 to 03:30 UTC on 2026-12-10, with the job at `refresh_event_index(50, 5000)`, and indexed about 150,000–300,000 records a minute. It returned to Micro with the job at `refresh_event_index(35, 1000)`, then moved to XL again at 18:43 UTC on 2026-12-10 for the network backfill and the imports that follow, with the job at `refresh_event_index(50, 5000)`; on XL the network backfill ran at about 120,000 records a minute. Use `(35, 1000)` whenever the project is on Micro. For a large import, scale up first (Settings → Infrastructure; Postgres restarts for a few minutes each way), raise the job with `select cron.alter_job(<job id>, command := 'call aftershock_curated.refresh_event_index(50, 5000)')`, and reverse both afterwards. On Micro with all 34.8M events (`events` and its indexes are 36 GB), filters, rare words, IPs and pivots answer in 0.5–2 s. Counts for the default window and common words over wide windows can exceed the 4.5 s limit when the disk IO balance is spent.

**Rebuild after a normalizer change.** Pause the job (`select cron.unschedule('aftershock-event-index')`) and wait for the running call to finish. Then follow `reindex-event-sources.sql` for the affected raw schema: remove that schema's rollups and index rows, then requeue its ranges. Reschedule the job afterwards with `schedule-event-index.sql`. Pausing matters: the job keeps indexing while you delete, and rows it adds in between would leave the rollups out of step. To rebuild everything, truncate `events`, `event_counts`, `event_counts_hourly` and `event_index_ranges`, set `event_sources.indexed_rows` to 0, then queue again.

### Network sensors: Zeek and Suricata

`20261210180000` registers 32 of the 36 tables in the `network` schema (source `network`, family `network-sensors`, source IDs 150–181). They hold the Zeek logs and Suricata outputs from the pcap captures of every lab host, 3,946,380 rows imported on 2026-12-10. The raw `host` column of these tables names the capture point; `normalize_event` receives only the document, so the index host comes from the traffic instead (below).

`normalize_event` keeps its body byte for byte. It gains one guard and one `UNION ALL` branch: a dataset named `zeek.*` or `suricata.*` goes to `normalize_network_event`, everything else takes the original path. The mapping is per table, never per file, so later imports into the same tables need no change. A new table whose name starts with `zeek_` or `suricata_` needs only a registry row; it gets the addresses, `uid`, a default type and a generic message until a branch is written for it.

| Column           | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host`           | The lab host that owns the originating address, else the responding address (`lab_host`: 10.10.0.4 egress01, .1.10 dc01, .1.15 fs01, .1.20 web01, .1.25 ca01, .1.30 lnx01, .2.10–.2.16 ws01–ws07, .3.10 k8s01, .3.11 k8s02). Empty for internet, Kubernetes pod (10.42/16), gateway and sensor-only records.                                                                                                                                                      |
| `srcip`, `dstip` | `id.orig_h` and `id.resp_h` (Zeek), `src_ip` and `dest_ip` (Suricata), the address in `host` for the inventory logs, the endpoints of a `fast.log` line.                                                                                                                                                                                                                                                                                                          |
| `user`           | Kerberos client name before the `/`, NTLM `username`, RDP cookie, PostgreSQL `user`, Suricata `krb5.cname`.                                                                                                                                                                                                                                                                                                                                                       |
| `trace`          | Zeek `uid` (`id` for OCSP and PE, the fingerprint for X.509), Suricata `flow_id`. One `uid` pivots across conn, dns, ssl, http, files and the rest.                                                                                                                                                                                                                                                                                                               |
| `type`           | `network` (conn, flow, ntp), `dns`, `web` (http), `tls` (ssl, quic), `file` (files, smb_files, pe, fileinfo), `kerberos`, `sign-in` (ntlm), `directory` (ldap), `rpc`, `smb`, `remote-access` (ssh, rdp), `database`, `alert` (notice, fast, eve alert), `anomaly` (weird, analyzer), `certificate` (x509, ocsp), `network-inventory` (known hosts and services, software), `metrics`, `sensor`. `tls`, `rpc`, `smb`, `database`, `anomaly` and `sensor` are new. |
| `code`           | conn `conn_state`; DNS response code name; HTTP status; TLS version; file MIME type; Kerberos `error_msg`; DCE-RPC endpoint; LDAP result; Suricata `signature_id` for alerts; known service port.                                                                                                                                                                                                                                                                 |
| `action`         | DNS query type; HTTP method; Kerberos request type; DCE-RPC operation; notice `note`; Suricata `alert.action` (`allowed` or `blocked`), or the EVE `event_type` when there is no verb.                                                                                                                                                                                                                                                                            |
| `message`        | A short line, for example `DNS A example.com -> 1.2.3.4`, `HTTP GET host/uri 200`, `TLS server.name TLSv12`, `TCP ssl 10.10.1.30:37738 (lnx01) -> 10.10.3.11:10250 (k8s02) SF`, or the Suricata signature and category. Lab hosts are named beside their addresses, so a bare `k8s02` also finds traffic that reached it.                                                                                                                                         |

Process, parent, command line and process IDs stay empty: these logs describe traffic. Zeek writes `ts` as epoch seconds; the index uses the raw `ts` column. Not registered, with reasons: `zeek_loaded_scripts` (12,364 rows, no time, a list of script paths), `suricata_stats` (2,638 text lines of counters, 2,608 without a time, and the 30 timed ones are `Date:` headers), `capinfos` (20 rows) and `session_to_blob` (19 rows) (pcap file metadata with no time column; `capinfos` rows carry the capture's first and last time as text, so it could be registered later with its own branch). Registered with low priority 6 because they carry times and can explain a gap in the capture: `zeek_packet_filter`, `zeek_stats`, `zeek_capture_loss` and `suricata_engine`. Planner statistics show no untimed rows in the 32 registered tables (the text-format Suricata `fast` and `engine` tables were counted exactly), so no row is skipped. After a table with no `ts` starts receiving timed rows, register it the same way.

Backfill: run `queue-network-sources.sql` once, after the migration. It queues the 32 sources at priority 40 through `queue_event_range` and then the job drains them. About 3.95 million events add about 4 GB to `events` and its indexes. On Micro with the spent IO balance, indexing runs near 3,000 records a minute (about 22 hours); scale to XL first as the 2026-12-10 backfill did (about 15–25 minutes).

### Queue later imports automatically

`20261210181000` adds `aftershock_curated.queue_new_event_rows()` and the pg_cron job `aftershock-queue-new-rows`, every five minutes. The function calls `queue_event_gaps(50, 'new rows')`, so every id above a source's queued ranges is queued, and the existing `aftershock-event-index` job indexes it. A run costs one `max(id)` probe per registered table (about 2 ms cold on the largest) plus a read of that table's rows in `event_index_ranges`; measured with 181 sources and 87 ranges each, it takes 8 ms warm and 30 ms when it queues. It never reads raw rows, so it fits under the two-minute `statement_timeout`. A loader transaction holds ROW EXCLUSIVE on its raw table until it commits; while any registered raw table is locked that way the run queues nothing and the next run takes the whole gap. Without that check, a chunk could be indexed before rows with lower ids committed and those rows would never be queued. Pause it with `select cron.unschedule('aftershock-queue-new-rows')`; migrations re-create it. The index still lags an import by the refresh job's speed, not by the queue.

### Search behavior

Substring searches (`command:whoami`, bare words) go through one trigram index on `aftershock_curated.search_text(...)`, the event's text fields joined with a separator. The field's own predicate then keeps matches exact. Exact matches on host, process, type and code read their own (column, time) indexes from `20261210020000`. Exact matches on the other text fields (`user=`, IPs, PIDs, trace) also go through the trigram index. The planner cannot tell a common substring from a rare one, so a page that uses the trigram index first walks the time index for 1.5 s with bitmap scans off. Common words like `conhost` fill a page that way. If the walk runs out of time, the word is rare, and the trigram index gets the remaining 3 s. Bare words search event fields; match a log name with `dataset:` or `source:`. Exact-match and existence filters on host, process, source, dataset, family, type and code read the rollups over any window. Filters on other fields (user, command line, IPs, message, PIDs, trace) and bare words count matching events directly. When counting exceeds the time limit, the page of results still returns and the counts show as unavailable. A page query that itself exceeds the limit returns a "narrow the time range" message.

### Build indexes on a live table

`CREATE INDEX CONCURRENTLY` cannot run inside the SQL editor's transaction and can outlast its two-minute request limit. Run it from a one-off pg_cron job instead. pg_cron jobs connect as `postgres` and inherit the instance's two-minute `statement_timeout` from the server configuration, so a longer build is cancelled and leaves an invalid index behind. Raise the limit on the `postgres` role just before the job starts, then reset it once the build is running: role settings apply when a session connects, so only the build session keeps the longer limit. When `pg_index.indisvalid` is true, unschedule the job and analyze the table so the planner has statistics for the new index. The migration's `CREATE INDEX IF NOT EXISTS` is then a no-op.

```sql
alter role postgres set statement_timeout = '3h';
alter role postgres set maintenance_work_mem = '128MB';
select cron.schedule('aftershock-build-index', '* * * * *',
  $cmd$create index concurrently if not exists <name> on aftershock_curated.events (...)$cmd$);
-- After the next minute starts, once the build shows here:
select pid, phase, blocks_done, blocks_total from pg_stat_progress_create_index;
alter role postgres reset statement_timeout;
alter role postgres reset maintenance_work_mem;
-- When the index is valid:
select cron.unschedule('aftershock-build-index');
analyze aftershock_curated.events;
```

Build one index at a time: concurrent builds on the same table wait on each other. A cancelled build leaves an invalid index that `IF NOT EXISTS` then skips. Drop it from its own one-off job (`drop index concurrently if exists aftershock_curated.<name>`) before building again.

The migrations' plain `CREATE INDEX` statements block the refresh's inserts but not searches, so one job can also apply a whole migration in a single transaction. Migrations `20261210020000` and `20261210030000` were applied that way on 2026-12-10, on XL compute, in about six minutes. The job's command ended with the two history rows and `select cron.unschedule('<job>')`, so only a successful run removes the job. While a multi-statement command runs, `cron.job_run_details` can already show `succeeded` with an early statement's result. Watch `pg_stat_activity` instead. As a guard against a second run, set the job inactive once it starts (`select cron.alter_job(<id>, active := false)`); the final `cron.unschedule` still removes it.

## Earlier projections

Migrations `20261209193348` through `20261209210300` built curated projections for the first Aftershock release: `observations` and `observation_counts`, Windows sign-in, process-creation and PowerShell 4104 context, Defender network inventory, process observations and stream catalog, and the unified search views. The site does not read them. They remain because the migrations are applied history, and the scripts below still refresh and test them. The script that seeded `observations` (`scripts/seed-supabase-defender.mjs`) stayed in the Aftershock repository, along with the release steps for these projections. `test.sh` exercises the writer's annotation grants directly.

`aftershock_curated_writer` stays `NOLOGIN`. Give it a login and grants only for an approved replay, then revoke the grants, restore `NOLOGIN` and clear its password.

| Script                                                                       | Refreshes                                                                                                                                                |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refresh-defender-data.sql`                                                  | Defender stream catalog, network inventory and process observations, in one repeatable-read transaction                                                  |
| `refresh-windows-signin-context.sql`                                         | Windows sign-in cohorts from the Azure/Sentinel `SecurityEvent` feed                                                                                     |
| `refresh-event-inspector.sql`                                                | Process-creation context, then PowerShell 4104 context in hourly slices across the incident window                                                       |
| `refresh-windows-process-context.sql`, `refresh-powershell-4104-context.sql` | The two projections `refresh-event-inspector.sql` runs. Bound a 4104 refresh with `aftershock.powershell_4104_from` and `aftershock.powershell_4104_to`. |

Run them as the database operator with an existing authorized connection, for example `psql -X --file datasets/artex-mizan-chain/supabase/refresh-defender-data.sql`. The two drivers include their parts with `\ir`, so they run from any directory. Never grant the reader access to a raw schema for a refresh.

## Verify

Each script starts its own disposable Postgres in Docker, applies the real migrations and roles, and removes the container on exit. They need Docker and the `postgres:17-alpine` image (`docker pull postgres:17-alpine` once; the scripts never pull). Run them from any directory.

```bash
bash datasets/artex-mizan-chain/supabase/test-event-index.sh    # migrations, normalizer (including Zeek and Suricata), queue, cron wrapper, rollups, replay, reader grants
bash datasets/artex-mizan-chain/supabase/test-event-search.sh   # search, paging, facets and inspector over the real migrations
node --test tests/datasets/event-fields.test.ts                 # parser on real sample records (tests/datasets/fixtures/raw-events.json and network-events.json)
```

`test-event-search.sh` runs `tests/datasets/supabase-search.test.ts` against the fixture, so run `npm ci` first.

The earlier projections:

```bash
bash datasets/artex-mizan-chain/supabase/test.sh                          # observations, roles, grants, sign-in context, network inventory
bash datasets/artex-mizan-chain/supabase/test-defender-process.sh
bash datasets/artex-mizan-chain/supabase/test-defender-stream-catalog.sh
bash datasets/artex-mizan-chain/supabase/test-powershell-4104-context.sh
bash datasets/artex-mizan-chain/supabase/test-windows-process-context.sh
bash datasets/artex-mizan-chain/supabase/test-unified-inspector-search.sh
```
