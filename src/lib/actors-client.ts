import {
  actorMatches,
  actorQuery,
  actorStateFromURL,
  sortActors,
} from "./actor-grid.mjs";

const root = document.querySelector<HTMLElement>("[data-actor-grid]");
if (root) {
  const cards = Array.from(root.querySelectorAll<HTMLElement>("[data-actor-card]"));
  const search = root.querySelector<HTMLInputElement>("[data-actor-search]")!;
  const selects = Array.from(
    root.querySelectorAll<HTMLSelectElement>("[data-actor-filter]"),
  );
  const sort = root.querySelector<HTMLSelectElement>("[data-actor-sort]")!;
  const chips = root.querySelector<HTMLElement>("[data-actor-chips]")!;
  const count = root.querySelector<HTMLElement>("[data-actor-count]")!;
  const empty = root.querySelector<HTMLElement>("[data-actor-empty]")!;
  const list = root.querySelector<HTMLElement>("[data-actor-list]")!;

  const readCard = (card: HTMLElement) => ({
    id: card.dataset.actorId || "",
    name: card.dataset.name || "",
    aliases: JSON.parse(card.dataset.aliases || "[]") as string[],
    nation: card.dataset.nation || "",
    motivation: card.dataset.motivation || "",
    roles: JSON.parse(card.dataset.roles || "[]") as string[],
    tiers: JSON.parse(card.dataset.tiers || "[]") as string[],
    categories: JSON.parse(card.dataset.categories || "[]") as string[],
    count: Number(card.dataset.count || 0),
    last: card.dataset.last || "",
    el: card,
  });
  const records = cards.map(readCard);

  function stateFromControls() {
    const state: Record<string, string> = {
      q: search.value,
      sort: sort.value || "attacks",
    };
    for (const select of selects) state[select.name] = select.value;
    return state;
  }

  function applyControls(state: Record<string, string>) {
    search.value = state.q || "";
    sort.value = state.sort || "attacks";
    for (const select of selects) select.value = state[select.name] || "";
  }

  function render(update = true) {
    const state = stateFromControls();
    const matched = sortActors(
      records.filter((card) => actorMatches(card, state)),
      state.sort,
    );
    const visible = new Set(matched.map((card) => card.el));
    for (const card of records) card.el.hidden = !visible.has(card.el);
    for (const card of matched) list.append(card.el);
    count.textContent = `${matched.length} ${matched.length === 1 ? "profile" : "profiles"}`;
    empty.hidden = matched.length > 0;
    list.hidden = matched.length === 0;
    chips.replaceChildren();
    const addChip = (label: string, clear: () => void) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "active-filter-chip";
      button.textContent = `${label} ×`;
      button.setAttribute("aria-label", `Remove filter: ${label}`);
      button.addEventListener("click", () => {
        clear();
        render();
      });
      chips.append(button);
    };
    if (state.q.trim())
      addChip(state.q.trim(), () => {
        search.value = "";
      });
    for (const select of selects) {
      if (!select.value) continue;
      addChip(select.selectedOptions[0]?.textContent || select.value, () => {
        select.value = "";
      });
    }
    if (update) {
      const params = actorQuery(state);
      const url = new URL(location.href);
      url.search = params.toString();
      history.replaceState(null, "", url);
    }
  }

  function readURL() {
    applyControls(actorStateFromURL(location.search));
    render(false);
  }

  search.addEventListener("input", () => render());
  sort.addEventListener("change", () => render());
  for (const select of selects)
    select.addEventListener("change", () => render());
  root.querySelectorAll<HTMLButtonElement>("[data-heat-nation]").forEach((cell) => {
    cell.addEventListener("click", () => {
      const nation = root.querySelector<HTMLSelectElement>('[name="nation"]');
      const role = root.querySelector<HTMLSelectElement>('[name="role"]');
      if (nation) nation.value = cell.dataset.heatNation || "";
      if (role) role.value = cell.dataset.heatRole || "";
      render();
    });
  });
  window.addEventListener("popstate", readURL);
  readURL();
}
