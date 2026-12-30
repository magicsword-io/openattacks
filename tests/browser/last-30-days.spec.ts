import { test, expect } from "@playwright/test";

test("last-30-days preview shows confirmed-incident cards and PNG download", async ({
  page,
}) => {
  await page.goto("/last-30-days/");
  const hero = page.locator(".last30-page-hero");
  await expect(
    hero.getByRole("heading", {
      level: 1,
      name: /Confirmed AI incidents/i,
    }),
  ).toBeVisible();
  await expect(hero.getByText(/Report window/i)).toBeVisible();
  // Page hero owns the title; the grid must not repeat it.
  await expect(
    page.locator("section.last30").getByRole("heading", { level: 2 }),
  ).toHaveCount(0);
  const description = await hero.locator("p").first().innerText();
  expect(description).toMatch(/graphic\.\s+\d+ confirmed/);
  expect(description).not.toContain("—");
  const section = page.locator("section.last30");
  await expect(section).toBeVisible();
  const count = Number(await section.getAttribute("data-last30-count"));
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThanOrEqual(40);
  await expect(page.locator(".last30-card")).toHaveCount(count);
  await expect(page.getByLabel("Entry types")).toBeVisible();
  const first = page.locator(".last30-card").first();
  await expect(first).toHaveAttribute("href", /\/attacks\/.+\//);
  await expect(first).toHaveAttribute("data-card-kind", /incident|ecosystem/);
  await expect(first.locator(".last30-kind")).toBeVisible();
  for (const kind of await page.locator(".last30-card").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-card-kind")),
  )) {
    expect(["incident", "ecosystem"]).toContain(kind);
  }
  const downloads = page.getByRole("link", {
    name: /Download PNG|Download last-30-days\.png/,
  });
  await expect(downloads.first()).toBeVisible();
  await expect(downloads.first()).toHaveAttribute("href", /last-30-days\.png$/);
  const poster = page.locator(".last30-poster-preview img");
  await expect(poster).toBeVisible();
  const imageResponse = await page.request.get("/last-30-days.png");
  expect(imageResponse.ok()).toBeTruthy();
  expect(imageResponse.headers()["content-type"]).toMatch(/image\/png/);
});

test("last-30-days page fits a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/last-30-days/");
  expect(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
  ).toBe(true);
});
