// The Reports page: each report is built from the live data the Hub already
// holds (XBS snapshot, count lines, stacks, imports, exceptions, problem
// reports, variances, sign-off) and shown as one or more tables. The same
// tables are written to Excel, so screen and file always agree.
//
// Quantities that Finance compares are in 60 kg equivalents (kg ÷ 60), and
// Ibero's system stock is XBS Warehouse + Blocked for Processing, as on the
// September month-end workbook.

import { readSignoffComment } from "./signoff-record";
import { IMPORTS, SITES, allLines, basketMap, site } from "./repository";
import type { Gate } from "./repository";
import type { Signature } from "./source";
import type { CountRow, Exception, Issue, SiteCode, StackInfo, Variance, XbsLine } from "./types";

export type ColKind = "text" | "int" | "num1" | "pct";
export interface Col {
  key: string;
  label: string;
  kind?: ColKind;
}
export type Row = Record<string, string | number | undefined>;
export interface ReportTable {
  title?: string;
  columns: Col[];
  rows: Row[];
  total?: Row;
}
export interface ReportOut {
  note?: string;
  tables: ReportTable[];
}

export interface ReportInput {
  counts: CountRow[];
  stacks: StackInfo[];
  exceptions: Exception[];
  issues: Issue[];
  variances: Variance[];
  signatures: Partial<Record<Gate, Signature>>;
  /** The active stock take's gates, in signing order, with who signs each. */
  chain: { gate: Gate; tier: string; signs: string; signer: string }[];
  stockTake: string;
}

const eq = (kg: number) => kg / 60;
const short = (c: SiteCode) => site(c)?.short ?? c;
const add = (a: Row, k: string, v: number) => (a[k] = ((a[k] as number) ?? 0) + v);
const totalOf = (rows: Row[], label: string, keys: string[]): Row => {
  const t: Row = { [Object.keys(rows[0] ?? { x: 0 })[0]]: label };
  for (const k of keys) t[k] = rows.reduce((s, r) => s + (typeof r[k] === "number" ? (r[k] as number) : 0), 0);
  return t;
};
// A lot is one batch on one Ibero stack, but the whole site at a third party (no stack locations in XBS),
// as in variance-rules.ts - so a recount there replaces the lot's lines on every stack at the site.
const lotKey = (c: { site: string; stack: string; batch: string }, thirdParty?: Set<string>) =>
  `${c.site}|${(thirdParty ? thirdParty.has(c.site) : SITES.find((s) => s.code === c.site)?.thirdParty) ? "" : c.stack}|${c.batch}`;

/**
 * Counts as they stand: a recount replaces earlier lines of the same lot. `thirdParty` says which
 * sites are third parties when the caller has them (during a Hub load the site list isn't set yet).
 */
export function currentCounts(counts: CountRow[], thirdParty?: Set<string>): CountRow[] {
  const byLot = new Map<string, CountRow[]>();
  for (const c of counts) byLot.set(lotKey(c, thirdParty), [...(byLot.get(lotKey(c, thirdParty)) ?? []), c]);
  const out: CountRow[] = [];
  for (const rows of byLot.values()) {
    const recounts = rows.filter((r) => r.recount).sort((a, b) => (b.countedOn ?? "").localeCompare(a.countedOn ?? ""));
    out.push(...(recounts.length ? [recounts[0]] : rows));
  }
  return out;
}

/** Sites with at least one count line; the others are reported as not counted, not as 100% short. */
const countedSites = (counts: CountRow[]) => new Set(counts.map((c) => c.site));

/**
 * The XBS lines a count can already be compared with: lines on submitted
 * Ibero stacks (and the line of an outturn on the stack it was counted on),
 * and every line at a third-party site whose count has started (lots there
 * are site-wide).
 * Comparing a half-finished count with the whole warehouse would make it
 * look short when it is only unfinished.
 */
export function comparable(input: { stacks: StackInfo[] }, counts: CountRow[]) {
  const done = new Set(input.stacks.filter((s) => s.status !== "In progress").map((s) => `${s.site}|${s.name}`));
  const counted = countedSites(counts);
  const thirdParty = new Set(SITES.filter((s) => s.thirdParty).map((s) => s.code));
  // A third-party site reported empty is counted: everything XBS has there is compared with 0.
  for (const s of input.stacks) if (s.empty && s.status !== "In progress") counted.add(s.site);
  // An outturn counted on a stack compares with its XBS line on that stack only;
  // its lines on stacks not counted yet wait for those stacks.
  const countedHere = new Set(counts.map((c) => `${c.site}|${c.stack}|${c.outturn}`));
  return (l: XbsLine) =>
    thirdParty.has(l.wh) ? counted.has(l.wh) : done.has(`${l.wh}|${l.z}`) || countedHere.has(`${l.wh}|${l.z}|${l.o}`);
}

/* ---------- physical ---------- */

