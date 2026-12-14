import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { datasets, featuredDataset } from "../../src/lib/datasets/registry";

// The static test server has no dataset API, so every live response here is
// mocked with the shapes api/datasets.ts returns.
const dataset = featuredDataset;
const searchPath = `/datasets/${dataset.id}/`;
const casePath = `${searchPath}case/`;
const api = `/api/datasets/${dataset.id}/`;
const opening = {
  from: "2026-12-06T18:45:00.000Z",
  to: "2026-12-06T18:51:00.000Z",
};
// Log data is attacker-controlled; it must render as text, never as markup.
const hostile = '<img src=x onerror="window.__datasetXss=1">';

const events = [
  {
    id: "2-2733492",
    timestamp: "2026-12-06T18:50:59.998Z",
    source: "elastic",
    dataset: "windows-security",
    logFamily: "windows-security",
    host: "ws05",
    process: "",
    parentProcess: "",
    user: "",
    commandLine: "",
    processId: "",
    parentProcessId: "",
    traceId: "",
    sourceIp: "191.215.36.104",
    destinationIp: "10.10.2.14",
    eventType: "network",
    eventCode: "5152",
    action: "windows-firewall-packet-drop",
    eventPlatform: "windows",
    catalogMatches: [],
    message: "The Windows Filtering Platform has blocked a packet.",
  },
  {
    id: "7-918273",
    timestamp: "2026-12-06T18:46:31.204Z",
    source: "elastic",
    dataset: "windows.sysmon_operational",
    logFamily: "sysmon",
    host: "ws02",
    process: "powershell.exe",
    parentProcess: "cmd.exe",
    user: "MIZAN\\svc-backup",
    commandLine: `powershell.exe -nop -c "${hostile}"`,
    processId: "4120",
    parentProcessId: "3312",
    traceId: "",
    sourceIp: "",
    destinationIp: "",
    eventType: "process-start",
    eventCode: "1",
    action: "Process Create",
    eventPlatform: "windows",
    catalogMatches: [
      {
        catalog: "lolbas",
        name: "Powershell.exe",
        revision: "lolbas-2026-11-30",
        matchedField: "process",
      },
    ],
    message: "Process Create",
  },
];
const histogram = [210, 180, 240, 200, 190, 214];

function searchResponse(from: string, to: string) {
  return {
    events,
    nextCursor: null,
    total: 1234,
    countsAvailable: true,
    histogram: histogram.map((count, minute) => ({
      timestamp: new Date(Date.parse(from) + minute * 60_000).toISOString(),
      count,
    })),
    facets: {
      host: [
        { value: "ws02", count: 700 },
        { value: "ws05", count: 534 },
      ],
      process: [{ value: "powershell.exe", count: 42 }],
      source: [{ value: "elastic", count: 1234 }],
      catalog: [
        { value: "lolbas", count: 42 },
        { value: "lolrmm", count: 0 },
      ],
      type: [
        { value: "network", count: 900 },
        { value: "process-start", count: 334 },
      ],
      dataset: [
        {
          value: "windows-security",
          count: 900,
          source: "elastic",
          family: "windows-security",
        },
      ],
      code: [
        {
          value: "5152",
          count: 900,
          source: "elastic",
          dataset: "windows-security",
          family: "windows-security",
        },
      ],
      family: [
        { value: "windows-security", count: 900 },
        { value: "sysmon", count: 334 },
      ],
    },
    from,
    to,
    bucketSeconds: 60,
    elapsedMs: 412,
    capabilities: {
      export: true,
      exportMaxRows: 500,
      mode: "public",
      catalog: true,
    },
  };
}

const eventDetails = {
  event: {
    id: "7-918273",
    timestamp: "2026-12-06T18:46:31.204Z",
    source: "elastic",
    dataset: "windows.sysmon_operational",
    logFamily: "sysmon",
    rawTable: "elastic.windows_sysmon",
    eventType: "process-start",
    eventCode: "1",
  },
  record: {
    blocks: [
      {
        id: "command",
        title: "Command line",
        path: "process.command_line",
        value: events[1]!.commandLine,
      },
    ],
    sections: [
      {
        id: "process",
        title: "Process",
        fields: [
          {
            path: "process.executable",
            label: "Executable",
            value:
              "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
            kind: "path",
          },
          {
            path: "process.pid",
            label: "Process ID",
            value: "4120",
            kind: "number",
          },
        ],
      },
    ],
    fieldCount: 3,
    emptyFieldCount: 2,
  },
  document: { process: { pid: 4120, command_line: events[1]!.commandLine } },
};

