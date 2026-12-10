// Dataset search client. Every value from the API is untrusted log data
// (attacker-controlled command lines and messages), so it reaches the page
// only through textContent and DOM APIs, never as HTML.
import { caseSearchWindow } from "./case-navigation.ts";
import type { FieldSection, ParsedEvent } from "./event-fields.ts";

type Stack = "host" | "process" | "source" | "type" | "code" | "catalog";
type Filter = Exclude<Stack, "host" | "process"> | "family";
const catalogLabels = {
  lolbas: "LOLBAS",
  gtfobins: "GTFOBins",
  lolrmm: "LOLRMM",
} as const;
const familyLabels: Record<string, string> = {
  "defender-xdr": "Microsoft Defender XDR",
  "windows-security": "Windows Security",
  sysmon: "Sysmon",
  powershell: "PowerShell",
  windows: "Windows event logs",
  entra: "Microsoft Entra",
  azure: "Azure",
  "microsoft-365": "Microsoft 365",
  network: "Network & DNS",
  "network-sensors": "Network sensors (Zeek, Suricata)",
  web: "Web & applications",
  linux: "Linux",
  kubernetes: "Kubernetes",
  detections: "Detections & alerts",
  agent: "Collectors & metrics",
  other: "Other telemetry",
};
type Catalog = keyof typeof catalogLabels;
type CatalogMatch = {
  catalog: Catalog;
  name: string;
  revision: string;
  matchedField?: "process" | "parentProcess";
};
type Frequency = {
  value: string;
  count: number;
  dataset?: string;
  source?: string;
  family?: string;
  families?: string[];
};
type TimeRange = { from: string; to: string };
// GET <api>event?id=: the stored record behind one search result.
type EventRecord = {
  event: {
    id: string;
    timestamp: string;
    source: string;
    dataset: string;
    logFamily: string;
    rawTable: string;
  };
  record: ParsedEvent;
  document: unknown;
};
type EventRow = {
  id: string;
  timestamp: string;
  source?: string;
  dataset?: string;
  host?: string;
  process?: string;
  parentProcess?: string;
  commandLine?: string;
  user?: string;
  action?: string;
  eventType?: string;
  eventCode?: string;
  eventPlatform?: string;
  logFamily?: string;
  sourceIp?: string;
  destinationIp?: string;
  message?: string;
  traceId?: string;
  processId?: string;
  parentProcessId?: string;
  catalogMatches?: CatalogMatch[];
};
type SearchResult = TimeRange & {
  events: EventRow[];
  total: number | null;
  countsAvailable?: boolean;
  histogram: { timestamp: string; count: number }[];
  facets: Record<"host" | "process" | "source", Frequency[]> &
    Partial<
      Record<"type" | "code" | "catalog" | "dataset" | "family", Frequency[]>
    >;
  capabilities?: { export: boolean; exportMaxRows: number; catalog?: boolean };
  bucketSeconds: number;
  elapsedMs?: number;
  nextCursor?: string | null;
};
// A state in which the live search cannot answer at all, as opposed to a
// failed or rejected query.
type Unavailable = { label: string; title: string; copy: string };

function required<T extends HTMLElement>(id: string) {
  const element = document.getElementById(id);
  if (!element) throw new Error("Missing explorer element: " + id);
  return element as T;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  content = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

const root = required("dataset-explorer");
const api = root.dataset.api ?? "";
const datasetId = root.dataset.dataset ?? "dataset";
const defaultWindow: TimeRange = {
  from: root.dataset.defaultFrom ?? "",
  to: root.dataset.defaultTo ?? "",
};
const query = required<HTMLInputElement>("query");
const rangeButton = required<HTMLButtonElement>("open-range");
const rangeLabel = required("range-label");
const queryForm = required<HTMLFormElement>("search-form");
const clear = required<HTMLButtonElement>("clear-query");
const searchError = required("search-error");
const loadMore = required<HTMLButtonElement>("load-more");
const resultsPanel = required("event-results");
const resultsMeta = required("results-meta");
const resultStatus = required("result-status");
const resultsEmpty = required("results-empty");
const emptyTitle = required("empty-title");
const emptyCopy = required("empty-copy");
const emptyAction = required("empty-action");
const pagination = required("pagination");
const pageInfo = required("page-info");
const tableWrap = required("table-wrap");
const rows = required<HTMLTableSectionElement>("rows");
const eventTotal = required("event-total");
const chartBars = required("chart-bars");
const chartAxis = required("chart-axis");
const chartEmpty = required("chart-empty");
const scaleTop = required("scale-top");
const scaleMiddle = required("scale-middle");
const bucketLabel = required("bucket-label");
const stackValues = required("stack-values");
const connection = required("connection");
const connectionLabel = required("connection-label");
const rangeDialog = required<HTMLDialogElement>("range-dialog");
const helpDialog = required<HTMLDialogElement>("help-dialog");
const eventDialog = required<HTMLDialogElement>("event-dialog");
const start = required<HTMLInputElement>("from");
const end = required<HTMLInputElement>("to");
const rangeError = required("range-error");
const detail = required("event-detail");
const openApiQuery = required<HTMLButtonElement>("open-api-query");
const apiDialog = required<HTMLDialogElement>("api-query-dialog");
const apiInput = required<HTMLInputElement>("api-query-url");
const copyStatus = required("copy-status");
const openExport = required<HTMLButtonElement>("open-export");
const exportDialog = required<HTMLDialogElement>("export-dialog");
const exportLimit = required("export-limit");
const exportStatus = required("export-status");
const filterSelects = {
  family: required<HTMLSelectElement>("filter-family"),
  type: required<HTMLSelectElement>("filter-type"),
  source: required<HTMLSelectElement>("filter-source"),
  code: required<HTMLSelectElement>("filter-code"),
  catalog: required<HTMLSelectElement>("filter-catalog"),
};
const browseDefender = required<HTMLButtonElement>("browse-defender");
const starterQuery = required<HTMLSelectElement>("starter-query");
const filterKeys = Object.keys(filterSelects) as Filter[];
const filterOptions = {
  family: new Map<string, Frequency>(),
  type: new Map<string, Frequency>(),
  source: new Map<string, Frequency>(),
  code: new Map<string, Frequency>(),
  catalog: new Map<string, Frequency>(),
};
const exportButtons = Array.from(
  root.querySelectorAll<HTMLButtonElement>("[data-export]"),
);
const stackTabs = Array.from(
  root.querySelectorAll<HTMLButtonElement>("[data-stack]"),
);

const countFormat = new Intl.NumberFormat("en-US");
const shortCount = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const detailDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});
const labelDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const hhmm = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const rowTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
  timeZone: "UTC",
});

