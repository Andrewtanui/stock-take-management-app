import { useMemo, useState } from "react";
import { Download, FileBarChart } from "lucide-react";
import { exportReport } from "../data/excel";
import { REPORTS, type Col, type ReportInput, type ReportOut, type Row } from "../data/reports";
import { useStore } from "../data/store";
import type { XbsLine } from "../data/types";
import { Dialog, PageHead, n } from "../ui/kit";

export default function Reports() {
  const store = useStore();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const stockTake = store.stockTakes[0]?.title ?? "Stock take";
  const input: ReportInput = {
    counts: store.counts,
    stacks: store.stacks,
    exceptions: store.exceptions,
    issues: store.issues,
    variances: store.variances,
    signatures: store.signatures,
    chain: store.chain.map((g) => ({ gate: g.gate, tier: g.tier, signs: g.signs, signer: store.signerOf(g.gate).name })),
    stockTake,
  };

  const download = async (id: string) => {
    const r = REPORTS.find((x) => x.id === id)!;
    setBusy(id);
    try {
      await exportReport(r.name, stockTake, r.build(input));
      store.flash(`${r.name} downloaded as Excel.`);
    } catch (e) {
      store.flash(`Couldn't create the Excel file: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page">
      <PageHead
        title="Reports"
        sub={`Standard reports for ${stockTake}, built from the live counts and XBS. Each opens on screen and downloads as Excel; Power BI runs the full suite on the same data.`}
      />
      <ul className="report-grid">
        {REPORTS.map((r) => (
          <li key={r.id} className="card">
            <FileBarChart size={22} aria-hidden className="ic-brand" />
            <strong>{r.name}</strong>
            <span className="muted small">{r.what}</span>
            <div className="btn-row">
              <button className="btn btn-sm" onClick={() => setOpen(r.id)}>
                Open
              </button>
              <button className="btn btn-sm" disabled={busy === r.id} onClick={() => download(r.id)}>
                <Download size={14} aria-hidden /> {busy === r.id ? "Preparing…" : "Excel"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {open && <Preview id={open} input={input} onClose={() => setOpen(null)} onDownload={() => download(open)} busy={busy === open} />}
    </div>
  );
}

/** XBS-line export columns, for a single import's download (its two reports). */
const XBS_COLS: Col[] = [
  { key: "wh", label: "Warehouse", kind: "text" },
  { key: "zone", label: "Location", kind: "text" },
  { key: "batch", label: "Batch", kind: "text" },
  { key: "outturn", label: "Outturn", kind: "text" },
  { key: "grade", label: "Grade", kind: "text" },
  { key: "basket", label: "Basket", kind: "text" },
  { key: "bags", label: "Bags", kind: "int" },
  { key: "pocketkg", label: "Pocket kg", kind: "num1" },
  { key: "units", label: "Units", kind: "int" },
  { key: "kg", label: "Kg", kind: "num1" },
  { key: "days", label: "Days in stock", kind: "int" },
];
const xbsRow = (l: XbsLine): Row => ({ wh: l.wh, zone: l.z ?? "", batch: l.b, outturn: l.o, grade: l.i, basket: l.bc ?? "", bags: l.bg, pocketkg: l.pk, units: l.u, kg: l.kg, days: l.d ?? "" });

function Preview({ id, input, onClose, onDownload, busy }: { id: string; input: ReportInput; onClose: () => void; onDownload: () => void; busy: boolean }) {
  const store = useStore();
  const report = REPORTS.find((r) => r.id === id)!;
  const out: ReportOut = useMemo(() => report.build(input), [report]);
  const isImports = id === "imports";
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const stockTake = store.stockTakes[0]?.title ?? "Stock take";

  // Per-import download: fetch that upload's XBS lines and write its two reports (Warehouse + Blocked).
  const downloadImport = async (importName: string) => {
    setBusyRow(importName);
    try {
      const lines = await store.loadImportLines(importName);
      if (!lines.length) {
        store.flash(`No stored lines for ${importName}.`);
        return;
      }
      await exportReport(`XBS import ${importName}`, stockTake, {
        note: `XBS upload ${importName}, as loaded. Warehouse and Blocked for Processing stock on their own sheets.`,
        tables: [
          { title: "Warehouse", columns: XBS_COLS, rows: lines.filter((l) => l.t === "W").map(xbsRow) },
          { title: "Blocked for Processing", columns: XBS_COLS, rows: lines.filter((l) => l.t === "B").map(xbsRow) },
        ],
      });
      store.flash(`${importName} downloaded as Excel.`);
    } catch (e) {
      store.flash(`Couldn't download ${importName}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyRow(null);
    }
  };

  return (
    <Dialog title={report.name} onClose={onClose} wide>
      {out.note && <p className="muted small">{out.note}</p>}
      {out.tables.map((t, i) => (
        <section key={i} className="report-table">
          {t.title && <h3 className="h3">{t.title}</h3>}
          {t.rows.length ? (
            <div className="table-wrap scroll-y">
              <table className="table table-tight">
                <thead>
                  <tr>
                    {t.columns.map((c) => (
                      <th key={c.key} className={c.kind && c.kind !== "text" ? "num" : undefined}>
                        {c.label}
                      </th>
                    ))}
                    {isImports && <th className="num">Download</th>}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.slice(0, 500).map((r, j) => (
                    <tr key={j}>
                      {t.columns.map((c) => (
                        <Cell key={c.key} col={c} row={r} />
                      ))}
                      {isImports && (
                        <td className="num">
                          <button className="btn btn-sm" disabled={busyRow === String(r.id)} onClick={() => downloadImport(String(r.id))}>
                            <Download size={14} aria-hidden /> {busyRow === String(r.id) ? "Preparing…" : "Excel"}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {t.total && (
                    <tr className="total">
                      {t.columns.map((c) => (
                        <Cell key={c.key} col={c} row={t.total!} />
                      ))}
                      {isImports && <td />}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">Nothing to show yet.</p>
          )}
          {t.rows.length > 500 && <p className="muted small">Showing the first 500 of {n(t.rows.length)} rows; the Excel file has them all.</p>}
        </section>
      ))}
      <div className="btn-row">
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={onDownload}>
          <Download size={14} aria-hidden /> {busy ? "Preparing…" : "Download Excel"}
        </button>
      </div>
    </Dialog>
  );
}

function Cell({ col, row }: { col: Col; row: Row }) {
  const numeric = !!col.kind && col.kind !== "text";
  let v = row[col.key];
  if (v === undefined || v === "") return <td className={numeric ? "num" : undefined}>{numeric ? "—" : ""}</td>;
  if (typeof v !== "number" || !numeric) return <td>{String(v)}</td>;
  if (Math.abs(v) < 0.05 && col.kind !== "pct") v = 0; // rounding noise, not "-0.0"
  const text = col.kind === "pct" ? `${(v * 100).toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : n(v, col.kind === "num1" ? 1 : 0);
  return <td className={"num" + (col.key === "diff" && v < -0.05 ? " t-crit" : "")}>{text}</td>;
}
