import { strict as assert } from "node:assert";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { GET } from "../../api/datasets.ts";
import { featuredDataset as dataset } from "../../src/lib/datasets/registry.ts";

const origin = "http://localhost";
const call = (path: string, init?: RequestInit) =>
  GET(new Request(origin + path, init));
const base = `/api/datasets/${dataset.id}/`;
const { urlEnv, caEnv } = dataset.database;

// These tests describe a deployment without the database secrets, which is
// what previews, Playwright and local builds see.
const saved = { url: process.env[urlEnv], ca: process.env[caEnv] };
before(() => {
  delete process.env[urlEnv];
  delete process.env[caEnv];
});
after(() => {
  if (saved.url !== undefined) process.env[urlEnv] = saved.url;
  if (saved.ca !== undefined) process.env[caEnv] = saved.ca;
});

function assertSecure(response: Response) {
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
}

test("only GET is served", async () => {
  for (const method of ["POST", "PUT", "DELETE", "HEAD", "OPTIONS"]) {
    const response = await call(base + "search", { method });
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get("Allow"), "GET");
    assertSecure(response);
  }
  const response = await call(base + "status", { method: "POST" });
  assert.deepEqual(await response.json(), { error: "Use GET." });
});

test("unknown datasets and endpoints answer 404 JSON", async () => {
  const cases: [string, string][] = [
    ["/api/datasets/unknown-dataset/search", "Unknown dataset."],
    [base + "lineage", "Unknown dataset endpoint."],
    [base + "defender/network", "Unknown dataset endpoint."],
    [base + "constructor", "Unknown dataset endpoint."],
    [base + "hasOwnProperty", "Unknown dataset endpoint."],
    [base, "Unknown dataset endpoint."],
    ["/api/datasets/", "Unknown dataset endpoint."],
    ["/api/datasets", "Unknown dataset endpoint."],
    [`/api/datasets/${dataset.id}//search`, "Unknown dataset endpoint."],
    [
      `/api/datasets/${dataset.id.toUpperCase()}/search`,
      "Unknown dataset endpoint.",
    ],
    ["/api/datasets?route=unknown-dataset/status", "Unknown dataset."],
  ];
  for (const [path, error] of cases) {
    const response = await call(path);
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get("Content-Type")!, /^application\/json/);
    assert.deepEqual(await response.json(), { error }, path);
    assertSecure(response);
  }
});

test("the route comes from the rewrite's route parameter, else the path", async () => {
  const brief = async (path: string) => {
    const response = await call(path);
    return response.status === 200
      ? (await response.json()).title
      : response.status;
  };
  // vercel.json rewrites /api/datasets/<route> to /api/datasets?route=<route>.
  assert.equal(
    await brief(`/api/datasets?route=${dataset.id}/opening-move`),
    "Opening move",
  );
  assert.equal(
    await brief(`/api/datasets?route=${dataset.id}%2Fopening-move%2F`),
    "Opening move",
  );
  // astro dev and direct requests carry it in the path.
  assert.equal(await brief(`${base}opening-move`), "Opening move");
  assert.equal(await brief(`${base}opening-move/`), "Opening move");
  // The parameter wins over the path; conflicting copies are refused.
  assert.equal(
    await brief(`/api/datasets/unknown/x?route=${dataset.id}/opening-move`),
    "Opening move",
  );
  assert.equal(
    await brief(
      `/api/datasets?route=${dataset.id}/opening-move&route=${dataset.id}/opening-move`,
    ),
    "Opening move",
  );
  assert.equal(
    await brief(
      `/api/datasets?route=${dataset.id}/opening-move&route=${dataset.id}/status`,
    ),
    404,
  );
});

test("the rewrite's parameters are not passed on as search input", async () => {
  // Strict endpoints reject unknown parameters (400), and the inspector takes
  // exactly one. With them removed, requests reach the database layer instead.
  // `vercel build` compiles the rewrite to `/api/datasets?route=$1&path=$1`.
  for (const [endpoint, params] of [
    ["events", { limit: "5" }],
    ["export", { format: "csv" }],
    ["event", { id: "2-1890127" }],
  ] as const) {
    const route = `${dataset.id}/${endpoint}`;
    const rewrites: Record<string, string>[] = [
      { route },
      { route, path: route },
    ];
    for (const rewrite of rewrites) {
      const response = await call(
        "/api/datasets?" + new URLSearchParams({ ...rewrite, ...params }),
      );
      assert.equal(response.status, 503, endpoint);
      assert.equal(
        (await response.json()).dataState,
        "not-configured",
        endpoint,
      );
    }
  }
  const strict = await call(base + "events?limit=5&extra=1");
  assert.equal(strict.status, 400);
  assert.deepEqual(await strict.json(), { error: "Unknown API parameter." });
});