function physicalBy(input: ReportInput, by: "site" | "grade"): ReportOut {
  const counts = currentCounts(input.counts);
  const groups = new Map<string, Row>();
  const lots = new Map<string, Set<string>>();
  const people = new Map<string, Set<string>>();
  for (const c of counts) {
    const k = by === "site" ? short(c.site) : c.other ? `Other: ${c.category ?? "other stock"}` : c.grade || "—";
    const r = groups.get(k) ?? { group: k };
    if (!c.other) lots.set(k, (lots.get(k) ?? new Set()).add(lotKey(c)));
    people.set(k, (people.get(k) ?? new Set()).add(c.by));
    add(r, "bags", c.other ? 0 : c.bags);
    add(r, "pockets", !c.other && c.pocketKg > 0 ? 1 : 0);
    add(r, "units", c.other ? 0 : c.units);
    add(r, "kg", c.other ? 0 : c.kg);
    add(r, "other", c.other ? c.kg : 0);
    groups.set(k, r);
  }
  const rows = [...groups.values()].map((r) => ({
    ...r,
    lots: lots.get(r.group as string)?.size ?? 0,
    eq60: eq((r.kg as number) ?? 0),
    counters: people.get(r.group as string)?.size ?? 0,
  }));
  rows.sort((a, b) => (b.eq60 as number) - (a.eq60 as number));
  const cols: Col[] = [
    { key: "group", label: by === "site" ? "Warehouse" : "Grade" },
    { key: "lots", label: "Lots", kind: "int" },
    { key: "bags", label: "Full bags", kind: "int" },
    { key: "pockets", label: "Pockets", kind: "int" },
    { key: "units", label: "Units", kind: "int" },
    { key: "kg", label: "Kg", kind: "num1" },
    { key: "eq60", label: "60 kg equivalents", kind: "num1" },
    ...(by === "site" ? [{ key: "other", label: "Other stock kg", kind: "num1" as ColKind }, { key: "counters", label: "Counters", kind: "int" as ColKind }] : []),
  ];
  return {
    note: counts.length
      ? `${counts.length} count lines on ${input.stockTake}. Units = full bags + 1 per pocket. Recounts replace the first count of a lot.`
      : "No count lines yet on this stock take.",
    tables: [{ columns: cols, rows, total: rows.length ? totalOf(rows, "Total", ["lots", "bags", "pockets", "units", "kg", "eq60", "other"]) : undefined }],
  };
}

/* ---------- system (XBS) ---------- */

/** Every counted lot, one row each (recounts applied) — the physical count to download and keep. */
function physicalDetail(input: ReportInput): ReportOut {
  const counts = currentCounts(input.counts);
  const rows: Row[] = counts
    .map((c) => ({
      wh: short(c.site),
      location: c.stack,
      outturn: c.other ? (c.category ?? "Other stock") : c.outturn,
      grade: c.grade,
      bags: c.other ? undefined : c.bags,
      pocketKg: c.pocketKg || undefined,
      units: c.other ? undefined : c.units,
      kg: c.kg,
      eq60: eq(c.kg),
      kind: c.other ? "Other stock" : c.found ? "Found (not in XBS here)" : "Counted",
      by: c.by,
      on: c.countedOn ? new Date(c.countedOn).toLocaleString("en-GB") : "",
    }))
    .sort(
      (a, b) =>
        String(a.wh).localeCompare(String(b.wh)) || String(a.location).localeCompare(String(b.location)) || String(a.outturn).localeCompare(String(b.outturn)),
    );
  const cols: Col[] = [
    { key: "wh", label: "Warehouse" },
    { key: "location", label: "Location" },
    { key: "outturn", label: "Outturn" },
    { key: "grade", label: "Grade" },
    { key: "bags", label: "Full bags", kind: "int" },
    { key: "pocketKg", label: "Pocket kg", kind: "num1" },
    { key: "units", label: "Units", kind: "int" },
    { key: "kg", label: "Kg", kind: "num1" },
    { key: "eq60", label: "60 kg eq", kind: "num1" },
    { key: "kind", label: "Kind" },
    { key: "by", label: "Counted by" },
    { key: "on", label: "Counted on" },
  ];
  return {
    note: counts.length
      ? `${counts.length} count lines on ${input.stockTake}, one row per lot (recounts replace the first count). Units = full bags + 1 per pocket.`
      : "No count lines yet on this stock take.",
    tables: [{ title: "Physical count", columns: cols, rows, total: rows.length ? totalOf(rows, "Total", ["bags", "units", "kg", "eq60"]) : undefined }],
  };
}

