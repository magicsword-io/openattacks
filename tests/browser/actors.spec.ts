import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Attack } from "../../src/lib/catalog";

const attacks: Attack[] = JSON.parse(
  readFileSync(new URL("../../dist/api/attacks.json", import.meta.url), "utf8"),
);

test("heatmap cell filters the actor grid and the choice stays in the URL", async ({
  page,
}) => {
  await page.goto("/actors/");
  const cell = page.locator('.actor-heat[data-hot="true"]').first();
  const nation = await cell.getAttribute("data-heat-nation");
  const role = await cell.getAttribute("data-heat-role");
  expect(nation).toBeTruthy();
  expect(role).toBeTruthy();
  await cell.click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("nation"))
    .toBe(nation);
  await expect
    .poll(() => new URL(page.url()).searchParams.get("role"))
    .toBe(role);
  await expect(page.getByRole("combobox", { name: "Filter by nation" })).toHaveValue(
    nation!,
  );
  await expect(
    page.getByRole("combobox", { name: "Filter by AI role" }),
  ).toHaveValue(role!);
  await expect(page.locator(".active-filter-chip")).toHaveCount(2);
  const visible = page.locator("[data-actor-card]:visible");
  const count = await visible.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const card = visible.nth(index);
    await expect(card).toHaveAttribute("data-nation", nation!);
    const roles = JSON.parse((await card.getAttribute("data-roles")) || "[]");
    expect(roles).toContain(role);
  }
  await page.getByRole("button", { name: `Remove filter: ${nation}` }).click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("nation"))
    .toBe(null);
  await expect
    .poll(() => new URL(page.url()).searchParams.get("role"))
    .toBe(role);
});

test("actor chips link to a profile and unnamed actors stay text", async ({
  page,
}) => {
  await page.goto("/attacks/promptsteal-lamehug-apt28-2025-07/");
  const aptChips = page.locator("a.actor-chip", { hasText: "APT28" });
  await expect(aptChips).toHaveCount(2);
  await expect(aptChips.first()).toHaveAttribute("href", /\/actors\/apt28\/$/);
  await expect(aptChips.nth(1)).toHaveAttribute("href", /\/actors\/apt28\/$/);
  await page.goto("/catalog/?actor=apt28");
  await expect(
    page.locator("a.actor-chip", { hasText: "APT28" }).first(),
  ).toHaveAttribute("href", /\/actors\/apt28\/$/);
  await page.goto("/actors/apt28/");
  await expect(page.locator("h1")).toHaveText("APT28");
  await expect(page.locator(".actor-emblem-svg")).toHaveCount(1);
  const plain = attacks.find((attack) =>
    (attack.attribution?.actors || []).some((actor) => actor.name && !actor.id),
  );
  const unnamed = plain?.attribution?.actors?.find((actor) => actor.name && !actor.id);
  expect(unnamed?.name).toBeTruthy();
  await page.goto(`/attacks/${plain!.id}/`);
  const panel = page.locator("#structured-attribution");
  const plainItem = panel.locator("li", { hasText: unnamed!.name });
  await expect(plainItem).toHaveCount(1);
  await expect(plainItem.locator("a")).toHaveCount(0);
});
