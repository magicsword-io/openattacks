// Site search used by the header search dialog. The index is built at
// /search-index.json; this file only ranks it, so it runs in Node tests too.

// Display order when nothing is typed; also the tie-break order, reversed.
export const SEARCH_GROUPS = ["attack", "actor", "tool", "dataset", "doc"];

const normalize = (value) =>
  String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");

export const tokenize = (query) =>
  normalize(query).split(/[^\p{L}\p{N}.]+/u).filter(Boolean);

// Lower-case the searchable fields once, when the index loads.
export function prepareIndex(entries) {
  return entries.map((entry) => ({
    ...entry,
    _title: normalize(entry.title),
    _alt: normalize((entry.alt || []).join(" ")),
    _text: normalize(entry.text),
  }));
}

const wordStart = (haystack, token) =>
  haystack.startsWith(token) || haystack.includes(` ${token}`);

// Every token must match somewhere. Title hits outrank aliases and ids,
// which outrank body text; a whole-title match and word starts get a bonus.
export function scoreEntry(entry, tokens, phrase) {
  let score = 0;
  for (const token of tokens) {
    if (wordStart(entry._title, token)) score += 8;
    else if (entry._title.includes(token)) score += 5;
    else if (wordStart(entry._alt, token)) score += 5;
    else if (entry._alt.includes(token)) score += 3;
    else if (entry._text.includes(token)) score += 1;
    else return 0;
  }
  if (entry._title === phrase) score += 20;
  else if (entry._title.startsWith(phrase)) score += 6;
  return score;
}

export function searchIndex(index, query, { limit = 6 } = {}) {
  const tokens = tokenize(query);
  const groups = Object.fromEntries(SEARCH_GROUPS.map((type) => [type, []]));
  const totals = Object.fromEntries(SEARCH_GROUPS.map((type) => [type, 0]));
  if (!tokens.length) return { groups, totals, order: [...SEARCH_GROUPS] };
  const phrase = tokens.join(" ");
  const ranked = [];
  for (const entry of index) {
    const score = scoreEntry(entry, tokens, phrase);
    if (score) ranked.push({ entry, score });
  }
  // Ties go to profiles and pages over attacks that mention them, then to
  // the newer report, then the shorter title.
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      SEARCH_GROUPS.indexOf(b.entry.type) - SEARCH_GROUPS.indexOf(a.entry.type) ||
      String(b.entry.date || "").localeCompare(String(a.entry.date || "")) ||
      a.entry.title.length - b.entry.title.length,
  );
  // Groups follow their best match, so a docs query shows docs first.
  const order = [];
  for (const { entry } of ranked) {
    if (!groups[entry.type]) continue;
    if (!totals[entry.type]) order.push(entry.type);
    totals[entry.type] += 1;
    if (groups[entry.type].length < limit) groups[entry.type].push(entry);
  }
  return { groups, totals, order };
}