async function mockApi(page: Page) {
  const requests: URL[] = [];
  await page.route("**/api/datasets/**", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const endpoint = url.pathname.slice(api.length);
    if (endpoint === "search") {
      return route.fulfill({
        json: searchResponse(
          url.searchParams.get("from")!,
          url.searchParams.get("to")!,
        ),
      });
    }
    if (endpoint === "event" && url.searchParams.get("id") === "7-918273") {
      return route.fulfill({ json: eventDetails });
    }
    if (endpoint === "export") {
      return route.fulfill({
        contentType: "text/csv; charset=utf-8",
        headers: {
          "Content-Disposition": 'attachment; filename="events.csv"',
          "X-Dataset-Row-Count": "2",
          "X-Dataset-Truncated": "true",
        },
        body: '"id","timestamp"\r\n"2-2733492","2026-12-06T18:50:59.998Z"\r\n',
      });
    }
    return route.fulfill({
      status: 404,
      json: { error: "Unknown dataset endpoint." },
    });
  });
  return requests;
}

const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

test("the main navigation opens the featured dataset with its case-study pills", async ({
  page,
}) => {
  await mockApi(page);
  await page.goto("/");
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation.getByRole("link").first()).toHaveText("Datasets");
  const link = navigation.getByRole("link", { name: "Datasets", exact: true });
  await expect(link).toHaveAttribute("href", searchPath);
  await link.click();
  await expect(page).toHaveURL(searchPath);
  await expect(link).toHaveClass(/active/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    dataset.name,
  );
  await expect(
    page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Datasets", exact: true }),
  ).toHaveAttribute("href", "/datasets/");

  const pills = page.getByRole("navigation", { name: "Case studies" });
  await expect(pills.getByRole("link")).toHaveCount(datasets.length);
  const current = pills.getByRole("link", { name: /case study 01/i });
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect(current).toContainText(dataset.name);
  await expect(current.locator(".live-dot")).toHaveCount(1);
  const soon = pills.locator('[aria-disabled="true"]');
  await expect(soon).toHaveText(/case study 02\s*·\s*coming soon/i);
  await expect(soon).not.toHaveAttribute("href");
});

test("the hub shows case study 01 and the next case study placeholder", async ({
  page,
}) => {
  await page.goto("/datasets/");
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Datasets", exact: true }),
  ).toHaveClass(/active/);
  const card = page.getByRole("article", { name: dataset.name });
  await expect(card).toContainText(/case study 01/i);
  await expect(card).not.toContainText(dataset.datasetId);
  await expect(card).toContainText(
    `${compact.format(dataset.stats.events)} events`,
  );
  await expect(card).not.toContainText("log streams");
  await expect(card).toContainText("Nov 30 – Dec 7, 2026 UTC");
  await expect(
    card.getByRole("link", { name: dataset.author.name }),
  ).toHaveAttribute("href", dataset.author.url!);
  await expect(
    card.getByRole("link", { name: dataset.license.name }),
  ).toBeVisible();
  const search = card.getByRole("link", { name: "Search the data" });
  await expect(search).toHaveAttribute("href", searchPath);
  await expect(search).toHaveClass(/button-primary/);
  await expect(card.getByRole("link", { name: "Case notes" })).toHaveAttribute(
    "href",
    casePath,
  );

  const soon = page.getByRole("article", { name: "Coming soon" });
  await expect(soon).toContainText(/case study 02/i);
  await expect(soon).toContainText("in preparation");
  await expect(soon.getByRole("link")).toHaveCount(0);

  await expect(
    page
      .getByRole("contentinfo")
      .getByRole("link", { name: "Datasets", exact: true }),
  ).toHaveAttribute("href", "/datasets/");
  await page.goto("/tools/artex/");
  await expect(
    page.getByRole("link", { name: dataset.name, exact: true }),
  ).toHaveAttribute("href", searchPath);
});

