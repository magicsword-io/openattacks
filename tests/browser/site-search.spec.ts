import { test, expect } from "@playwright/test";

test("header search finds actors, attacks and docs and opens a result", async ({
  page,
}) => {
  await page.goto("/about/");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const box = page.getByRole("combobox", {
    name: "Search attacks, threat actors, tools, datasets and docs",
  });
  await expect(box).toBeFocused();
  await box.fill("sapphire sleet");
  const results = page.getByRole("listbox", { name: "Search results" });
  await expect(
    results.getByRole("option", { name: /^Sapphire Sleet North Korea/ }),
  ).toBeVisible();
  await expect(
    results.getByRole("group", { name: "Attacks" }).getByRole("option").first(),
  ).toBeVisible();
  await box.fill("install skill");
  await expect(
    results
      .getByRole("group", { name: "Docs" })
      .getByRole("option", { name: /Install the openattacks skill/ }),
  ).toBeVisible();
  await box.fill("case study");
  await expect(
    results.getByRole("group", { name: "Datasets" }).getByRole("option").first(),
  ).toBeVisible();
  await box.fill("sapphire sleet");
  await expect(
    results.getByRole("option").first(),
  ).toHaveAttribute("aria-selected", "true");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/actors\/sapphire-sleet\/$/);
});

test("Ctrl+K opens search and Escape closes it", async ({ page }) => {
  await page.goto("/actors/");
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search OpenAttacks" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
