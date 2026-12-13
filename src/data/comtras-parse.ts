// Reads the Comtras P526 report (BRIC's position: Inventory, Longs and Shorts per contract line)
// exported to Excel. Pure apart from reading the file, so the totals can be tested.
//
// Finance's month-end "Total BRIC (Comtras)" is the Kenya stock position: Arabica Kenya Inventory +
// Longs, on the stock account (Acc. "K"), excluding direct sales (Matchcode "DIRECT SAL…").
// Other origins (e.g. Arabica Ethiopia), Shorts, the direct/dispatch account (Acc. "D") and direct
// sales are kept for audit but aren't part of it. See kenyaClassifier for the three gates.

export type ComtrasLineType = "Inventory" | "Longs" | "Short";

export interface ComtrasLine {
  contract: string;
  lineType: ComtrasLineType;
  /** "Arabica Kenya", "Arabica Ethiopia"… */
  origin: string;
  /** Comtras quality code; matches our secondary basket codes where they're the same basket. */
  quality: string;
  bags60: number;
  kg: number;
  counterparty: string;
  /**
   * Comtras "Acc." — the account the line sits on. `K` = Ibero Kenya's own stock account (the BRIC
   * position Finance reconciles); `D` = a direct/dispatch account (coffee committed out, not held
   * stock). Blank for older exports that predate the column. See {@link isStockAccount}.
   */
  account: string;
}

export interface ComtrasUpload {
  file: string;
  lines: ComtrasLine[];
}

type Cell = string | number | boolean | Date | null;
const text = (c: Cell | undefined) => (c == null ? "" : c instanceof Date ? c.toISOString() : String(c)).trim();
const num = (c: Cell | undefined) => (typeof c === "number" ? c : Number(text(c).replace(/,/g, "")) || 0);

/** Comtras origin codes (Nov 2026 export has codes, not names). Confirmed with Trading 7 Dec 2026. */
const ORIGIN_NAMES: Record<string, string> = { "1430": "Arabica Kenya", "1390": "Arabica Ethiopia", "1391": "Arabica Ethiopia" };
/** Resolve the Origin cell to a name: keep a name as-is (older export), map a known code, else keep the code. */
export const resolveOrigin = (raw: string) => (/[a-z]/i.test(raw) ? raw : ORIGIN_NAMES[raw] ?? raw);
/** Arabica Kenya only — by name (older export) or by code 1430 (so data loaded before the re-import still reads). */
export const isKenyaOrigin = (o: string) => /kenya/i.test(o) || o.trim() === "1430";
/**
 * The Comtras stock account `K` (Ibero Kenya's own holdable position). Blank is treated as stock so
 * snapshots loaded before the `Acc.` column existed still read (they then keep their old total until
 * re-imported). Account `D` (direct/dispatch) and anything else is NOT the stock position.
 */
const isStockAccount = (a: string) => { const t = a.trim().toUpperCase(); return t === "" || t === "K"; };
/** A direct-sale line (Matchcode "DIRECT SAL…") — committed out, so not part of the held BRIC position. */
const isDirectSale = (counterparty: string) => /direct\s*sal/i.test(counterparty);