function systemByWarehouse(): ReportOut {
  const rows = SITES.map((s) => {
    const ls = allLines().filter((l) => l.wh === s.code);
    const w = ls.filter((l) => l.t === "W");
    const b = ls.filter((l) => l.t === "B");
    const kg = ls.reduce((a, l) => a + l.kg, 0);
    return {
      group: s.short,
      lots: new Set(ls.map((l) => l.b)).size,
      bags: ls.reduce((a, l) => a + l.bg, 0),
      units: ls.reduce((a, l) => a + l.u, 0),
      kg,
      eqW: eq(w.reduce((a, l) => a + l.kg, 0)),
      eqB: eq(b.reduce((a, l) => a + l.kg, 0)),
      eq60: eq(kg),
    };
  }).filter((r) => r.lots > 0);
  return {
    note: "XBS stock the stock take was set up from. Ibero includes Blocked for Processing.",
    tables: [{
      columns: [
        { key: "group", label: "Warehouse" },
        { key: "lots", label: "Lots", kind: "int" },
        { key: "bags", label: "Full bags", kind: "int" },
        { key: "units", label: "Units", kind: "int" },
        { key: "kg", label: "Kg", kind: "num1" },
        { key: "eqW", label: "Warehouse eq60", kind: "num1" },
        { key: "eqB", label: "Blocked for Processing eq60", kind: "num1" },
        { key: "eq60", label: "Total eq60", kind: "num1" },
      ],
      rows,
      total: totalOf(rows, "Total", ["lots", "bags", "units", "kg", "eqW", "eqB", "eq60"]),
    }],
  };
}

/* ---------- variance ---------- */

function varianceBy(input: ReportInput, by: "site" | "grade"): ReportOut {
  const counts = currentCounts(input.counts).filter((c) => !c.other);
  const inScope = comparable(input, counts);
  const key = (wh: SiteCode, grade: string) => (by === "site" ? short(wh) : grade || "—");
  const groups = new Map<string, Row>();
  const get = (k: string) => groups.get(k) ?? { group: k, whole: 0, xbs: 0, phys: 0 };
  for (const l of allLines()) {
    const k = key(l.wh, l.i);
    const r = get(k);
    add(r, "whole", eq(l.kg));
    if (inScope(l)) add(r, "xbs", eq(l.kg));
    groups.set(k, r);
  }
  for (const c of counts) {
    const k = key(c.site, c.grade);
    const r = get(k);
    add(r, "phys", eq(c.kg));
    groups.set(k, r);
  }
  const rows = [...groups.values()]
    .filter((r) => by === "site" || (r.xbs as number) > 0 || (r.phys as number) > 0)
    .map((r) => {
      const compared = (r.xbs as number) > 0 || (r.phys as number) > 0;
      const cover = (r.whole as number) ? (r.xbs as number) / (r.whole as number) : undefined;
      const status = !compared ? "Not counted" : cover !== undefined && cover < 0.995 ? "Partly counted" : "Counted";
      const diff = compared ? (r.phys as number) - (r.xbs as number) : undefined;
      return {
        ...r,
        status,
        cover,
        xbs: compared ? r.xbs : undefined,
        phys: compared ? r.phys : undefined,
        diff,
        pct: diff === undefined || !r.xbs ? undefined : diff / (r.xbs as number),
      };
    });
  rows.sort((a, b) => Math.abs((b.diff as number) ?? 0) - Math.abs((a.diff as number) ?? 0));
  const countedRows = rows.filter((r) => r.diff !== undefined);
  const total = countedRows.length ? totalOf(countedRows, "Total (compared)", ["whole", "xbs", "phys", "diff"]) : undefined;
  if (total) {
    total.pct = (total.xbs as number) ? (total.diff as number) / (total.xbs as number) : undefined;
    total.cover = (total.whole as number) ? (total.xbs as number) / (total.whole as number) : undefined;
  }
  return {
    note:
      "Physical vs XBS (Warehouse + Blocked for Processing) in 60 kg equivalents, as Finance reconciles at month-end. " +
      "Only stock already counted is compared: submitted Ibero stacks, and third-party sites whose count has started. " +
      "Coverage = share of the XBS stock compared so far.",
    tables: [{
      columns: [
        { key: "group", label: by === "site" ? "Warehouse" : "Grade" },
        ...(by === "site" ? [{ key: "status", label: "Status" }] : []),
        { key: "whole", label: "XBS whole eq60", kind: "num1" as ColKind },
        { key: "xbs", label: "XBS compared eq60", kind: "num1" as ColKind },
        { key: "phys", label: "Physical eq60", kind: "num1" as ColKind },
        { key: "diff", label: "Difference eq60", kind: "num1" as ColKind },
        { key: "pct", label: "Difference %", kind: "pct" as ColKind },
        { key: "cover", label: "Coverage %", kind: "pct" as ColKind },
      ],
      rows,
      total,
    }],
  };
}

