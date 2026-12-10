// Facts derived from an actor record and the attacks that name it.
import {
  categoryTagsOf,
  resolvePublishers,
  sourceTier,
  tierBadge,
} from "./attribution.mjs";

export function actorAttacks(actor, attacks) {
  const linked = new Set(actor.linked_attacks || []);
  return attacks.filter(
    (attack) =>
      linked.has(attack.id) ||
      attack.linked_actors?.includes(actor.id) ||
      attack.attribution?.actor_id === actor.id ||
      attack.attribution?.actors?.some((named) => named.id === actor.id),
  );
}

export function sparklineSVG(dates) {
  const months = dates
    .map((date) => String(date || "").slice(0, 7))
    .filter((key) => /^\d{4}-\d{2}$/.test(key))
    .sort();
  if (!months.length) return "";
  const start = months[0];
  const end = months[months.length - 1];
  const keys = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  const endYear = Number(end.slice(0, 4));
  const endMonth = Number(end.slice(5, 7));
  while (year < endYear || (year === endYear && month <= endMonth)) {
    keys.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
    if (keys.length > 48) break;
  }
  const counts = new Map();
  for (const key of months) counts.set(key, (counts.get(key) || 0) + 1);
  const values = keys.map((key) => counts.get(key) || 0);
  const max = Math.max(1, ...values);
  const width = 128;
  const height = 32;
  const step = keys.length === 1 ? 0 : (width - 8) / (keys.length - 1);
  const coords = values.map((value, index) => {
    const x = 4 + index * step;
    const y = height - 4 - (value / max) * (height - 8);
    return [x, y];
  });
  const points = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const dots = coords
    .map(
      ([x, y], index) =>
        values[index]
          ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.6" fill="currentColor"/>`
          : "",
    )
    .join("");
  const label = `${months.length} dated ${months.length === 1 ? "attack" : "attacks"}, ${start} to ${end}`;
  return `<svg class="actor-spark" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}"><title>${label}</title><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>${dots}</svg>`;
}

function textOf(attack) {
  return [
    attack.technique_summary,
    attack.ai_role_detail,
    ...(attack.detections || []).map((detection) => detection.notes),
  ]
    .filter(Boolean)
    .join("\n");
}

export function techniqueRollup(attacks) {
  const atlas = new Map();
  const attck = new Map();
  // Skip ATLAS ids such as AML.T0016. A real ATT&CK id is not preceded by a letter or dot.
  const attckRe = /(?<![A-Za-z.])T\d{4}(?:\.\d{3})?\b/g;
  for (const attack of attacks) {
    const seenAtlas = new Set();
    for (const mapping of attack.atlas_techniques || []) {
      if (!mapping?.id || seenAtlas.has(mapping.id)) continue;
      seenAtlas.add(mapping.id);
      atlas.set(mapping.id, (atlas.get(mapping.id) || 0) + 1);
    }
    const seen = new Set();
    for (const match of textOf(attack).match(attckRe) || []) {
      if (seen.has(match)) continue;
      seen.add(match);
      attck.set(match, (attck.get(match) || 0) + 1);
    }
  }
  const list = (map) =>
    [...map.entries()]
      .map(([id, count]) => ({ id, count }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  return { atlas: list(atlas), attck: list(attck) };
}

export function toolsUsed(attacks) {
  const ids = [];
  const seen = new Set();
  for (const attack of attacks) {
    for (const id of [...(attack.frameworks || []), ...(attack.linked_tools || [])]) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export function publishersOf(actor) {
  const found = [];
  const seen = new Set();
  for (const source of actor.sources || []) {
    const resolved = resolvePublishers(source.publisher || "");
    const named = resolved.filter((publisher) => !publisher.sentinel);
    const rows = named.length
      ? named
      : source.publisher
        ? [{ name: source.publisher, tier: null }]
        : [];
    for (const publisher of rows) {
      if (seen.has(publisher.name)) continue;
      seen.add(publisher.name);
      found.push({
        name: publisher.name,
        tier: publisher.tier || null,
        badge: publisher.tier ? tierBadge(publisher.tier) : "",
      });
    }
  }
  return found;
}

export function actorCard(actor, attacks) {
  const linked = actorAttacks(actor, attacks).sort((a, b) =>
    String(a.date_reported).localeCompare(String(b.date_reported)),
  );
  const roles = [...new Set(linked.map((attack) => attack.ai_role).filter(Boolean))];
  const categories = [
    ...new Set(linked.flatMap((attack) => categoryTagsOf(attack.tags))),
  ];
  const tiers = [
    ...new Set(
      [
        ...linked.map((attack) => sourceTier(attack)?.tier),
        ...publishersOf(actor).map((publisher) => publisher.tier),
      ].filter(Boolean),
    ),
  ].map(String);
  const hints = [
    ...new Set(
      linked
        .map((attack) => attack.attribution?.nation_hint)
        .filter((hint) => hint && String(hint).trim()),
    ),
  ];
  return {
    id: actor.id,
    name: actor.name,
    aliases: actor.aliases || [],
    nation: actor.nation || "Unattributed",
    country: actor.country || "",
    motivation: actor.motivation || "",
    hints,
    publishers: publishersOf(actor),
    roles,
    categories,
    tiers,
    count: linked.length,
    first: linked[0]?.date_reported || "",
    last: linked[linked.length - 1]?.date_reported || "",
    attacks: linked,
    spark: sparklineSVG(linked.map((attack) => attack.date_reported)),
  };
}

export function relatedActors(actor, actors, attacks) {
  const mine = actorAttacks(actor, attacks);
  const myIds = new Set(mine.map((attack) => attack.id));
  const myTools = new Set(toolsUsed(mine));
  const together = new Set();
  for (const attack of mine) {
    for (const named of attack.attribution?.actors || []) {
      if (named.id && named.id !== actor.id) together.add(named.id);
    }
    for (const id of attack.linked_actors || []) {
      if (id && id !== actor.id) together.add(id);
    }
  }
  const related = [];
  for (const other of actors) {
    if (other.id === actor.id) continue;
    const reasons = [];
    const theirs = actorAttacks(other, attacks);
    if (together.has(other.id) || theirs.some((attack) => myIds.has(attack.id)))
      reasons.push("named on the same attack");
    const shared = toolsUsed(theirs).filter((id) => myTools.has(id));
    if (shared.length) reasons.push(`shared ${shared.join(", ")}`);
    if (!reasons.length) continue;
    related.push({
      id: other.id,
      name: other.name,
      reasons,
      score: reasons.length + shared.length,
    });
  }
  return related.sort(
    (a, b) => b.score - a.score || a.name.localeCompare(b.name),
  );
}

export function attckURL(id) {
  const [parent, sub] = String(id).split(".");
  return sub
    ? `https://attack.mitre.org/techniques/${parent}/${sub}/`
    : `https://attack.mitre.org/techniques/${parent}/`;
}