let pickedRange: TimeRange | null = null;
let appliedRange: TimeRange | null = null;
let appliedQuery = "";
let appliedCatalog: Catalog | null = null;
let latest: SearchResult | null = null;
let powerShellPivot: { query: string; range: TimeRange } | null = null;
let stack: Stack = "host";
let request: AbortController | null = null;
let eventRecordRequest: AbortController | null = null;
let nextCursor: string | null = null;
let visibleRows = 0;
let loading = false;
let exportInFlight = false;

function numeric(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function isCatalog(value: string): value is Catalog {
  return Object.hasOwn(catalogLabels, value);
}

function eventTypeLabel(value: string) {
  if (value.toLowerCase() === "powershell") return "PowerShell";
  if (value.toLowerCase() === "dns") return "DNS";
  const label = value.replace(/[-_]/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function fieldEquals(field: string, value: string) {
  return field + "=" + JSON.stringify(value);
}

function usablePid(value?: string): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/.test(value);
}

function knownValue(value?: string): value is string {
  return (
    typeof value === "string" &&
    Boolean(value.trim()) &&
    !/\[(?:withheld|redacted)/i.test(value)
  );
}

function scopedLabel(item: Frequency) {
  return [...new Set([item.source, item.dataset].filter(Boolean))].join(" / ");
}

function familyLabel(value: string) {
  return Object.hasOwn(familyLabels, value)
    ? familyLabels[value]!
    : eventTypeLabel(value);
}

function filterLabel(field: Filter, item: Frequency) {
  if (field === "family") return familyLabel(item.value);
  if (field === "catalog" && isCatalog(item.value))
    return catalogLabels[item.value];
  if (field === "type") return eventTypeLabel(item.value);
  if (field === "source") return scopedLabel(item) || item.value;
  const scope = scopedLabel(item);
  return field === "code" && scope ? item.value + " · " + scope : item.value;
}

function filterKey(item: Frequency) {
  return JSON.stringify(
    [item.value, item.source ?? "", item.dataset ?? ""].map((part) =>
      part.toLowerCase(),
    ),
  );
}

function keepFilterOption(field: Filter, item: Frequency) {
  if (!item.value || (field === "catalog" && !isCatalog(item.value))) return "";
  if (field === "type" || field === "catalog" || field === "family")
    item = { value: item.value, count: item.count };
  const key = filterKey(item);
  const previous = filterOptions[field].get(key);
  if (field === "source" || field === "code") {
    const families = new Set([
      ...(previous?.families ?? []),
      ...(item.families ?? []),
      ...(item.family ? [item.family] : []),
    ]);
    filterOptions[field].set(key, {
      ...(previous ?? item),
      families: [...families],
    });
  } else if (!previous) {
    filterOptions[field].set(key, item);
  }
  return key;
}

function logMatchesCode(log: Frequency, code: Frequency) {
  const source = log.source || (!log.dataset ? log.value : "");
  return (
    !(
      source &&
      code.source &&
      source.toLowerCase() !== code.source.toLowerCase()
    ) &&
    !(
      log.dataset &&
      code.dataset &&
      log.dataset.toLowerCase() !== code.dataset.toLowerCase()
    )
  );
}

function renderFilterOptions() {
  const family = selectedFilter("family")?.value;
  for (const field of filterKeys) {
    const select = filterSelects[field];
    const previous = select.value;
    const log = selectedFilter("source");
    const scoped = field === "source" || field === "code";
    const values = [...filterOptions[field]]
      .filter(
        ([, item]) => !scoped || !family || item.families?.includes(family),
      )
      .filter(
        ([, item]) => field !== "code" || !log || logMatchesCode(log, item),
      )
      .sort(([, a], [, b]) =>
        filterLabel(field, a).localeCompare(filterLabel(field, b), undefined, {
          numeric: true,
        }),
      );
    select.replaceChildren(
      select.options[0]!,
      ...values.map(([key, item]) => {
        const option = element("option", "", filterLabel(field, item));
        option.value = key;
        return option;
      }),
    );
    select.value = values.some(([key]) => key === previous) ? previous : "";
    select.disabled = !values.length;
  }
  browseDefender.hidden = !filterOptions.family.has(
    filterKey({ value: "defender-xdr", count: 0 }),
  );
}

function rememberAvailableFilters(result: SearchResult) {
  // Remember observed choices across follow-up searches so a selected value
  // can still be switched or cleared when the narrowed result is empty.
  const activeFamily = selectedFilter("family")?.value;
  const addScope = (item: Frequency) => {
    const family =
      item.family || (!item.families?.length ? activeFamily : undefined);
    if (item.source)
      keepFilterOption("source", {
        value: item.source,
        count: item.count,
        family,
        families: item.families,
      });
    if (item.dataset)
      keepFilterOption("source", { ...item, value: item.dataset, family });
  };
  for (const field of filterKeys) {
    if (field === "catalog" && result.capabilities?.catalog === false) continue;
    for (const item of result.facets[field] ?? []) {
      if (!numeric(item.count)) continue;
      const family =
        item.family || (!item.families?.length ? activeFamily : undefined);
      keepFilterOption(field, { ...item, family });
      if (field === "code") addScope(item);
    }
  }
  for (const item of result.facets.dataset ?? []) {
    if (numeric(item.count)) addScope({ ...item, dataset: item.value });
  }
  for (const row of result.events) {
    const scope = {
      source: row.source,
      dataset: row.dataset,
      count: 0,
      family: row.logFamily,
    };
    addScope({ ...scope, value: row.dataset ?? "" });
    if (row.eventCode)
      keepFilterOption("code", { ...scope, value: row.eventCode });
  }
  renderFilterOptions();
}

function selectedFilter(field: Filter) {
  return filterOptions[field].get(filterSelects[field].value);
}

function filterChanged(field: Filter) {
  const log = selectedFilter("source");
  const code = selectedFilter("code");
  if (log && code && !logMatchesCode(log, code)) {
    if (field === "source") filterSelects.code.value = "";
    if (field === "code") filterSelects.source.value = "";
  }
  renderFilterOptions();
  void search();
}

function resetFilters() {
  for (const field of filterKeys) filterSelects[field].value = "";
  renderFilterOptions();
}

function updateClearSearch() {
  clear.hidden =
    !query.value &&
    !filterKeys.some((field) => Boolean(filterSelects[field].value));
}

function queryWithFilters() {
  const parts = new Set<string>();
  const family = selectedFilter("family");
  const type = selectedFilter("type");
  const log = selectedFilter("source");
  const code = selectedFilter("code");
  if (family) parts.add(fieldEquals("family", family.value));
  if (type) parts.add(fieldEquals("type", type.value));
  if (log?.dataset) parts.add(fieldEquals("dataset", log.dataset));
  const source = log?.source || (!log?.dataset && log?.value);
  if (source) parts.add(fieldEquals("source", source));
  if (code) {
    parts.add(fieldEquals("code", code.value));
    if (
      code.dataset &&
      code.dataset.toLowerCase() !== log?.dataset?.toLowerCase()
    )
      parts.add(fieldEquals("dataset", code.dataset));
    if (
      code.source &&
      code.source.toLowerCase() !== (source || "").toLowerCase()
    )
      parts.add(fieldEquals("source", code.source));
  }
  const text = query.value.trim();
  if (!parts.size) return text;
  return [...(text ? ["(" + text + ")"] : []), ...parts].join(" AND ");
}

function timestamp(value: string) {
  // Accept a space separator or a missing zone; both mean UTC here.
  const normalized = value.includes("T") ? value : value.replace(" ", "T");
  return Date.parse(
    /Z$|[+-]\d{2}:\d{2}$/i.test(normalized) ? normalized : normalized + "Z",
  );
}

function displayTime(value: string, format: Intl.DateTimeFormat) {
  const ms = timestamp(value);
  return Number.isFinite(ms) ? format.format(ms) : value;
}

function windowLabel() {
  if (!pickedRange) {
    rangeLabel.textContent = "Default window";
    rangeButton.title =
      displayTime(defaultWindow.from, detailDate) +
      " to " +
      displayTime(defaultWindow.to, detailDate) +
      " UTC";
    return;
  }
  rangeLabel.textContent =
    displayTime(pickedRange.from, labelDate) +
    " → " +
    displayTime(pickedRange.to, hhmm);
  rangeButton.title =
    displayTime(pickedRange.from, detailDate) +
    " to " +
    displayTime(pickedRange.to, detailDate) +
    " UTC";
}

function setConnection(
  state: "ready" | "empty" | "error" | "offline",
  label: string,
) {
  connection.dataset.state = state;
  connectionLabel.textContent = label;
}

function toggleError(node: HTMLElement, message = "") {
  node.textContent = message;
  node.hidden = !message;
}

// A search the API refused as input (400) marks the query field invalid and
// points it at the message.
function markQueryInvalid(invalid: boolean) {
  if (invalid) {
    query.setAttribute("aria-invalid", "true");
    query.setAttribute("aria-describedby", "search-error");
  } else {
    query.removeAttribute("aria-invalid");
    query.removeAttribute("aria-describedby");
  }
}

function setEmpty(title: string, copy: string, action = false) {
  emptyTitle.textContent = title;
  emptyCopy.textContent = copy;
  emptyAction.hidden = !action;
  resultsEmpty.hidden = false;
  tableWrap.hidden = true;
  pagination.hidden = true;
}

function resetOverview(message: string) {
  eventTotal.textContent = "—";
  scaleTop.textContent = scaleMiddle.textContent = "—";
  chartBars.replaceChildren();
  chartAxis.replaceChildren();
  chartEmpty.textContent = message;
  chartEmpty.hidden = false;
  bucketLabel.textContent = "UTC timeline";
  stackValues.replaceChildren(element("p", "ds-stack-empty", message));
}

function chooseBucket(from: number, to: number) {
  if (from >= to) return;
  pickedRange = {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
  };
  windowLabel();
  rangeButton.focus();
  void search();
}

function renderChart(result: SearchResult) {
  chartBars.replaceChildren();
  chartAxis.replaceChildren();
  const from = timestamp(result.from);
  const to = timestamp(result.to);
  const seconds = numeric(result.bucketSeconds);
  const step = seconds * 1000;
  const countByTime = new Map(
    result.histogram.map((item) => [
      timestamp(item.timestamp),
      numeric(item.count),
    ]),
  );
  if (Number.isFinite(from) && Number.isFinite(to) && from < to) {
    const marks =
      to - from >= 3_600_000 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1];
    for (const mark of marks) {
      const date = new Date(from + mark * (to - from));
      const label = element("time", "", hhmm.format(date));
      label.dateTime = date.toISOString();
      chartAxis.append(label);
    }
  }
  const max = Math.max(0, ...countByTime.values());
  scaleTop.textContent = shortCount.format(max);
  scaleMiddle.textContent = shortCount.format(max / 2);
  chartEmpty.hidden = !!max;
  chartEmpty.textContent = "No events in this time window.";
  bucketLabel.textContent = seconds
    ? (seconds % 3600 === 0
        ? seconds / 3600 + " h"
        : seconds % 60 === 0
          ? seconds / 60 + " min"
          : seconds + " s") + " buckets"
    : "UTC timeline";
  if (!max || !step || !Number.isFinite(from) || !Number.isFinite(to)) return;

  const firstBoundary = Math.floor(from / step) * step;
  const bucketCount = Math.ceil((to - firstBoundary) / step);
  if (bucketCount < 1 || bucketCount > 2000) return;
  let first = true;
  for (let i = 0; i < bucketCount; i++) {
    const time = firstBoundary + i * step;
    const count = countByTime.get(time) ?? 0;
    if (!count) {
      chartBars.append(element("span"));
      continue;
    }
    const button = element("button", "ds-chart-bar");
    button.type = "button";
    button.tabIndex = first ? 0 : -1;
    first = false;
    const bucketStart = Math.max(time, from);
    const bucketEnd = Math.min(time + step, to);
    const label =
      countFormat.format(count) +
      " events from " +
      detailDate.format(bucketStart) +
      " to " +
      hhmm.format(bucketEnd) +
      " UTC. Filter to this bucket.";
    button.title = label;
    button.setAttribute("aria-label", label);
    const bar = element("span");
    bar.style.setProperty(
      "--bar-height",
      ((100 * count) / max).toFixed(3) + "%",
    );
    button.append(bar);
    button.addEventListener("click", () =>
      chooseBucket(bucketStart, bucketEnd),
    );
    chartBars.append(button);
  }
}

function applyFacet(field: Stack, item: Frequency, fromRow = false) {
  if (field !== "host" && field !== "process") {
    const key = keepFilterOption(field, item);
    if (!key) return;
    renderFilterOptions();
    filterSelects[field].value = key;
    filterSelects[field].focus();
    filterChanged(field);
    return;
  }
  const text = query.value.trim();
  const filter = fieldEquals(field, item.value);
  query.value = text ? "(" + text + ") AND " + filter : filter;
  if (fromRow) query.focus();
  else stackTabs.find((tab) => tab.dataset.stack === field)?.focus();
  void search();
}

function renderStack() {
  const values =
    latest?.facets[stack]
      ?.filter(
        (item) =>
          item.value &&
          (stack !== "catalog" ||
            (isCatalog(item.value) && numeric(item.count) > 0)),
      )
      .slice(0, 5) ?? [];
  stackValues.replaceChildren();
  if (!values.length) {
    stackValues.append(
      element(
        "p",
        "ds-stack-empty",
        loading
          ? "Loading field counts…"
          : "No values for this field in the current result.",
      ),
    );
    return;
  }
  const max = Math.max(1, ...values.map((item) => numeric(item.count)));
  for (const item of values) {
    const formatted = countFormat.format(numeric(item.count));
    const label =
      stack === "host" || stack === "process"
        ? item.value
        : filterLabel(stack, item);
    const button = element("button", "ds-stack-item");
    button.type = "button";
    button.title = label;
    button.setAttribute(
      "aria-label",
      "Filter " +
        (stack === "code" ? "event ID" : stack) +
        " to " +
        label +
        ", " +
        formatted +
        " events",
    );
    button.style.setProperty(
      "--stack-width",
      ((100 * numeric(item.count)) / max).toFixed(3) + "%",
    );
    // The space keeps the visible text "lnx01 6,724,857" inside the name
    // (WCAG 2.5.3); the button is a grid, so it does not render.
    button.append(
      element("span", "ds-stack-value", label),
      " ",
      element("span", "ds-stack-count", formatted),
    );
    button.addEventListener("click", () => applyFacet(stack, item));
    stackValues.append(button);
  }
}

function knownCatalogMatches(row: EventRow) {
  return Array.isArray(row.catalogMatches)
    ? row.catalogMatches.filter((match) => isCatalog(match.catalog))
    : [];
}

function detailCatalogMatches(row: EventRow) {
  const matches = knownCatalogMatches(row);
  if (!matches.length) return;
  const section = element("section", "ds-detail-block ds-catalog-detail");
  const list = element("ul");
  section.append(
    element("h3", "", "Catalog leads"),
    element(
      "p",
      "",
      "Tool name matches are context for investigation. They do not establish intent or confirm an attack.",
    ),
  );
  for (const match of matches) {
    const item = element("li");
    item.append(
      element("strong", "ds-catalog-badge", catalogLabels[match.catalog]),
    );
    const field =
      match.matchedField === "parentProcess"
        ? "Parent process name"
        : "Process name";
    item.append(
      element(
        "span",
        "",
        field + " matched catalog entry " + (match.name || "name") + ".",
      ),
    );
    if (match.revision)
      item.append(
        element(
          "code",
          "ds-catalog-revision",
          "Catalog revision " + match.revision,
        ),
      );
    list.append(item);
  }
  section.append(list);
  detail.append(section);
}

function pivotFromEvent(at: number, queryText: string, isPowerShell = false) {
  pickedRange = {
    from: new Date(at - 300_000).toISOString(),
    to: new Date(at + 300_000).toISOString(),
  };
  powerShellPivot = isPowerShell
    ? { query: queryText, range: pickedRange }
    : null;
  resetFilters();
  windowLabel();
  query.value = queryText;
  eventDialog.close();
  rangeButton.focus();
  void search();
}

function isScriptBlock(row: EventRow) {
  const dataset = row.dataset?.toLowerCase();
  return (
    row.eventCode === "4104" &&
    row.source?.toLowerCase() === "elastic" &&
    (dataset === "windows-powershell" ||
      dataset === "windows.powershell_operational" ||
      dataset === "logs-windows.powershell_operational-mizan")
  );
}

function detailScriptBlock(row: EventRow) {
  const section = element("section", "ds-detail-block ds-script-detail");
  section.append(
    element("h3", "", "PowerShell script-block logging"),
    element(
      "p",
      "",
      "Event 4104 records a script block, not the command line that launched PowerShell.",
    ),
  );
  const at = timestamp(row.timestamp);
  if (knownValue(row.host) && Number.isFinite(at)) {
    const queryText = [
      fieldEquals("host", row.host),
      "type=process-start",
      "(" +
        [
          "powershell.exe",
          "powershell",
          "pwsh.exe",
          "pwsh",
          "powershell_ise.exe",
          "powershell_ise",
        ]
          .map((name) => fieldEquals("process", name))
          .join(" OR ") +
        ")",
    ].join(" AND ");
    const actions = element("div", "ds-detail-actions");
    const button = element(
      "button",
      "button ds-small-button",
      "Find nearby PowerShell process starts",
    );
    button.type = "button";
    button.addEventListener("click", () => pivotFromEvent(at, queryText, true));
    actions.append(button);
    section.append(
      actions,
      element(
        "p",
        "ds-note",
        "Searches this host five minutes either side of the event. Nearby process starts are candidates, not proof of what launched or produced the script block.",
      ),
    );
  }
  detail.append(section);
}

function exactTime(value: string) {
  const ms = timestamp(value);
  if (!Number.isFinite(ms)) return value;
  return (
    detailDate.format(ms) +
    "." +
    String(new Date(ms).getUTCMilliseconds()).padStart(3, "0") +
    " UTC"
  );
}

function eventTitle(row: EventRow) {
  if (isScriptBlock(row)) return "PowerShell script block";
  return (
    row.process ||
    row.action ||
    (row.eventType ? eventTypeLabel(row.eventType) : "") ||
    "Event details"
  );
}

// Pivots replace the search with a field match five minutes either side.
function detailPivots(row: EventRow) {
  const at = timestamp(row.timestamp);
  if (!Number.isFinite(at)) return;
  const section = element("section", "ds-detail-block ds-pivot-detail");
  const actions = element("div", "ds-detail-actions");
  const add = (label: string, terms: string[]) => {
    const button = element("button", "button ds-small-button", label);
    button.type = "button";
    button.addEventListener("click", () =>
      pivotFromEvent(at, terms.join(" AND ")),
    );
    actions.append(button);
  };
  const host = knownValue(row.host) ? row.host : "";
  if (host) add("Everything on " + host, [fieldEquals("host", host)]);
  if (host && usablePid(row.processId)) {
    add("Process ID " + row.processId + " on " + host, [
      fieldEquals("host", host),
      "(" +
        fieldEquals("pid", row.processId) +
        " OR " +
        fieldEquals("ppid", row.processId) +
        ")",
    ]);
  }
  if (host && usablePid(row.parentProcessId))
    add("Parent process ID " + row.parentProcessId, [
      fieldEquals("host", host),
      fieldEquals("pid", row.parentProcessId),
    ]);
  if (host && row.process)
    add(row.process + " on " + host, [
      fieldEquals("host", host),
      fieldEquals("process", row.process),
    ]);
  if (row.user) add("User " + row.user, [fieldEquals("user", row.user)]);
  if (row.sourceIp)
    add("Source IP " + row.sourceIp, [
      "(" +
        fieldEquals("srcip", row.sourceIp) +
        " OR " +
        fieldEquals("dstip", row.sourceIp) +
        ")",
    ]);
  if (row.destinationIp)
    add("Destination IP " + row.destinationIp, [
      "(" +
        fieldEquals("srcip", row.destinationIp) +
        " OR " +
        fieldEquals("dstip", row.destinationIp) +
        ")",
    ]);
  if (!actions.childElementCount) return;
  section.append(
    element("h3", "", "Pivot from this event"),
    actions,
    element(
      "p",
      "ds-note",
      "Each pivot searches five minutes either side of this event.",
    ),
  );
  detail.append(section);
}

function stopEventRecord() {
  eventRecordRequest?.abort();
  eventRecordRequest = null;
}

// Host and collector metadata and unmapped fields are long and secondary.
const collapsedSections = new Set<FieldSection["id"]>(["host", "other"]);

function recordSection(group: FieldSection) {
  const section = element("details", "ds-detail-block ds-record-section");
  section.open = !collapsedSections.has(group.id) || group.fields.length <= 6;
  section.append(
    element(
      "summary",
      "",
      group.title + " · " + countFormat.format(group.fields.length),
    ),
  );
  const list = element("dl", "ds-record-fields");
  for (const field of group.fields) {
    const item = element("div", "ds-record-field");
    item.dataset.kind = field.kind;
    const term = element("dt");
    term.append(
      element("span", "", field.label),
      element("code", "ds-record-path", field.path),
    );
    const value = element("dd", "", field.value);
    if (field.hint) value.append(element("span", "ds-record-hint", field.hint));
    item.append(term, value);
    list.append(item);
  }
  section.append(list);
  return section;
}

function renderRecord(target: HTMLElement, data: EventRecord) {
  const { record } = data;
  for (const block of Array.isArray(record?.blocks) ? record.blocks : []) {
    const section = element("section", "ds-detail-block ds-record-block");
    section.dataset.block = block.id;
    const heading = element("h3", "", block.title);
    heading.title = block.path;
    const pre = element("pre", "", block.value);
    if (block.id === "message" && block.value.length > 600) {
      const details = element("details", "ds-record-message");
      details.append(
        element(
          "summary",
          "",
          block.title +
            " · " +
            countFormat.format(block.value.length) +
            " characters",
        ),
        pre,
      );
      section.append(details);
    } else {
      section.append(heading, pre);
    }
    target.append(section);
  }
  for (const group of Array.isArray(record?.sections) ? record.sections : [])
    target.append(recordSection(group));
  const raw = element("details", "ds-detail-block ds-raw-document");
  raw.append(
    element(
      "summary",
      "",
      "Stored record · " + (data.event?.rawTable || "source") + " · JSON",
    ),
    element("pre", "", JSON.stringify(data.document, null, 2)),
  );
  target.append(raw);
  if (record?.emptyFieldCount) {
    target.append(
      element(
        "p",
        "ds-note",
        countFormat.format(record.emptyFieldCount) +
          (record.emptyFieldCount === 1
            ? " empty field is"
            : " empty fields are") +
          " hidden above and kept in the stored record.",
      ),
    );
  }
}

async function fetchEventRecord(
  row: EventRow,
  target: HTMLElement,
  status: HTMLElement,
) {
  const controller = new AbortController();
  eventRecordRequest = controller;
  const current = () =>
    !controller.signal.aborted &&
    eventRecordRequest === controller &&
    target.isConnected &&
    eventDialog.open;
  try {
    const response = await fetch(
      api + "event?" + new URLSearchParams({ id: row.id }),
      {
        signal: controller.signal,
        cache: "no-store",
        headers: { Accept: "application/json" },
      },
    );
    if (!current()) return;
    if (response.status === 404) {
      status.textContent = "The stored record for this event is not available.";
      return;
    }
    if (!response.ok) throw new Error("Record request unavailable");
    const data = (await response.json()) as EventRecord;
    if (!current()) return;
    status.remove();
    renderRecord(target, data);
  } catch {
    if (current()) {
      status.textContent =
        "The stored record could not be loaded. Close and reopen this event to try again.";
    }
  } finally {
    if (eventRecordRequest === controller) eventRecordRequest = null;
  }
}

function showDetail(row: EventRow) {
  stopEventRecord();
  required("event-title").textContent = eventTitle(row);
  required("detail-time").textContent = exactTime(row.timestamp);
  detail.replaceChildren();
  const platform =
    row.eventPlatform &&
    ["windows", "linux", "macos"].includes(row.eventPlatform)
      ? eventTypeLabel(row.eventPlatform)
      : undefined;
  const fields: [string, string | undefined, boolean?][] = [
    ["Host", row.host],
    ["User", row.user],
    ["Process", row.process],
    ["Parent process", row.parentProcess],
    ["Process ID", row.processId],
    ["Parent process ID", row.parentProcessId],
    ["Event type", row.eventType && eventTypeLabel(row.eventType)],
    ["Event ID / code", row.eventCode],
    ["Action", row.action, true],
    ["Source IP", row.sourceIp],
    ["Destination IP", row.destinationIp],
    ["Log family", row.logFamily && familyLabel(row.logFamily)],
    ["Platform", platform],
    [
      "Source / log",
      [row.source, row.dataset].filter(Boolean).join(" · "),
      true,
    ],
    ["Trace ID", row.traceId, true],
  ];
  const grid = element("dl", "ds-detail-grid");
  // Fields pair up in two columns. A field left without a partner before a
  // full-width field, or at the end, takes the whole row instead of leaving
  // an empty cell.
  let run = 0;
  let lastHalf: HTMLElement | null = null;
  const closeRun = () => {
    if (run % 2 && lastHalf) lastHalf.classList.add("wide");
    run = 0;
  };
  for (const [label, value, wide] of fields) {
    if (!value) continue;
    const field = element("div", wide ? "wide" : "");
    field.append(element("dt", "", label), element("dd", "", value));
    if (wide) closeRun();
    else {
      run++;
      lastHalf = field;
    }
    grid.append(field);
  }
  closeRun();
  detail.append(grid);
  detailCatalogMatches(row);
  // Every result opens its stored record: command lines, scripts, users,
  // addresses and every other field the source logged.
  const record = element("div", "ds-event-record");
  const status = element("p", "ds-record-state", "Loading the stored record…");
  status.setAttribute("role", "status");
  record.append(status);
  detail.append(record);
  if (isScriptBlock(row)) detailScriptBlock(row);
  detailPivots(row);
  eventDialog.showModal();
  void fetchEventRecord(row, record, status);
}

function cell(value?: string) {
  return element("td", "", value || "—");
}

function eventFacetCell(field: "type" | "code", row: EventRow) {
  const value = field === "type" ? row.eventType : row.eventCode;
  if (!value) return cell();
  const label = field === "type" ? eventTypeLabel(value) : value;
  const context =
    field === "code"
      ? [row.dataset !== row.source && row.dataset, row.source]
          .filter(Boolean)
          .join(" · ")
      : "";
  const title =
    "Filter to " +
    (field === "type" ? "event type " : "event ID / code ") +
    label +
    (context ? " · " + context : "");
  const td = element("td");
  const button = element("button", "ds-event-facet", label);
  button.type = "button";
  button.title = title;
  button.setAttribute("aria-label", title);
  button.addEventListener("click", () =>
    applyFacet(
      field,
      {
        value,
        count: 0,
        dataset: row.dataset,
        source: row.source,
        family: row.logFamily,
      },
      true,
    ),
  );
  td.append(button);
  return td;
}

function appendRows(events: EventRow[]) {
  const batch = document.createDocumentFragment();
  for (const row of events) {
    const tr = element("tr");
    const time = element("time", "", displayTime(row.timestamp, rowTime));
    if (row.timestamp) {
      time.dateTime = row.timestamp;
      time.title = displayTime(row.timestamp, detailDate) + " UTC";
    }
    const timeCell = element("td");
    timeCell.append(time);
    const sourceCell = element("td");
    const sourceBadge = element(
      "span",
      "ds-source-badge",
      row.logFamily
        ? familyLabel(row.logFamily)
        : row.source || row.dataset || "—",
    );
    sourceBadge.title = [
      row.logFamily && familyLabel(row.logFamily),
      row.source,
      row.dataset,
    ]
      .filter(Boolean)
      .join(" · ");
    sourceCell.append(sourceBadge);
    if (
      row.dataset &&
      ((row.source && row.dataset !== row.source) || row.logFamily)
    ) {
      const dataset = element("span", "ds-event-dataset", row.dataset);
      dataset.title = row.dataset;
      sourceCell.append(dataset);
    }
    const action = row.commandLine || row.message || row.action;
    const processCell = cell(row.process);
    const catalogMatches = Array.from(
      new Set(knownCatalogMatches(row).map((match) => match.catalog)),
    );
    if (catalogMatches.length) {
      const badges = element("span", "ds-event-catalogs");
      for (const match of catalogMatches) {
        const badge = element("span", "ds-catalog-badge", catalogLabels[match]);
        badge.title =
          catalogLabels[match] + " tool name lead, not a confirmed finding";
        badges.append(badge);
      }
      processCell.append(badges);
    }
    const actionCell = cell(action);
    if (action) actionCell.title = action;
    const details = element("td");
    const button = element("button", "ds-event-open", "›");
    button.type = "button";
    button.setAttribute(
      "aria-label",
      "Inspect event at " + displayTime(row.timestamp, detailDate) + " UTC",
    );
    button.addEventListener("click", () => showDetail(row));
    details.append(button);
    tr.append(
      timeCell,
      sourceCell,
      cell(row.host),
      processCell,
      eventFacetCell("type", row),
      eventFacetCell("code", row),
      actionCell,
      details,
    );
    batch.append(tr);
  }
  rows.append(batch);
}

function displayResult(result: SearchResult, append: boolean) {
  // A broad text search can match too much to count in time. The page of
  // results still returns; totals, the timeline and stacks are then absent.
  const counted = result.countsAvailable !== false && result.total !== null;
  if (!append) {
    latest = result;
    eventTotal.textContent = counted
      ? countFormat.format(numeric(result.total))
      : "—";
    renderChart(result);
    if (!counted) {
      scaleTop.textContent = scaleMiddle.textContent = "—";
      chartEmpty.textContent =
        "Counts are unavailable for this broad search. Narrow the time range or add a filter.";
      chartEmpty.hidden = false;
    }
    renderStack();
    rows.replaceChildren();
    visibleRows = 0;
  }
  rememberAvailableFilters(result);
  openApiQuery.disabled = false;
  openExport.hidden = !(
    result.capabilities?.export &&
    numeric(result.capabilities.exportMaxRows) &&
    (numeric(result.total) || !counted)
  );
  const totalText = counted
    ? countFormat.format(numeric(result.total)) + " matches"
    : "Matches found · counts unavailable";
  const timeText =
    typeof result.elapsedMs === "number"
      ? " · " + countFormat.format(Math.round(result.elapsedMs)) + " ms"
      : "";
  resultsMeta.textContent = totalText + timeText;
  resultStatus.textContent =
    totalText +
    (append ? ", " + result.events.length + " additional events loaded" : "");
  appendRows(result.events);
  visibleRows += result.events.length;
  nextCursor = result.nextCursor || null;
  if (!visibleRows) {
    const unfiltered = !appliedQuery && !appliedRange && !appliedCatalog;
    const pivot =
      powerShellPivot?.query === appliedQuery &&
      powerShellPivot.range === appliedRange;
    setEmpty(
      pivot
        ? "No nearby PowerShell process starts matched"
        : unfiltered
          ? "No indexed events in the default window"
          : "No events matched this search",
      pivot
        ? "The selected host, time, and filters found no recorded launch candidates. The script-block event alone does not identify the invocation."
        : unfiltered
          ? "The index may still be loading or the selected sources may not cover this window."
          : "Try a broader time range or remove a filter to explore again.",
    );
  } else {
    resultsEmpty.hidden = true;
    tableWrap.hidden = false;
    pagination.hidden = false;
    loadMore.hidden = !nextCursor;
    pageInfo.textContent = counted
      ? "Showing " +
        countFormat.format(visibleRows) +
        " of " +
        countFormat.format(numeric(result.total)) +
        " matching events"
      : "Showing " + countFormat.format(visibleRows) + " matching events";
  }
}

function appliedParams(result: SearchResult) {
  const params = new URLSearchParams({
    q: appliedQuery,
    from: result.from,
    to: result.to,
  });
  if (appliedCatalog) params.set("catalog", appliedCatalog);
  return params;
}

function showApiQuery() {
  if (!latest) return;
  const params = appliedParams(latest);
  params.set("limit", "50");
  apiInput.value = new URL(api + "events?" + params, location.origin).href;
  copyStatus.textContent = "";
  apiDialog.showModal();
  void copyApiQuery();
}

async function copyApiQuery() {
  try {
    await navigator.clipboard.writeText(apiInput.value);
    if (apiDialog.open) copyStatus.textContent = "Copied the API URL.";
  } catch {
    if (!apiDialog.open) return;
    apiInput.focus();
    apiInput.select();
    copyStatus.textContent = "Use your keyboard or device’s copy action.";
  }
}

function showExport() {
  if (!latest?.capabilities?.export || exportInFlight) return;
  const total = numeric(latest.total);
  const maximum = numeric(latest.capabilities.exportMaxRows);
  exportLimit.textContent =
    latest.total === null
      ? "This search matches too many events to count. Each download is limited to the first " +
        countFormat.format(maximum) +
        " events."
      : total > maximum
        ? "This search matches " +
          countFormat.format(total) +
          " events. A download includes only the first " +
          countFormat.format(maximum) +
          ". Narrow your query for a complete download."
        : "This search matches " +
          countFormat.format(total) +
          " events. Each download is limited to " +
          countFormat.format(maximum) +
          " events.";
  exportStatus.textContent = "";
  exportDialog.showModal();
}

async function downloadExport(format: "csv" | "jsonl") {
  if (!latest?.capabilities?.export || exportInFlight) return;
  exportInFlight = true;
  exportButtons.forEach((button) => {
    button.disabled = true;
  });
  exportStatus.textContent = "Preparing the filtered export…";
  const params = appliedParams(latest);
  params.set("format", format);
  params.set("limit", String(latest.capabilities.exportMaxRows));
  try {
    const response = await fetch(api + "export?" + params, {
      cache: "no-store",
    });
    if (
      !response.ok ||
      !response.headers.get("Content-Disposition")?.startsWith("attachment")
    ) {
      if (response.status === 401 || response.status === 403) {
        openExport.hidden = true;
        throw new Error("Exports are not available for this dataset.");
      }
      if (response.status === 429)
        throw new Error("Another export is running. Try again in a moment.");
      throw new Error(
        "The export could not be prepared. Try narrowing the search or retrying.",
      );
    }
    const url = URL.createObjectURL(await response.blob());
    const link = element("a");
    link.href = url;
    link.download = datasetId + "-events." + format;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    const count = numeric(response.headers.get("X-Dataset-Row-Count"));
    const more = response.headers.get("X-Dataset-Next-Cursor")
      ? " More events match; narrow the search or page through the API for the rest."
      : "";
    exportStatus.textContent =
      (count
        ? "Download started · " + countFormat.format(count) + " events."
        : "Download started.") + more;
  } catch (error) {
    exportStatus.textContent =
      error instanceof Error && error.name !== "TypeError"
        ? error.message
        : "The download failed. Try again.";
  } finally {
    exportInFlight = false;
    exportButtons.forEach((button) => {
      button.disabled = false;
    });
  }
}

// 404 means this copy of the site has no dataset API (a static preview, or
// dev before the API is mounted). 503 with a configuration state means the
// API is deployed without its database settings.
function unavailableState(
  status: number,
  payload: unknown,
): Unavailable | null {
  const body =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const state = [body.state, body.dataState, body.connection, body.search].find(
    (value): value is string => typeof value === "string",
  );
  const casesAvailable =
    "Search, event details and exports are off. The case notes and dataset sources are still available.";
  if (status === 404) {
    return {
      label: "Not available here",
      title: "Live search is not available here",
      copy: "This copy of the site has no dataset API. " + casesAvailable,
    };
  }
  if (
    status === 503 &&
    (state === "unconfigured" ||
      state === "not-configured" ||
      state === "not_configured")
  ) {
    return {
      label: "Not connected",
      title: "Live search is not connected",
      copy:
        "This deployment has no connection to the dataset’s database. " +
        casesAvailable,
    };
  }
  if (state === "awaiting-curated-dataset") {
    return {
      label: "Dataset loading",
      title: "The dataset is still loading",
      copy: "Search and exports open once the dataset is imported and indexed.",
    };
  }
  return null;
}

function showUnavailable(state: Unavailable) {
  root.dataset.live = "off";
  setConnection("offline", state.label);
  resetOverview("Live search is unavailable.");
  resultsMeta.textContent = state.label;
  setEmpty(state.title, state.copy, true);
  resultStatus.textContent = state.title;
}

async function search(cursor?: string) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const append = Boolean(cursor);
  if (!append) {
    appliedQuery = queryWithFilters();
    appliedRange = pickedRange;
    const catalog = selectedFilter("catalog")?.value;
    appliedCatalog = catalog && isCatalog(catalog) ? catalog : null;
    latest = null;
    openApiQuery.disabled = true;
    openExport.hidden = true;
    nextCursor = null;
    visibleRows = 0;
    rows.replaceChildren();
    resetOverview("Loading…");
    setEmpty("Searching", "Running the query against the indexed telemetry.");
    resultsMeta.textContent = "Searching…";
    resultStatus.textContent = "Searching";
  }
  updateClearSearch();
  toggleError(searchError);
  markQueryInvalid(false);
  const range = appliedRange ?? defaultWindow;
  const params = new URLSearchParams({
    q: appliedQuery,
    from: range.from,
    to: range.to,
    limit: "50",
  });
  if (appliedCatalog) params.set("catalog", appliedCatalog);
  if (cursor) params.set("cursor", cursor);
  resultsPanel.setAttribute("aria-busy", "true");
  loading = true;
  loadMore.disabled = true;
  let refused = false;
  try {
    const response = await fetch(api + "search?" + params, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const payload: unknown = await response.json().catch(() => null);
    if (controller.signal.aborted) return;
    const unavailable = response.ok
      ? null
      : unavailableState(response.status, payload);
    if (unavailable) {
      if (append) resultStatus.textContent = unavailable.title;
      else showUnavailable(unavailable);
      return;
    }
    if (!response.ok) {
      if (response.status >= 500) setConnection("error", "Search unavailable");
      refused = response.status === 400 && !append;
      const message =
        payload && typeof payload === "object" && "error" in payload
          ? payload.error
          : null;
      throw new Error(
        typeof message === "string"
          ? message
          : "Search returned HTTP " + response.status + ".",
      );
    }
    const result = payload as SearchResult;
    if (
      !result ||
      !Array.isArray(result.events) ||
      !Array.isArray(result.histogram) ||
      !result.facets
    ) {
      throw new Error("The dataset search returned an unexpected response.");
    }
    if (numeric(result.total) > 0 || result.events.length) {
      setConnection("ready", "Live index");
    } else if (!appliedQuery && !appliedRange && !appliedCatalog) {
      setConnection("empty", "No indexed events");
    } else if (connection.dataset.state !== "ready") {
      setConnection("ready", "Live index");
    }
    loading = false;
    delete root.dataset.live;
    displayResult(result, append);
  } catch (error) {
    if (controller.signal.aborted) return;
    const network = error instanceof TypeError;
    const message =
      error instanceof Error && !network
        ? error.message
        : "Could not reach the dataset search. Try running the search again.";
    toggleError(searchError, message);
    markQueryInvalid(refused);
    if (connection.dataset.state === "loading" || network)
      setConnection("error", "Search unavailable");
    if (!append) {
      resetOverview("No search results to display.");
      resultsMeta.textContent = "Search unavailable";
      setEmpty(
        "Search did not complete",
        "Check the query or try again in a moment.",
      );
    } else {
      resultStatus.textContent = "Could not load additional events.";
    }
  } finally {
    if (!controller.signal.aborted) {
      loading = false;
      loadMore.disabled = false;
      resultsPanel.removeAttribute("aria-busy");
      if (request === controller) request = null;
    }
  }
}

queryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void search();
});
query.addEventListener("input", updateClearSearch);
clear.addEventListener("click", () => {
  query.value = "";
  resetFilters();
  query.focus();
  void search();
});
loadMore.addEventListener("click", () => {
  if (nextCursor && !loading) void search(nextCursor);
});
starterQuery.addEventListener("change", () => {
  if (!starterQuery.value) return;
  const option = starterQuery.selectedOptions[0];
  const starterWindow = caseSearchWindow(
    new URLSearchParams({
      from: option?.dataset.from ?? "",
      to: option?.dataset.to ?? "",
    }),
  );
  if (starterWindow) {
    pickedRange = starterWindow;
    windowLabel();
  }
  query.value = starterQuery.value;
  starterQuery.selectedIndex = 0;
  resetFilters();
  void search();
});
browseDefender.addEventListener("click", () => {
  resetFilters();
  query.value = "";
  filterSelects.family.value = filterKey({ value: "defender-xdr", count: 0 });
  filterSelects.family.focus();
  filterChanged("family");
});
for (const field of filterKeys) {
  filterSelects[field].addEventListener("change", () => filterChanged(field));
}
openApiQuery.addEventListener("click", showApiQuery);
required("copy-api-url").addEventListener("click", () => {
  void copyApiQuery();
});
openExport.addEventListener("click", showExport);
for (const button of exportButtons) {
  button.addEventListener("click", () => {
    const format = button.dataset.export;
    if (format === "csv" || format === "jsonl") void downloadExport(format);
  });
}
for (const button of stackTabs) {
  button.addEventListener("click", () => {
    stack = button.dataset.stack as Stack;
    for (const tab of stackTabs) {
      tab.setAttribute("aria-pressed", String(tab === button));
    }
    renderStack();
  });
}
chartBars.addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const bars = Array.from(chartBars.querySelectorAll("button"));
  const current = bars.findIndex((bar) => bar === event.target);
  if (current < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? bars.length - 1
        : Math.max(
            0,
            Math.min(
              bars.length - 1,
              current + (event.key === "ArrowLeft" ? -1 : 1),
            ),
          );
  bars[current]!.tabIndex = -1;
  bars[next]!.tabIndex = 0;
  bars[next]!.focus();
});
required("open-help").addEventListener("click", () => helpDialog.showModal());
eventDialog.addEventListener("close", () => {
  // The close event is queued and can arrive after a new inspector has opened.
  if (eventDialog.open) return;
  stopEventRecord();
});
rangeButton.addEventListener("click", () => {
  const range = pickedRange || latest || defaultWindow;
  const from = timestamp(range.from);
  const to = timestamp(range.to);
  start.value = Number.isFinite(from)
    ? new Date(from).toISOString().slice(0, 19)
    : "";
  end.value = Number.isFinite(to)
    ? new Date(to).toISOString().slice(0, 19)
    : "";
  toggleError(rangeError);
  rangeDialog.showModal();
});
required("range-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const from = timestamp(start.value);
  const to = timestamp(end.value);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    toggleError(rangeError, "Select an end time after the start time.");
    return;
  }
  pickedRange = {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
  };
  windowLabel();
  rangeDialog.close();
  void search();
});
required("reset-range").addEventListener("click", () => {
  pickedRange = null;
  windowLabel();
  rangeDialog.close();
  void search();
});
document.addEventListener("keydown", (event) => {
  if (
    event.key === "/" &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !(
      event.target instanceof HTMLElement &&
      (event.target.isContentEditable ||
        event.target.matches("input, textarea, select"))
    ) &&
    !document.querySelector("dialog[open]")
  ) {
    event.preventDefault();
    query.focus();
  }
});

const initial = new URLSearchParams(window.location.search);
const initialQuery = initial.get("q");
if (initialQuery && initialQuery.length <= 2048) query.value = initialQuery;
pickedRange = caseSearchWindow(initial);
windowLabel();
void search();
