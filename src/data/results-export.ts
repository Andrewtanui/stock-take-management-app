// Export stock take results: one .xlsx bundling the Finance stock-take results pack, in the layout of
// "FY26 P10 STOCK TAKE RESULTS.xlsx" — the computed results and bridge plus the supporting data sheets,
// all rebuilt from the Hub's live data. Values are computed (not Excel formulas).

import writeXlsxFile, { type Cell, type Row as XRow } from "write-excel-file/browser";
import { bricBridge, byWarehouse, type ReconInput } from "./recon";
import { currentCounts } from "./reports";
import { isKenyaOrigin, resolveOrigin, type ComtrasLine } from "./comtras-parse";
import type { AfloatShipment } from "./afloat";
import type { CountRow, ReconItem, Site, SiteCode, XbsLine } from "./types";

// ---- cell helpers ----
const S = (v: unknown, o: Partial<Cell> = {}): Cell => (v === null || v === undefined || v === "" ? null : ({ value: String(v), type: String, ...o } as Cell));
const N = (v: unknown, fmt = "#,##0.00", o: Partial<Cell> = {}): Cell =>
  typeof v === "number" && isFinite(v) ? ({ value: v, type: Number, format: fmt, ...o } as Cell) : null;
const B = (v: unknown, o: Partial<Cell> = {}): Cell => S(v, { fontWeight: "bold", ...o });
const NB = (v: unknown, fmt = "#,##0.00"): Cell => N(v, fmt, { fontWeight: "bold" });
const H = (v: unknown): Cell => ({ value: String(v ?? ""), type: String, fontWeight: "bold", backgroundColor: "#E6EFE2" } as Cell);

const up = (s: string) => (s ?? "").trim().toUpperCase();
const eq60 = (kg: number) => kg / 60;
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

export interface ResultsExportInput {
  stockTake: string;
  periodISO?: string;
  input: ReconInput; // counts, stacks, baskets — for byWarehouse / bricBridge
  lines: XbsLine[]; // the XBS snapshot (allLines)
  counts: CountRow[];
  comtras?: ComtrasLine[];
  afloat?: AfloatShipment[]; // coffee-afloat shipments (counted groups) for the Coffee afloat sheet
  reconItems: ReconItem[];
  sites: Site[];
}

type Sheet = { data: XRow[]; columns: { width: number }[]; sheet: string };
const cols = (widths: number[]): { width: number }[] => widths.map((w) => ({ width: w }));

