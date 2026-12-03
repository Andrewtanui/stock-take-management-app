// Reads XBS's "Commodity Dispatch Summary" (Sales DCs) exported to Excel: one line per dispatch
// certificate — coffee that left the warehouse to a buyer, with its sales contract, dispatch date,
// warehouse/zone/batch/outturn and the quantity. NKG uploads it into the "XBS All party shipped"
// SharePoint folder. Pure apart from reading the file, so the totals can be tested.
//
// Use in the stock take (to settle tomorrow): a reconciliation cross-check — a lot dispatched by the
// count date should be gone from both XBS and the physical count; a dispatched lot that still shows a
// short in XBS/the count is a posting remainder of the dispatch, not missing stock. It can also feed
// the afloat/shipped stuffing dates (sales contract + dispatch date), the way xbs-shipped-parse does.

type Cell = string | number | boolean | Date | null;
const text = (c: Cell | undefined) => (c == null ? "" : c instanceof Date ? c.toISOString() : String(c)).trim();
const num = (c: Cell | undefined) => (typeof c === "number" ? c : Number(text(c).replace(/,/g, "")) || 0);

/** A date cell to yyyy-mm-dd: a Date, an Excel serial, or d/m/y (Kenya) or y-m-d text. "" if unreadable. */
export function toISODate(c: Cell | undefined): string {
  if (c == null || c === "") return "";
  if (c instanceof Date) return isNaN(c.getTime()) ? "" : c.toISOString().slice(0, 10);
  if (typeof c === "number") return new Date(Date.UTC(1899, 11, 30) + c * 86_400_000).toISOString().slice(0, 10);
  const s = String(c).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); // d/m/y (Kenya)
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(+d) ? "" : d.toISOString().slice(0, 10);
}

export interface DispatchLine {
  /** Row in the sheet, so a line can be found in the file again. */
  row: number;
  /** "Sales DC", or another DC type the report lists. */
  dcType: string;
  /** ISO dispatch date. */
  date: string;
  dcNo: string;
  /** Sales contract (3787xxx), the number XBS blocks the lot to and the 537 invoices against. */
  salesContract: string;
  buyer: string;
  warehouse: string;
  zone: string;
  batch: string;
  outturn: string;
  grade: string;
  secondaryBasket: string;
  /** Bags as dispatched (the report's Units column). */
  units: number;
  /** Kilograms (the report's Qty. column). */
  kg: number;
  ticket: string;
}

export interface DispatchUpload {
  file: string;
  /** The report's "Date From" / "Date To" window, ISO, when present. */
  from?: string;
  to?: string;
  lines: DispatchLine[];
}

/** One sheet's rows -> dispatch lines, or null if it isn't a Commodity Dispatch Summary. */
export function parseDispatchSummary(rows: Cell[][]): DispatchLine[] | null {
  const at = rows.findIndex((r) => r?.some((c) => text(c) === "DC Type") && r.some((c) => text(c) === "Contract No."));
  if (at < 0) return null;
  const h = rows[at].map(text);
  const col = (...names: string[]) => {
    for (const n of names) {
      const i = h.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const [cType, cDate, cDc, cCtr, cBuyer, cWh, cZone, cBatch, cOut, cGrade, cBasket, cUnits, cQty, cTicket] = [
    col("DC Type"), col("Date"), col("DC No."), col("Contract No."), col("Name"), col("Warehouse"), col("Zone"),
    col("Batch No."), col("Outturn No", "Outturn No."), col("Grade"), col("Secondary Basket"), col("Units"), col("Qty.", "Qty"), col("Ticket No."),
  ];
  const out: DispatchLine[] = [];
  for (let i = at + 1; i < rows.length; i++) {
    const r = rows[i];
    const dcType = text(r?.[cType]);
    if (!dcType || !/dc$/i.test(dcType)) continue; // "Sales DC", "Transfer DC"… skip blanks and totals
    out.push({
      row: i,
      dcType,
      date: toISODate(r[cDate]),
      dcNo: text(r[cDc]),
      salesContract: text(r[cCtr]),
      buyer: text(r[cBuyer]),
      warehouse: text(r[cWh]),
      zone: text(r[cZone]),
      batch: text(r[cBatch]),
      outturn: text(r[cOut]).toUpperCase(),
      grade: text(r[cGrade]),
      secondaryBasket: text(r[cBasket]),
      units: num(r[cUnits]),
      kg: num(r[cQty]),
      ticket: text(r[cTicket]),
    });
  }
  return out;
}

/** The report's Date From / Date To window, read from the header block above the table. */
function dispatchWindow(rows: Cell[][]): { from?: string; to?: string } {
  const label = (name: string) => {
    const r = rows.find((row) => row?.some((c) => /^date (from|to):?$/i.test(text(c))) && text(row[0]).toLowerCase().startsWith(`date ${name}`));
    return r ? toISODate(r[1]) || undefined : undefined;
  };
  return { from: label("from"), to: label("to") };
}

/** Reads the Commodity Dispatch Summary workbook. */
export async function readDispatchSummary(file: File): Promise<DispatchUpload> {
  // The worker-free build: the Power Apps player won't run Web Workers (see src/vendor/fflate-sync.ts).
  const { default: readXlsxFile } = await import("read-excel-file/universal");
  const sheets = (await readXlsxFile(file)) as unknown as { sheet: string; data: Cell[][] }[];
  for (const s of sheets) {
    const lines = parseDispatchSummary(s.data);
    if (lines) {
      if (!lines.length) throw new Error(`${file.name} has no dispatch lines.`);
      return { file: file.name, ...dispatchWindow(s.data), lines };
    }
  }
  throw new Error(`${file.name} doesn't look like XBS's Commodity Dispatch Summary (no "DC Type" and "Contract No." columns).`);
}
