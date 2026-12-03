import { useState } from "react";
import { Download, Info } from "lucide-react";
import { allLines, SITES } from "../data/repository";
import { bridgeProposals } from "../data/bridge-proposals";
import { weeklyPosition } from "../data/weekly-position";
import { exportReport } from "../data/excel";
import type { ColKind } from "../data/reports";
import { useStore } from "../data/store";
import { Code, PageHead, Stat, n, signed } from "../ui/kit";

const N: ColKind = "num1";

/**
 * Weekly position (rolling mass balance) — Phase 1b.
 * Expected = opening (last confirmed physical) + purchases − 537 sales ± transfers, by warehouse,
 * compared with the current physical and XBS. Per-outturn drill is the next step.
 */
export default function WeeklyPosition() {
  const store = useStore();
  const [asOf, setAsOf] = useState<string>(store.kpiCountDate ?? "");
  const [openWh, setOpenWh] = useState<string | null>(null);

  const proposals = bridgeProposals({
    cutOff: store.kpiCountDate,
    comtras: store.comtras?.lines,
    journal: store.contractJournal?.lines,
    shipments: store.shipments?.lines,
    xbsStuffing: store.xbsStuffing?.rows,
    subProducts: store.subProducts?.rows,
    counts: store.counts,
    variances: store.variances,
    lines: allLines(),
    sites: SITES,
    items: store.reconItems,
    basketCodes: new Set(store.baskets.map((b) => b.code)),
  });

  const pos = weeklyPosition({
    asOf: asOf || undefined,
    openingFrom: store.openingFrom,
    openingDate: store.openingDate,
    opening: store.opening,
    counts: store.counts,
    xbs: allLines(),
    directLots: store.directLots?.lots,
    transferLines: store.transferLines,
    sales537: store.contractJournal?.lines,
    proposals,
    baskets: store.baskets,
    sites: SITES.map((s) => ({ code: s.code, name: s.name, short: s.short })),
  });

  const t = pos.totals;
  const hasCounts = store.counts.length > 0 || pos.hasOpening;
  const stockTake = store.stockTake?.title ?? store.stockTakes[0]?.title ?? "Stock take";
  // No physical count for this period (a between-counts week): roll the opening forward and compare with XBS only.
  const noCount = pos.hasOpening && store.counts.length === 0;
  const phys = (v: number) => (noCount ? "—" : n(v, 0));

  const download = () => {
    const whCols = [
      { key: "name", label: "Warehouse", kind: "text" as ColKind },
      { key: "opening", label: "Opening", kind: N },
      { key: "purchases", label: "+ Purchases", kind: N },
      { key: "transfers", label: "± Transfers", kind: N },
      { key: "sales", label: "− 537 (Ibero)", kind: N },
      { key: "expected", label: "Expected", kind: N },
      { key: "physical", label: "Physical", kind: N },
      { key: "xbs", label: "XBS", kind: N },
    ];
    exportReport("Weekly position", stockTake, {
      note: `60 kg equivalents. Opening from ${pos.openingFrom ?? "—"}; movements in the period up to ${asOf || "the count date"}. 537 sales count only when tied to an Ibero lot; all BRIC/company 537 sales this period = ${n(pos.company537, 0)}.`,
      tables: [
        {
          title: "Waterfall",
          columns: [{ key: "label", label: "Movement", kind: "text" as ColKind }, { key: "bags", label: "60 kg bags", kind: N }],
          rows: pos.waterfall.map((w) => ({ label: w.label, bags: w.bags })),
        },
        {
          title: "By warehouse",
          columns: whCols,
          rows: pos.warehouses.map((w) => ({ ...w, sales: -w.sales })),
          total: { name: "Total", opening: t.opening, purchases: t.purchases, transfers: t.transfers, sales: -t.sales, expected: t.expected, physical: t.physical, xbs: t.xbs },
        },
        {
          title: "By outturn",
          columns: [
            { key: "wh", label: "Warehouse", kind: "text" as ColKind },
            { key: "outturn", label: "Outturn", kind: "text" as ColKind },
            { key: "opening", label: "Opening", kind: N },
            { key: "transfers", label: "± Transfers", kind: N },
            { key: "sales", label: "− 537", kind: N },
            { key: "expected", label: "Expected", kind: N },
            { key: "physical", label: "Physical", kind: N },
            { key: "xbs", label: "XBS", kind: N },
            { key: "gap", label: "Exp − Phys", kind: N },
          ],
          rows: pos.cells
            .slice()
            .sort((a, b) => (a.wh < b.wh ? -1 : a.wh > b.wh ? 1 : b.expected - a.expected))
            .map((c) => ({ wh: c.wh, outturn: c.outturn, opening: c.opening, transfers: c.transfers, sales: -c.sales, expected: c.expected, physical: c.physical, xbs: c.xbs, gap: Math.round((c.expected - c.physical) * 10) / 10 })),
        },
        {
          title: "By basket",
          columns: [
            { key: "primary", label: "Primary basket", kind: "text" as ColKind },
            { key: "physical", label: "Physical", kind: N },
            { key: "xbs", label: "XBS", kind: N },
            { key: "variance", label: "Physical − XBS", kind: N },
          ],
          rows: pos.baskets.map((b) => ({ primary: b.primary, physical: b.physical, xbs: b.xbs, variance: b.variance })),
        },
      ],
    }).then(
      () => store.flash("Weekly position exported as Excel."),
      (e) => store.flash(`Couldn't create the Excel file: ${e instanceof Error ? e.message : String(e)}`),
    );
  };

  return (
    <div className="page">
      <PageHead
        title="Weekly position"
        sub="Rolling mass-balance book position in 60 kg equivalents. Expected = opening (last confirmed physical) + direct purchases − 537 sales ± transfers, compared with the current physical and XBS. 537 sales are placed to a warehouse via the sales-contract link; anything unplaced sits in Unallocated."
        actions={
          <div className="field-inline">
            <label className="field-inline">
              <span className="muted small">As of</span>
              <input type="date" className="input input-sm" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
            </label>
            <button className="btn" onClick={download} disabled={!hasCounts}>
              <Download size={18} aria-hidden /> Export to Excel
            </button>
          </div>
        }
      />

      {!pos.hasOpening && (
        <section className="panel">
          <p className="muted">
            <Info size={14} aria-hidden /> No prior completed stock take was found, so there's no opening baseline to roll from — the expected position equals purchases − sales ± transfers only. Pick a take that follows a completed one (e.g. October after September).
          </p>
        </section>
      )}

      {!hasCounts ? (
        <section className="panel">
          <p className="muted">No data for {stockTake}. Open a counted stock take (e.g. October) to see its position.</p>
        </section>
      ) : (
        <>
          {noCount && (
            <div className="callout callout-info" role="status">
              <Info size={16} aria-hidden />
              <span>
                <strong>No physical count for this period.</strong> This is the projected book position — the last completed count rolled forward by the movements up to the as-of date — compared with XBS. Run a count to compare against physical.
              </span>
            </div>
          )}

          <div className="stats">
            <Stat label="Expected position" value={n(t.expected, 0)} note={`opening ${n(t.opening, 0)} + moves`} />
            {noCount ? (
              <>
                <Stat label="XBS book" value={n(t.xbs, 0)} note="60 kg bags" />
                <Stat label="Expected − XBS" value={signed(t.expected - t.xbs, 0)} note="60 kg bags" tone={Math.abs(t.expected - t.xbs) < 1 ? "ok" : "warn"} />
              </>
            ) : (
              <>
                <Stat label="Current physical" value={n(t.physical, 0)} note="60 kg bags counted" />
                <Stat label="Expected − physical" value={signed(t.expected - t.physical, 0)} note="60 kg bags" tone={Math.abs(t.expected - t.physical) < 1 ? "ok" : "warn"} />
                <Stat label="Expected − XBS" value={signed(t.expected - t.xbs, 0)} note="60 kg bags" tone={Math.abs(t.expected - t.xbs) < 1 ? "ok" : "warn"} />
              </>
            )}
          </div>

          <section className="panel">
            <h2 className="h3">Movement waterfall{pos.openingFrom ? ` · opening from ${pos.openingFrom}` : ""}</h2>
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {pos.waterfall.filter((w) => !(noCount && w.label === "Current physical")).map((w) => (
                    <tr key={w.label} className={w.kind === "total" ? "total" : ""}>
                      <td>{w.label}</td>
                      <td className="num">{w.kind === "move" ? signed(w.bags, 0) : n(w.bags, 0)}</td>
                    </tr>
                  ))}
                  {pos.company537 > 0 && (
                    <tr>
                      <td className="muted">Memo: all 537 sales this period (BRIC/company — not from Ibero stock)</td>
                      <td className="num muted">{n(pos.company537, 0)}</td>
                    </tr>
                  )}
                  {pos.afloat > 0 && (
                    <tr>
                      <td className="muted">Memo: afloat (stuffed, not invoiced — still in XBS)</td>
                      <td className="num muted">{n(pos.afloat, 0)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <h2 className="h3">By warehouse</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Warehouse</th>
                    <th className="num">Opening</th>
                    <th className="num">+ Purch.</th>
                    <th className="num">± Transf.</th>
                    <th className="num">− 537</th>
                    <th className="num">Expected</th>
                    <th className="num">Physical</th>
                    <th className="num">XBS</th>
                  </tr>
                </thead>
                <tbody>
                  {pos.warehouses.map((w) => (
                    <tr key={w.wh} className={"clickable" + (openWh === w.wh ? " row-open" : "")} onClick={() => setOpenWh(openWh === w.wh ? null : w.wh)}>
                      <td>
                        {openWh === w.wh ? "▾ " : "▸ "}
                        {w.wh === "UNALLOC" ? <span className="muted">Unallocated</span> : <><Code>{w.wh}</Code> {w.name}</>}
                        <span className="muted small"> · {w.outturns} outturns</span>
                      </td>
                      <td className="num">{n(w.opening, 0)}</td>
                      <td className="num">{signed(w.purchases, 0)}</td>
                      <td className="num">{signed(w.transfers, 0)}</td>
                      <td className="num">{signed(-w.sales, 0)}</td>
                      <td className="num">{n(w.expected, 0)}</td>
                      <td className="num">{phys(w.physical)}</td>
                      <td className="num">{n(w.xbs, 0)}</td>
                    </tr>
                  ))}
                  <tr className="total">
                    <td>Total</td>
                    <td className="num">{n(t.opening, 0)}</td>
                    <td className="num">{signed(t.purchases, 0)}</td>
                    <td className="num">{signed(t.transfers, 0)}</td>
                    <td className="num">{signed(-t.sales, 0)}</td>
                    <td className="num">{n(t.expected, 0)}</td>
                    <td className="num">{phys(t.physical)}</td>
                    <td className="num">{n(t.xbs, 0)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {openWh && (() => {
            const cells = pos.cells.filter((c) => c.wh === openWh).sort((a, b) => b.expected - a.expected || Math.abs(b.expected - b.physical) - Math.abs(a.expected - a.physical));
            const w = pos.warehouses.find((x) => x.wh === openWh);
            return (
              <section className="panel">
                <h2 className="h3">Outturns in {openWh === "UNALLOC" ? "Unallocated" : w?.name ?? openWh} <span className="muted small">· {cells.length}</span></h2>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Outturn</th>
                        <th className="num">Opening</th>
                        <th className="num">± Transf.</th>
                        <th className="num">− 537</th>
                        <th className="num">Expected</th>
                        <th className="num">Physical</th>
                        <th className="num">XBS</th>
                        <th className="num">Exp − Phys</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cells.map((c) => (
                        <tr key={c.outturn}>
                          <td><Code>{c.outturn || "—"}</Code></td>
                          <td className="num">{n(c.opening, 0)}</td>
                          <td className="num">{signed(c.transfers, 0)}</td>
                          <td className="num">{signed(-c.sales, 0)}</td>
                          <td className="num">{n(c.expected, 0)}</td>
                          <td className="num">{phys(c.physical)}</td>
                          <td className="num">{n(c.xbs, 0)}</td>
                          <td className="num">{noCount ? "—" : signed(c.expected - c.physical, 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })()}

          <section className="panel">
            <h2 className="h3">By basket (Finance)</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Primary basket</th>
                    <th className="num">Physical</th>
                    <th className="num">XBS book</th>
                    <th className="num">Physical − XBS</th>
                  </tr>
                </thead>
                <tbody>
                  {pos.baskets.map((b) => (
                    <tr key={b.primary}>
                      <td>{b.primary}</td>
                      <td className="num">{phys(b.physical)}</td>
                      <td className="num">{n(b.xbs, 0)}</td>
                      <td className="num">{noCount ? "—" : signed(b.variance, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <p className="muted small">
            <Info size={14} aria-hidden /> Phase 1b: opening rolls from the last confirmed physical and 537 sales are placed per warehouse via the sales-contract link. Next: allocate sales to outturn for the outturn-level drill, and weekly (no-count) running between monthly counts.
          </p>
        </>
      )}
    </div>
  );
}
