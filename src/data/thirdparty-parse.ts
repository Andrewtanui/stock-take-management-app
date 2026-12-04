// Parses a third-party warehouse's own stock-balance report (PDF) into count lines, so a stamped
// report can be loaded on the Physical count import screen the same way a counter's count is.
// One parser per warehouse layout (they each use their own report); `parseThirdPartyCount` tries
// each and returns the first that recognises the page. AGL is excluded on purpose — it is counted
// in the app, not loaded from a report.
//
// Input is the page's text as ROWS of tokens left-to-right (what pdf.js getTextContent gives once
// its items are grouped by line), so the parsing is pure and testable without a PDF reader.

/** A warehouse code the loader maps to a site. */
export type TPWarehouse = "MAXA" | "KCCE" | "MCF";

export interface TPCountLine {
  outturn: string;
  grade: string;
  /** Grower mark, kept for the note. */
  mark?: string;
  /** Full 60 kg bags. */
  bags: number;
  /** Number of pockets (part-bags). */
  pocketBags: number;
  /** Pocket weight in kg. */
  pocketKg: number;
  /** Total bags the report shows = bags + pockets; used as the unit count. */
  units: number;
}

export interface TPCountUpload {
  /** Site code: a parser sets a known one; manual entry can use any third-party code. */
  warehouse: string;
  /** The warehouse's long name as printed. */
  warehouseName: string;
  /** Whose stock the report lists (should be Ibero). */
  dealer?: string;
  file: string;
  lines: TPCountLine[];
}

const num = (s: string | undefined): number | undefined => {
  if (s == null) return undefined;
  const t = s.trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return undefined; // a date "01/12/26" or a bin "B3B" is not a number
  return Number(t);
};
/** An outturn like 05KF0013, 06BU2004, 48KN0005 — two chars, two letters, three or four digits. */
const isOutturn = (s: string | undefined) => !!s && /^[0-9A-Z]{2}[A-Z]{2}\d{3,4}$/i.test(s.trim());
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Maxa Africa Logistics "Detailed Dealer Consolidated Coffee Balances".
 * A data row is: Outturn | Grade | Grower Mark(s) | Bags(No.) | Pockets(Kgs) | Pockets(No) |
 * Total Bags(No) | Bin | Transfer Date | No. of Days. The four count columns are the first four
 * numbers after the grade; the mark is the words between the grade and them; Bin/date/days follow.
 */
export function parseMaxa(rows: string[][], file: string): TPCountUpload | null {
  const text = rows.map((r) => r.join(" ")).join("\n");
  if (!/maxa/i.test(text)) return null;
  const lines: TPCountLine[] = [];
  let dealer: string | undefined;
  for (const t of rows) {
    const head = (t[0] ?? "").trim();
    if (/^total/i.test(head)) continue; // "Total - Dealer", "Total - Dealers"
    // Dealer header, e.g. "CU147 IBERO (K) LTD" — carries down; only its lots are loaded.
    if (!isOutturn(head) && /\bLTD\b/i.test(t.join(" "))) {
      dealer = t.join(" ").replace(/^\S+\s+/, "").trim(); // drop the account code (CU147)
      continue;
    }
    if (!isOutturn(head)) continue;
    const grade = (t[1] ?? "").trim();
    if (!grade) continue;
    // The first four numeric tokens, in order, are Bags, Pocket kg, Pocket count, Total bags.
    const nums: { v: number; i: number }[] = [];
    for (let i = 2; i < t.length; i++) {
      const v = num(t[i]);
      if (v !== undefined) nums.push({ v, i });
    }
    if (nums.length < 4) continue;
    const [bags, pocketKg, pocketNo, total] = nums.slice(0, 4).map((x) => x.v);
    const mark = t.slice(2, nums[0].i).join(" ").trim() || undefined;
    lines.push({ outturn: head.toUpperCase(), grade, mark, bags, pocketBags: pocketNo, pocketKg: r2(pocketKg), units: total });
  }
  if (!lines.length) return null;
  return { warehouse: "MAXA", warehouseName: "Maxa Africa Logistics", dealer, file, lines };
}

/** Tries each warehouse's parser; returns the first that recognises the page (or null). */
export function parseThirdPartyCount(rows: string[][], file: string): TPCountUpload | null {
  return parseMaxa(rows, file); // KCCE, MCF to be added
}

/**
 * Reads a third-party stock-balance PDF in the browser and parses it. pdf.js runs on the MAIN
 * THREAD (no Web Worker): the Power Apps player hangs on workers (see src/vendor/fflate-sync.ts),
 * so we register the worker's message handler as `globalThis.pdfjsWorker` and pdf.js uses it
 * directly. Text items are grouped into rows by their y position and ordered left-to-right, which
 * is what the parsers expect.
 */
export async function readThirdPartyCountPdf(file: File): Promise<TPCountUpload | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  (globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = { WorkerMessageHandler: (worker as { WorkerMessageHandler: unknown }).WorkerMessageHandler };
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const rows: string[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const byRow = new Map<number, [number, string][]>();
    for (const item of content.items) {
      const it = item as { str?: string; transform?: number[] };
      const s = (it.str ?? "").trim();
      if (!s || !it.transform) continue;
      const x = it.transform[4];
      const y = Math.round(it.transform[5] / 3) * 3; // bucket to a row
      (byRow.get(y) ?? byRow.set(y, []).get(y)!).push([x, s]);
    }
    for (const y of [...byRow.keys()].sort((a, b) => b - a)) rows.push(byRow.get(y)!.sort((a, b) => a[0] - b[0]).map((z) => z[1]));
  }
  return parseThirdPartyCount(rows, file.name);
}
