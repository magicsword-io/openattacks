import { readFileSync, readdirSync } from "node:fs";

/**
 * Read a per-attack annotation directory (src/data/<name>/<attack-id>.json) as {attackId: value}.
 * Node-side twin of the import.meta.glob loaders in presentation.ts and stack-data.ts,
 * for validation and tests.
 * @param {"presentation" | "applicability"} name
 */
export function readAnnotations(name) {
  const directory = new URL(`../data/${name}/`, import.meta.url);
  return Object.fromEntries(
    readdirSync(directory)
      .filter((file) => file.endsWith(".json"))
      .sort()
      .map((file) => [
        file.slice(0, -".json".length),
        JSON.parse(readFileSync(new URL(file, directory), "utf8")),
      ]),
  );
}