/** Per outturn per warehouse, like the "General Stock Summary View" Finance uses. */
function varianceByOutturn(input: ReportInput): ReportOut {
  const counts = currentCounts(input.counts).filter((c) => !c.other);
  const inScope = comparable(input, counts);
  const up = (s: string) => s.toUpperCase().trim();
  // Group by warehouse + outturn + GRADE. One outturn can hold several grades, each its own batch at its
  // own zone (05CL0015 = AA 65, AB 51, C 7, TT 5, HE 1). Grouping by grade keeps every row internally
  // consistent — the grade label matches its own numbers — instead of printing one grade's label over the
  // sum of several.
  const key = (wh: SiteCode, o: string, g: string) => `${wh}|${up(o)}|${up(g)}`;
  // Grade+outturn combinations that were counted (at any bay). For these, sum the WHOLE XBS of that grade
  // (all its zones), not just submitted-stack lines — otherwise a lot counted at a different zone than XBS
  // records (a move) drops the XBS lines at its real zone and reads as a surplus (e.g. 05CL0015 AA counted
  // at D-02-1 but XBS has it at E-01/02-2 → without this, XBS shows 12 vs counted 128 instead of ~129 each).
  const countedKeys = new Set(counts.map((c) => key(c.site, c.outturn, c.grade)));
  const groups = new Map<string, Row>();
  const get = (wh: SiteCode, o: string, g: string) => groups.get(key(wh, o, g)) ?? { wh: short(wh), outturn: o, grade: g, xbsU: 0, xbs: 0, physU: 0, phys: 0 };
  for (const l of allLines()) {
    if (!countedKeys.has(key(l.wh, l.o, l.i)) && !inScope(l)) continue;
    const r = get(l.wh, l.o, l.i);
    add(r, "xbsU", l.u);
    add(r, "xbs", eq(l.kg));
    groups.set(key(l.wh, l.o, l.i), r);
  }
  for (const c of counts) {
    const r = get(c.site, c.outturn, c.grade);
    add(r, "physU", c.units);
    add(r, "phys", eq(c.kg));
    groups.set(key(c.site, c.outturn, c.grade), r);
  }
  const rows: (Row & { diff: number })[] = [...groups.values()].map((r) => ({ ...r, diff: (r.phys as number) - (r.xbs as number) }));
  rows.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || String(a.outturn).localeCompare(String(b.outturn)));
  const off = rows.filter((r) => Math.abs(r.diff) >= 0.5).length;
  return {
    note: `${rows.length} outturns: every counted outturn, plus XBS outturns on submitted stacks and at counted third-party sites. ${off} differ by half a bag or more. Sorted by size of difference.`,
    tables: [{
      columns: [
        { key: "wh", label: "Warehouse" },
        { key: "outturn", label: "Outturn" },
        { key: "grade", label: "Grade" },
        { key: "xbsU", label: "XBS units", kind: "int" },
        { key: "xbs", label: "XBS eq60", kind: "num1" },
        { key: "physU", label: "Counted units", kind: "int" },
        { key: "phys", label: "Counted eq60", kind: "num1" },
        { key: "diff", label: "Difference eq60", kind: "num1" },
      ],
      rows,
      total: rows.length ? totalOf(rows, "Total", ["xbsU", "xbs", "physU", "phys", "diff"]) : undefined,
    }],
  };
}

/* ---------- locations ---------- */

function locationSummary(input: ReportInput): ReportOut {
  const counts = currentCounts(input.counts);
  const status = new Map(input.stacks.map((s) => [`${s.site}|${s.name}`, s.status]));
  const keys = new Set([...input.stacks.map((s) => `${s.site}|${s.name}`), ...counts.map((c) => `${c.site}|${c.stack}`)]);
  const rows: Row[] = [...keys].map((k) => {
    const [wh, stack] = k.split("|") as [SiteCode, string];
    const here = counts.filter((c) => c.site === wh && c.stack === stack);
    const xbsLots = !SITES.find((s) => s.code === wh)?.thirdParty ? new Set(allLines().filter((l) => l.wh === wh && l.z === stack).map((l) => l.b)).size : undefined;
    return {
      wh: short(wh),
      stack,
      xbsLots,
      lots: new Set(here.filter((c) => !c.other).map((c) => c.batch)).size,
      units: here.filter((c) => !c.other).reduce((a, c) => a + c.units, 0),
      eq60: eq(here.filter((c) => !c.other).reduce((a, c) => a + c.kg, 0)),
      counters: [...new Set(here.map((c) => c.by))].join(", "),
      status: status.get(k) ?? "In progress",
    };
  });
  rows.sort((a, b) => String(a.wh).localeCompare(String(b.wh)) || String(a.stack).localeCompare(String(b.stack)));
  return {
    note: "Every stack started or submitted on this stock take. XBS lots apply to Ibero stacks; third-party stacks are recorded on the day.",
    tables: [{
      columns: [
        { key: "wh", label: "Warehouse" },
        { key: "stack", label: "Stack" },
        { key: "xbsLots", label: "Lots in XBS", kind: "int" },
        { key: "lots", label: "Lots counted", kind: "int" },
        { key: "units", label: "Units counted", kind: "int" },
        { key: "eq60", label: "Counted eq60", kind: "num1" },
        { key: "counters", label: "Counted by" },
        { key: "status", label: "Status" },
      ],
      rows,
      total: rows.length ? totalOf(rows, "Total", ["lots", "units", "eq60"]) : undefined,
    }],
  };
}