test("without database secrets the API reports not-configured", async () => {
  const status = await call(base + "status");
  assert.equal(status.status, 503);
  assert.equal(
    status.headers.get("Cache-Control"),
    "public, max-age=0, s-maxage=60",
  );
  assert.deepEqual(await status.json(), {
    backend: "supabase",
    connection: "unconfigured",
    search: "not-configured",
  });
  assertSecure(status);

  const search = await call(base + "search?q=host%3Dws01");
  assert.equal(search.status, 503);
  assert.equal(search.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await search.json(), {
    dataState: "not-configured",
    error: "Live search is not configured for this deployment.",
  });
  for (const path of ["events", "export?format=jsonl", "event?id=1-2"]) {
    const response = await call(base + path);
    assert.equal(response.status, 503, path);
    assert.equal((await response.json()).dataState, "not-configured", path);
  }
  // Input is still validated first.
  assert.equal((await call(base + "search?q=host%3A")).status, 400);
  assert.equal((await call(base + "export?format=html")).status, 400);
  assert.equal((await call(base + "event?id=raw")).status, 400);
  assert.equal((await call(base + "events?limit=500")).status, 400);
  // Exports are samples: no paging and no bulk page size.
  const paged = await call(base + "export?format=csv&cursor=abc");
  assert.equal(paged.status, 400);
  assert.match((await paged.json()).error, /samples and do not page/);
  assert.equal((await call(base + "export?format=csv&limit=5000")).status, 400);
  // Case notes need no database.
  const notes = await call(base + "opening-move");
  assert.equal(notes.status, 200);
  // Every dataset response, even an error, names the license.
  for (const response of [notes, status, paged]) {
    assert.equal(
      response.headers.get("Link"),
      `<${dataset.license.url}>; rel="license"`,
    );
    assert.match(
      response.headers.get("X-Dataset-License")!,
      /CC BY-NC 4\.0\. Non-commercial use only\./,
    );
  }
});

test("each instance runs at most 6 queries and 1 export at once", async () => {
  // GET counts a request before its first await, so requests started in the
  // same tick are all in flight together.
  const busy = async (response: Response) => {
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "5");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assertSecure(response);
    assert.deepEqual(await response.json(), {
      error: "Dataset search is busy. Try again shortly.",
    });
  };

  const queries = Array.from({ length: 7 }, () => call(base + "search"));
  const settled = await Promise.all(queries);
  assert.deepEqual(
    settled.map((response) => response.status),
    [503, 503, 503, 503, 503, 503, 429],
  );
  await busy(settled[6]!);

  // One export at a time, and an export also counts as a query.
  const mixed = await Promise.all([
    call(base + "export?format=csv"),
    call(base + "export?format=jsonl"),
    call(base + "status"),
    call(base + "events"),
    call(base + "event?id=1-2"),
    call(base + "opening-move"),
    call(base + "search"),
    call(base + "search"),
  ]);
  assert.deepEqual(
    mixed.map((response) => response.status),
    [503, 429, 503, 503, 503, 200, 503, 429],
  );
  await busy(mixed[1]!);
  await busy(mixed[7]!);

  // Slots are released in finally, whatever the outcome.
  const again = await Promise.all(
    Array.from({ length: 6 }, () => call(base + "status")),
  );
  assert.ok(again.every((response) => response.status === 503));
  assert.equal((await call(base + "export?format=csv")).status, 503);
  // Rejected requests take no slot.
  assert.equal((await call("/api/datasets/unknown/search")).status, 404);
  assert.equal((await call(base + "search", { method: "POST" })).status, 405);
  const later = await Promise.all(
    Array.from({ length: 6 }, () => call(base + "status")),
  );
  assert.ok(later.every((response) => response.status === 503));
});

test("a search with an unreadable cursor is refused before any database work", async () => {
  // The search's counts query must not start, and outlive the 400, when its
  // page query is refused. A loopback listener stands in for the database
  // and counts connections.
  let connections = 0;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    connections++;
    sockets.add(socket);
    socket.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  process.env[urlEnv] =
    `postgresql://${dataset.database.readerRole}:fixture@127.0.0.1:${port}/fixture`;
  const cursor = (id: string) =>
    Buffer.from(
      JSON.stringify({ timestamp: "2026-12-06T20:00:00.000Z", id }),
    ).toString("base64url");
  try {
    // A ClickHouse-era ID, a source ID above smallint and a raw ID above int8.
    for (const id of ["a".repeat(64), "99999-1", "1-9999999999999999999"]) {
      const response = await call(
        base +
          "search?" +
          new URLSearchParams({ q: "powershell", cursor: cursor(id) }),
      );
      assert.equal(response.status, 400, id);
      assert.deepEqual(await response.json(), {
        error: "Pagination cursor is invalid for this time window.",
      });
    }
    await delay(100);
    assert.equal(connections, 0);
  } finally {
    delete process.env[urlEnv];
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
});
