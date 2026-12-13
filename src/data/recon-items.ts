// Level 2 reconciling items from the count: every lot's difference against XBS sorted into the items
// Finance puts on the BRIC bridge, by rules worked back from her August and September 2026 bridges.
// Pure, so the figures can be tested. Used by bridge-proposals.ts.
//
// Each lot (warehouse + outturn + grade) is netted over its variances first: Level 1 judges Ibero
// per stack, and a lot moved between stacks is no difference. Then, first match wins (bags = XBS
// less counted, 60 kg; positive = XBS has more):
// 1. Direct-sale lot not found at a third party (batch "…-DS10282-…"), in stock RECENT_DAYS or
//    less: received after that warehouse's count. BRIC holds it as longs, so it comes off the
//    longs. Aug: AGL 773.21 (exact).
// 2. A grade not found whose outturn was counted a bag or more over under another grade: the
//    same coffee entered under the wrong grade - a count error (6).
// 3. Lot from a recent auction sale (the latest AUCTION_DISPATCH_SALES distinct sales — "during +
//    previous" stock take) not found at a third party: auction stock in dispatch, delivered/collected
//    around the count. Checked before the generic "third party not counted" so it isn't swept there.
//    Aug: Sale 37 1,719.78. Nov 2026: AGL sales 7 (300.8) + 8 (25.7) ≈ Finance's 318.
// 4. Blocked lot of LARGE bags or more not found: XBS still holds stock that is gone - an XBS data
//    correction. Aug and Sep: 19IM0001 29.57 (Finance 30).
// 5. Blocked lot under LARGE bags not found: residues - short weights. Aug 16.70 (Finance 17.65).
// 6. Counted, not in XBS (and no other grade of the outturn there): a typing error (Aug KC8181 for
//    KCS8181) or coffee off system. Finance: "duplicates in physical count" in Sep (68), franchise
//    off system in Aug - hers to call.
// 7. Anything else a bag or more apart: a count error to recount. Sep 6 (5.92); Aug 42KN0030
//    entered as 56 bags at 11 kg.
// Under a bag on a lot that was counted is weight: not an item, it stays in the franchise.

import type { CountRow, SiteCode, Variance, XbsLine } from "./types";

/** Bags at or above which a blocked lot not found is a data correction, not short weight. */
export const LARGE = 5;

export type CountItemKind = "Third party not counted" | "Direct sale not counted" | "Auction in dispatch" | "Moved / booked elsewhere" | "Split lot — part not located" | "Processing / posting timing" | "Unposted receipt" | "Weight loss claim" | "Data correction" | "Short weights" | "Duplicate physical count" | "Counted, not in XBS" | "Count error";

// Respect the Level 1 decision: a lot whose net variance already carries one of these settled causes
// is explained, so it is filed under its own line, never the unexplained "count error" catch-all.
// A cause not listed here (and "Not yet known" / no cause) falls through to the data-driven rules.
const CAUSE_BUCKET: Record<string, CountItemKind> = {
  "Split lot": "Moved / booked elsewhere",
  "Unposted gate-out": "Moved / booked elsewhere",
  "Posting timing / late posting": "Processing / posting timing",
  "Unposted receipt": "Unposted receipt",
  "Weight loss: claim from warehouse": "Weight loss claim",
  "Duplicate entry": "Duplicate physical count",
  "Partial delivery: rest still at third party": "Third party not counted",
};

export interface CountItem {
  kind: CountItemKind;
  /** Label on the bridge, e.g. "Sale 37 not delivered (AGL, KPCU)". */
  label: string;
  /** 60 kg bags, positive when XBS holds more than was counted. */
  bags: number;
  lots: { site: SiteCode; outturn: string; grade: string; bags: number; batch?: string }[];
  /** Also an item in the XBS column: none of these are (they are count against XBS). */
  inXbs: false;
}

/** Days in stock up to which a direct-sale lot not found counts as received after the count. Aug: 1-4 days. */
export const RECENT_DAYS = 7;