export async function exportStockTakeResults(x: ResultsExportInput) {
  // XBS 60 kg per outturn+grade, for the CHECK / VARIANCE columns and the bridge figures.
  const xbs60 = new Map<string, number>();
  for (const l of x.lines) xbs60.set(`${up(l.o)}|${up(l.i)}`, (xbs60.get(`${up(l.o)}|${up(l.i)}`) ?? 0) + eq60(l.kg));

  const sites = byWarehouse(x.input);
  const bridge = bricBridge(x.input, x.reconItems);
  const recon = x.reconItems.filter((i) => i.kind === "Reconciling item");

  // The Finance BRIC-reconciliation pack: five sheets in the layout of "F26 P09 Stocktake results.xlsx".
  const sheets: Sheet[] = [
    bricReconciliation(x, bridge),
    stockTakeResults(x, sites, recon, xbs60),
    coffeeAfloat(x),
    bricInventory(x),
    bricLongs(x),
  ].filter(Boolean) as Sheet[];

  const file = `Stock take results - ${x.stockTake}`.replace(/[\\/:*?"<>|]/g, " ").slice(0, 120);
  await writeXlsxFile(sheets).toFile(`${file}.xlsx`);
}

// IBR + IBM are reported as one "IBERO EXPORT WAREHOUSE" line (Finance's layout); the rest stand alone.
const SITE_DISPLAY: Record<string, string> = {
  IBR: "IBERO EXPORT WAREHOUSE", IBM: "IBERO EXPORT WAREHOUSE", AGL: "AGL", KPCU: "NEW KPCU",
  MCF: "MITCHEL COTTS FREIGHT KENYA LIMITED", MAXA: "MAXA AFRICA LOGISTICS LTD", KCCE: "KENYA CO-OPERATIVE COFFEE EXPORTERS",
};
const SITE_ORDER = ["AGL", "IBERO EXPORT WAREHOUSE", "KENYA CO-OPERATIVE COFFEE EXPORTERS", "MAXA AFRICA LOGISTICS LTD", "MITCHEL COTTS FREIGHT KENYA LIMITED", "NEW KPCU"];
type MergedSite = { name: string; physical: number; xbsWhole: number; counted: boolean };
/** Collapse byWarehouse rows to Finance's six display sites (IBR+IBM merged), in Finance's order. */
function mergedSites(sites: ReturnType<typeof byWarehouse>): MergedSite[] {
  const m = new Map<string, MergedSite>();
  for (const s of sites) {
    const name = SITE_DISPLAY[s.site.code] ?? up(s.site.name);
    const r = m.get(name) ?? { name, physical: 0, xbsWhole: 0, counted: false };
    r.physical += s.physical; r.xbsWhole += s.xbsWhole; r.counted ||= s.physical > 0;
    m.set(name, r);
  }
  return [...m.values()].sort((a, b) => {
    const ia = SITE_ORDER.indexOf(a.name), ib = SITE_ORDER.indexOf(b.name);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.name.localeCompare(b.name);
  });
}

// ---------- Finance "General Stock Summary View" (per outturn+grade, three-way by site, 60 kg eq) ----------
/** The eight site columns Finance's workbook carries, in order; "Ibero Export + Mill" is a combined column. */
const SUMMARY_SITES: { key: string; group: string; codes: SiteCode[]; prefix: string }[] = [
  { key: "IBR", group: "IBERO EXPORT WAREHOUSE", codes: ["IBR"], prefix: "Ibero" },
  { key: "IBM", group: "IBERO MILL EXPORT", codes: ["IBM"], prefix: "Ibero" },
  { key: "IBRM", group: "Ibero Export + Mill", codes: ["IBR", "IBM"], prefix: "Ibero" },
  { key: "AGL", group: "AGL", codes: ["AGL"], prefix: "AGL" },
  { key: "KPCU", group: "NEW KPCU", codes: ["KPCU"], prefix: "KPCU" },
  { key: "MCF", group: "MITCHEL COTTS FREIGHT", codes: ["MCF"], prefix: "MCF" },
  { key: "MAXA", group: "MAXA AFRICA LOGISTICS", codes: ["MAXA"], prefix: "Maxa" },
  { key: "KCCE", group: "KENYA CO-OPERATIVE COFFEE EXPORTERS", codes: ["KCCE"], prefix: "KCC" },
];
const REAL_SITES: SiteCode[] = ["IBR", "IBM", "AGL", "KPCU", "MCF", "MAXA", "KCCE"];

export function generalStockSummaryView(x: ResultsExportInput): Sheet {
  // Per outturn+grade: current (non-blocked) XBS eq60 per site, blocked (BFP) eq60, and physical eq60 per site
  // (recounts applied). Single-site variance = physical − current XBS; the combined "Ibero Export + Mill" column
  // and the grand Total net BFP in (variance = physical − (XBS + BFP)). Mirrors Finance's monthly workbook.
  type Agg = { outturn: string; grade: string; xbs: Record<string, number>; bfp: number; phys: Record<string, number> };
  const rows = new Map<string, Agg>();
  const get = (o: string, g: string): Agg => {
    const k = `${up(o)}|${up(g)}`;
    let r = rows.get(k);
    if (!r) { r = { outturn: up(o), grade: up(g), xbs: {}, bfp: 0, phys: {} }; rows.set(k, r); }
    return r;
  };
  for (const l of x.lines) {
    const r = get(l.o, l.i);
    if (l.bl) r.bfp += eq60(l.kg);
    else r.xbs[l.wh] = (r.xbs[l.wh] ?? 0) + eq60(l.kg);
  }
  for (const c of currentCounts(x.counts).filter((c) => !c.other)) {
    const r = get(c.outturn, c.grade);
    r.phys[c.site] = (r.phys[c.site] ?? 0) + eq60(c.kg);
  }
  const xbsOf = (r: Agg, codes: SiteCode[]) => sum(codes, (c) => r.xbs[c] ?? 0);
  const physOf = (r: Agg, codes: SiteCode[]) => sum(codes, (c) => r.phys[c] ?? 0);

  // Header band (row 1) + sub-headers (row 2).
  const grp = (v: string): Cell => ({ value: v, type: String, fontWeight: "bold", backgroundColor: "#CFE0C8", align: "center", columnSpan: 3 } as Cell);
  const band: XRow = [H("XBS - Total Stocks"), null, null, null, null];
  for (const s of SUMMARY_SITES) { band.push(grp(s.group), null, null); }
  band.push(H("Totals"), null, null);
  const head: XRow = [H("Outturn No."), H("Grade"), H("Total XBS Stocks"), H("Blocked for Processing (BFP)"), H("Sum XBS+BFP")];
  for (const s of SUMMARY_SITES) head.push(H(`${s.prefix} XBS Stocks (Unit)`), H(`${s.prefix} Physical count (Unit)`), H(`${s.prefix} Variance (Unit)`));
  head.push(H("Total Physical Count"), H("Total Variance"), H("Comment"));

  const data: XRow[] = [band, head];
  const ordered = [...rows.values()].sort((a, b) => a.grade.localeCompare(b.grade) || a.outturn.localeCompare(b.outturn));
  const tot: Record<string, number> = {};
  const addTot = (k: string, v: number) => { tot[k] = (tot[k] ?? 0) + v; };
  // BFP (blocked / milling WIP) is booked but not shown in any single-site XBS column; Finance nets it only in
  // the combined "Ibero Export + Mill" column and in the grand Total — so variance there = physical − (XBS + BFP).
  const xbsCol = (r: Agg, s: { key: string; codes: SiteCode[] }) => xbsOf(r, s.codes) + (s.key === "IBRM" ? r.bfp : 0);
  for (const r of ordered) {
    const totalXbs = xbsOf(r, REAL_SITES);
    const sumXbs = totalXbs + r.bfp;
    const row: XRow = [S(r.outturn), S(r.grade), N(totalXbs), N(r.bfp), N(sumXbs)];
    for (const s of SUMMARY_SITES) {
      const xv = xbsCol(r, s), pv = physOf(r, s.codes);
      row.push(N(xv), N(pv), N(pv - xv));
    }
    const totalPhys = physOf(r, REAL_SITES);
    row.push(N(totalPhys), N(totalPhys - sumXbs), null);
    data.push(row);
    addTot("xbs", totalXbs); addTot("bfp", r.bfp); addTot("phys", totalPhys);
    for (const s of SUMMARY_SITES) { addTot(`${s.key}x`, xbsCol(r, s)); addTot(`${s.key}p`, physOf(r, s.codes)); }
  }
  const totSum = (tot.xbs ?? 0) + (tot.bfp ?? 0);
  const totalRow: XRow = [B("Total"), null, NB(tot.xbs ?? 0), NB(tot.bfp ?? 0), NB(totSum)];
  for (const s of SUMMARY_SITES) { const xv = tot[`${s.key}x`] ?? 0, pv = tot[`${s.key}p`] ?? 0; totalRow.push(NB(xv), NB(pv), NB(pv - xv)); }
  totalRow.push(NB(tot.phys ?? 0), NB((tot.phys ?? 0) - totSum), null);
  data.push(totalRow);

  const widths = [14, 8, 14, 16, 14, ...SUMMARY_SITES.flatMap(() => [14, 16, 14]), 16, 14, 24];
  return { data, columns: cols(widths), sheet: "General Stock Summary View" };
}

// ---------- Finance "PowerApp_Physical count" (the raw count export, their column layout) ----------
export function powerAppPhysicalCount(x: ResultsExportInput, xbs60: Map<string, number>): Sheet {
  const xbsU = new Map<string, number>();
  for (const l of x.lines) xbsU.set(`${up(l.o)}|${up(l.i)}`, (xbsU.get(`${up(l.o)}|${up(l.i)}`) ?? 0) + l.u);
  const nameOf = (c: SiteCode) => up(x.sites.find((s) => s.code === c)?.name ?? c);
  const head = [
    "Outturn", "Warehouse", "Grade", "Bags", "Pockets", "Units", "Physical Weight", "Units", "Location", "Zone",
    "Created", "Created By", "Receive Grade", "Receive Bags", "Receive Pockets", "Receive Units", "Receive Weight",
    "Receive Location", "Receive Zone", "Receive Variance Comments", "Received By", "Time Received",
    "XBS Variance Comments", "XBS_Units", "XBS_60 Kg Bags", "CountStatus", "IS PerVeriance",
  ].map(H);
  const rows: XRow[] = [head];
  for (const c of currentCounts(x.counts).filter((c) => !c.other)) {
    const when = c.countedOn ? new Date(c.countedOn).toLocaleString("en-GB") : null;
    const xk = `${up(c.outturn)}|${up(c.grade)}`;
    const recv = c.role === "receive";
    rows.push([
      S(up(c.outturn)), S(nameOf(c.site)), S(up(c.grade)),
      recv ? null : N(c.bags, "#,##0"), recv ? null : N(c.pocketKg, "#,##0.0"), recv ? null : N(c.units, "#,##0"),
      recv ? null : N(c.kg, "#,##0"), recv ? null : N(eq60(c.kg)), S(c.stack), S(c.stack),
      recv ? null : S(when), recv ? null : S(c.by),
      recv ? S(up(c.grade)) : null, recv ? N(c.bags, "#,##0") : null, recv ? N(c.pocketKg, "#,##0.0") : null,
      recv ? N(c.units, "#,##0") : null, recv ? N(c.kg, "#,##0") : null, recv ? S(c.stack) : null, recv ? S(c.stack) : null,
      null, recv ? S(c.by) : null, recv ? S(when) : null,
      null, N(xbsU.get(xk) ?? 0, "#,##0"), N(xbs60.get(xk) ?? 0), null, null,
    ]);
  }
  const widths = [14, 24, 8, 8, 8, 8, 14, 10, 12, 12, 20, 18, 12, 12, 12, 12, 12, 14, 12, 20, 18, 20, 20, 12, 14, 14, 12];
  return { data: rows, columns: cols(widths), sheet: "PowerApp_Physical count" };
}

// ---------- 2. Stock take results (Finance's per-site XBS vs Physical with notes + sub-products) ----------
function stockTakeResults(x: ResultsExportInput, _sites: ReturnType<typeof byWarehouse>, recon: ReconItem[], xbs60: Map<string, number>): Sheet {
  const rows: XRow[] = [];
  rows.push([null, B(x.periodISO ?? x.stockTake, { fontSize: 14 })]);
  rows.push([]);
  rows.push([null, H("Stock count results "), H("XBS"), H("Physical"), H("Variance"), H("Notes")]);
  const sites = mergedSites(byWarehouse(x.input));
  let tx = 0, tp = 0;
  for (const s of sites) {
    const variance = s.xbsWhole - s.physical; // Finance: XBS − Physical
    tx += s.xbsWhole;
    tp += s.physical;
    rows.push([null, S(s.name), N(s.xbsWhole), s.counted ? N(s.physical) : null, N(variance), null]);
  }
  rows.push([]);
  const reconTotal = sum(recon, (i) => i.bags);
  rows.push([null, B("Total"), NB(tx), NB(tp), NB(tx - tp)]);
  rows.push([null, B("Variance"), null, null, NB(tx - tp - reconTotal)]); // net unexplained
  rows.push([null, B("Total reconciling items"), null, null, NB(-reconTotal)]);
  for (const i of recon) rows.push([null, S(i.label), null, null, N(i.bags)]);
  rows.push([]);

  // Subproducts pivot (other stock, by category, summing units).
  const other = x.counts.filter((c) => c.other);
  if (other.length) {
    rows.push([null, null, null, H("Sum of Units")]);
    const byCat = new Map<string, number>();
    for (const c of other) byCat.set(up(c.category ?? "OTHER"), (byCat.get(up(c.category ?? "OTHER")) ?? 0) + c.units);
    let st = 0;
    for (const [k, u] of byCat) { rows.push([null, S(k), null, N(u, "#,##0")]); st += u; }
    rows.push([null, B("Total subproducts"), null, NB(st, "#,##0")]);
    rows.push([]);
  }

  // Counted, not in XBS: lots physically counted whose outturn+grade has NO XBS line (CHECK = 0).
  // A lot that IS in XBS (any CHECK > 0) is a normal count/variance, not "not in XBS", so it's excluded.
  type NxLot = { site: string; outturn: string; grade: string; bags: number; pocketKg: number; units: number; kg: number };
  const nx = new Map<string, NxLot>();
  for (const c of x.counts.filter((c) => !c.other)) {
    const wh = x.sites.find((s) => s.code === c.site)?.name ?? c.site;
    const k = `${up(wh)}|${up(c.outturn)}|${up(c.grade)}`;
    const r = nx.get(k) ?? { site: wh, outturn: c.outturn, grade: c.grade, bags: 0, pocketKg: 0, units: 0, kg: 0 };
    r.bags += c.bags; r.pocketKg += c.pocketKg; r.units += c.units; r.kg += c.kg;
    nx.set(k, r);
  }
  const notInXbs = [...nx.values()].filter((r) => (xbs60.get(`${up(r.outturn)}|${up(r.grade)}`) ?? 0) < 0.01);
  if (notInXbs.length) {
    rows.push([B("Counted not in Xbs")]);
    rows.push(["Outturn", "Warehouse", "Grade", "Bags", "Pockets", "Units", "Physical Weight", "60KG BAG", "PHY", "CHECK", "VARIANCE"].map(H));
    for (const r of notInXbs.sort((a, b) => a.outturn.localeCompare(b.outturn))) {
      rows.push([S(up(r.outturn)), S(up(r.site)), S(up(r.grade)), N(r.bags, "#,##0"), N(r.pocketKg, "#,##0.0"), N(r.units, "#,##0"), N(r.kg, "#,##0"), N(eq60(r.kg)), S(`${up(r.outturn)}${up(r.grade)}`), N(0), N(eq60(r.kg))]);
    }
    rows.push([]);
  }

  // Physical by warehouse (Current + BFP split), Finance's closing pivot.
  rows.push([H("Row Labels"), H("Sum of 60kg")]);
  const byWh = new Map<string, number>();
  for (const c of x.counts.filter((c) => !c.other)) {
    const wh = x.sites.find((s) => s.code === c.site)?.name ?? c.site;
    byWh.set(up(wh), (byWh.get(up(wh)) ?? 0) + eq60(c.kg));
  }
  let gt = 0;
  for (const [k, v] of byWh) { rows.push([S(k), N(v)]); gt += v; }
  rows.push([B("Grand Total"), NB(gt)]);

  return { data: rows, columns: cols([30, 16, 14, 14, 40, 14, 14, 14, 16, 14, 14]), sheet: "Stock take results" };
}

// ---------- 1. BRIC Reconciliation (Finance's "<Month> Inventory Position") ----------
function bricReconciliation(x: ResultsExportInput, bridge: ReturnType<typeof bricBridge>): Sheet {
  const rows: XRow[] = [];
  rows.push([null, B(x.periodISO ? `${x.periodISO} Inventory Position` : `${x.stockTake} Inventory Position`, { fontSize: 14, backgroundColor: "#F4B183" }), null, null]);
  rows.push([]);
  if (!bridge) {
    rows.push([null, S("No Comtras (P526) loaded for this stock take, so the BRIC bridge can't be built.")]);
    return { data: rows, columns: cols([2, 42, 16, 16]), sheet: "BRIC Reconciliation" };
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  // Column A is a spacer so the table sits in B:E like Finance's sheet.
  rows.push([null, B("Total BRIC (Comtras)"), NB(r2(bridge.bric)), NB(r2(bridge.bric))]);
  rows.push([]);
  rows.push([null, H("Ibero Count results"), H("Physical"), H("XBS")]);
  for (const s of mergedSites(bridge.sites)) rows.push([null, S(s.name), s.counted ? N(r2(s.physical)) : null, N(r2(s.xbsWhole))]);
  rows.push([null, null, NB(r2(bridge.counted.physical)), NB(r2(bridge.counted.xbs))]);
  rows.push([]);
  rows.push([null, B("Stuffed coffee - afloat"), NB(r2(bridge.afloat)), NB(r2(bridge.afloat))]);
  rows.push([]);
  rows.push([null, B("Total Ibero"), NB(r2(bridge.totalIbero.physical)), NB(r2(bridge.totalIbero.xbs))]);
  rows.push([]);
  rows.push([null, B("Difference (BRIC expected vs Ibero count)"), NB(r2(bridge.difference.physical)), NB(r2(bridge.difference.xbs))]);
  rows.push([]);
  rows.push([null, B("Bric vs Ibero stock position", { backgroundColor: "#F4B183" }), NB(r2(bridge.position.physical)), NB(r2(bridge.position.xbs))]);
  rows.push([]);
  rows.push([null, B("Total reconciling items", { backgroundColor: "#F4B183" }), NB(r2(-bridge.itemsTotal.physical)), NB(r2(-bridge.itemsTotal.xbs))]);
  for (const i of bridge.recon) rows.push([null, S(i.label), N(r2(i.bags)), i.inXbs ? N(r2(i.bags)) : null]);
  return { data: rows, columns: cols([2, 42, 16, 16]), sheet: "BRIC Reconciliation" };
}

// ---------- 3. Coffee afloat (the stuffed shipments making up the afloat figure) ----------
function coffeeAfloat(x: ResultsExportInput): Sheet {
  const rows: XRow[] = [];
  rows.push(["Contract date", "Shipment Start date", "Shipment End Date", "Sale Contract refn", "Bags"].map(H));
  const D = (iso?: string): Cell => (iso ? ({ value: new Date(`${iso}T00:00:00Z`), type: Date, format: "d-mmm-yy" } as Cell) : null);
  let total = 0;
  for (const s of x.afloat ?? []) {
    const l = s.line;
    rows.push([D(l.contractDate), D(l.stuffedOn), D(l.sailedOn ?? l.etaPod), S(l.salesContract), N(Math.round(s.afloat), "#,##0")]);
    total += s.afloat;
  }
  rows.push([]);
  rows.push([null, null, null, null, NB(Math.round(total), "#,##0")]);
  return { data: rows, columns: cols([16, 18, 18, 18, 12]), sheet: "Coffee afloat" };
}

// ---------- 4. BRIC Inventory (Comtras lines by line type × variety, 60 kg bags) ----------
function bricInventory(x: ResultsExportInput): Sheet {
  const rows: XRow[] = [];
  rows.push([]);
  rows.push([]);
  rows.push([H("Row Labels"), H("Sum of 60 Kgs Bag")]);
  const lines = x.comtras ?? [];
  const order: ComtrasLine["lineType"][] = ["Inventory", "Longs", "Short"];
  let grand = 0;
  for (const lt of order) {
    const ofType = lines.filter((l) => l.lineType === lt);
    if (!ofType.length) continue;
    const typeTotal = sum(ofType, (l) => l.bags60);
    grand += typeTotal;
    rows.push([B(lt), NB(typeTotal)]);
    const byVariety = new Map<string, number>();
    for (const l of ofType) { const v = resolveOrigin(l.origin) || "(no variety)"; byVariety.set(v, (byVariety.get(v) ?? 0) + l.bags60); }
    for (const [o, v] of [...byVariety].sort()) rows.push([S(`  ${o}`), N(v)]);
  }
  rows.push([B("Grand Total"), NB(grand)]);
  return { data: rows, columns: cols([26, 18]), sheet: "BRIC Inventory" };
}

// ---------- 5. BRIC Longs (Kenyan longs detail — Finance's drill-down) ----------
function bricLongs(x: ResultsExportInput): Sheet {
  const rows: XRow[] = [];
  rows.push([B("Details for Sum of 60 Kgs Bag - Variety: Arabica Kenya, LineText: Longs")]);
  rows.push([]);
  rows.push(["Company", "Acc.", "Acc.No.", "Matchcode", "Ctr.No.", "LineTyp", "Ctr.Ref.", "Ctr.Dat.", "Origin", "Variety", "QualCode", "Crop", "LineText", "Bags", "kgs", "60 Kgs Bag"].map(H));
  const longs = (x.comtras ?? []).filter((l) => l.lineType === "Longs" && isKenyaOrigin(l.origin));
  let nBags = 0, nKg = 0, n60 = 0;
  for (const l of longs) {
    const bags = Math.round(l.bags60);
    nBags += bags; nKg += l.kg; n60 += l.bags60;
    rows.push([S("CC"), S(l.account), null, S(l.counterparty), S(l.contract), null, null, null, S(l.origin), S(resolveOrigin(l.origin)), S(l.quality), null, S(l.lineType), N(bags, "#,##0"), N(l.kg, "#,##0"), N(l.bags60)]);
  }
  rows.push([null, null, null, null, null, null, null, null, null, null, null, null, null, NB(nBags, "#,##0"), NB(nKg, "#,##0"), NB(n60)]);
  return { data: rows, columns: cols([10, 8, 12, 14, 12, 10, 10, 10, 10, 16, 12, 10, 12, 10, 12, 14]), sheet: "BRIC Longs" };
}
