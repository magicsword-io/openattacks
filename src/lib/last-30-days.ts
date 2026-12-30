/**
 * Typed re-exports of the rolling last-30-days helpers for Astro / TypeScript.
 * Logo existence comes from src/data/logo-manifest.json (see scripts/build-logo-manifest.mjs).
 */
import type { Attack } from "./catalog";
import type { Presentation } from "./presentation";
import { href } from "./catalog";
import * as impl from "./last-30-days-core.mjs";
import { logos as bundledLogos } from "../data/logo-manifest";

export const LAST_30_DAYS_LIMIT = impl.LAST_30_DAYS_LIMIT as number;
export const LAST_30_DAYS_WINDOW = impl.LAST_30_DAYS_WINDOW as number;
export const IMPACT_FROM_EVIDENCE = impl.IMPACT_FROM_EVIDENCE as Record<
  string,
  string
>;
export const CARD_KINDS = impl.CARD_KINDS as Record<string, Last30Kind>;
export const LOGO_ALIASES = impl.LOGO_ALIASES as Record<string, string>;
export const LOGO_DIR = impl.LOGO_DIR as string;
export const dateKey = impl.dateKey as (date: string) => string;
export const parseAsOf = impl.parseAsOf as (value?: string) => Date;
export const windowRange = impl.windowRange as (
  asOf?: Date,
  days?: number,
) => Last30Range;
export const inWindow = impl.inWindow as (
  dateReported: string,
  range: Last30Range,
) => boolean;
export const formatRangeLabel = impl.formatRangeLabel as (
  range: Last30Range,
) => string;
export const formatRangeFooter = impl.formatRangeFooter as (
  range: Last30Range,
) => string;
export const gridColumns = impl.gridColumns as (count: number) => number;
export const monogram = impl.monogram as (label: string) => string;

export function logoFileExists(slug: string | null | undefined): string | null {
  if (!slug) return null;
  return bundledLogos[slug] || null;
}

export function logoPublicPath(slug: string, base?: string): string | null {
  const file = logoFileExists(slug);
  if (!file) return null;
  const root = String(base ?? href()).replace(/\/$/, "");
  return `${root}/logos/${file}`;
}

export type Last30Range = { start: Date; end: Date; days: number };

export type Last30Logo = {
  slug: string | null;
  path: string | null;
  fallback: "monogram" | null;
};

export type Last30Kind = {
  id: "incident" | "ecosystem" | "tooling" | "research";
  label: string;
  short: string;
};

export type Last30Card = {
  index: number;
  id: string;
  title: string;
  impact: string;
  kind: Last30Kind;
  subtitle: string;
  logo: Last30Logo;
  monogram: string;
  date_reported: string;
  href: string;
};

export function selectLast30Days(
  attacks: Attack[],
  options?: {
    asOf?: string;
    limit?: number;
    days?: number;
    presentations?: Record<string, Partial<Presentation>>;
    confirmedOnly?: boolean;
  },
): {
  selected: Attack[];
  range: Last30Range;
  totalInWindow: number;
  totalQualified: number;
} {
  return impl.selectLast30Days(attacks, options) as {
    selected: Attack[];
    range: Last30Range;
    totalInWindow: number;
    totalQualified: number;
  };
}

export function cardTitle(
  attack: Attack,
  presentation?: Partial<Presentation>,
): string {
  return impl.cardTitle(attack, presentation) as string;
}

export function cardImpact(
  attack: Attack,
  presentation?: Partial<Presentation>,
  roles?: Record<string, { short?: string }>,
): string {
  return impl.cardImpact(attack, presentation, roles) as string;
}

export function cardKind(
  attack: Attack,
  presentation?: Partial<Presentation>,
): Last30Kind {
  return impl.cardKind(attack, presentation) as Last30Kind;
}

export function inferLogoSlug(
  attack: Attack,
  presentation?: Partial<Presentation>,
): string | null {
  return impl.inferLogoSlug(attack, presentation) as string | null;
}

export function resolveLogo(
  attack: Attack,
  presentation: Partial<Presentation> = {},
  base = href(),
): Last30Logo {
  const slug = inferLogoSlug(attack, presentation);
  if (!slug) return { slug: null, path: null, fallback: "monogram" };
  const path = logoPublicPath(slug, base);
  if (path) return { slug, path, fallback: null };
  return { slug, path: null, fallback: "monogram" };
}

export function buildCards(
  attacks: Attack[],
  presentations: Record<string, Partial<Presentation>>,
  roles: Record<string, { short?: string; label?: string }> = {},
  base = href(),
): Last30Card[] {
  return attacks.map((attack, index) => {
    const presentation = presentations[attack.id] || {};
    const title = cardTitle(attack, presentation);
    const impact = cardImpact(attack, presentation, roles);
    const kind = cardKind(attack, presentation);
    const logo = resolveLogo(attack, presentation, base);
    return {
      index: index + 1,
      id: attack.id,
      title,
      impact,
      kind,
      subtitle: `${kind.short} · ${impact}`,
      logo,
      monogram: monogram(title),
      date_reported: attack.date_reported,
      href: `${String(base).replace(/\/$/, "")}/attacks/${attack.id}/`,
    };
  });
}
