// Filter and sort state for the actor grid. Shared by the page script and tests.

const FILTERS = ["nation", "motivation", "role", "tier", "category"];

export function actorQuery(state) {
  const params = new URLSearchParams();
  const q = String(state.q || "").trim();
  if (q) params.set("q", q);
  for (const key of FILTERS) if (state[key]) params.set(key, state[key]);
  if (state.sort && state.sort !== "attacks") params.set("sort", state.sort);
  return params;
}

export function actorStateFromURL(search) {
  const params = new URLSearchParams(search);
  const requested = params.get("sort");
  const state = {
    q: params.get("q") || "",
    sort: requested === "recent" || requested === "name" ? requested : "attacks",
  };
  for (const key of FILTERS) state[key] = params.get(key) || "";
  return state;
}

export function actorMatches(card, state) {
  const tokens = String(state.q || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length) {
    const hay = `${card.name} ${(card.aliases || []).join(" ")}`.toLowerCase();
    if (!tokens.every((token) => hay.includes(token))) return false;
  }
  if (state.nation && card.nation !== state.nation) return false;
  if (state.motivation && card.motivation !== state.motivation) return false;
  if (state.role && !(card.roles || []).includes(state.role)) return false;
  if (state.tier && !(card.tiers || []).map(String).includes(String(state.tier)))
    return false;
  if (state.category && !(card.categories || []).includes(state.category))
    return false;
  return true;
}

export function sortActors(cards, sort) {
  const copy = [...cards];
  if (sort === "name")
    return copy.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  if (sort === "recent")
    return copy.sort(
      (a, b) =>
        String(b.last || "").localeCompare(String(a.last || "")) ||
        a.name.localeCompare(b.name),
    );
  return copy.sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  );
}

/** A heatmap cell applies the nation filter and the AI-role filter together. */
export function filtersFromHeatCell(nation, role) {
  return { nation: nation || "", role: role || "" };
}
