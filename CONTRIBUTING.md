# Contributing

The catalog is maintained as one YAML file per entry in `attacks/`. To contribute through a public GitHub issue, start at [Suggest an update](https://openattacks.ai/suggest/). For vulnerabilities in OpenAttacks, use [private vulnerability reporting](https://github.com/magicsword-io/openattacks/security/advisories/new).

1. Copy the template below into `attacks/<id>.yaml`. Use a unique lowercase, hyphenated ID that matches the filename.
2. Read the original research. Attribute the researcher and organization, link the source of every claim, and explain what role AI played.
3. Run `npm ci` once, then `npm run fix` (formatting, sorted registry, generated catalogs) and `npm run validate`. Preview with `npm run dev`. On PRs from this repository, CI runs `npm run fix` and commits any changes (see [CI and merge checks](docs/CI.md#automatic-fixes-and-pr-sync)).
4. Open a pull request against `main`. CI checks YAML formatting, validates the YAML, checks types, builds the static site, and compares the API to the YAML.

CI also checks the published source and coverage URLs in added or modified entries. Run `npm run check:links -- --all` locally to audit the catalog, or `npm run check:links -- --base origin/main` to check entries changed in commits since `origin/main`. URL syntax checks run offline with `npm run validate`; live checks require network access.

The Attack detections workflow reports whether changed entries include `category`, `attribution`, `ai_involvement_confidence`, `detections`, and `timeline`, requests detection URLs, and compares each rule's platform with the operating systems described by the entry. Missing editorial coverage is reported for review without blocking schema-valid catalog imports. See [Detection rules on pull requests](#detection-rules-on-pull-requests).

```yaml
id: example-campaign-2026
name: Example campaign
date_reported: "2026-10-20"
researcher: unknown
org: unknown
sources:
  - url: https://example.org/original-report
    title: Original research report
ai_role: ai_tool_as_lure
technique_summary: Describe the attack and the evidence for AI involvement.
initial_access: unknown
ai_tooling_and_models: []
other_tooling: []
victims_and_sectors: unknown
regions: [unknown]
attribution_or_cluster: unknown
scale_and_metrics: unknown
prevention_angle: unknown
related_magicsword_projects: []
borderline: false
last_reviewed: "2026-10-20"
```

`schema.yaml` is the source of truth. Unknown fields fail validation. Optional fields include `aliases`, `ai_role_secondary`, `ai_role_detail`, `frameworks`, `date_activity_start`, `date_activity_end`, `atlas_techniques`, `source_notes`, `iocs`, `tags`, `confidence`, `borderline_note`, and `magicsword_coverage`.

## Offensive frameworks

`frameworks` is an optional list of tool-page ids for an offensive or testing framework the operation used, such as `artex`, `antifox`, `cairn`, `cyberstrikeai`, `hexstrike`, or `pentagi`. Each id must match `tools/<id>.yaml`. The check fails when the id does not. Do not list attacks in the tool YAML; each tool page shows every attack whose `frameworks` names it. The site badges, the dot-chart ring, and `llms/by-framework/<id>.md` all read this field. The homepage and timeline charts draw one dot per entry. They group by report year by default, and by report month when `?group=month` (`date_reported` truncated to `YYYY-MM`, with empty months kept on the axis). Switching the grouping keeps the color, the legend filter, and `?rings=1`. Dots color by AI role (the default), nation, source tier, or category (`?color=nation`, `tier`, or `category`). Category color uses the first category tag in `CATEGORY_TAGS` order from `src/lib/attribution.mjs` and skips `notion-import`; an entry with no category tag is grey. The framework ring is off until a reader turns on “Show framework use” (`?rings=1`). The framework menu filters dots either way.

Leave the field off when a report only mentions a framework in passing, describes a lookalike ("ARTEX-like"), or the framework is the target of the attack rather than the operator's tool. Do not add a framework because a different product shares the name. Cisco Talos's CAIRN hunting program is not the Cairn offensive framework (`cairn`).

## Tool project links

Keep reported tool names and versions as plain strings in the YAML. Attack pages and Markdown downloads link recognized names using the reviewed registry in `src/data/tool-projects.json`. Add a project there to link it everywhere it is reported, including both AI artifacts and other tooling.

Verify the project identity and destination against its maintainer's repository or website. Prefer an official GitHub repository; use the official project or model page when no suitable repository is available. Record aliases as literal product names, keep `projects` sorted by name (`npm run fix` sorts it for you), set the project's optional `reviewed` date (`YYYY-MM-DD`) when researching its link, and add `source_urls` for identity checks or unusual destinations. Label community forks and upstream-only references with a visible `note`. Do not substitute an unrelated project with the same name, guess repositories for unidentified artifacts, or link attacker infrastructure and indicators.

## Sourcing rules

- Include only attacks **observed in the wild or documented in public reporting**: original researcher reports, vendor advisories, or news coverage of a concrete case. **No conceptual scenarios, hypothetical attack chains, or general threat frameworks.** A source URL alone does not make a speculative scenario eligible.
- Published vulnerability demonstrations and research PoCs qualify when they document concrete behavior. Label them as research and do not imply exploitation in the wild. Reported marketplace claims must retain their uncertainty labels.
- Every factual claim needs a source URL. Prefer primary reports, original researchers, vendor advisories, or court records. Add source notes when evidence has limitations.
- Published source, flow, ATLAS evidence, and coverage links must use absolute `http://` or `https://` URLs, with no embedded credentials or private/local destinations. Source URLs must be unique within an entry; multiple entries may cite the same report. A reachable URL still needs human review to confirm it supports the claim.
- Write **unknown** rather than guessing; use an empty array when no tooling or mapping is documented. Never invent a victim count, location, model, attribution, or MITRE mapping.
- Include **no live victim data or unredacted victim IP addresses**. Only add non-victim indicators explicitly published for defensive use, and explain their origin. Defang domains and URLs in IOC fields; do not make them clickable.
- Mark PoCs, marketplace claims, and other uncertain cases with `borderline: true` and explain the qualification in `borderline_note`. This flag does not make a conceptual entry eligible.
- Preserve date precision: `date_reported` accepts `YYYY-MM-DD` or `YYYY-MM`. `last_reviewed` is the date you actually reviewed the source, in `YYYY-MM-DD` format.
- Confidence describes evidence for AI involvement: **high** for direct evidence, **medium** for credible but limited evidence, **low** for indirect or disputed evidence. Omit it when unassessed; the site shows “Not assessed.”
- Keep the tone factual and calm. Credit the researcher prominently. Describe prevention without making unsupported claims about what a product blocks.

## Roles and metadata

Use one of: `attacker_uses_ai_as_operator`, `ai_tool_as_lure`, `ai_agent_or_mcp_as_target`, `ai_infra_as_c2`, `llm_generated_malware`, `ai_credential_theft`, or `other`.

`related_magicsword_projects` accepts LOLSkills, LOLRMM, LOLDrivers, GTFOBins, LOLBAS, HijackLibs, and LOTTunnels. Add a project only when relevant to the reported technique. Prevention CTAs use the exact wording “free MagicSword.io”.

`magicsword_coverage` is an optional list of **published public post URLs**. Never add publishing schedules or draft URLs. `typefully` is an optional legacy internal schema field; keep editorial tracking outside this public repository. The content loader strips it before generating pages or APIs.

## Attack flows and MITRE ATLAS

`attack_flow` is an optional directed graph rendered with React Flow. A new record without it gets a summary diagram from its existing fields. Prefer a curated reconstruction when the source establishes the sequence:

```yaml
attack_flow:
  nodes:
    - id: entry
      title: Initial access
      description: Describe only the entry point established by the report.
      kind: access
      source_urls: [https://example.org/original-report]
    - id: activity
      title: Reported activity
      description: Describe the next source-supported action, or state what remains unknown.
      kind: ai
      source_urls: [https://example.org/original-report]
  edges:
    - source: entry
      target: activity
```

Node kinds are `access`, `ai`, `execution`, `impact`, and `unknown`. IDs must be unique, edges must reference existing nodes, and every node must connect. Every evidence URL must also appear in the entry’s `sources`. Use separate branches for separately reported activity; do not imply that two model uses form one confirmed chain. Mark repeated edges with `loop: true`.

Map AI-specific behavior with `atlas_techniques`, using an official ID from `src/data/atlas-techniques.json`, a `rationale`, and `source_urls`. These are catalog annotations, not MITRE assignments. Leave the field absent when evidence does not support a mapping. ATT&CK mappings and related-project promotion are not shown on entry pages.

## Target geography

Use canonical country or territory names from the schema. Broader regions such as `Europe` are valid when no country is given. Use `Multiple regions` for explicitly multi-country or global activity without named countries, `unknown` when the source does not disclose target geography, and `Not applicable` for research with no geographical victim context.

Do not convert actor language, actor nationality, hosting infrastructure, a parent company’s headquarters, conference claims, or sandbox submitter countries into victim locations. Preserve qualifications and excluded original labels in `region_notes`. The map and filters use the same normalized `regions` values.

## Automatic AI-readable publishing

Commit the source records and reviewed annotations. `npm run build` regenerates `llms.txt`, `llms-full.txt`, the `llms/` bundles, `data/attacks.json`, and `data/attacks.schema.json` before publishing them to `dist/`. Git ignores the generated files. CI tests the published exports against the source catalog. Run `npm run llm:build` to refresh the local copies without building the site.

The site build also generates `api/attacks.json`, `api/attacks.csv`, `api/schema.json`, `api/relevance.json`, and individual `api/attacks/<id>.json` and `.md` files from the YAML collection and reviewed sidecars. It serves the LLM exports at their existing public paths. Merging a valid attack PR into `main` triggers Vercel's connected Git deployment and rebuilds the site outputs together. GitHub Pages is an optional manual workflow.

The `source-links` CI check follows up to five redirects, uses an eight-second timeout per request and up to four concurrent checks, and retries failures once. It confirms failed HEAD requests with GET before failing on HTTP 404/410. Invalid or unsafe destinations and broken redirect chains also fail. Authentication/bot blocking (401/403), rate limits (429), other unexpected statuses, server errors, DNS failures, and timeouts produce review warnings in the Actions job summary. The checker reads response headers only and never crawls IOC fields or free-text payload URLs. URL fragments are preserved in records but are not checked for matching page anchors. A separate weekly and manually triggered workflow audits all existing links.

For maintainer merge protection and deployment behavior, see [CI and merge checks](docs/CI.md).

## Stack relevance

Adding a YAML record is sufficient to publish it everywhere. The homepage's personalized matches use separate reviewed annotations in `src/data/applicability/<attack-id>.json` (one file per attack, like `src/data/presentation/<attack-id>.json`); a new entry without an annotation is exported as `not_assessed` and does not receive guessed matches.

For a reviewed mapping, use tool and OS IDs from `src/lib/stack-matching.mjs`. Each rule needs a source-supported victim-side product, workflow or OS scope, a relationship (`target`, `credential`, `workflow`, `lure` or `environment`), a concrete reason, conditions to check, and source URLs already present in the record. State affected-version and integration requirements for historical vulnerabilities. `mcp: true` means the rule requires an existing MCP connection, not merely that an attacker installs a new one. Never map attacker-side Claude/Gemini use to exposure of users of those products. Preserve research and evidence qualifications.

Choose an existing flow-node ID for `stage_id` and provide one concrete first `action`. Use `attacker_tool_only` or `not_assessed` with no rules when appropriate. The matching UI is a starting point for review, not a scan, risk score or current-vulnerability assessment. Windows policy links remain subject to the stage control's enforcement and platform prerequisites.

## Associated simulations

An attack record can link to one or more reviewed simulation definitions under `simulations/definitions/`. Use an existing attack ID and exact flow stage IDs. Mark a relationship `source-match` only when original research is shared; label broader mechanics `analogue` and state what is substituted or omitted. Keep research attribution and scoped code/fixture notices.

Definitions contain a legitimate task, synthetic clean/changed fixtures, prerequisites, expected observations and limits. Agent injection and fixed local comparisons are distinct modes. Never infer agent attribution, native vulnerability reproduction or detection from a helper receipt. Platform status needs identified execution evidence.

Regenerate with `npm run simulations:build`, then run `npm run validate`, `npm test` and the browser checks. A new executable recipe or tool capability requires code review, boundary tests and native verification; adding a YAML field cannot enable arbitrary commands or destinations. Keep source fixtures inert; only explicit preparation may materialize a project or skill instruction inside its run-owned disposable workspace. See [the lab guide](docs/SIMULATIONS.md).

## Detection rules on pull requests

The `attack-detections` job runs on `pull_request` and on merge-group checks. It looks at attack files added or modified relative to the merge base (`attacks/*.yaml`). The job uses a read-only `pull_request` token, does not persist checkout credentials, and never receives repository secrets. It does not use `pull_request_target` or push to contributor branches.

The job first runs the required catalog and generated-artifact validation. It then produces a non-blocking editorial coverage report for each changed entry, reusing `entryErrors` from `src/lib/schema.mjs` and checking:

- `category`, `attribution`, `ai_involvement_confidence`, `detections`, and `timeline` are present and non-empty. `attribution` and `timeline` need at least one filled value. `detections` needs at least one item.
- `attribution.nation` is set, and `attribution.attributed_by` names a publisher from `src/data/publishers.json`. `no-attribution` and `no-human-adversary` still name who reported the entry. `org` must resolve there too. `attribution.actors[].id`, `attribution.actor_id`, and `linked_actors` must match an `actors/<id>.yaml` file. `attribution.country`, when set, is a canonical country (`North Korea`, not `DPRK`).
- Every detection URL is a public HTTP(S) address and the final response is HTTP 200. The request uses the same private-address checks as the source-link checker. `guidance` items may omit a URL.
- A Sigma, Splunk, Elastic, KQL, or LOLBAS rule's platform agrees with the operating systems named in the entry. Platforms come from the URL path (`rules/windows`, `rules/macos`, `rules/linux`, and the Sigma `win` filename token) or, when the path has no OS, from the rule's `logsource.product`. The entry's OS comes from its summary, tooling, flow, and notes, using the `windows`, `macos`, `linux`, and `android` ids in `src/lib/stack-matching.mjs`. A Windows rule on an entry that only describes macOS fails. When either side does not name an OS, that comparison is skipped.

The report step prints one block per file and exits non-zero when any check fails, but the workflow marks that step as advisory so schema-valid imports with known editorial gaps can proceed to rule suggestions. Run the same strict report locally:

```sh
node scripts/validate-pr-entries.mjs --base origin/main
node scripts/validate-pr-entries.mjs attacks/your-entry.yaml
```

Entries whose detections are missing, empty, or only `format: guidance` are sent to [security-detections-mcp](https://github.com/mhaggis/security-detections-mcp) (`security-detections-mcp@3.3.4`). The workflow installs the Sigma, Splunk ESCU, and Elastic rule repositories on a cache miss and lets the server build its SQLite index. `actions/cache` stores `~/.cache/security-detections-mcp` and `.cache/detection-sources` under a key that changes each ISO week (`date -u +%G-W%V`). A missing cache rebuilds the index. Later runs in that week restore it.

Queries use ATT&CK ids found in the entry (`T1059`, `T1543.001`), ATLAS ids and names from `src/data/atlas-techniques.json`, and public IOC tokens. Results are limited to Sigma, Splunk, and Elastic, dropped when the rule platform does not overlap the entry, and capped at five rules in a stable order. Each suggestion is fetched and kept only when its URL returns HTTP 200. The workflow writes proposed YAML changes only inside its disposable checkout and uploads the reviewable Markdown list as a seven-day artifact.

Download the `detection-rule-suggestions-<pr>` artifact from the workflow run, review every match, and add the accepted rules to the pull request yourself. This keeps untrusted pull-request code separate from write credentials and applies the same process to repository and fork pull requests. The suggestion list is also included in the job summary.

```sh
node scripts/enrich-detections.mjs --base origin/main --dry-run
node scripts/build-detection-index.mjs
node scripts/enrich-detections.mjs attacks/your-entry.yaml
```

Building the index clones the upstream rule repositories and needs network access. Review every suggested rule before merging. A match is a candidate, not confirmation that the rule detects the incident.

## Stage detections

Add an explicit mapping for every phase in `detections/stages/<attack-id>.json`, including attacks without simulations. Select a reviewed profile from `detections/*.yaml`, explain its fit in a stage note when needed, or use `unassessed` / `unobserved` to record a gap. Fallback diagrams use `entry`, `activity` and `ai` IDs. Do not infer victim-side detection of attacker-side prompts, unknown delivery or unconfirmed deployments.

Profiles hold canonical Sigma / KQL / SPL text, required telemetry, field mapping, research terms and limits. They are catalog-authored drafts; upstream rules need distinct provenance and license attribution. Keep custom-schema event names explicit and retain existing Sigma IDs when editing a shared profile. Run `npm run detections:build` after changing a definition, followed by the normal validation, build and test checks. See [the detection guide](detections/README.md).
