# ARTEX vs Mizan Chain

Case study 01. Search it at [openattacks.ai/datasets/artex-mizan-chain/](https://openattacks.ai/datasets/artex-mizan-chain/) and read the [case notes](https://openattacks.ai/datasets/artex-mizan-chain/case/).

Renzon Cruz built Mizan Chain to look like a small company: fifteen Windows and Linux VMs with identity, a customer application, Microsoft 365, Kubernetes and simulated employees generating normal activity. The ARTEX agentic framework was then pointed at it, with response set to alert-only. OpenAttacks indexes the published logs so every record can be searched and opened with every field its source logged. The evidence is synthetic lab data, so nothing is withheld.

## Credit and license

- **Author:** Renzon Cruz
- **Dataset:** AIR-DS-2026-001, [ARTEX vs Mizan Chain on Hugging Face](https://huggingface.co/datasets/r3nzsec/air-ds-2026-001-artex-mizan-chain)
- **Write-up:** [ARTEX vs Mizan Chain](https://www.agenticir.si/research/artex-vs-mizan-chain)
- **License:** [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)

The dataset is Renzon Cruz's work. It is licensed for non-commercial use only, with attribution. When you use the data, the API or an export, credit it as:

> ARTEX vs Mizan Chain (AIR-DS-2026-001) by Renzon Cruz, licensed CC BY-NC 4.0.

OpenAttacks normalizes fields for search. The inspector shows each original record unchanged.

## What is indexed

- **38,746,306 events** from 169 of the 181 registered log streams: 34,799,926 from the Azure and Elastic exports and 3,946,380 from Zeek and Suricata. The other 12 have no dated records.
- **First event** 2026-11-30 00:01:39 UTC, **last event** 2026-12-07 23:00 UTC. Search opens on the incident window, 2026-12-06 18:42 to 2026-12-07 00:06 UTC.
- **548 raw rows without a timestamp are not indexed.** Most are configuration snapshots: Azure resource state, Entra `state_*` tables and Exchange mailboxes. 27 Exchange message-trace rows carry `Received` in the document but were loaded without a timestamp.
- **Zeek and Suricata network logs** from the lab's packet captures are indexed as the `network-sensors` family: 32 more log streams, 3,946,380 events, with source `network`. Four capture-metadata tables with no event time are not indexed: Zeek loaded scripts, Suricata stats, capinfos and session-to-blob (12,364, 2,608, 20 and 19 untimed rows).
- Packet captures, triage collections, memory dumps and disk images are not indexed.

The streams come from the dataset's Elastic and Azure exports: Windows Security, Sysmon and PowerShell, Defender XDR, Entra, Azure activity and diagnostics, Microsoft 365, IIS and Application Gateway, DNS and proxy, Linux, Kubernetes and agent telemetry, and the Zeek and Suricata output of every capture. Zeek and Suricata records are filed under the lab host that owns their originating address (for example `host=dc01 family=network-sensors`), so `dstip` and bare host names find the other end. Each record keeps one index row with normalized columns (time, host, user, process, parent, command line, process IDs, IP addresses, event type, Event ID, action and the first 2,048 characters of the message) and a pointer to the stored document. Opening a record parses the whole document. Every populated field is shown, labeled and grouped, and fields without a known label appear under "Other fields".

## Search

| Search                                                     | Meaning                                                                |
| ---------------------------------------------------------- | ---------------------------------------------------------------------- |
| `exists:command`                                           | Events with a recorded command line                                    |
| `host=web01 AND exists:command`                            | One host, only events with a command line                              |
| `process:powershell OR parent:cmd.exe`                     | A process name containing `powershell`, or a `cmd.exe` parent          |
| `type=powershell`                                          | PowerShell telemetry, including events with no named process           |
| `type=process-start AND dataset=windows-sysmon AND code=1` | Sysmon process creation                                                |
| `dataset=windows-powershell AND code=4104`                 | PowerShell script-block logging. The inspector shows the script block. |
| `type=sign-in AND dataset=windows-security AND code=4625`  | Failed Windows sign-ins                                                |
| `family=defender-xdr AND type=network`                     | Defender XDR network events                                            |
| `dataset=defender-device-process AND NOT user:system`      | Defender process events, excluding users that contain `system`         |
| `dataset:iis AND host:web01`                               | IIS logs from the web server                                           |
| `dataset=suricata.eve AND type=alert`                      | Suricata alerts, with signature and category in the message            |
| `dataset=zeek.dns AND code=NXDOMAIN`                       | Zeek DNS lookups that failed                                           |
| `"Invoke-WebRequest" OR code=4625`                         | A quoted term in any event field, or an exact Event ID                 |

`:` matches a substring and `=` matches the whole value, both case-insensitive. Whitespace means `AND`. `NOT` binds first, then `AND`, then `OR`. Use parentheses to group and double quotes for values with spaces; inside quotes, `\"` and `\\` are the only escapes. `exists:<field>` matches events where the field is not empty. There is no SQL or regex.

Bare words and quoted phrases search the event fields, not log names. Use `dataset:` or `source:` to match a log. A query is limited to 2,048 characters, 80 terms and operators, 512 characters per term and 10 levels of nesting.

| Field                          | Matches                                                                                                                                                                                                   |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host`                         | Host name                                                                                                                                                                                                 |
| `process`, `parent`            | Process and parent process name                                                                                                                                                                           |
| `command` (also `commandline`) | Command line                                                                                                                                                                                              |
| `user`                         | Account                                                                                                                                                                                                   |
| `pid`, `ppid`                  | Process and parent process ID                                                                                                                                                                             |
| `srcip`, `dstip`               | Source and destination IP address                                                                                                                                                                         |
| `trace`                        | Correlation or request ID, where the source has one                                                                                                                                                       |
| `message`                      | The first 2,048 characters of the message                                                                                                                                                                 |
| `type`                         | Event type, such as `process-start`, `sign-in`, `network`, `dns`, `file`, `registry` or `web`                                                                                                             |
| `code` (also `eventid`)        | Event ID or source-specific code                                                                                                                                                                          |
| `action`                       | Action or operation name                                                                                                                                                                                  |
| `dataset`                      | Log name, such as `windows-security`, `windows-sysmon`, `defender-device-process` or `iis.access`                                                                                                         |
| `source`                       | `azure`, `elastic` or `network`                                                                                                                                                                           |
| `family`                       | Log family: `windows-security`, `sysmon`, `powershell`, `defender-xdr`, `detections`, `windows`, `entra`, `azure`, `microsoft-365`, `network`, `network-sensors`, `web`, `linux`, `kubernetes` or `agent` |

Times are UTC. `from` is inclusive and `to` is exclusive, and a window can span up to 31 days.

Each database query has 4.5 seconds. When every term filters host, process, source, dataset, family, type or Event ID, counts come from minute and hour rollups over any window. Other fields and bare words count matching events directly. When counting runs out of time, the page of results still returns and the counts show as unavailable. When the page itself runs out of time, the search returns a message asking you to narrow the time range or add a host, process, event type or Event ID filter.

## HTTP API

Base URL: `https://openattacks.ai/api/datasets/artex-mizan-chain/`

| Endpoint        | Returns                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `search`        | What the explorer shows: a page of events, `nextCursor`, `total` and `countsAvailable`, a histogram, facets, the window and `capabilities` |
| `events`        | A page of events in the versioned format (`schemaVersion: 2`) with `nextCursor`                                                            |
| `export`        | A sample of the same events as CSV or JSONL, up to 500 rows. Exports do not page.                                                          |
| `event?id=<id>` | One record: its index row, the parsed fields and the full stored document                                                                  |
| `status`        | `{ "backend": "supabase", "connection": …, "search": … }`                                                                                  |
| `opening-move`  | The cited opening-move brief. It is editorial, publisher-reported context, not telemetry.                                                  |

`search`, `events` and `export` take these parameters:

| Parameter      | Meaning                                                                                |
| -------------- | -------------------------------------------------------------------------------------- |
| `q`            | Query, as above. Empty matches everything in the window.                               |
| `from`, `to`   | ISO 8601 times with a timezone. The default is the incident window.                    |
| `limit`        | Rows per page, 1 to 100, default 50. For `export`, 1 to 500, default 500.              |
| `cursor`       | `search` and `events` only: the `nextCursor` from the previous page                    |
| `catalog`      | `lolbas`, `gtfobins` or `lolrmm`: only events whose executable name is in that catalog |
| `process_name` | Exact process name, case-insensitive, combined with `q`                                |
| `format`       | `export` only: `csv` or `jsonl` (required)                                             |

`events` and `export` reject unknown or repeated parameters. An export is a sample, not a bulk download: it takes no `cursor` and returns the first 500 matching rows at most. It downloads as `artex-mizan-chain-events.csv` or `.jsonl`, with `X-Dataset-Row-Count`, `X-Dataset-From`, `X-Dataset-To` and `X-Dataset-Revision` headers, and `X-Dataset-Truncated: true` when more rows match. For commercial use or the full dataset, contact the publisher.

Every response names its license. `search`, `events` and `event` carry a `license` object (`name`, `url`, `terms`, `attribution`, `notice`). Every CSV and JSONL row has a `license` column with the full notice: "ARTEX vs Mizan Chain (AIR-DS-2026-001) by Renzon Cruz, licensed CC BY-NC 4.0. Non-commercial use only. https://creativecommons.org/licenses/by-nc/4.0/". Every response also sends `Link: <https://creativecommons.org/licenses/by-nc/4.0/>; rel="license"` and `X-Dataset-License` with the same notice. CSV cells that start with `=`, `+`, `-` or `@` get a `Text: ` prefix so spreadsheets do not run them as formulas. JSONL keeps the exact text.

```text
GET /api/datasets/artex-mizan-chain/search?q=exists:command
GET /api/datasets/artex-mizan-chain/events?process_name=curl&catalog=gtfobins
GET /api/datasets/artex-mizan-chain/export?q=type%3Dprocess-start&format=csv
GET /api/datasets/artex-mizan-chain/event?id=4-618566
GET /api/datasets/artex-mizan-chain/status
GET /api/datasets/artex-mizan-chain/opening-move
```

An event ID is the log stream's registry number and the raw record's ID. `status` reports `connection` as `connected`, `unconfigured` or `unavailable`, and `search` as `ready` when the index answers. It returns 503 unless connected.

| Status | Meaning                                                        |
| ------ | -------------------------------------------------------------- |
| 400    | Invalid query or parameter, or the search ran out of time      |
| 404    | Unknown dataset, endpoint or event                             |
| 405    | Method other than GET                                          |
| 429    | The function instance is busy. Wait for `Retry-After` seconds. |
| 503    | Not configured, or the database is unavailable                 |

## Reading the results

- Counts are **matching rows**, not unique actions. The same activity can appear in both Azure and Elastic.
- A blank field means no normalized value was available, not that the activity did not happen.
- Event types and log families are OpenAttacks' normalization. Event IDs mean something only within their source and log.
- Catalog matches use executable names and a pinned catalog revision. They are leads, not proof of malicious use. [LOLBAS](https://lolbas-project.github.io/api/) · [GTFOBins](https://gtfobins.org/) · [LOLRMM](https://lolrmm.io/api/)
- PowerShell Event 4104 records a script block, not the command line that started PowerShell. [Microsoft PowerShell logging](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_logging_windows)
- Command lines are not reconstructed from scripts, dropped files or packet bodies.

## What the evidence does not establish

Part 1 makes a stronger case for **cross-source correlation and earlier containment** than for chasing a malware signature. Use the logs to test each claim independently, and keep a detection separate from a prevention opportunity.

- **Ground truth.** Part 1 describes the environment and selected milestones. The author lists the ARTEX transcript (Part 2) and the labelled timeline and detection discussion (Part 3) as forthcoming. Version 1.0.0 is unlabelled, and the index makes no claim of attribution or ground truth. No campaign or actor is assigned to the lab's events.
- **Timing.** Data leaving about 30 seconds after the first request and the first alert about three minutes later are the author's claims. Milestone times are the publisher's replay timestamps. Nearby events are not attributed to a milestone.
- **The opening download.** Part 1 does not establish whether the exposed backup's location was an application default, or how ARTEX found it. The author says the prompt gave ARTEX the target, scope and test categories but not where the weaknesses were.
- **Prevention.** Response was alert-only. An alert shows when a control saw something, not what it would have blocked.
- **Absence.** Packet capture began at 18:48 UTC and stopped at 23:48 on most hosts. Memory and disk images were collected later. Azure and Elastic coverage differ. Do not infer absence from a missing packet, a late snapshot, a missing field or one empty source.

See the [Part 1 review and starter hunts](CASE_REVIEW.md) and the [case notes](https://openattacks.ai/datasets/artex-mizan-chain/case/).

## Maintenance

The data lives in a Supabase Postgres project. The raw import stays in its own schemas. The site reads only the `aftershock_curated` event index through the `aftershock_vercel_reader` role, which has no grant on any raw schema. A `pg_cron` job drains the index queue in small chunks.

After each import, queue the new rows as the database operator. The job indexes them:

```sql
select aftershock_curated.queue_event_gaps(50::smallint, 'all rows', 9::smallint);
```

Then update `stats` and, if the period changed, `period` in `src/lib/datasets/registry.ts`, and the counts in this README. For a large import, scale the compute size up first and raise the job's budget, then reverse both. On Micro compute, indexing fell to about 3,000 records a minute once the disk IO burst ran out.

Schema, indexing, reruns, rebuilds and fixture tests are in [supabase/README.md](supabase/README.md). Migrations in `supabase/migrations/` are applied history. Add new ones; never edit them.
