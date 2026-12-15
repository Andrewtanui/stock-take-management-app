// Weekly stock forecast — single-import, days-in-stock model (user's model, 6 Dec 2026).
//
// XBS is a frozen snapshot, so comparing two imports is meaningless — the older one is just a subset
// of the newer. Instead we read ONE XBS upload (e.g. the month-end 1 Dec snapshot) and use each lot's
// "days in stock" (stk_daysinstock, from the XBS "Stock In Day(s)" column) to reconstruct the week:
//
//   Opening (start of week) = lots already in before the week
//   + Arrivals this week     = lots that came in during the week  (this IS the week's purchases)
//   = Position (week end)    = the XBS total of the snapshot
//   (− Shipments ± Transfers ± Adjustments: later phases; one snapshot can't show what LEFT.)
//
// Ibero runs the full picture; a third party only takes current + arrivals (nothing ships from there
// until it is recalled to Ibero). The auction / direct-purchase files are a CROSS-CHECK against the
// XBS arrivals (bought vs actually in the book), never an additive leg — that would double-count.

import type { SiteCode, XbsLine } from "./types";
import type { DirectLot } from "./direct-parse";
import type { AuctionPurchaseLot } from "./auction-purchases-parse";
import type { ShipmentLine } from "./shipments-parse";
import type { TransferLine } from "./transfers-parse";
import type { ContractLine } from "./contracts-parse";
import { DOC_TYPES } from "./contracts-parse";

const b60 = (kg: number) => kg / 60;
const r1 = (x: number) => Math.round(x * 10) / 10;
const UNALLOC = "UNALLOC" as const;
type Wh = SiteCode | typeof UNALLOC;

export interface SiteRef { code: SiteCode; name: string; short: string; thirdParty: boolean }

