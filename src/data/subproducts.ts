// Sub-products (Ibero's off-system stock): the warehouse's registers against what was counted, per kind
// and per lot, and the figure for Finance's "Subproducts" line on the BRIC bridge. Pure, so the figures
// can be tested. Used by Reconciliation (panel and bridge proposal).
//
// Count side: "other stock" lines from the counter app - Ex-office stock (grade = TYPE 1-3), Sweepings,
// Franchise (outturn = KDI no. for gains, KIB no. for bulked). Book side: subproducts-parse.ts.
// The line is the register's book, as Finance takes it (Sep 2026: 427.97 for her 428); the count checks it.

import { SUBPRODUCT_KINDS, inStock, type SubProductKind, type SubProductRow } from "./subproducts-parse";
import { currentCounts } from "./reports";
import type { Check, CountRow } from "./types";

export interface SubProductLot {
  kind: SubProductKind;
  /** KDI / KIB no., TYPE 1-3 or CLEAN SWEEPINGS. */
  ref: string;
  bookKg: number;
  countedKg: number;
  location?: string;
  /** Register status ("Awaiting bulking", "Available"). */
  status?: string;
}

const up = (x: string) => x.trim().toUpperCase().replace(/\s+/g, " ");

/** The sub-product kind of a counted line, or undefined for other stock that isn't one. */
export function kindOf(c: Pick<CountRow, "other" | "category" | "outturn">): SubProductKind | undefined {
  if (!c.other) return undefined;
  if (c.category === "Ex-office stock") return "Ex-office sweepings";
  if (c.category === "Sweepings") return "Clean sweepings";
  if (c.category === "Franchise") return /^KIB/i.test(c.outturn) ? "Franchise bulked" : "Franchise gains";
  return undefined;
}

/** The lot a line or register row belongs to: per KDI/KIB for franchise, per type for ex-office, one for sweepings. */
const refOf = (kind: SubProductKind, ref: string) => (kind === "Clean sweepings" ? "CLEAN SWEEPINGS" : up(ref).replace(/^(KDI|KIB) /, "$1"));

export function compareSubProducts(rows: SubProductRow[], counts: CountRow[], cutOff?: string, xbsLines?: readonly { o: string; bg: number; kg?: number }[]) {
  // A franchise lot (KDI gain or KIB bulked) whose ref is also an XBS outturn is ON SYSTEM - already in
  // the XBS stock position (and counted as normal stock), so it is NOT off-system sub-product stock.
  // Keep those out of the Subproducts figure to avoid double-counting, and report them separately so
  // Finance can see what was excluded and why.
  const norm = (s: string) => (s ?? "").toUpperCase().replace(/\s+/g, "");
  // XBS bags per outturn, for outturns that carry stock (whole bags or pocket kg).
  const xbsBags = new Map<string, number>();
  for (const l of xbsLines ?? []) if (l.bg > 0 || (l.kg ?? 0) > 0) xbsBags.set(norm(l.o), (xbsBags.get(norm(l.o)) ?? 0) + (l.bg || 0));
  // On-system only when the XBS lot's quantity is COMPARABLE to the register entry. An XBS lot far bigger
  // (> 3x + 30 bags) is a different lot that merely shares the outturn number - e.g. KDI6207 is a 1,920-bag
  // bulk lot in XBS vs a 2-bag franchise gain - so it is NOT this franchise lot.
  const onXbs = (kind: SubProductKind, ref: string, bags: number) => {
    if (kind !== "Franchise gains" && kind !== "Franchise bulked") return false;
    const x = xbsBags.get(norm(ref));
    return x !== undefined && x <= bags * 3 + 30;
  };
  const lots = new Map<string, SubProductLot>();
  const onSystem = new Map<string, SubProductLot>();
  const getLot = (map: Map<string, SubProductLot>, kind: SubProductKind, ref: string) => {
    const k = `${kind}|${refOf(kind, ref)}`;
    const x = map.get(k) ?? { kind, ref: refOf(kind, ref), bookKg: 0, countedKg: 0 };
    map.set(k, x);
    return x;
  };
  for (const r of rows) {
    if ((cutOff && r.on && r.on > cutOff) || !inStock(r)) continue;
    const x = getLot(onXbs(r.kind, r.ref, r.kg / 60) ? onSystem : lots, r.kind, r.ref);
    x.bookKg += r.kg;
    x.location ??= r.location;
    x.status ??= r.status;
  }
  let counted = 0;
  for (const c of currentCounts(counts)) {
    const kind = kindOf(c);
    if (!kind) continue;
    const ref = kind === "Ex-office sweepings" ? c.grade : c.outturn;
    const on = onXbs(kind, ref, c.kg / 60);
    getLot(on ? onSystem : lots, kind, ref).countedKg += c.kg;
    if (!on) counted++;
  }
  const all = [...lots.values()].sort((a, b) => SUBPRODUCT_KINDS.indexOf(a.kind) - SUBPRODUCT_KINDS.indexOf(b.kind) || a.ref.localeCompare(b.ref));
  const kinds = SUBPRODUCT_KINDS.map((kind) => {
    const xs = all.filter((x) => x.kind === kind);
    return { kind, book: xs.reduce((a, x) => a + x.bookKg, 0) / 60, counted: xs.reduce((a, x) => a + x.countedKg, 0) / 60, lots: xs.length };
  });
  const book = kinds.reduce((a, k) => a + k.book, 0);
  const onLots = [...onSystem.values()].sort((a, b) => a.ref.localeCompare(b.ref));
  const onSystemBook = onLots.reduce((a, x) => a + x.bookKg, 0) / 60;
  return { kinds, lots: all, book, counted: kinds.reduce((a, k) => a + k.counted, 0), countLines: counted, hasBook: rows.length > 0, onSystem: { book: onSystemBook, lots: onLots } };
}