/**
 * 100% (zero-out) only: the location-change list for the warehouse team to post into XBS. For every
 * lot the RECEIVE crew counted, its new (counted) location beside where XBS currently holds it, so
 * the data team knows exactly what to edit. Unchanged lots and lots not in XBS are flagged. The next
 * XBS import confirms the edits. Empty on monthly/ad-hoc counts (no receive crew).
 */
function locationChanges(input: ReportInput): ReportOut {
  const received = currentCounts(input.counts).filter((c) => c.role === "receive" && !c.other);
  // Where XBS currently holds each outturn (its old location(s)).
  const oldOf = new Map<string, { wh: SiteCode; z: string }[]>();
  for (const l of allLines()) {
    if (!l.o) continue;
    const arr = oldOf.get(l.o) ?? [];
    if (!arr.some((a) => a.wh === l.wh && a.z === (l.z ?? ""))) arr.push({ wh: l.wh, z: l.z ?? "" });
    oldOf.set(l.o, arr);
  }
  const rows: Row[] = received.map((c) => {
    const olds = oldOf.get(c.outturn) ?? [];
    const sameSpot = olds.some((o) => o.wh === c.site && o.z === c.stack);
    const change = !olds.length ? "New (not in XBS)" : sameSpot ? "Unchanged" : "Moved";
    return {
      outturn: c.outturn,
      grade: c.grade,
      oldWh: olds.length ? [...new Set(olds.map((o) => short(o.wh)))].join(", ") : "—",
      oldLoc: olds.length ? [...new Set(olds.map((o) => o.z || "—"))].join(", ") : "—",
      newWh: short(c.site),
      newLoc: c.stack,
      bags: c.bags,
      units: c.units,
      change,
    };
  });
  // Changes first (Moved / New), then unchanged; within, by new location.
  const rank = (s?: string | number) => (s === "Moved" ? 0 : s === "New (not in XBS)" ? 1 : 2);
  rows.sort((a, b) => rank(a.change) - rank(b.change) || String(a.newLoc).localeCompare(String(b.newLoc)) || String(a.outturn).localeCompare(String(b.outturn)));
  const toEdit = rows.filter((r) => r.change !== "Unchanged").length;
  return {
    note: received.length
      ? `${rows.length} lots received into new locations on ${input.stockTake}; ${toEdit} need an XBS location change. Hand this to the warehouse team to update the stock locations in XBS — the next XBS import confirms them.`
      : "No receive-crew counts yet. This list applies to 100% (zero-out) counts, where coffee is re-stacked and XBS locations are updated from the new physical layout.",
    tables: [{
      columns: [
        { key: "outturn", label: "Outturn" },
        { key: "grade", label: "Grade" },
        { key: "oldWh", label: "XBS warehouse" },
        { key: "oldLoc", label: "XBS location (old)" },
        { key: "newWh", label: "New warehouse" },
        { key: "newLoc", label: "New location" },
        { key: "bags", label: "Bags", kind: "int" },
        { key: "units", label: "Units", kind: "int" },
        { key: "change", label: "Change" },
      ],
      rows,
      total: rows.length ? totalOf(rows, "Total", ["bags", "units"]) : undefined,
    }],
  };
}

/**
 * 100% (zero-out) only: the stock-take result — the RECEIVE crew's physical count against XBS, by
 * outturn across every location (the lot moved, so comparing at a stack is meaningless). The
 * receiver's count is the system of record. Empty on monthly/ad-hoc counts.
 */
function recon100(input: ReportInput): ReportOut {
  const received = currentCounts(input.counts).filter((c) => c.role === "receive" && !c.other);
  const xbs = new Map<string, { u: number; kg: number; grade: string }>();
  for (const l of allLines()) {
    if (!l.o) continue;
    const r = xbs.get(l.o) ?? { u: 0, kg: 0, grade: l.i };
    r.u += l.u;
    r.kg += l.kg;
    xbs.set(l.o, r);
  }
  const rec = new Map<string, { u: number; kg: number; grade: string }>();
  for (const c of received) {
    const r = rec.get(c.outturn) ?? { u: 0, kg: 0, grade: c.grade };
    r.u += c.units;
    r.kg += c.kg;
    rec.set(c.outturn, r);
  }
  const rows: (Row & { diff: number })[] = [...rec.keys()].map((o) => {
    const r = rec.get(o)!;
    const x = xbs.get(o);
    return { outturn: o, grade: r.grade || x?.grade || "", xbsU: x?.u ?? 0, xbs: eq(x?.kg ?? 0), physU: r.u, phys: eq(r.kg), diff: eq(r.kg) - eq(x?.kg ?? 0) };
  });
  rows.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || String(a.outturn).localeCompare(String(b.outturn)));
  const off = rows.filter((r) => Math.abs(r.diff) >= 0.5).length;
  return {
    note: received.length
      ? `${rows.length} outturns received and reconciled against XBS by outturn (across all locations). ${off} differ by half a bag or more. The receiver's count is the physical system of record. Outturns XBS has that haven't been received yet aren't shown.`
      : "No receive-crew counts yet. This is the 100% (zero-out) result: the receiver's physical count against XBS, by outturn.",
    tables: [{
      columns: [
        { key: "outturn", label: "Outturn" },
        { key: "grade", label: "Grade" },
        { key: "xbsU", label: "XBS units", kind: "int" },
        { key: "xbs", label: "XBS eq60", kind: "num1" },
        { key: "physU", label: "Received units", kind: "int" },
        { key: "phys", label: "Received eq60", kind: "num1" },
        { key: "diff", label: "Difference eq60", kind: "num1" },
      ],
      rows,
      total: rows.length ? totalOf(rows, "Total", ["xbsU", "xbs", "physU", "phys", "diff"]) : undefined,
    }],
  };
}