/** Recent auction sales still in dispatch (delivered/collected around the count). Auctions are weekly,
 *  so ~4 a month: the latest N distinct sales ≈ "during + just before" the stock take. Third-party
 *  lots from these, not counted, are in dispatch, not a plain third-party miss. (Nov 2026: AGL sales
 *  7 + 8 were in dispatch; a 4-sale window covers a full count month.) */
export const AUCTION_DISPATCH_SALES = 4;

/** Auction sale or direct sale in a batch number: "2025/2026-37-6723-KARII" -> "37", "…-DS10282-8-THIMU" -> "DS10282". */
export function saleOf(batch: string) {
  return batch.match(/^\d{4}\/\d{4}-(DS\d+|\d+)-/)?.[1];
}
/** Crop year and auction sale as one sortable number: "2025/2026-37-…" -> 2025037. */
export const saleRank = (batch: string) => {
  const m = batch.match(/^(\d{4})\/\d{4}-(\d+)-/);
  return m ? Number(m[1]) * 1000 + Number(m[2]) : undefined;
};

const up = (x: string) => x.trim().toUpperCase();
/** "AA · THIMU" (as Level 1 stores it) -> "AA". */
const gradeOf = (g: string) => g.split(" · ")[0];
const key = (site: string, outturn: string, grade: string) => `${site}|${up(outturn)}|${up(gradeOf(grade))}`;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** One lot's difference: Level 1 judges Ibero per stack, so a lot moved between stacks nets out here. */
interface Lot {
  site: SiteCode;
  outturn: string;
  grade: string;
  batch?: string;
  expectedKg: number;
  countedKg: number;
  /** At a third-party site not counted on purpose. */
  notCounted?: boolean;
  /** Settled Level 1 cause -> absolute kg behind it, so the dominant cause can be picked. */
  causeKg: Map<string, number>;
}

/**
 * The count's reconciling items. `variances` = the lot differences from Level 1 (all states: a lot
 * still open is still a difference); `lines` = the stock take's XBS snapshot; `thirdParty` = codes.
 */
/** Minimal shape of an auction purchase lot (from the "Auction NN template" workbook) the bridge uses:
 *  which lot, at which third-party warehouse, bought at which sale. Warehouse is the raw string, e.g.
 *  "AGL--TEMP-0-0"; the site is matched by the third-party code it contains. */
export interface AuctionRecentLot {
  warehouse: string;
  outturn: string;
  grade: string;
  /** Sale as written, e.g. "2026/2027-8". */
  sale: string;
}

/** Crop year + sale as one sortable number, from the auction sale string "2026/2027-8" -> 2026008. */
const auctionRank = (sale: string) => {
  const m = sale.match(/^(\d{4})\/\d{4}-(\d+)/);
  return m ? Number(m[1]) * 1000 + Number(m[2]) : undefined;
};

