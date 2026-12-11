const fields = new Map(
  Object.entries({
    host: "host",
    process: "process",
    command: "command_line",
    commandline: "command_line",
    user: "user",
    source: "source",
    dataset: "dataset",
    family: "log_family",
    type: "event_type",
    action: "event_action",
    code: "event_code",
    eventid: "event_code",
    parent: "parent_process",
    srcip: "source_ip",
    dstip: "destination_ip",
    message: "message",
    pid: "process_id",
    ppid: "parent_process_id",
    trace: "trace_id",
  }),
);
const searchable = [
  "host",
  "process",
  "command_line",
  "parent_process",
  "user",
  "dataset",
  "source",
  "event_type",
  "event_action",
  "event_code",
  "message",
  "source_ip",
  "destination_ip",
  "trace_id",
];

type Token =
  | { kind: "(" | ")" | "AND" | "OR" | "NOT" }
  | { kind: "term"; value: string; field?: string; operator?: ":" | "=" };

export class InputError extends Error {}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    if (tokens.length === 80) throw new InputError("Query has too many terms.");
    if (/\s/.test(input[i]!)) {
      i++;
      continue;
    }
    const ch = input[i];
    if (ch === "(" || ch === ")") {
      tokens.push({ kind: ch });
      i++;
      continue;
    }

    const prefix = input.slice(i).match(/^([a-z][a-z0-9_-]*)([:=])/i);
    const field = prefix?.[1]?.toLowerCase();
    const operator = prefix?.[2] as ":" | "=" | undefined;
    if (prefix) i += prefix[0].length;

    const quoted = input[i] === '"';
    let value = "";
    if (quoted) {
      i++;
      while (i < input.length && input[i] !== '"') {
        // Preserve ordinary Windows path separators. Only quote and slash can be escaped.
        if (
          input[i] === "\\" &&
          (input[i + 1] === '"' || input[i + 1] === "\\")
        )
          i++;
        value += input[i++];
      }
      if (input[i++] !== '"') throw new InputError("Close the quoted phrase.");
      if (i < input.length && !/[\s()]/.test(input[i]!))
        throw new InputError("Add a space after a quoted phrase.");
    } else {
      while (i < input.length && !/[\s()"]/.test(input[i]!))
        value += input[i++];
      if (input[i] === '"')
        throw new InputError("Put quotes around the whole search phrase.");
    }
    if (!value.trim())
      throw new InputError("A search term is missing a value.");
    if (value.length > 512)
      throw new InputError("Each search term is limited to 512 characters.");
    if (
      !field &&
      !quoted &&
      ["AND", "OR", "NOT"].includes(value.toUpperCase())
    ) {
      tokens.push({ kind: value.toUpperCase() as "AND" | "OR" | "NOT" });
    } else {
      tokens.push({ kind: "term", value, field, operator });
    }
  }
  return tokens;
}

function compilePredicate(
  input: string,
  dialect: {
    exists: (column: string) => string;
    term: (
      value: string,
      column: string | undefined,
      operator: ":" | "=" | undefined,
    ) => string;
    empty: string;
  },
): string {
  if (input.length > 2048)
    throw new InputError("Query is limited to 2,048 characters.");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input))
    throw new InputError("Query contains control characters.");
  const tokens = tokenize(input);
  let i = 0;

  function atom(depth: number): string {
    if (depth > 10)
      throw new InputError("Query nesting is limited to 10 levels.");
    const token = tokens[i++];
    if (token?.kind === "NOT") return `(NOT ${atom(depth + 1)})`;
    if (token?.kind === "(") {
      const inner = expression(depth + 1);
      if (tokens[i++]?.kind !== ")")
        throw new InputError("Close the parenthesized expression.");
      return `(${inner})`;
    }
    if (token?.kind !== "term") throw new InputError("Expected a search term.");
    if (token.field === "exists") {
      const col = fields.get(token.value.toLowerCase());
      if (!col || token.operator !== ":")
        throw new InputError("Use exists:field with a supported search field.");
      return dialect.exists(col);
    }
    const col = token.field ? fields.get(token.field) : undefined;
    if (token.field && !col)
      throw new InputError(
        "Unknown search field. See Query syntax for supported fields.",
      );
    return dialect.term(token.value, col, token.operator);
  }

  function conjunction(depth: number): string {
    const values = [atom(depth)];
    while (tokens[i] && tokens[i]?.kind !== "OR" && tokens[i]?.kind !== ")") {
      if (tokens[i]?.kind === "AND") i++;
      values.push(atom(depth));
    }
    return values.length > 1 ? `(${values.join(" AND ")})` : values[0]!;
  }

  function expression(depth: number): string {
    const values = [conjunction(depth)];
    while (tokens[i]?.kind === "OR") {
      i++;
      values.push(conjunction(depth));
    }
    return values.length > 1 ? `(${values.join(" OR ")})` : values[0]!;
  }

  const where = tokens.length ? expression(0) : dialect.empty;
  if (i !== tokens.length)
    throw new InputError("Unmatched closing parenthesis.");
  return where;
}

