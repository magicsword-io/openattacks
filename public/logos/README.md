# Attack card logos

Optional brand / ecosystem marks for the rolling last-30-days graphic and
`/last-30-days/` preview. Presentation sidecars may set `"logo": "<slug>"` to
point at `public/logos/<slug>.svg` (or `.png` / `.webp`).

- Logos are **not required**. Entries without a logo keep validating and render
  a monogram on the dark tile.
- Prefer true-to-org brand colors (multi-color lockups when they matter) on the
  dark tile — do **not** force monochrome white fills or CSS invert filters.
- A logo marks the **subject** of the card (platform, package, product, or
  tooling surface), not necessarily a breached organization. Card kind labels
  (Org incident / Ecosystem / AOF tooling / Research) make that framing explicit.
- Fetch / refresh with `npm run logos:fetch` (use `--force` to rewrite colors).
- Verify with `npm run logos:check` (missing optional logos are notices only;
  broken `logo` references fail the check).

Multi-color marks live in `scripts/lib/brand-logos.mjs`. Other SVGs are
[Simple Icons](https://simpleicons.org/) (CC0) filled with brand hex values.
See `public/ASSET-CREDITS.txt`.
