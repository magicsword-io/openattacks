// Keep src/data/tool-projects.json sorted by project name so concurrent PRs add
// projects at different lines instead of colliding at the end of the list.
// Prettier (npm run format:data) owns the final layout.
import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../src/data/tool-projects.json", import.meta.url);
const before = readFileSync(path, "utf8");
const registry = JSON.parse(before);
registry.projects.sort((a, b) =>
  a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
);
const after = `${JSON.stringify(registry, null, 2)}\n`;
if (JSON.stringify(JSON.parse(before)) !== JSON.stringify(registry))
  writeFileSync(path, after);