/**
 * 100% (zero-out) only: the transit control — what the DISPATCH crew counted out at origin against
 * what the RECEIVE crew counted in, by outturn. The receiver's count is taken as the truth; this
 * only flags where fewer or more bags arrived than left. Empty on monthly/ad-hoc counts.
 */
function transit100(input: ReportInput): ReportOut {
  const cur = currentCounts(input.counts).filter((c) => !c.other);
  const disp = new Map<string, { u: number; grade: string }>();
  const recv = new Map<string, { u: number; grade: string }>();
  for (const c of cur) {
    const m = c.role === "dispatch" ? disp : c.role === "receive" ? recv : null;
    if (!m) continue;
    const r = m.get(c.outturn) ?? { u: 0, grade: c.grade };
    r.u += c.units;
    m.set(c.outturn, r);
  }
  const outturns = new Set([...disp.keys(), ...recv.keys()]);
  const rows: (Row & { gap: number })[] = [...outturns].map((o) => {
    const d = disp.get(o);
    const r = recv.get(o);
    const dispU = d?.u ?? 0;
    const recvU = r?.u ?? 0;
    const gap = recvU - dispU;
    const status = !d ? "No dispatch record" : !r ? "Not received yet" : gap === 0 ? "Match" : gap < 0 ? "Short in transit" : "Over in transit";
    return { outturn: o, grade: r?.grade || d?.grade || "", dispU, recvU, gap, status };
  });
  rows.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap) || String(a.outturn).localeCompare(String(b.outturn)));
  const gaps = rows.filter((r) => r.status === "Short in transit" || r.status === "Over in transit").length;
  return {
    note: disp.size || recv.size
      ? `Dispatched (origin) vs received (destination) by outturn. The receiver's count is the physical truth — this only flags transit gaps. ${gaps} outturn${gaps === 1 ? "" : "s"} with a gap.`
      : "No dispatch or receive counts yet. This is the 100% (zero-out) transit control: what left the origin against what the receiver counted in.",
    tables: [{
      columns: [
        { key: "outturn", label: "Outturn" },
        { key: "grade", label: "Grade" },
        { key: "dispU", label: "Dispatched units", kind: "int" },
        { key: "recvU", label: "Received units", kind: "int" },
        { key: "gap", label: "Gap (received − dispatched)", kind: "int" },
        { key: "status", label: "Status" },
      ],
      rows,
      total: rows.length ? totalOf(rows, "Total", ["dispU", "recvU", "gap"]) : undefined,
    }],
  };
}

function warehouseSummary(): ReportOut {
  const rows: Row[] = [];
  for (const s of SITES) {
    for (const t of ["W", "B"] as const) {
      const ls = allLines().filter((l) => l.wh === s.code && l.t === t);
      if (!ls.length) continue;
      const kg = ls.reduce((a, l) => a + l.kg, 0);
      rows.push({
        wh: s.short,
        type: t === "W" ? "Warehouse" : "Blocked for Processing",
        lots: new Set(ls.map((l) => l.b)).size,
        blocked: ls.filter((l) => l.bl).length,
        bags: ls.reduce((a, l) => a + l.bg, 0),
        units: ls.reduce((a, l) => a + l.u, 0),
        kg,
        eq60: eq(kg),
      });
    }
  }
  return {
    note: "XBS stock per warehouse and stock type.",
    tables: [{
      columns: [
        { key: "wh", label: "Warehouse" },
        { key: "type", label: "Stock type" },
        { key: "lots", label: "Lots", kind: "int" },
        { key: "blocked", label: "Blocked lines", kind: "int" },
        { key: "bags", label: "Full bags", kind: "int" },
        { key: "units", label: "Units", kind: "int" },
        { key: "kg", label: "Kg", kind: "num1" },
        { key: "eq60", label: "eq60", kind: "num1" },
      ],
      rows,
      total: totalOf(rows, "Total", ["lots", "blocked", "bags", "units", "kg", "eq60"]),
    }],
  };
}

/* ---------- registers of activity ---------- */