/** One sheet's rows -> P526 lines, or null if the sheet isn't a P526 contract list. */
export function parseP526(rows: Cell[][]): ComtrasLine[] | null {
  const at = rows.findIndex((r) => r?.some((c) => text(c) === "QualCode") && r.some((c) => text(c) === "LineText"));
  if (at < 0) return null;
  const h = rows[at].map(text);
  const col = (name: string) => h.indexOf(name);
  const [ctr, type, qual, kgs, match, acc] = ["Ctr.No.", "LineText", "QualCode", "kgs", "Matchcode", "Acc."].map(col);
  // Origin is a name ("Arabica Kenya") in the older export's "Variety" column, or a numeric code
  // (1430 = Arabica Kenya) in the Nov 2026 export's "Origin" column. Capture whichever is present.
  const origin = col("Variety") >= 0 ? col("Variety") : col("Origin");
  // The 60 kg column is spelt differently between exports ("60Kg Bags", "60 Kgs Bag").
  const bags60 = h.findIndex((x) => /^60\s*kgs?\s*bags?$/i.test(x));
  if (type < 0 || qual < 0 || (bags60 < 0 && kgs < 0)) return null;
  const out: ComtrasLine[] = [];
  for (const r of rows.slice(at + 1)) {
    const t = text(r?.[type]);
    if (t !== "Inventory" && t !== "Longs" && t !== "Short") continue;
    // Skip Comtras rollup / subtotal rows: the export repeats every line (and group totals) as a
    // Ctr.No. = 9999999 / Origin = 0 row, which would double-count and inflate the totals.
    const c = text(r[ctr]);
    const originRaw = origin >= 0 ? text(r[origin]) : "";
    if (c === "9999999" || originRaw === "0") continue;
    out.push({
      contract: c,
      lineType: t,
      origin: resolveOrigin(originRaw),
      quality: text(r[qual]),
      bags60: bags60 >= 0 ? num(r[bags60]) : num(r[kgs]) / 60,
      kg: num(r[kgs]),
      counterparty: text(r[match]),
      account: acc >= 0 ? text(r[acc]) : "",
    });
  }
  return out;
}

/**
 * Classifies a P526 line as part of the **Arabica Kenya BRIC position** Finance reconciles. Three gates:
 *  1. origin is Arabica Kenya (name "Arabica Kenya", or code 1430 for data loaded before the re-import).
 *     Other origins (Arabica Ethiopia = 1390/1391, etc.) are NOT Kenya. The old quality-code fallback
 *     was dropped: Ethiopian lots share the same basket codes, so it swept them into Kenya and
 *     overstated the BRIC (Nov 2026: longs read 23,102 vs the true ~5,523).
 *  2. the line sits on the stock account `K` (see {@link isStockAccount}) — direct/dispatch account `D`
 *     is committed out, not held stock (Nov 2026 Inventory: 374 bags on `D`).
 *  3. it is not a direct sale (Matchcode "DIRECT SAL…") — committed out (Nov 2026 Inventory: 1,541 bags).
 * Without gates 2–3 the Nov 2026 BRIC read 47,421 instead of the pivot's 45,502.
 * `kenyaCodes` is kept for call-site compatibility but no longer used.
 */
export function kenyaClassifier(_lines: ComtrasLine[], _kenyaCodes?: Set<string>): (l: ComtrasLine) => boolean {
  return (l) => isKenyaOrigin(l.origin) && isStockAccount(l.account) && !isDirectSale(l.counterparty);
}

/** Finance's BRIC total and what goes into it. Pass the basket codes so a numeric-origin P526 reads. */
export function bricTotals(lines: ComtrasLine[], kenyaCodes?: Set<string>) {
  const sum = (f: (l: ComtrasLine) => boolean) => lines.filter(f).reduce((s, l) => s + l.bags60, 0);
  const kenya = kenyaClassifier(lines, kenyaCodes);
  const inventory = sum((l) => l.lineType === "Inventory" && kenya(l));
  const longs = sum((l) => l.lineType === "Longs" && kenya(l));
  return {
    inventory,
    longs,
    bric: inventory + longs,
    otherOrigins: sum((l) => l.lineType !== "Short" && !kenya(l)),
    shorts: sum((l) => l.lineType === "Short"),
  };
}

/** Reads the P526 workbook (the contract list is on its own sheet, after a pivot). */
export async function readP526(file: File): Promise<ComtrasUpload> {
  // The worker-free build: the Power Apps player won't run Web Workers (see src/vendor/fflate-sync.ts).
  const { default: readXlsxFile } = await import("read-excel-file/universal");
  const sheets = (await readXlsxFile(file)) as unknown as { sheet: string; data: Cell[][] }[];
  for (const s of sheets) {
    const lines = parseP526(s.data);
    if (lines?.length) return { file: file.name, lines };
  }
  throw new Error(`${file.name} doesn't look like a Comtras P526 report (no sheet with QualCode / LineText columns).`);
}
