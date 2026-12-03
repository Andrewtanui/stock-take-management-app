// Weekly position (rolling mass balance) — Phase 2 (outturn-first).
//
// Expected position rolled forward from the last confirmed physical:
//   opening (prior physical) + purchases − 537 sales ± transfers = expected
// computed per warehouse × outturn, then rolled up to warehouse and network. Compared with the
// current physical and XBS. Only 537 sales tied to an Ibero lot (via XbsLine.so) reduce the position;
// the rest is BRIC/company sales (a memo). Afloat (stuffed-not-invoiced) is a memo, still in XBS.

import type { CountRow, PrimaryBasket, SiteCode, XbsLine, BasketMap } from "./types";
import type { DirectLot } from "./direct-parse";
import type { TransferLine } from "./transfers-parse";
import type { ContractLine } from "./contracts-parse";
import type { Proposal } from "./bridge-proposals";

const b60 = (kg: number) => kg / 60;
const r1 = (x: number) => Math.round(x * 10) / 10;
const UNALLOC = "UNALLOC" as const;
type Wh = SiteCode | typeof UNALLOC;

export interface SiteRef { code: SiteCode; name: string; short: string }

function whOf(s: string | undefined, sites: SiteRef[]): SiteCode | undefined {
  const u = (s ?? "").toUpperCase();
  if (!u) return undefined;
  return sites.find((x) => u.startsWith(x.code.toUpperCase()) || (x.short && u.includes(x.short.toUpperCase())) || (x.name && u.includes(x.name.toUpperCase().split(" ")[0])))?.code;
}

export interface Cell {
  wh: Wh;
  outturn: string;
  opening: number;
  purchases: number;
  transfers: number;
  sales: number;
  expected: number;
  physical: number;
  xbs: number;
}
export interface WhRow extends Omit<Cell, "outturn"> {
  name: string;
  outturns: number; // how many outturns under it
}
export interface BasketRow { primary: PrimaryBasket; physical: number; xbs: number; variance: number }

export interface WeeklyPositionInput {
  asOf?: string;
  openingFrom?: string;
  openingDate?: string;
  opening?: { site: SiteCode; outturn: string; kg: number }[];
  counts: CountRow[];
  xbs: XbsLine[];
  directLots?: DirectLot[];
  transferLines?: TransferLine[];
  sales537?: ContractLine[];
  proposals?: Proposal[];
  baskets: BasketMap[];
  sites: SiteRef[];
}

export interface WeeklyPosition {
  asOf?: string;
  openingFrom?: string;
  hasOpening: boolean;
  cells: Cell[];
  warehouses: WhRow[];
  baskets: BasketRow[];
  waterfall: { label: string; bags: number; kind: "level" | "move" | "total" }[];
  totals: { opening: number; purchases: number; transfers: number; sales: number; expected: number; physical: number; xbs: number };
  afloat: number;
  company537: number;
}