// MZ-QUERY-01. User data is written exclusively to driver parameters.
// Columns of aftershock_curated.search_events. The index stores these as text
// and never NULL. The first group is stored lower case, so exact matches use
// the columns (and their indexes) directly.
const postgresColumns: Record<string, string> = {
  host: "host",
  process: "process",
  parent_process: "parent_process",
  source: "source",
  dataset: "dataset",
  log_family: "log_family",
  event_type: "event_type",
  event_code: "event_code",
  event_action: "event_action",
  command_line: "command_line",
  user: "user_name",
  message: "message",
  source_ip: "source_ip",
  destination_ip: "destination_ip",
  process_id: "process_id",
  parent_process_id: "parent_process_id",
  trace_id: "trace_id",
};
const lowerCaseColumns = new Set([
  "host",
  "process",
  "parent_process",
  "source",
  "dataset",
  "log_family",
  "event_type",
]);
// Columns the minute and hour rollups carry, so counts need not scan events.
const rollupColumns = new Set([
  "host",
  "process",
  "source",
  "dataset",
  "log_family",
  "event_type",
  "event_code",
]);
const postgresSearchable = searchable.map((column) => postgresColumns[column]!);
// Event text fields that aftershock_curated.search_text concatenates for the
// trigram index (dataset, source and family come from the source registry).
const textIndexed = new Set([
  "host",
  "process",
  "parent_process",
  "user_name",
  "command_line",
  "process_id",
  "parent_process_id",
  "source_ip",
  "destination_ip",
  "trace_id",
  "event_type",
  "event_code",
  "event_action",
  "message",
]);
// Exact matches on these columns read their own (column, time) index; exact
// matches on the other text fields go through the trigram index as well.
const equalityIndexed = new Set([
  "host",
  "process",
  "event_type",
  "event_code",
]);
const searchText =
  "aftershock_curated.search_text(host, process, parent_process, user_name, command_line, process_id, " +
  "parent_process_id, source_ip, destination_ip, trace_id, event_type, event_code, event_action, message)";
// LIKE pattern for a literal substring: escape the wildcards and the escape.
const likePattern = (binding: string) =>
  `'%' || replace(replace(replace(${binding}, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;

// textIndex: also test search_text so the trigram index finds candidates. The
// count rollups lack those columns, so they compile without it. trigram
// reports whether any term ended up testing search_text.
export function compilePostgresQuery(
  input: string,
  textIndex = true,
): { where: string; values: string[]; rollup: boolean; trigram: boolean } {
  const values: string[] = [];
  let rollup = true;
  let trigram = false;
  const where = compilePredicate(input, {
    empty: "TRUE",
    exists(col) {
      const column = postgresColumns[col]!;
      rollup &&= rollupColumns.has(column);
      return `${column} <> ''`;
    },
    term(value, col, operator) {
      const column = col ? postgresColumns[col]! : undefined;
      rollup &&= column !== undefined && rollupColumns.has(column);
      const binding = `lower($${values.push(value)}::text)`;
      const text = (name: string) =>
        lowerCaseColumns.has(name) ? name : `lower(${name})`;
      const indexed = textIndex
        ? `${searchText} LIKE ${likePattern(binding)}`
        : "";
      if (!column) {
        trigram ||= Boolean(indexed);
        return (
          indexed ||
          `(${postgresSearchable.map((name) => `strpos(${text(name)}, ${binding}) > 0`).join(" OR ")})`
        );
      }
      const exact = operator === "=";
      const predicate = exact
        ? `${text(column)} = ${binding}`
        : `strpos(${text(column)}, ${binding}) > 0`;
      const useIndex =
        Boolean(indexed) &&
        textIndexed.has(column) &&
        !(exact && equalityIndexed.has(column));
      trigram ||= useIndex;
      return useIndex ? `(${indexed} AND ${predicate})` : predicate;
    },
  });
  return { where, values, rollup, trigram };
}