function historicalImports(): ReportOut {
  const rows: Row[] = IMPORTS.map((i) => ({ id: i.id, at: i.at, by: i.by, files: i.files.length, rows: i.rows, issues: i.issues, status: i.status }));
  return {
    note: "Every XBS upload. Imports are never changed; a newer import supersedes the older one.",
    tables: [{
      columns: [
        { key: "id", label: "Import" },
        { key: "at", label: "Snapshot" },
        { key: "by", label: "Imported by" },
        { key: "files", label: "Files", kind: "int" },
        { key: "rows", label: "Rows", kind: "int" },
        { key: "issues", label: "Warnings + fails", kind: "int" },
        { key: "status", label: "Status" },
      ],
      rows,
    }],
  };
}

function exceptionAnalytics(input: ReportInput): ReportOut {
  const ex = input.exceptions;
  const by = (f: (e: Exception) => string): Row[] => {
    const m = new Map<string, Row>();
    for (const e of ex) {
      const k = f(e);
      const r = m.get(k) ?? { group: k, open: 0, overdue: 0, escalated: 0, closed: 0, bags: 0 };
      if (e.status === "Closed") add(r, "closed", 1);
      else {
        add(r, "open", 1);
        if (e.dueDays < 0) add(r, "overdue", 1);
        if (e.status === "Escalated") add(r, "escalated", 1);
        add(r, "bags", e.bags ?? 0);
      }
      m.set(k, r);
    }
    return [...m.values()].sort((a, b) => (b.open as number) - (a.open as number));
  };
  const cols = (first: string): Col[] => [
    { key: "group", label: first },
    { key: "open", label: "Open", kind: "int" },
    { key: "overdue", label: "Overdue", kind: "int" },
    { key: "escalated", label: "Escalated", kind: "int" },
    { key: "closed", label: "Closed", kind: "int" },
    { key: "bags", label: "Bags affected (open)", kind: "int" },
  ];
  const age = (e: Exception) => (e.ageDays <= 5 ? "0–5 days" : e.ageDays <= 10 ? "6–10 days" : "Over 10 days");
  const sum5 = ["open", "overdue", "escalated", "closed", "bags"];
  const t = (title: string, rows: Row[], first: string): ReportTable => ({ title, columns: cols(first), rows, total: rows.length ? totalOf(rows, "Total", sum5) : undefined });
  return {
    note: `${ex.length} exceptions in total.`,
    tables: [t("By root cause", by((e) => e.kind), "Root cause"), t("By department", by((e) => e.dept), "Department"), t("By owner", by((e) => e.owner || "Not assigned"), "Owner"), t("By age", by(age), "Age")],
  };
}

function complaintsLog(input: ReportInput): ReportOut {
  const rows: Row[] = input.issues.map((i) => ({
    id: i.id, at: i.at, by: i.by, wh: short(i.site), category: i.category, text: i.text, status: i.status,
    owner: i.owner ?? "", cause: i.linkedCause ?? "", reply: i.resolution ?? "",
  }));
  return {
    note: `${rows.length} problem reports from counters; ${input.issues.filter((i) => i.status !== "Resolved").length} not yet resolved.`,
    tables: [{
      columns: [
        { key: "id", label: "Report" }, { key: "at", label: "Raised" }, { key: "by", label: "By" }, { key: "wh", label: "Warehouse" },
        { key: "category", label: "Category" }, { key: "text", label: "Description" }, { key: "status", label: "Status" },
        { key: "owner", label: "Owner" }, { key: "cause", label: "Linked cause" }, { key: "reply", label: "Reply" },
      ],
      rows,
    }],
  };
}

