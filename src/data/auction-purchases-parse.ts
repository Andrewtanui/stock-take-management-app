// Auction purchase list (the "Auction NN template - basket allocations" workbook, "template" sheet).
// One row per lot bought at a Nairobi Coffee Exchange sale, with the outturn, the third-party
// warehouse it sits in, grade, bags/pockets and net weight. This is the WEEK'S auction purchases for
// the weekly forecast: the whole file is one sale (e.g. "2026/2027-8" = Sale 8), with no per-lot date,
// so it is taken as a batch. Auction coffee lands in a third-party warehouse first and is transferred
// to Ibero later, which is why every warehouse here is a third party.
//
// The workbook also carries pivot sheets (Offers, Baskets Allocation, …); we read only the per-lot
// detail sheet — the one whose header has OUTTURN + Warehouse + WEIGHT. Pure apart from reading the
// file, so the figures can be tested.

type Cell = string | number | boolean | Date | null;
const text = (c: Cell | undefined) => (c == null ? "" : c instanceof Date ? c.toISOString() : String(c)).replace(/ /g, " ").trim();
const num = (c: Cell | undefined) => (typeof c === "number" ? c : Number(text(c).replace(/[,\s]/g, "")) || 0);
const key = (c: Cell | undefined) => text(c).toLowerCase().replace(/\s+/g, " ");
const OUTTURN = /^\d{2}[A-Z]{2}\d{4}$/i;

export interface AuctionPurchaseLot {
  /** Order in the upload (1, 2, …). */
  row: number;
  /** Sale as written, e.g. "2026/2027-8". */
  sale: string;
  /** Just the sale number, e.g. "8". */
  saleNo: string;
  /** The sale date (ISO yyyy-mm-dd), stamped from the file name / import screen; the week it was bought. */
  saleDate?: string;
  outturn: string;
  grade: string;
  /** Raw warehouse string, e.g. "AGL--TEMP-0-0". */
  warehouse: string;
  /** Market agent / selling body, e.g. "KBCL". */
  mktAgent: string;
  bags: number;
  /** The odd last bag, in kg. */
  pocketKg: number;
  kg: number;
  /** Basket allocation (the "Final allocation 2nd" / "Quality 2nd" column), e.g. "Grinders". */
  quality: string;
  buyer: string;
}

export interface AuctionUpload {
  file: string;
  /** The sale(s) the file covers. */
  sale: string;
  /** The sale date (ISO yyyy-mm-dd), if the file name carries one — else set on the import screen.
   * The weekly position needs it to tell which week a lot was bought. */
  saleDate?: string;
  lots: AuctionPurchaseLot[];
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** A sale date out of the file name, if any: "… december 01, 2026", "01-Dec-2026", "2026-12-01", "01.12.2026". */
export function saleDateFromName(name: string): string | undefined {
  const iso = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : undefined);
  let m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(name); // 2026-12-01
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/i.exec(name); // december 01, 2026
  if (m) { const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()); if (mo >= 0) return iso(+m[3], mo + 1, +m[2]); }
  m = /(\d{1,2})[-\s]([a-z]{3,9})[-\s](\d{4})/i.exec(name); // 01-Dec-2026
  if (m) { const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()); if (mo >= 0) return iso(+m[3], mo + 1, +m[1]); }
  m = /(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})/.exec(name); // 01.12.2026 or 01/12/2026 (day-first)
  if (m) return iso(+m[3], +m[2], +m[1]);
  return undefined;
}

const HEADERS: Record<string, string[]> = {
  sale: ["sale"],
  outturn: ["outturn", "outturn no."],
  grade: ["grade"],
  warehouse: ["warehouse", "whse", "w/h"],
  mktAgent: ["mkt agent", "market agent", "agent"],
  bags: ["bags"],
  pocket: ["pockets", "pocket", "pkt", "pkts"],
  kg: ["weight", "net weight", "kgs", "kg"],
  quality: ["final allocation 2nd", "quality 2nd", "final allocation", "quality"],
  buyer: ["buyer"],
};

type Columns = Partial<Record<keyof typeof HEADERS, number>>;

/** A header row has an OUTTURN column and a WEIGHT and a Warehouse column (the per-lot detail sheet). */
function columnsOf(row: Cell[]): Columns | null {
  const h = row.map(key);
  const has = (names: string[]) => h.some((x) => names.includes(x));
  if (!has(HEADERS.outturn) || !has(HEADERS.warehouse) || !has(HEADERS.kg)) return null;
  const cols: Columns = {};
  for (const [field, names] of Object.entries(HEADERS)) {
    const i = h.findIndex((x) => names.includes(x));
    if (i >= 0) cols[field as keyof typeof HEADERS] = i;
  }
  return cols;
}

const saleNumber = (s: string) => /(\d+)\s*$/.exec(s)?.[1] ?? s;

/** One detail sheet -> lots. */
export function parseAuctionSheet(rows: Cell[][]): AuctionPurchaseLot[] {
  let cols: Columns | null = null;
  const out: AuctionPurchaseLot[] = [];
  for (const r of rows) {
    if (!r) continue;
    if (!cols) { cols = columnsOf(r); continue; }
    const at = (f: keyof typeof HEADERS) => (cols![f] == null ? null : r[cols![f]!]);
    const outturn = text(at("outturn")).toUpperCase();
    if (!OUTTURN.test(outturn)) continue;
    const sale = text(at("sale"));
    out.push({
      row: out.length + 1,
      sale,
      saleNo: saleNumber(sale),
      outturn,
      grade: text(at("grade")).toUpperCase(),
      warehouse: text(at("warehouse")).toUpperCase(),
      mktAgent: text(at("mktAgent")),
      bags: num(at("bags")),
      pocketKg: num(at("pocket")),
      kg: num(at("kg")),
      quality: text(at("quality")),
      buyer: text(at("buyer")),
    });
  }
  return out;
}

/** Every sheet in the workbook -> the first one that parses as an auction detail sheet. */
export function parseAuction(sheets: { sheet: string; data: Cell[][] }[]): AuctionPurchaseLot[] {
  for (const s of sheets) {
    const lots = parseAuctionSheet(s.data);
    if (lots.length) return lots;
  }
  return [];
}

/** Totals for the upload panel. */
export function auctionTotals(lots: AuctionPurchaseLot[]) {
  return {
    lots: lots.length,
    sales: [...new Set(lots.map((l) => l.sale).filter(Boolean))],
    outturns: new Set(lots.map((l) => l.outturn)).size,
    bags: lots.reduce((s, l) => s + l.bags, 0),
    kg: lots.reduce((s, l) => s + l.kg, 0),
    warehouses: new Set(lots.map((l) => l.warehouse).filter(Boolean)).size,
  };
}

/** Reads the workbook: the first sheet with an auction detail header. */
export async function readAuction(file: File): Promise<AuctionUpload> {
  // Worker-free build: the Power Apps player won't run Web Workers (see src/vendor/fflate-sync.ts).
  const { default: readXlsxFile } = await import("read-excel-file/universal");
  const sheets = (await readXlsxFile(file)) as unknown as { sheet: string; data: Cell[][] }[];
  const lots = parseAuction(sheets);
  if (!lots.length) throw new Error(`${file.name} doesn't look like the auction allocation file (no detail sheet with OUTTURN, Warehouse and WEIGHT columns).`);
  const sale = [...new Set(lots.map((l) => l.sale).filter(Boolean))].join(", ");
  const saleDate = saleDateFromName(file.name);
  if (saleDate) for (const l of lots) l.saleDate = saleDate;
  return { file: file.name, sale, saleDate, lots };
}
