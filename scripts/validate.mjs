import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";
import { actorErrors, toolErrors } from "../src/lib/schema.mjs";
import { readAnnotations } from "../src/lib/annotations.mjs";
import { readCatalog } from "./lib/catalog.mjs";

const { entries, errors } = readCatalog();

function readCollection(relativeDirectory, validate) {
  const directory = fileURLToPath(
    new URL(`../${relativeDirectory}/`, import.meta.url),
  );
  const files = readdirSync(directory)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort();
  const ids = new Set();
  const records = [];

  for (const filename of files) {
    try {
      const raw = readFileSync(join(directory, filename), "utf8");
      if (/^\s*(?:<{7}(?: .*)?|={7}|>{7}(?: .*)?|\|{7}(?: .*)?)\s*$/m.test(raw))
        throw new Error("unresolved merge conflict marker");
      const document = parseDocument(raw, { uniqueKeys: true });
      if (document.errors.length)
        throw new Error(
          document.errors.map((error) => error.message).join("; "),
        );
      const data = document.toJS();
      errors.push(
        ...validate(data, filename).map(
          (error) => `${relativeDirectory}/${error}`,
        ),
      );
      if (typeof data?.id === "string") {
        if (ids.has(data.id))
          errors.push(
            `${relativeDirectory}/${filename}: duplicate id ${data.id}`,
          );
        ids.add(data.id);
        records.push(data);
      }
    } catch (error) {
      errors.push(`${relativeDirectory}/${filename}: ${error.message}`);
    }
  }

  if (!files.length)
    errors.push(`${relativeDirectory}/: no YAML entries found`);
  return records;
}

const actors = readCollection("actors", actorErrors);
const tools = readCollection("tools", toolErrors);

// Per-attack annotations live in src/data/<name>/<attack-id>.json so concurrent PRs never edit the same file.
const attackIds = new Set(entries.map((entry) => entry.data?.id));
for (const name of ["presentation", "applicability"]) {
  if (existsSync(new URL(`../src/data/${name}.json`, import.meta.url)))
    errors.push(
      `src/data/${name}.json: move each entry to src/data/${name}/<attack-id>.json and delete this file`,
    );
  for (const id of Object.keys(readAnnotations(name)))
    if (!attackIds.has(id))
      errors.push(`src/data/${name}/${id}.json: no attacks/${id}.yaml`);
}

if (errors.length) {
  console.error(
    `Catalog validation failed:\n${errors.map((error) => `  • ${error}`).join("\n")}`,
  );
  process.exitCode = 1;
} else {
  console.log(
    `Validated ${entries.length} attack entries, ${actors.length} actor entries, and ${tools.length} tool entries.`,
  );
}