function whOf(s: string | undefined, sites: SiteRef[]): SiteCode | undefined {
  const u = (s ?? "").toUpperCase();
  if (!u) return undefined;
  return sites.find((x) => u.startsWith(x.code.toUpperCase()) || (x.short && u.includes(x.short.toUpperCase())) || (x.name && u.includes(x.name.toUpperCase().split(" ")[0])))?.code;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
/** The day a lot arrived: snapshot date minus its days-in-stock. Undefined when days-in-stock is blank. */
const arrivalOf = (snapshot: string, d?: number) => (d == null ? undefined : addDays(snapshot, -d));

export type LegSign = "base" | "plus" | "minus" | "net";

export interface Leg {
  key: string;
  label: string;
  source: string;
  phase: number;
  loaded: boolean;
  sign: LegSign;
  bags: number;
}

export interface Cell {
  wh: Wh;
  outturn: string;
  opening: number;
  arrivals: number; // came in during the week (from days-in-stock) = the week's purchases
  blocked: number; // XBS "Blocked for Processing" stock (milling WIP) — its own line
  shipments: number; // positive = bags that left (Phase 3)
  transfers: number; // signed net (Phase 4)
  adjustments: number; // signed net (Phase 5)
  position: number;
}
export interface WhForecast extends Omit<Cell, "outturn"> {
  name: string;
  thirdParty: boolean;
  outturns: number;
}

/** One credit note or correction from the 537 journal — a Finance monthly reconciling item. */
export interface AdjustLine {
  date: string;
  kind: string; // e.g. "Sales credit note"
  group: "credit" | "correction";
  contract: string;
  counterparty: string;
  bags: number; // stock impact, 60 kg bags (purchase side − sales side)
  value: number; // USD
}

/** Bought (auction/direct files) vs what XBS shows actually arrived in the week — a reconciliation. */
export interface CrossCheck {
  auctionBought: number;
  directBought: number;
  bought: number;
  xbsArrivals: number;
  gap: number; // bought − arrived: positive = bought but not yet in XBS
  haveAuction: boolean;
  haveDirect: boolean;
}

/** A saved weekly period — the week's own movement/purchase inputs, persisted separately from the
 *  monthly stock take (stk_weeklyperiod, keyed by week-ending). Stored as JSON per type. */
export interface WeeklyPeriodData {
  weekending: string;
  weekstart?: string;
  snapshot?: string;
  shipments: ShipmentLine[];
  transfers: TransferLine[];
  directLots: DirectLot[];
  auctions: AuctionPurchaseLot[];
  contractLines: ContractLine[];
  savedBy?: string;
  savedAt?: string;
}

export interface WeeklyForecastInput {
  xbs: XbsLine[]; // the chosen XBS upload's lines (carry d = days in stock)
  snapshotDate: string; // the upload's snapshot date = week end / position date
  weekStart?: string; // start of the week; default = snapshot − 7 days
  shipmentLines?: ShipmentLine[]; // shipment tracker (Kenya Op PL) — bags stuffed out of Ibero
  transferLines?: TransferLine[]; // stock transfer instruction summary — recalls third party → Ibero
  contractLines?: ContractLine[]; // Comtras 537 journal — credit notes + corrections (adjustments)
  auctions?: AuctionPurchaseLot[]; // this week's auction purchases (the inflow, in count mode)
  directLots?: DirectLot[]; // this week's direct purchases (the inflow, in count mode)
  sites: SiteRef[];
  /** Prior month-end physical count (recount-resolved), per warehouse×outturn in 60 kg bags. When
   *  present, this is the OPENING (count mode) instead of the XBS days-in-stock split. */
  priorCount?: { wh: Wh; outturn: string; bags: number }[];
  /** The date of that month-end count (for the opening label). */
  countDate?: string;
  /** Earlier saved weeks in the period (count → this week): their net movement rolls into the opening. */
  priorWeeks?: WeeklyPeriodData[];
}

export interface WeeklyForecast {
  snapshotDate: string;
  weekStart: string;
  weekEnd: string;
  legs: Leg[];
  warehouses: WhForecast[];
  cells: Cell[];
  crosscheck: CrossCheck;
  adjust: { creditNotes: number; corrections: number; lines: AdjustLine[] }; // breakdown of the adjustments leg
  undated: number; // lots with no days-in-stock (counted as opening) — honesty note
  totals: { opening: number; arrivals: number; blocked: number; shipments: number; transfers: number; adjustments: number; position: number };
  /** "count" = opening is the prior month-end physical count (rolled forward); "xbs" = XBS days-in-stock. */
  openingBasis: "count" | "xbs";
  countDate?: string;
  /** Physical position (count rolled forward) vs the current XBS book, per warehouse + total. */
  physVsXbs: { wh: Wh; name: string; physical: number; xbs: number; variance: number }[];
  physTotals: { physical: number; xbs: number; variance: number };
}

const CREDIT_DOCS = new Set([61, 65, 71, 75]);
const CORR_DOCS = new Set([15, 25]);

/** One saved week's NET movement per warehouse, in 60 kg bags (positive = stock added): purchases in,
 *  shipments out, recalls move third party → Ibero, adjustments net at Ibero. Used to roll the opening
 *  forward from the month-end count through the earlier weeks of the period. */
export function periodNet(w: WeeklyPeriodData, sites: SiteRef[]): Map<Wh, number> {
  const inW = (d?: string) => !!d && (!w.weekstart || d >= w.weekstart) && (!w.weekending || d <= w.weekending);
  const isTP = new Map(sites.map((s) => [s.code as Wh, s.thirdParty]));
  const ibr = (sites.find((s) => s.code === "IBR") ?? sites.find((s) => !s.thirdParty))?.code as Wh | undefined;
  const net = new Map<Wh, number>();
  const add = (wh: Wh | undefined, b: number) => { if (wh) net.set(wh, r1((net.get(wh) ?? 0) + b)); };
  for (const a of w.auctions ?? []) if (!a.saleDate || inW(a.saleDate)) add(whOf(a.warehouse, sites), b60(a.kg));
  for (const d of w.directLots ?? []) if (inW(d.receivedOn)) add(whOf((d as { warehouse?: string }).warehouse ?? "", sites) ?? ibr, b60(d.receivedKg || d.warrantKg || d.kg));
  for (const sh of w.shipments ?? []) if (inW(sh.stuffedOn)) add(ibr, -(sh.bags || 0));
  for (const tr of w.transfers ?? []) if (inW(tr.issuedOn ?? tr.receivedOn)) {
    const src = whOf(tr.fromZone, sites);
    if (src && (isTP.get(src) ?? false)) { const b = b60(tr.issuedKg || tr.receivedKg || tr.instructedKg); add(src, -b); add(ibr, b); }
  }
  for (const l of w.contractLines ?? []) if (inW(l.bookedOn) && (CREDIT_DOCS.has(l.docType) || CORR_DOCS.has(l.docType))) add(ibr, (l.buy60 || 0) - (l.sell60 || 0));
  return net;
}

export function weeklyForecast(input: WeeklyForecastInput): WeeklyForecast {
  const { xbs, snapshotDate, shipmentLines = [], transferLines = [], contractLines = [], auctions = [], directLots = [], sites } = input;
  const weekEnd = snapshotDate;
  const weekStart = input.weekStart || addDays(snapshotDate, -7);
  const inWeek = (d?: string) => !!d && d >= weekStart && d <= weekEnd;

  const cells = new Map<string, Cell>();
  const cell = (wh: Wh, outturn: string) => {
    const k = `${wh}|${outturn}`;
    let c = cells.get(k);
    if (!c) { c = { wh, outturn, opening: 0, arrivals: 0, blocked: 0, shipments: 0, transfers: 0, adjustments: 0, position: 0 }; cells.set(k, c); }
    return c;
  };
  const isTP = new Map(sites.map((s) => [s.code as Wh, s.thirdParty]));

  // Split each XBS "W" lot into opening vs arrived-this-week by its days-in-stock; "B" (Blocked for
  // Processing / milling WIP) is its own line, not split.
  let undated = 0;
  for (const l of xbs) {
    const bags = b60(l.kg);
    const c = cell(l.wh, l.o);
    if (l.t === "B") { c.blocked += bags; continue; }
    if (l.t !== "W") continue;
    const arr = arrivalOf(snapshotDate, l.d);
    if (arr == null) { c.opening += bags; undated++; } // no date → assume it was already there
    else if (inWeek(arr)) c.arrivals += bags;
    else c.opening += bags; // arrived before the week
  }

  // The current XBS book (whole snapshot, W + B) per warehouse — the comparison side for the
  // physical-vs-XBS variance, captured before any leg manipulation below.
  const xbsBook = new Map<Wh, number>();
  for (const c of cells.values()) xbsBook.set(c.wh, r1((xbsBook.get(c.wh) ?? 0) + c.opening + c.arrivals + c.blocked));

  // Count mode: the OPENING is the prior month-end physical count (recount-resolved), rolled forward by
  // the net movement of the earlier weeks in the period; ARRIVALS are this week's purchases (auction +
  // direct). The XBS days-in-stock split above is discarded (it stays as xbsBook for the comparison).
  const useCount = (input.priorCount?.length ?? 0) > 0;
  if (useCount) {
    cells.clear();
    for (const pc of input.priorCount!) cell(pc.wh, pc.outturn).opening = r1(cell(pc.wh, pc.outturn).opening + pc.bags);
    for (const w of input.priorWeeks ?? []) for (const [wh, bags] of periodNet(w, sites)) {
      const c = cell(wh, "· roll-forward"); c.opening = r1(c.opening + bags);
    }
    for (const a of auctions) if (!a.saleDate || inWeek(a.saleDate)) { const wh = whOf(a.warehouse, sites); if (wh) cell(wh, a.outturn).arrivals = r1(cell(wh, a.outturn).arrivals + b60(a.kg)); }
    for (const d of directLots) if (inWeek(d.receivedOn)) { const wh = whOf(d.warehouse, sites) ?? "IBR"; cell(wh as Wh, d.outturn).arrivals = r1(cell(wh as Wh, d.outturn).arrivals + b60(d.receivedKg || d.warrantKg || d.kg)); }
  }

  const allCells = [...cells.values()];
  for (const c of allCells) {
    c.position = r1(c.opening + c.arrivals + c.blocked - c.shipments + c.transfers + c.adjustments);
    c.opening = r1(c.opening); c.arrivals = r1(c.arrivals); c.blocked = r1(c.blocked); c.shipments = r1(c.shipments); c.transfers = r1(c.transfers); c.adjustments = r1(c.adjustments);
  }

  const whKeys: Wh[] = [...sites.map((s) => s.code), UNALLOC];
  const warehouses: WhForecast[] = whKeys
    .map((wh) => {
      const cs = allCells.filter((c) => c.wh === wh);
      const s = (f: (c: Cell) => number) => r1(cs.reduce((a, c) => a + f(c), 0));
      return {
        wh, name: wh === UNALLOC ? "Unallocated" : sites.find((x) => x.code === wh)?.short ?? wh,
        thirdParty: isTP.get(wh) ?? false,
        opening: s((c) => c.opening), arrivals: s((c) => c.arrivals), blocked: s((c) => c.blocked), shipments: s((c) => c.shipments),
        transfers: s((c) => c.transfers), adjustments: s((c) => c.adjustments), position: s((c) => c.position),
        outturns: cs.filter((c) => c.opening || c.arrivals || c.blocked || c.shipments || c.transfers || c.adjustments).length,
      };
    })
    .filter((w) => w.opening || w.arrivals || w.blocked || w.shipments || w.transfers || w.adjustments);

  // Shipments (Kenya Op PL tracker), stuffed out of the warehouse during the week. Coffee ships from
  // Ibero only (third parties don't ship), so net at IBR. The XBS snapshot already EXCLUDES shipped
  // coffee, so shipments don't lower the position — they restore the true opening (opening += shipped),
  // closing the flow: opening + arrivals − shipments = position.
  const ibrOf = () => warehouses.find((w) => w.wh === "IBR") ?? warehouses.find((w) => !w.thirdParty && w.wh !== "UNALLOC");
  const shipments = r1(shipmentLines.filter((l) => inWeek(l.stuffedOn)).reduce((a, l) => a + (l.bags || 0), 0));
  if (shipments) {
    const ibr = ibrOf();
    // XBS mode: the snapshot excludes shipped coffee, so add it back to opening (nets to 0). Count mode:
    // the count still had it, so a shipment genuinely reduces the position (no opening add-back).
    if (ibr) { ibr.shipments = shipments; if (!useCount) ibr.opening = r1(ibr.opening + shipments); }
  }

  // Transfers = recalls third party → Ibero, issued during the week. The recalled coffee left the third
  // party (gone from its snapshot) and now sits at Ibero (already in Ibero's snapshot). So, like
  // shipments, we restore the SOURCE third party's true opening and show it as "− recalled"; we do NOT
  // add it to Ibero (it is already in Ibero's position) — Ibero's arrivals already include recalls.
  let recalled = 0;
  for (const tr of transferLines) {
    if (!inWeek(tr.issuedOn ?? tr.receivedOn)) continue;
    const src = whOf(tr.fromZone, sites);
    if (!src || !(isTP.get(src) ?? false)) continue; // only recalls out of a third party
    const bags = b60(tr.issuedKg || tr.receivedKg || tr.instructedKg);
    const w = warehouses.find((x) => x.wh === src);
    if (w) {
      w.transfers = r1(w.transfers - bags);
      recalled = r1(recalled + bags);
      // XBS mode: Ibero's snapshot already has the recalled coffee, so only restore the source opening.
      // Count mode: the recall physically moves it from the third party to Ibero, so Ibero gains it.
      if (!useCount) w.opening = r1(w.opening + bags);
      else { const ibr = ibrOf(); if (ibr && ibr.wh !== w.wh) ibr.transfers = r1(ibr.transfers + bags); }
    }
  }

  // Adjustments (reconciling layer): credit notes + corrections from the Comtras 537 journal, booked in
  // the week. Stock impact = buy60 − sell60 (a purchase credit lowers stock; a sales credit returns it).
  // Already in the snapshot, so — like shipments/transfers — net into the opening to keep the identity.
  const CREDIT = new Set([61, 65, 71, 75]), CORR = new Set([15, 25]);
  let creditNotes = 0, corrections = 0;
  const adjustLines: AdjustLine[] = [];
  for (const l of contractLines) {
    if (!inWeek(l.bookedOn)) continue;
    const isCredit = CREDIT.has(l.docType), isCorr = CORR.has(l.docType);
    if (!isCredit && !isCorr) continue;
    const impact = r1((l.buy60 || 0) - (l.sell60 || 0));
    if (isCredit) creditNotes = r1(creditNotes + impact);
    else corrections = r1(corrections + impact);
    adjustLines.push({
      date: l.bookedOn,
      kind: DOC_TYPES[l.docType] ?? `Doc type ${l.docType}`,
      group: isCredit ? "credit" : "correction",
      contract: l.salesContract || l.purchaseContract || "",
      counterparty: l.counterparty || "",
      bags: impact,
      value: r1((l.buyValue || 0) + (l.sellValue || 0)),
    });
  }
  adjustLines.sort((a, b) => (a.date < b.date ? 1 : -1));
  const adjustment = r1(creditNotes + corrections);
  if (adjustment) {
    const ibr = ibrOf();
    // XBS mode nets to 0 (already in the snapshot); count mode lets the adjustment change the position.
    if (ibr) { ibr.adjustments = adjustment; if (!useCount) ibr.opening = r1(ibr.opening - adjustment); }
  }

  // Count mode: shipments/transfers/adjustments really move the position, so recompute it from the legs
  // (blocked is 0 in count mode — the physical count already includes milling WIP).
  if (useCount) for (const w of warehouses) w.position = r1(w.opening + w.arrivals - w.shipments + w.transfers + w.adjustments);

  const sum = (f: (r: WhForecast) => number) => r1(warehouses.reduce((a, r) => a + f(r), 0));
  const totals = {
    opening: sum((r) => r.opening), arrivals: sum((r) => r.arrivals), blocked: sum((r) => r.blocked), shipments: sum((r) => r.shipments),
    transfers: sum((r) => r.transfers), adjustments: sum((r) => r.adjustments), position: sum((r) => r.position),
  };

  // Cross-check: bought (auction + direct in the week) vs what XBS shows arrived.
  // Window by the sale date when we have one; a lot with no date is this week's upload, so keep it.
  const auctionBought = r1(auctions.filter((x) => !x.saleDate || inWeek(x.saleDate)).reduce((a, x) => a + b60(x.kg), 0));
  const directBought = r1(directLots.filter((d) => inWeek(d.receivedOn)).reduce((a, d) => a + b60(d.receivedKg || d.warrantKg || d.kg), 0));
  const bought = r1(auctionBought + directBought);
  const crosscheck: CrossCheck = {
    auctionBought, directBought, bought, xbsArrivals: totals.arrivals, gap: r1(bought - totals.arrivals),
    haveAuction: auctions.length > 0, haveDirect: directBought !== 0,
  };

  const legs: Leg[] = [
    { key: "opening", label: "Opening (start of week)", source: useCount ? `Prior month-end physical count${input.countDate ? ` (${input.countDate})` : ""}${(input.priorWeeks?.length ?? 0) ? ", rolled forward" : ""}` : "XBS upload — lots in before the week", phase: 1, loaded: useCount ? (input.priorCount?.length ?? 0) > 0 : xbs.length > 0, sign: "base", bags: totals.opening },
    { key: "arrivals", label: useCount ? "Purchases this week" : "Arrivals this week", source: useCount ? "Auction + direct purchase files" : "XBS days-in-stock (the week's receipts)", phase: 2, loaded: totals.arrivals !== 0, sign: "plus", bags: totals.arrivals },
    { key: "blocked", label: "Blocked / milling (WIP)", source: "XBS — Blocked for Processing stock", phase: 1, loaded: totals.blocked !== 0, sign: "plus", bags: totals.blocked },
    { key: "shipments", label: "Shipments out", source: "Shipment tracker — Kenya Op P&L (stuffed, from Ibero)", phase: 3, loaded: shipments !== 0, sign: "minus", bags: totals.shipments },
    { key: "transfers", label: "Transfers (recalled to Ibero)", source: "Stock transfer instruction summary", phase: 4, loaded: recalled !== 0, sign: "net", bags: totals.transfers },
    { key: "adjustments", label: "Adjustments", source: "Credit notes + corrections (Comtras 537 journal)", phase: 5, loaded: adjustment !== 0, sign: "net", bags: totals.adjustments },
  ];

  // Physical position (this forecast's position per warehouse) vs the current XBS book — the gap now.
  const nameOf = (wh: Wh) => (wh === UNALLOC ? "Unallocated" : sites.find((x) => x.code === wh)?.short ?? wh);
  const whUnion = new Set<Wh>([...warehouses.map((w) => w.wh), ...xbsBook.keys()]);
  const physVsXbs = [...whUnion]
    .filter((wh) => wh !== UNALLOC)
    .map((wh) => {
      const physical = warehouses.find((w) => w.wh === wh)?.position ?? 0;
      const xbs = r1(xbsBook.get(wh) ?? 0);
      return { wh, name: nameOf(wh), physical, xbs, variance: r1(physical - xbs) };
    })
    .filter((r) => r.physical || r.xbs)
    .sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance));
  const physTotals = {
    physical: r1(physVsXbs.reduce((a, r) => a + r.physical, 0)),
    xbs: r1(physVsXbs.reduce((a, r) => a + r.xbs, 0)),
    variance: r1(physVsXbs.reduce((a, r) => a + r.variance, 0)),
  };

  return { snapshotDate, weekStart, weekEnd, legs, warehouses, cells: allCells, crosscheck, adjust: { creditNotes, corrections, lines: adjustLines }, undated, totals, openingBasis: useCount ? "count" : "xbs", countDate: input.countDate, physVsXbs, physTotals };
}