function signOffPack(input: ReportInput): ReportOut {
  // Laid out like Finance's signature block: tier, name, job title, date signed.
  const gates: Row[] = input.chain.map((c) => {
    const s = input.signatures[c.gate];
    const rec = readSignoffComment(s?.comment);
    return { tier: `${c.tier} by`, by: s?.by ?? c.signer, gate: c.gate, signs: c.signs, at: s?.at ?? "Not signed", comment: [rec.lead, rec.rest].filter(Boolean).join(" ") };
  });
  // The actions each signer left ("Owner: action" lines in the comment), in signing order.
  const actions: Row[] = input.chain.flatMap((c) => readSignoffComment(input.signatures[c.gate]?.comment).actions.map((a) => ({ gate: c.gate, owner: a.owner, action: a.text })));
  // Reconciliation by primary basket, physical vs XBS at counted warehouses.
  const counts = currentCounts(input.counts).filter((c) => !c.other);
  const inScope = comparable(input, counts);
  const primaryOf = new Map(basketMap().map((b) => [b.code, b.primary]));
  const basketOfBatch = new Map(allLines().map((l) => [l.b, l.bc]));
  const prim = (bc?: string) => (bc ? primaryOf.get(bc) ?? "Not mapped" : "No basket");
  const recon = new Map<string, Row>();
  const get = (k: string) => recon.get(k) ?? { basket: k, xbs: 0, phys: 0 };
  for (const l of allLines()) {
    if (!inScope(l)) continue;
    const r = get(prim(l.bc));
    add(r, "xbs", eq(l.kg));
    recon.set(r.basket as string, r);
  }
  for (const c of counts) {
    const r = get(prim(basketOfBatch.get(c.batch)));
    add(r, "phys", eq(c.kg));
    recon.set(r.basket as string, r);
  }
  const reconRows = [...recon.values()].map((r) => ({ ...r, diff: (r.phys as number) - (r.xbs as number) }));
  const vRows: Row[] = input.variances.map((v) => ({
    id: v.id, wh: short(v.site), stack: v.zone, outturn: v.outturn, grade: v.grade, expected: v.expected, counted: v.counted,
    diff: v.counted - v.expected, cause: v.cause, state: { open: "Open", recount: "Recount sent", accepted: "Accepted", exception: "Exception raised" }[v.state],
  }));
  return {
    note: `${input.stockTake}: sign-off gates, reconciliation by primary basket for the stock counted so far, and every variance.`,
    tables: [
      { title: "Sign-off", columns: [{ key: "tier", label: "" }, { key: "by", label: "Name" }, { key: "gate", label: "Job title" }, { key: "signs", label: "Certifies" }, { key: "at", label: "Signed" }, { key: "comment", label: "Comment" }], rows: gates },
      ...(actions.length ? [{ title: "Actions from the sign-off", columns: [{ key: "gate", label: "Raised by" }, { key: "owner", label: "Owner" }, { key: "action", label: "Action" }], rows: actions }] : []),
      {
        title: "Reconciliation by primary basket (eq60, counted stock)",
        columns: [{ key: "basket", label: "Primary basket" }, { key: "xbs", label: "XBS eq60", kind: "num1" }, { key: "phys", label: "Physical eq60", kind: "num1" }, { key: "diff", label: "Difference eq60", kind: "num1" }],
        rows: reconRows,
        total: reconRows.length ? totalOf(reconRows, "Total", ["xbs", "phys", "diff"]) : undefined,
      },
      {
        title: "Variances (units)",
        columns: [
          { key: "id", label: "Variance" }, { key: "wh", label: "Warehouse" }, { key: "stack", label: "Stack" }, { key: "outturn", label: "Outturn" }, { key: "grade", label: "Grade" },
          { key: "expected", label: "XBS units", kind: "int" }, { key: "counted", label: "Counted units", kind: "int" }, { key: "diff", label: "Difference", kind: "int" },
          { key: "cause", label: "Cause" }, { key: "state", label: "Decision" },
        ],
        rows: vRows,
      },
    ],
  };
}

/* ---------- catalogue ---------- */

export const REPORTS: { id: string; name: string; what: string; build: (i: ReportInput) => ReportOut }[] = [
  { id: "phys-wh", name: "Physical count by warehouse", what: "Lots, bags, pockets, units, kg and 60 kg equivalents counted, per warehouse", build: (i) => physicalBy(i, "site") },
  { id: "phys-grade", name: "Physical count by grade", what: "The same, per grade", build: (i) => physicalBy(i, "grade") },
  { id: "phys-detail", name: "Physical count (detailed)", what: "Every counted lot: warehouse, location, outturn, grade, bags, pockets, units, kg and who counted it — the full physical count to download", build: physicalDetail },
  { id: "sys-wh", name: "System count by warehouse", what: "XBS stock per warehouse, Warehouse and Blocked for Processing", build: () => systemByWarehouse() },
  { id: "var-wh", name: "Variance by warehouse", what: "Physical − XBS in 60 kg equivalents and %, per warehouse", build: (i) => varianceBy(i, "site") },
  { id: "var-grade", name: "Variance by grade", what: "Physical − XBS in 60 kg equivalents and %, per grade", build: (i) => varianceBy(i, "grade") },
  { id: "var-outturn", name: "Variance by outturn", what: "Per outturn per warehouse, as on Finance's month-end summary", build: varianceByOutturn },
  { id: "locations", name: "Location summary", what: "Per stack: lots in XBS, lots and units counted, status", build: locationSummary },
  { id: "loc-changes", name: "Location changes (100%)", what: "Per lot: new (counted) location vs where XBS has it — for the warehouse team to update XBS", build: locationChanges },
  { id: "recon-100", name: "100% reconciliation (receiver vs XBS)", what: "The 100% result: the receiver's physical count against XBS, by outturn", build: recon100 },
  { id: "transit-100", name: "Transit control (dispatch vs receive)", what: "What left the origin vs what the receiver counted in, by outturn — receiver's count wins", build: transit100 },
  { id: "wh-summary", name: "Warehouse summary", what: "XBS stock by warehouse and stock type", build: () => warehouseSummary() },
  { id: "imports", name: "Historical imports", what: "Every XBS upload with its checks", build: () => historicalImports() },
  { id: "exceptions", name: "Exception analytics", what: "Exceptions by root cause, department, owner and age", build: exceptionAnalytics },
  { id: "complaints", name: "Complaints log", what: "Problems raised by counters and how they were resolved", build: complaintsLog },
  { id: "signoff", name: "Sign-off pack", what: "Signatures, reconciliation by primary basket and every variance", build: signOffPack },
];