test("search renders counts and rows, and the inspector shows log data as text", async ({
  page,
}) => {
  const requests = await mockApi(page);
  await page.goto(searchPath);
  await expect(page.locator("#event-total")).toHaveText("1,234");
  await expect(page.locator("#connection")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await expect(page.locator("#connection")).toBeHidden();
  await expect(page.locator("#results-meta")).toHaveText(
    "1,234 matches · 412 ms",
  );
  const search = requests.find((url) => url.pathname === `${api}search`)!;
  expect(search.searchParams.get("from")).toBe(dataset.defaultWindow.from);
  expect(search.searchParams.get("to")).toBe(dataset.defaultWindow.to);
  expect(search.searchParams.get("limit")).toBe("50");

  await expect(page.locator(".ds-chart-bar")).toHaveCount(histogram.length);
  await expect(page.locator(".ds-stack-item").first()).toContainText("ws02");
  const rows = page.locator("#rows tr");
  await expect(rows).toHaveCount(events.length);
  await expect(rows.nth(1)).toContainText(hostile);
  await expect(rows.nth(1)).toContainText("LOLBAS");
  await expect(page.locator("#page-info")).toHaveText(
    "Showing 2 of 1,234 matching events",
  );

  await rows
    .nth(1)
    .getByRole("button", { name: /^Inspect event at/ })
    .click();
  const inspector = page.getByRole("dialog", { name: "powershell.exe" });
  await expect(inspector).toBeVisible();
  await expect(inspector.locator(".ds-record-block pre")).toHaveText(
    events[1]!.commandLine,
  );
  await expect(inspector).toContainText(
    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  await expect(inspector).toContainText("Catalog leads");
  await expect(
    inspector.getByRole("button", { name: "Everything on ws02" }),
  ).toBeVisible();
  expect(
    requests.some(
      (url) =>
        url.pathname === `${api}event` &&
        url.searchParams.get("id") === "7-918273",
    ),
  ).toBe(true);
  await expect(page.locator("#dataset-explorer img")).toHaveCount(0);
  expect(await page.evaluate(() => "__datasetXss" in window)).toBe(false);
  await inspector
    .getByRole("button", { name: "Close event inspector" })
    .click();
  await expect(inspector).toBeHidden();

  await page.getByRole("button", { name: "Copy API URL" }).click();
  const shown = new URL(await page.locator("#api-query-url").inputValue());
  expect(shown.origin + shown.pathname).toBe(
    new URL(`${api}events`, page.url()).href,
  );
  expect(shown.searchParams.get("from")).toBe(dataset.defaultWindow.from);
  expect(shown.searchParams.get("limit")).toBe("50");
});

test("export downloads the current search and says when more events match", async ({
  page,
}) => {
  const requests = await mockApi(page);
  await page.goto(searchPath);
  await expect(page.locator("#rows tr")).toHaveCount(events.length);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export these results" });
  await expect(dialog).toContainText(
    "This search matches 1,234 events. A download is a sample of the first 500.",
  );
  await expect(dialog.locator("#export-license")).toContainText(
    "by Renzon Cruz, licensed CC BY-NC 4.0. Non-commercial use only.",
  );
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toBe(`${dataset.id}-events.csv`);
  await expect(dialog.locator("#export-status")).toHaveText(
    /^Download started · 2 events\. More events match; this file is a sample\.$/,
  );
  const exported = requests.find((url) => url.pathname === `${api}export`)!;
  expect(exported.searchParams.get("format")).toBe("csv");
  expect(exported.searchParams.get("limit")).toBe("500");
  expect(exported.searchParams.has("cursor")).toBe(false);
  expect(exported.searchParams.get("from")).toBe(dataset.defaultWindow.from);
});

test("case notes open the search on the reported window", async ({ page }) => {
  const requests = await mockApi(page);
  await page.goto(casePath);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Case notes",
  );
  await expect(
    page.getByRole("link", { name: "JSON evidence brief" }),
  ).toHaveAttribute("href", `${api}opening-move`);
  await page.getByRole("link", { name: "Explore 18:45–18:51 UTC" }).click();
  await expect(page).toHaveURL(
    `${searchPath}?${new URLSearchParams(opening)}#query-title`,
  );
  await expect(page.locator("#range-label")).toHaveText("6 Dec, 18:45 → 18:51");
  await expect(page.locator("#rows tr")).toHaveCount(events.length);
  const search = requests.findLast((url) => url.pathname === `${api}search`)!;
  expect(search.searchParams.get("from")).toBe(opening.from);
  expect(search.searchParams.get("to")).toBe(opening.to);
});

test("dialogs, the inspect button and query errors stay in reach", async ({
  page,
}) => {
  await mockApi(page);
  await page.route("**/api/datasets/**", (route) =>
    new URL(route.request().url()).searchParams.get("q")?.startsWith("(")
      ? route.fulfill({
          status: 400,
          json: { error: "Close the parenthesized expression." },
        })
      : route.fallback(),
  );
  // From 1680px the site zooms the page by 1.25 (global.css).
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(searchPath);
  await page
    .locator("#rows tr")
    .nth(1)
    .getByRole("button", { name: /^Inspect event at/ })
    .click();
  const lastPivot = page.locator(".ds-pivot-detail button").last();
  await lastPivot.scrollIntoViewIfNeeded();
  await lastPivot.click({ trial: true, timeout: 5000 });
  await page.getByRole("button", { name: "Close event inspector" }).click();

  await page.setViewportSize({ width: 375, height: 812 });
  const table = (await page.locator("#table-wrap").boundingBox())!;
  const inspect = (await page.locator(".ds-event-open").first().boundingBox())!;
  expect(inspect.x + inspect.width).toBeLessThanOrEqual(table.x + table.width);

  await page.evaluate(() => window.scrollTo(0, 0));
  const query = page.locator("#query");
  await query.fill("(host:dc01");
  await query.press("Enter");
  await expect(page.locator("#search-error")).toHaveText(
    "Close the parenthesized expression.",
  );
  await expect(page.locator("#search-error")).toBeInViewport();
  await expect(query).toHaveAttribute("aria-invalid", "true");
  await expect(query).toHaveAttribute("aria-describedby", "search-error");
});

test("an unconfigured API shows a calm unavailable state", async ({ page }) => {
  await page.route("**/api/datasets/**", (route) =>
    route.fulfill({
      status: 503,
      json: {
        dataState: "not-configured",
        error: "Live search is not configured for this deployment.",
      },
    }),
  );
  await page.goto(searchPath);
  await expect(
    page.getByRole("heading", { name: "Live search is not connected" }),
  ).toBeVisible();
  await expect(page.locator("#connection")).toHaveText("Not connected");
  await expect(page.locator("#search-error")).toBeHidden();
  await expect(page.locator(".ds-overview")).toBeHidden();
  await expect(
    page.getByRole("link", { name: "Read the case notes" }),
  ).toHaveAttribute("href", casePath);
});

test("a copy of the site without the dataset API says so", async ({ page }) => {
  await page.route("**/api/datasets/**", (route) =>
    route.fulfill({ status: 404, contentType: "text/html", body: "Not found" }),
  );
  await page.goto(searchPath);
  await expect(
    page.getByRole("heading", { name: "Live search is not available here" }),
  ).toBeVisible();
  await expect(page.locator("#search-error")).toBeHidden();
});

for (const theme of ["dark", "light"]) {
  for (const width of [375, 1440]) {
    test(`datasets pages fit ${width}px and pass WCAG AA in the ${theme} theme`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript((selectedTheme) => {
        localStorage.setItem("openattacks-theme", selectedTheme);
      }, theme);
      await page.setViewportSize({ width, height: 900 });
      await mockApi(page);
      const scan = async (label: string) => {
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          `${label}: horizontal overflow`,
        ).toBe(true);
        const result = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(
          result.violations,
          `${theme} ${width}px ${label}: ${JSON.stringify(result.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })))}`,
        ).toEqual([]);
      };
      for (const path of ["/datasets/", casePath, "/tools/artex/"]) {
        await page.goto(path);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await scan(path);
      }
      await page.goto(searchPath);
      await expect(page.locator("#rows tr")).toHaveCount(events.length);
      await scan(searchPath);
      await page
        .locator("#rows tr")
        .nth(1)
        .getByRole("button", { name: /^Inspect event at/ })
        .click();
      await expect(page.locator(".ds-record-block pre")).toBeVisible();
      await scan(`${searchPath} inspector`);
    });
  }
}