export function countItems(variances: Variance[], lines: XbsLine[], thirdParty: Set<SiteCode>, counts: CountRow[] = [], auctionWindow = AUCTION_DISPATCH_SALES, auctionLots: AuctionRecentLot[] = []): CountItem[] {
  const xbs = new Map<string, XbsLine[]>();
  const byBatch = new Map<string, XbsLine[]>();
  for (const l of lines) {
    xbs.set(key(l.wh, l.o, l.i), [...(xbs.get(key(l.wh, l.o, l.i)) ?? []), l]);
    byBatch.set(`${l.wh}|${up(l.b)}`, [...(byBatch.get(`${l.wh}|${up(l.b)}`) ?? []), l]);
  }
  // Whole-lot XBS and counted kg, to net a moved lot over the full snapshot rather than the one-sided
  // variance rows: XBS often parks the balance at a combined zone (e.g. B/C-01/02-1) that has no
  // stack, so no "-" variance is raised there and the lot looks like a pure surplus.
  const xbsByLot = new Map<string, number>();
  for (const l of lines) xbsByLot.set(key(l.wh, l.o, l.i), (xbsByLot.get(key(l.wh, l.o, l.i)) ?? 0) + l.kg);
  // Count by lot, for netting the whole lot. IMPORTANT: the caller must pass the SAME recount-resolved
  // counts that byWarehouse uses for "Counted stock" (reports.ts currentCounts) — otherwise the two
  // halves of the bridge net against different totals and the reconciling items can't tie to the
  // difference. bridge-proposals resolves via currentCounts before calling; xbs-corrections passes none.
  const countByLot = new Map<string, number>();
  for (const c of counts) {
    if (c.other) continue; // other stock / sub-products are not XBS lots
    const k = key(c.site, c.outturn, c.grade);
    countByLot.set(k, (countByLot.get(k) ?? 0) + c.kg);
  }
  const linesOf = (lot: Pick<Lot, "site" | "outturn" | "grade" | "batch">) =>
    (lot.batch && byBatch.get(`${lot.site}|${up(lot.batch)}`)) || xbs.get(key(lot.site, lot.outturn, lot.grade)) || [];

  // Net each lot's variances (batch where known, else outturn + grade).
  const lots = new Map<string, Lot>();
  for (const v of variances) {
    const ls = linesOf(v);
    const k = key(v.site, v.outturn, v.grade);
    const lot = lots.get(k) ?? { site: v.site, outturn: v.outturn, grade: gradeOf(v.grade), batch: ls[0]?.b ?? v.batch, expectedKg: 0, countedKg: 0, causeKg: new Map<string, number>() };
    lot.expectedKg += v.expectedKg ?? v.expected * 60;
    lot.countedKg += v.countedKg ?? v.counted * 60;
    if (v.cause === "Third party not counted") lot.notCounted = true;
    if (v.cause) lot.causeKg.set(v.cause, (lot.causeKg.get(v.cause) ?? 0) + Math.abs((v.expectedKg ?? v.expected * 60) - (v.countedKg ?? v.counted * 60)));
    lots.set(k, lot);
  }
  // Recent auction sales in the snapshot still in dispatch: the latest N distinct sales ("during +
  // previous" stock take). Third-party lots from these, not counted, were being delivered/collected.
  const ranks = lines.map((l) => saleRank(l.b)).filter((r): r is number => r !== undefined);
  const inDispatch = new Set([...new Set(ranks)].sort((a, b) => b - a).slice(0, Math.max(1, auctionWindow)));
  // Lots in the auction purchase list (the template) whose sale falls in the in-dispatch window: an
  // authoritative signal for "recent auction at a third party", on top of the XBS batch's sale number
  // (so a lot whose XBS batch doesn't carry a parseable sale is still caught). Warehouse -> site by the
  // third-party code the warehouse string contains. An empty list has no effect (XBS-batch rule only).
  const tpCodes = [...thirdParty];
  const auctionRecent = new Set<string>();
  for (const a of auctionLots) {
    const rk = auctionRank(a.sale);
    if (rk === undefined || !inDispatch.has(rk)) continue;
    const wh = tpCodes.find((c) => up(a.warehouse).includes(c));
    if (wh) auctionRecent.add(key(wh, a.outturn, a.grade));
  }

  const groups = new Map<string, Omit<CountItem, "label"> & { sites: Set<string>; sale?: string }>();
  const add = (kind: CountItemKind, v: Lot, bags: number, batch?: string, sale?: string) => {
    const g = groups.get(kind) ?? { kind, bags: 0, lots: [], inXbs: false as const, sites: new Set<string>(), sale };
    g.bags += bags;
    g.sites.add(v.site);
    g.lots.push({ site: v.site, outturn: v.outturn, grade: v.grade, bags: r2(bags), batch });
    groups.set(kind, g);
  };

  const outturns = new Set(lines.map((l) => `${l.wh}|${up(l.o)}`));
  // Outturns counted over XBS under some grade (or under a grade XBS doesn't have there): a grade of
  // the same outturn "not found" is most likely that coffee, entered under the wrong grade.
  const countedOtherGrade = new Set([...lots.values()].filter((v) => v.countedKg - v.expectedKg >= 60).map((v) => `${v.site}|${up(v.outturn)}`));

  // Recent-auction third-party stock in dispatch — computed over the XBS snapshot, not just variance
  // rows, so auction lots that were never counted AND never raised a variance are still caught. Each
  // lot is netted against the whole count of its batch ACROSS ALL SITES, so stock that was in fact
  // counted (on the third-party floor, or moved to and counted at Ibero) drops out instead of being
  // re-booked. Only when a real count is present (proposal flow); xbs-corrections passes none and keeps
  // the variance-row path below.
  const auctionKeys = new Set<string>();
  if (counts.length) {
    const auc = new Map<string, { site: SiteCode; outturn: string; grade: string; batch: string; xbsKg: number }>();
    for (const l of lines) {
      if (!thirdParty.has(l.wh)) continue;
      const rk = saleRank(l.b);
      const recent = (rk !== undefined && inDispatch.has(rk)) || auctionRecent.has(key(l.wh, l.o, l.i));
      if (!recent) continue;
      const k = key(l.wh, l.o, l.i);
      const e = auc.get(k) ?? { site: l.wh, outturn: l.o, grade: gradeOf(l.i), batch: l.b, xbsKg: 0 };
      e.xbsKg += l.kg;
      auc.set(k, e);
    }
    for (const [k, e] of auc) {
      auctionKeys.add(k);
      // Net against the whole count of this lot at this site (same key the rest of the engine uses).
      // A lot moved to and counted at Ibero nets via its paired "counted, not in XBS" line in the bridge.
      const net = (e.xbsKg - (countByLot.get(k) ?? 0)) / 60;
      if (net >= 0.01) add("Auction in dispatch", { site: e.site, outturn: e.outturn, grade: e.grade, batch: e.batch, expectedKg: 0, countedKg: 0, causeKg: new Map() }, net, e.batch, saleOf(e.batch));
    }
  }

  for (const v of lots.values()) {
    const vk = key(v.site, v.outturn, v.grade);
    // Finance basis: book the WHOLE lot's difference (all bays/stacks) — whole XBS less the whole
    // recount-resolved count — so a lot partly counted somewhere else contributes only its true net,
    // never the one-sided per-bay variance row. This is what keeps the physical column equal to the
    // per-warehouse XBS-vs-physical shortfall (so it lands on the same position as the XBS column).
    // Without a real count (xbs-corrections passes none) fall back to the variance's own figure.
    const bags = counts.length
      ? ((xbsByLot.get(vk) ?? v.expectedKg) - (countByLot.get(vk) ?? v.countedKg)) / 60
      : (v.expectedKg - v.countedKg) / 60;
    // Found-ness is judged on the whole lot too: counted at ANY bay means found, so a lot found only
    // at a different bay than XBS isn't treated as a short-weight / data-correction residue.
    const notFound = (counts.length ? (countByLot.get(vk) ?? v.countedKg) : v.countedKg) <= 0;
    // Under a bag is weight, except a lot not found at all (residues are Finance's short weights).
    if (Math.abs(bags) < 0.01 || (Math.abs(bags) < 1 && !notFound)) continue;
    if (auctionKeys.has(vk)) continue; // handled by the auction-in-dispatch pass (counts present)
    const ls = linesOf(v);
    const batch = ls[0]?.b;
    const sale = batch ? saleOf(batch) : undefined;
    const tp = thirdParty.has(v.site);
    const recent = ls.some((l) => typeof l.d === "number" && l.d <= RECENT_DAYS);
    const otherGrade = outturns.has(`${v.site}|${up(v.outturn)}`);
    // Recent-auction stock at a third party, in dispatch (delivered/collected around the count — sales
    // during + just before). Net against the WHOLE resolved count at that site, so a lot that was in
    // fact counted (just raised as a per-bay variance) drops out instead of inflating the line. This is
    // why the posted figure tracks the recount-resolved shortfall, not the raw variance. Checked first,
    // so genuine in-dispatch stock isn't swept into "Third party not counted".
    if (tp && ((batch && inDispatch.has(saleRank(batch) ?? -1)) || auctionRecent.has(vk))) {
      // `bags` is already the whole-lot net, so a lot counted on the floor (or moved to Ibero) drops out.
      if (bags >= 0.01) add("Auction in dispatch", v, bags, batch, sale);
      continue;
    }
    if (v.notCounted) {
      // Whole-lot net: a lot counted at another bay nets to ~0 and drops out instead of leaking its
      // per-bay "not found" side into "Third parties not counted".
      if (Math.abs(bags) >= 0.01) add("Third party not counted", v, bags, batch);
      continue;
    }
    // Already explained at Level 1: file the lot under its settled cause, not the count-error catch-all.
    const dominant = [...v.causeKg].sort((a, b) => b[1] - a[1])[0]?.[0];
    const mapped = dominant ? CAUSE_BUCKET[dominant] : undefined;
    if (mapped) {
      // `bags` is the whole-lot net already, so a lot whose "-" XBS balance sits at a combined zone with
      // no stack (the "+" side only was raised) nets both sides and a mis-located lot drops to ~0.
      // A moved/split lot that nets to ~0 is accounted for (just mis-located in XBS) and dropped out
      // above. Any residual that remains was NOT found anywhere, so it is not a plain relocation — it is
      // a split lot whose balance isn't located; list it on its own "split lot — part not located" line
      // (bay mismatch + a short part) for a recount/verify, not buried in "moved" or "count error".
      if (Math.abs(bags) >= 0.01) add(mapped === "Moved / booked elsewhere" ? "Split lot — part not located" : mapped, v, bags, batch);
      continue;
    }
    if (!ls.length || v.expectedKg <= 0) add(otherGrade ? "Count error" : "Counted, not in XBS", v, bags, v.batch);
    // A direct-sale lot that arrived days ago was not there to count: that beats a grade mix-up.
    else if (notFound && tp && sale?.startsWith("DS") && recent) add("Direct sale not counted", v, bags, batch);
    else if (notFound && countedOtherGrade.has(`${v.site}|${up(v.outturn)}`)) add("Count error", v, bags, batch);
    else if (notFound && ls.some((l) => l.bl)) add(bags >= LARGE ? "Data correction" : "Short weights", v, bags, batch);
    else add("Count error", v, bags, batch);
  }

  const ORDER: CountItemKind[] = ["Third party not counted", "Direct sale not counted", "Auction in dispatch", "Moved / booked elsewhere", "Split lot — part not located", "Processing / posting timing", "Unposted receipt", "Weight loss claim", "Data correction", "Short weights", "Duplicate physical count", "Counted, not in XBS", "Count error"];
  return ORDER.flatMap((kind) => {
    const g = groups.get(kind);
    if (!g || Math.abs(g.bags) < 0.01) return [];
    const where = [...g.sites].sort().join(", ");
    const label =
      kind === "Third party not counted"
        ? `Third parties not counted (${where})`
        : kind === "Direct sale not counted"
        ? `Direct-sale lots not counted, received after the count (${where})`
        : kind === "Auction in dispatch"
          ? `Auction stock not counted — in dispatch, sale(s) ${[...new Set(g.lots.map((l) => saleOf(l.batch ?? "")).filter(Boolean))].sort((a, b) => Number(a) - Number(b)).join(", ")} (${where})`
          : kind === "Moved / booked elsewhere"
            ? `Moved / booked elsewhere (${where})`
          : kind === "Split lot — part not located"
            ? `Split lot — part not located, to verify (${where})`
          : kind === "Processing / posting timing"
            ? `In processing / posting timing (${where})`
          : kind === "Unposted receipt"
            ? `Physical surplus over XBS (${where})`
          : kind === "Weight loss claim"
            ? `Weight-loss claims (${where})`
          : kind === "Data correction"
            ? `XBS data correction: ${g.lots.map((l) => l.outturn).join(", ")}`
            : kind === "Short weights"
              ? `Short weights (${where})`
              : kind === "Duplicate physical count"
                ? `Duplicate physical count (${where})`
                : kind === "Counted, not in XBS"
                ? `Counted, not in XBS (${where})`
                : `Count errors to recount (${where})`;
    return [{ kind, label, bags: r2(g.bags), lots: g.lots.sort((a, b) => Math.abs(b.bags) - Math.abs(a.bags)), inXbs: false as const }];
  });
}