/** Days a sub-product may wait to be bulked or sold before it is flagged (setting SubProductAgeDays; D6). */
export const SUBPRODUCT_AGE_DEFAULT = 90;

/**
 * Pre-count checks on the registers: franchise gains not bulked, bulked franchise lots not sold and
 * ex-office sweepings not bulked, each older than `limit` days at `today` (Sep 2026: all 80 bulked bags
 * "Available" since Feb-Jun; KDI5390 a gain since Oct 2025).
 */
export function subProductChecks(rows: SubProductRow[], today: string, limit = SUBPRODUCT_AGE_DEFAULT): Check[] {
  const age = (r: SubProductRow) => (r.on ? Math.round((Date.parse(today) - Date.parse(r.on)) / 86_400_000) : 0);
  const old = (kind: SubProductKind) => rows.filter((r) => r.kind === kind && r.on && r.on <= today && inStock(r) && age(r) > limit).sort((a, b) => age(b) - age(a));
  const bags = (rs: SubProductRow[]) => Math.round(rs.reduce((a, r) => a + r.kg, 0) / 60);
  const rowsOf = (rs: SubProductRow[]) =>
    rs.map((r) => ({ ref: r.ref, where: r.location ?? "", info: `${age(r)} days · ${r.on}${r.contract ? ` · contract ${r.contract}` : ""}${r.status ? ` · ${r.status}` : ""}`, bags: Math.round((r.kg / 60) * 100) / 100 }));
  const gains = old("Franchise gains");
  const bulked = old("Franchise bulked");
  const ex = old("Ex-office sweepings");
  return [
    {
      id: "franchise-gains", severity: "low", owner: "Warehouse",
      title: `Franchise gains not bulked in ${limit} days`,
      detail: "Left over from contracts long gone, still in the franchise register. Bulk them, or find out why they are held.",
      count: gains.length, bags: bags(gains), unit: "lots", rows: rowsOf(gains),
    },
    {
      id: "franchise-bulked", severity: "low", owner: "Trading",
      title: `Bulked franchise lots unsold for ${limit} days`,
      detail: "KIB lots of franchise gains marked Available. Sell or use them, so they stop sitting off system.",
      count: bulked.length, bags: bags(bulked), unit: "lots", rows: rowsOf(bulked),
    },
    {
      id: "ex-office", severity: "low", owner: "Quality",
      title: `Ex-office sweepings awaiting bulking for ${limit} days`,
      detail: "Graded Type 1-3 and waiting at G-09. Bulk them with Quality, so the sub-products report stays short.",
      count: ex.length, bags: bags(ex), unit: "rows", rows: rowsOf(ex),
    },
  ];
}