export function weeklyPosition(input: WeeklyPositionInput): WeeklyPosition {
  const { asOf, openingFrom, openingDate, opening = [], counts, xbs, directLots = [], transferLines = [], sales537 = [], proposals = [], baskets, sites } = input;
  const by = (d?: string) => (!d ? true : (!openingDate || d > openingDate) && (!asOf || d <= asOf));
  const inSale = (d?: string) => !!d && (!openingDate || d > openingDate) && (!asOf || d <= asOf);

  // One cell per warehouse × outturn.
  const cells = new Map<string, Cell>();
  const cell = (wh: Wh, outturn: string) => {
    const k = `${wh}|${outturn}`;
    let c = cells.get(k);
    if (!c) { c = { wh, outturn, opening: 0, purchases: 0, transfers: 0, sales: 0, expected: 0, physical: 0, xbs: 0 }; cells.set(k, c); }
    return c;
  };

  for (const o of opening) cell(o.site, o.outturn).opening += b60(o.kg);
  for (const c of counts) cell(c.site, c.outturn).physical += b60(c.kg);
  for (const l of xbs) if (l.t === "W") cell(l.wh, l.o).xbs += b60(l.kg);
  for (const d of directLots) if (by(d.receivedOn)) cell(whOf(d.warehouse, sites) ?? UNALLOC, d.outturn).purchases += b60(d.kg);
  for (const t of transferLines) {
    if (!by(t.receivedOn ?? t.issuedOn)) continue;
    cell(whOf(t.fromZone, sites) ?? UNALLOC, t.outturn).transfers -= b60(t.issuedKg);
    cell(whOf(t.toZone, sites) ?? UNALLOC, t.outturn).transfers += b60(t.receivedKg);
  }

  // − 537 sales, ONLY those tied to an Ibero lot (XbsLine.so); allocate to that lot's warehouse × outturn.
  const linesByContract = new Map<string, XbsLine[]>();
  for (const l of xbs) if (l.so) { const a = linesByContract.get(l.so) ?? []; a.push(l); linesByContract.set(l.so, a); }
  let company537 = 0;
  for (const c of sales537) {
    const sell = c.sellKg;
    if (!sell || !inSale(c.bookedOn)) continue;
    company537 += b60(sell);
    const ls = c.salesContract ? linesByContract.get(c.salesContract) : undefined;
    if (ls && ls.length) {
      const tot = ls.reduce((a, l) => a + l.kg, 0) || 1;
      for (const l of ls) cell(l.wh, l.o).sales += b60(sell) * (l.kg / tot);
    }
  }

  const allCells = [...cells.values()];
  for (const c of allCells) c.expected = r1(c.opening + c.purchases + c.transfers - c.sales);
  for (const c of allCells) { c.opening = r1(c.opening); c.purchases = r1(c.purchases); c.transfers = r1(c.transfers); c.sales = r1(c.sales); c.physical = r1(c.physical); c.xbs = r1(c.xbs); }

  // Roll up to warehouse.
  const whKeys: Wh[] = [...sites.map((s) => s.code), UNALLOC];
  const warehouses: WhRow[] = whKeys
    .map((wh) => {
      const cs = allCells.filter((c) => c.wh === wh);
      const s = (f: (c: Cell) => number) => r1(cs.reduce((a, c) => a + f(c), 0));
      return {
        wh, name: wh === UNALLOC ? "Unallocated" : sites.find((x) => x.code === wh)?.short ?? wh,
        opening: s((c) => c.opening), purchases: s((c) => c.purchases), transfers: s((c) => c.transfers),
        sales: s((c) => c.sales), expected: s((c) => c.expected), physical: s((c) => c.physical), xbs: s((c) => c.xbs),
        outturns: cs.filter((c) => c.opening || c.purchases || c.transfers || c.sales || c.physical || c.xbs).length,
      };
    })
    .filter((w) => w.opening || w.purchases || w.transfers || w.sales || w.physical || w.xbs);

  const sum = (f: (r: WhRow) => number) => r1(warehouses.reduce((a, r) => a + f(r), 0));
  const totals = { opening: sum((r) => r.opening), purchases: sum((r) => r.purchases), transfers: sum((r) => r.transfers), sales: sum((r) => r.sales), expected: sum((r) => r.expected), physical: sum((r) => r.physical), xbs: sum((r) => r.xbs) };

  // Basket roll-up (Finance).
  const primaryOf = (code?: string): PrimaryBasket => baskets.find((b) => b.code === code)?.primary ?? "FAQ";
  const batchBasket = new Map<string, string | undefined>();
  const outturnBasket = new Map<string, string | undefined>();
  for (const l of xbs) { if (l.b && !batchBasket.has(l.b)) batchBasket.set(l.b, l.bc); if (!outturnBasket.has(l.o)) outturnBasket.set(l.o, l.bc); }
  const bk: Record<PrimaryBasket, { physical: number; xbs: number }> = { Plus: { physical: 0, xbs: 0 }, FAQ: { physical: 0, xbs: 0 }, Grinder: { physical: 0, xbs: 0 } };
  for (const l of xbs) if (l.t === "W") bk[primaryOf(l.bc)].xbs += b60(l.kg);
  for (const c of counts) bk[primaryOf(batchBasket.get(c.batch) ?? outturnBasket.get(c.outturn))].physical += b60(c.kg);
  const basketRows: BasketRow[] = (["Plus", "FAQ", "Grinder"] as PrimaryBasket[]).map((p) => ({ primary: p, physical: r1(bk[p].physical), xbs: r1(bk[p].xbs), variance: r1(bk[p].physical - bk[p].xbs) }));

  const afloat = r1(proposals.filter((p) => p.kind === "Coffee afloat").reduce((a, p) => a + p.bags, 0));
  const waterfall: WeeklyPosition["waterfall"] = [
    { label: openingFrom ? `Opening — ${openingFrom} physical` : "Opening (prior physical)", bags: totals.opening, kind: "level" },
    { label: "+ Direct purchases", bags: totals.purchases, kind: "move" },
    { label: "± Transfers (net)", bags: totals.transfers, kind: "move" },
    { label: "− 537 sales (from Ibero stock)", bags: -totals.sales, kind: "move" },
    { label: "= Expected position", bags: totals.expected, kind: "total" },
    { label: "Current physical", bags: totals.physical, kind: "level" },
    { label: "XBS book", bags: totals.xbs, kind: "level" },
  ];

  return { asOf, openingFrom, hasOpening: opening.length > 0, cells: allCells, warehouses, baskets: basketRows, waterfall, totals, afloat, company537: r1(company537) };
}
