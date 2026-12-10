// Export stock take results: one .xlsx bundling the Finance stock-take results pack, in the layout of
// "FY26 P10 STOCK TAKE RESULTS.xlsx" — the computed results and bridge plus the supporting data sheets,
// all rebuilt from the Hub's live data. Values are computed (not Excel formulas).

import writeXlsxFile, { type Cell, type Row as XRow } from "write-excel-file/browser";
import { bricBridge, byWarehouse, type ReconInput } from "./recon";
import { currentCounts } from "./reports";
import type { ComtrasLine } from "./comtras-parse";
import type { CountRow, ReconItem, Site, SiteCode, XbsLine } from "./types";
import { SLOGAN } from "../shared/brand";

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

  const sheets: Sheet[] = [
    generalStockSummaryView(x),
    powerAppPhysicalCount(x, xbs60),
    stockTakeResults(x, sites, recon, xbs60),
    bricReconciliation(x, bridge),
    bricPivot(x),
    physicalCount(x, xbs60),
    xbsSheet(x, false),
    xbsSheet(x, true),
    currentSheet(x),
    p526Sheet(x),
  ].filter(Boolean) as Sheet[];

  const file = `Stock take results - ${x.stockTake}`.replace(/[\\/:*?"<>|]/g, " ").slice(0, 120);
  await writeXlsxFile(sheets).toFile(`${file}.xlsx`);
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

function generalStockSummaryView(x: ResultsExportInput): Sheet {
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
function powerAppPhysicalCount(x: ResultsExportInput, xbs60: Map<string, number>): Sheet {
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

// ---------- 1. Stock take results ----------
function stockTakeResults(x: ResultsExportInput, sites: ReturnType<typeof byWarehouse>, recon: ReconItem[], xbs60: Map<string, number>): Sheet {
  const rows: XRow[] = [];
  rows.push([B("Stock take results", { fontSize: 14 })]);
  rows.push([S(`${x.stockTake} · generated ${new Date().toLocaleString("en-GB")}`)]);
  rows.push([B(SLOGAN, { textColor: "#006330" })]);
  if (x.periodISO) rows.push([S(x.periodISO)]);
  rows.push([]);
  rows.push([H("Stock count results"), H("XBS"), H("Physical"), H("Variance"), H("Notes")]);
  let tx = 0, tp = 0;
  for (const s of sites) {
    const counted = s.physical > 0;
    const variance = s.xbsWhole - s.physical;
    tx += s.xbsWhole;
    tp += s.physical;
    rows.push([S(up(s.site.name)), N(s.xbsWhole), counted ? N(s.physical) : null, N(variance), null]);
  }
  rows.push([]);
  rows.push([B("Total"), NB(tx), NB(tp), NB(tx - tp)]);
  rows.push([B("Variance"), null, null, NB(tx ? ((tx - tp) / tx) * 100 : 0, "#,##0.00")]);
  const reconTotal = sum(recon, (i) => i.bags);
  rows.push([B("Total reconciling items"), null, null, NB(-reconTotal)]);
  for (const i of recon) rows.push([S(i.label), null, null, N(i.bags)]);
  rows.push([]);

  // Subproducts pivot (other stock, by category, summing units).
  const other = x.counts.filter((c) => c.other);
  if (other.length) {
    rows.push([null, H("Sum of Units")]);
    const byCat = new Map<string, number>();
    for (const c of other) byCat.set(up(c.category ?? "OTHER"), (byCat.get(up(c.category ?? "OTHER")) ?? 0) + c.units);
    let st = 0;
    for (const [k, u] of byCat) { rows.push([S(k), N(u, "#,##0")]); st += u; }
    rows.push([B("Total subproducts"), NB(st, "#,##0")]);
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

// ---------- 2. BRIC Reconciliation ----------
function bricReconciliation(x: ResultsExportInput, bridge: ReturnType<typeof bricBridge>): Sheet {
  const rows: XRow[] = [];
  rows.push([B("BRIC Reconciliation", { fontSize: 14 })]);
  rows.push([S(x.periodISO ? `${x.periodISO} Inventory Position` : x.stockTake)]);
  rows.push([]);
  if (!bridge) {
    rows.push([S("No Comtras (P526) loaded for this stock take, so the BRIC bridge can't be built.")]);
    return { data: rows, columns: cols([40, 16, 16]), sheet: "BRIC Reconciliation." };
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  rows.push([B("Total BRIC (Comtras)"), NB(r2(bridge.bric)), NB(r2(bridge.bric))]);
  rows.push([]);
  rows.push([H("Ibero Count results"), H("Physical"), H("XBS")]);
  for (const s of bridge.sites) rows.push([S(up(s.site.name)), s.physical > 0 ? N(r2(s.physical)) : null, N(r2(s.xbsWhole))]);
  rows.push([null, NB(r2(bridge.counted.physical)), NB(r2(bridge.counted.xbs))]);
  rows.push([]);
  for (const a of bridge.afloatItems) rows.push([S(a.label), N(r2(a.bags)), N(r2(a.bags))]);
  rows.push([B("Stuffed coffee - afloat"), NB(r2(bridge.afloat)), NB(r2(bridge.afloat))]);
  rows.push([]);
  rows.push([B("Total Ibero"), NB(r2(bridge.totalIbero.physical)), NB(r2(bridge.totalIbero.xbs))]);
  rows.push([]);
  rows.push([B("Difference (BRIC expected vs Ibero)"), NB(r2(bridge.difference.physical)), NB(r2(bridge.difference.xbs))]);
  rows.push([]);
  for (const i of bridge.recon) rows.push([S(i.label), N(r2(i.bags)), i.inXbs ? N(r2(i.bags)) : null]);
  rows.push([B("Total reconciling items"), NB(r2(-bridge.itemsTotal.physical)), NB(r2(-bridge.itemsTotal.xbs))]);
  rows.push([]);
  rows.push([B("Bric vs Ibero stock position"), NB(r2(bridge.position.physical)), NB(r2(bridge.position.xbs))]);
  return { data: rows, columns: cols([40, 16, 16]), sheet: "BRIC Reconciliation." };
}

// ---------- 3. BRIC (origin pivot) ----------
function bricPivot(x: ResultsExportInput): Sheet {
  const rows: XRow[] = [];
  rows.push([B("BRIC", { fontSize: 14 })]);
  rows.push([]);
  rows.push([H("Row Labels"), H("Sum of 60 Kgs")]);
  const lines = x.comtras ?? [];
  const order: ComtrasLine["lineType"][] = ["Inventory", "Longs", "Short"];
  let grand = 0;
  for (const lt of order) {
    const ofType = lines.filter((l) => l.lineType === lt);
    if (!ofType.length) continue;
    const typeTotal = sum(ofType, (l) => l.bags60);
    grand += typeTotal;
    rows.push([B(lt), NB(typeTotal)]);
    const byOrigin = new Map<string, number>();
    for (const l of ofType) byOrigin.set(l.origin || "(no origin)", (byOrigin.get(l.origin || "(no origin)") ?? 0) + l.bags60);
    for (const [o, v] of [...byOrigin].sort()) rows.push([S(`  ${o}`), N(v)]);
  }
  rows.push([B("Grand Total"), NB(grand)]);
  return { data: rows, columns: cols([30, 18]), sheet: "BRIC" };
}

// ---------- 4. Physical Count ----------
function physicalCount(x: ResultsExportInput, xbs60: Map<string, number>): Sheet {
  const rows: XRow[] = [];
  rows.push(["Outturn", "Warehouse", "Grade", "Bags", "Pockets", "Units", "Physical Weight", "60KG BAG", "PHY", "CHECK", "VARIANCE"].map(H));
  // One row per counted lot (warehouse + outturn + grade).
  const byLot = new Map<string, { site: string; outturn: string; grade: string; bags: number; pocketKg: number; units: number; kg: number }>();
  for (const c of x.counts.filter((c) => !c.other)) {
    const wh = x.sites.find((s) => s.code === c.site)?.name ?? c.site;
    const k = `${up(wh)}|${up(c.outturn)}|${up(c.grade)}`;
    const r = byLot.get(k) ?? { site: wh, outturn: c.outturn, grade: c.grade, bags: 0, pocketKg: 0, units: 0, kg: 0 };
    r.bags += c.bags; r.pocketKg += c.pocketKg; r.units += c.units; r.kg += c.kg;
    byLot.set(k, r);
  }
  for (const r of [...byLot.values()].sort((a, b) => a.site.localeCompare(b.site) || a.outturn.localeCompare(b.outturn))) {
    const phy = eq60(r.kg);
    const check = xbs60.get(`${up(r.outturn)}|${up(r.grade)}`) ?? 0;
    rows.push([S(up(r.outturn)), S(up(r.site)), S(up(r.grade)), N(r.bags, "#,##0"), N(r.pocketKg, "#,##0.0"), N(r.units, "#,##0"), N(r.kg, "#,##0"), N(phy), S(`${up(r.outturn)}${up(r.grade)}`), N(check), N(phy - check)]);
  }
  return { data: rows, columns: cols([14, 26, 12, 10, 10, 10, 14, 12, 16, 12, 12]), sheet: "Physical Count" };
}

// ---------- 5/6. XBS and BFP ----------
function xbsSheet(x: ResultsExportInput, blocked: boolean): Sheet {
  const rows: XRow[] = [];
  rows.push(["Item Code", "Secondary Basket", "Warehouse", "Batch No.", "Outturn No", "XBS", "Bags", "Pockets", "Units", "Packing Type", "Qty.", "60kg bag", "CHECK", "VARIANCE"].map(H));
  const lines = x.lines.filter((l) => !!l.bl === blocked);
  for (const l of lines) {
    const wh = x.sites.find((s) => s.code === l.wh)?.name ?? l.wh;
    rows.push([
      S(l.i), S(l.bc ? `${l.bc}${l.bn ? ` (${l.bn})` : ""}` : ""), S(up(wh)), S(l.b), S(up(l.o)), S(`${up(l.o)}${up(l.i)}`),
      N(l.bg, "#,##0"), N(l.pk, "#,##0.0"), N(l.u, "#,##0"), S(l.pk ? "60 KG JUTE BAG" : "60 KG JUTE BAG"), N(l.kg, "#,##0"), N(eq60(l.kg)), null, null,
    ]);
  }
  return { data: rows, columns: cols([12, 20, 24, 24, 14, 16, 10, 10, 10, 16, 12, 12, 12, 12]), sheet: blocked ? "BFP" : "XBS" };
}

// ---------- 7. current (raw Current Stock, rebuilt from snapshot) ----------
function currentSheet(x: ResultsExportInput): Sheet {
  const rows: XRow[] = [];
  rows.push([B("Report Name:"), S("Current Stock")]);
  rows.push([B("Report Generated On:"), S(new Date().toLocaleString("en-GB"))]);
  rows.push([B("Printed Using:"), S("IBKY Stock Take (rebuilt from the Dataverse snapshot)")]);
  rows.push([]);
  rows.push(["Warehouse", "Batch No.", "Outturn No", "Item Code", "Secondary Basket", "Bags", "Pockets (kg)", "Units", "Kg", "60 kg", "Blocked"].map(H));
  for (const l of x.lines) {
    const wh = x.sites.find((s) => s.code === l.wh)?.name ?? l.wh;
    rows.push([S(up(wh)), S(l.b), S(up(l.o)), S(l.i), S(l.bc ?? ""), N(l.bg, "#,##0"), N(l.pk, "#,##0.0"), N(l.u, "#,##0"), N(l.kg, "#,##0"), N(eq60(l.kg)), S(l.bl ? "Yes" : "")]);
  }
  return { data: rows, columns: cols([24, 24, 14, 12, 18, 10, 12, 10, 12, 12, 10]), sheet: "current" };
}

// ---------- 8. P526CCKE (raw Comtras, rebuilt from snapshot) ----------
function p526Sheet(x: ResultsExportInput): Sheet {
  const rows: XRow[] = [];
  rows.push([B("P526 — Comtras position (rebuilt from the Dataverse snapshot)")]);
  rows.push([]);
  rows.push(["Ctr.No.", "LineText", "Origin", "QualCode", "Counterparty", "kgs", "60 kg"].map(H));
  for (const l of x.comtras ?? []) rows.push([S(l.contract), S(l.lineType), S(l.origin), S(l.quality), S(l.counterparty), N(l.kg, "#,##0"), N(l.bags60)]);
  return { data: rows, columns: cols([18, 14, 18, 14, 28, 14, 12]), sheet: "P526CCKE" };
}
