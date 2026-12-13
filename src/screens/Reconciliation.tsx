import { useState } from "react";
import { ChevronRight, Download, Info } from "lucide-react";
import { basketLines, bricBridge, threeWay, type ReconInput, type ReconRow } from "../data/recon";
import { exportStockTakeResults } from "../data/results-export";
import { AFLOAT_DEFAULT, afloatShipments } from "../data/afloat";
import BricBridge from "./BricBridge";
import BricContracts from "./BricContracts";
import AfloatPanel from "./AfloatPanel";
import XbsCorrections from "./XbsCorrections";
import SubProductsPanel from "./SubProductsPanel";
import { SITES, TARGET_PCT, allLines } from "../data/repository";
import { useStore } from "../data/store";
import { Chip, Code, Diff, PageHead, n, signed } from "../ui/kit";

/** Average coffee value for value-at-risk (Kenya Variables sheet, setting AvgValueUsdPerTonne). */
const USD_PER_TONNE = 7383;
const pct = (x: number) => `${n(x * 100, 0)}%`;

export default function Reconciliation() {
  const store = useStore();
  const input: ReconInput = { counts: store.counts, stacks: store.stacks, baskets: store.baskets };
  const { primary, secondary, hasComtras, totals } = threeWay(input);
  const [pb, setPb] = useState<string | null>(null);
  const bridge = bricBridge(input, store.reconItems);
  const [sb, setSb] = useState<string | null>(null);
  const [onlyDiff, setOnlyDiff] = useState(false);

  const compared = totals.xbs > 0 || totals.physical > 0;
  const netEqWhole = totals.physicalPack - totals.xbsWholePack;
  const net = totals.xbsWholePack ? (netEqWhole / totals.xbsWholePack) * 100 : 0;
  const differs = (r: ReconRow) => Math.abs(r.physical - r.xbs) >= 0.05 || (r.comtras !== undefined && Math.abs(r.comtras - r.xbsWhole) >= 0.05);

  const rows = pb ? secondary.filter((s) => s.primary === pb) : primary;
  const shown = onlyDiff ? rows.filter(differs) : rows;
  const sbRow = secondary.find((s) => s.key === sb);
  const stockTake = store.stockTakes[0]?.title ?? "Stock take";

  // Coffee afloat shipment detail (counted groups) for the export's "Coffee afloat" sheet, when the
  // shipment tracker and 537 journal are loaded.
  const afloatRows = (() => {
    const sh = store.shipments, jr = store.contractJournal, cut = store.kpiCountDate;
    if (!sh || !jr || !cut) return undefined;
    const r = afloatShipments(sh.lines, jr.lines, cut, 2, store.xbsStuffing?.rows ?? []);
    return r.rows.filter((row) => AFLOAT_DEFAULT.includes(row.group) && row.afloat > 0);
  })();

  const downloadResults = () =>
    exportStockTakeResults({
      stockTake,
      periodISO: store.kpiCountDate,
      input,
      lines: allLines(),
      counts: store.counts,
      comtras: store.comtras?.lines,
      afloat: afloatRows,
      reconItems: store.reconItems,
      sites: SITES,
    }).then(
      () => store.flash("Stock take results workbook downloaded."),
      (e) => store.flash(`Couldn't create the results workbook: ${e instanceof Error ? e.message : String(e)}`),
    );

  return (
    <div className="page">
      <PageHead
        title="Three-way reconciliation"
        sub="Physical count vs XBS vs Comtras in 60 kg equivalents, matched at outturn and rolled up to secondary and primary basket. Only stock that has been counted is compared; the rest shows as not counted."
        actions={
          <button className="btn btn-primary" onClick={downloadResults}>
            <Download size={18} aria-hidden /> Export stock take results
          </button>
        }
      />

      <div className="stats">
        <div className="stat">
          <div className="stat-label">Net variance, physical vs XBS</div>
          <div className={"stat-value " + (!compared ? "" : Math.abs(net) <= TARGET_PCT ? "t-ok" : "t-crit")}>{compared ? `${signed(net, 2)}%` : "—"}</div>
          <div className="stat-note">{compared ? `Target within ±${TARGET_PCT}% · on ${pct(totals.cover)} of XBS` : "Nothing counted and submitted yet"}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Net (Finance basis)</div>
          <div className="stat-value">{compared ? signed(netEqWhole, 1) : "—"}</div>
          <div className="stat-note">
            Physical (Finance) vs XBS whole · gross {n(totals.grossWhole, 1)} · {n(totals.physicalPack, 1)} of {n(totals.xbsWholePack, 1)}
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">BRIC vs Ibero, unexplained</div>
          <div className="stat-value">{bridge ? signed(bridge.position.physical, 1) : "No data"}</div>
          <div className="stat-note">{bridge ? `Of a BRIC total of ${n(bridge.bric, 0)} bags · after reconciling items` : "No Comtras P526 loaded yet"}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Value at risk</div>
          <div className="stat-value">${n((totals.gross * 60 * USD_PER_TONNE) / 1000 / 1000, 0)}k</div>
          <div className="stat-note">Gross difference at ${n(USD_PER_TONNE)}/t average</div>
        </div>
      </div>

      {!hasComtras && (
        <p className="callout callout-warn">
          <Info size={16} aria-hidden /> Comtras columns stay empty until a Comtras extract is loaded. They are never filled with a copy of XBS.
        </p>
      )}

      <nav className="crumbs" aria-label="Drill-down">
        <button className="link" onClick={() => (setPb(null), setSb(null))}>
          All baskets
        </button>
        {pb && (
          <>
            <ChevronRight size={16} aria-hidden />
            <button className="link" onClick={() => setSb(null)}>
              {pb}
            </button>
          </>
        )}
        {sbRow && (
          <>
            <ChevronRight size={16} aria-hidden />
            <span>{sbRow.label}</span>
          </>
        )}
        <label className="check-line push">
          <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> Only rows with a difference
        </label>
      </nav>

      {!sb ? (
        <div className="table-wrap">
          <table className="table table-select">
            <thead>
              <tr>
                <th>{pb ? "Secondary basket" : "Primary basket"}</th>
                <th className="num">XBS, whole</th>
                <th className="num">XBS Whole (Finance)</th>
                <th className="num">Physical, 60 kg eq</th>
                <th className="num">Physical (Finance)</th>
                <th className="num">Physical − XBS</th>
                <th className="num">Coverage</th>
                <th className="num">Comtras</th>
                <th className="num">Comtras − XBS</th>
                <th aria-hidden />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={r.key}
                  tabIndex={0}
                  onClick={() => (pb ? setSb(r.key) : setPb(r.key))}
                  onKeyDown={(e) => e.key === "Enter" && (pb ? setSb(r.key) : setPb(r.key))}
                >
                  <td>{r.key === "—" ? <Chip tone="crit">No basket</Chip> : r.label}</td>
                  <Cells r={r} />
                  <td>
                    <ChevronRight size={16} aria-hidden />
                  </td>
                </tr>
              ))}
              <tr className="total">
                <td>Total{pb ? ` ${pb}` : ""}</td>
                <Cells r={totalRow(rows, hasComtras)} />
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <Lines input={input} basket={sb} onlyDiff={onlyDiff} />
      )}
      <BricBridge input={input} />
      <BricContracts />
      <AfloatPanel />
      <SubProductsPanel />
      <XbsCorrections />

      <p className="muted small">
        Physical comes from submitted count lines (a recount replaces the first count). XBS is the snapshot the stock take was set up from, Warehouse plus Blocked for
        Processing. Baskets follow the current basket mapping.
      </p>
    </div>
  );
}

function Cells({ r }: { r: ReconRow }) {
  const counted = r.xbs > 0 || r.physical > 0;
  return (
    <>
      <td className="num">{n(r.xbsWhole, 1)}</td>
      <td className="num">{n(r.xbsWholePack ?? r.xbsWhole, 1)}</td>
      <td className="num">{counted ? n(r.physical, 1) : "—"}</td>
      <td className="num">{counted ? n(r.physicalPack ?? r.physical, 1) : "—"}</td>
      <td className="num">{counted ? <Diff value={(r.physicalPack ?? r.physical) - (r.xbsWholePack ?? r.xbsWhole)} d={1} /> : "—"}</td>
      <td className="num">{pct(r.cover)}</td>
      <td className="num">{r.comtras === undefined ? "—" : n(r.comtras, 1)}</td>
      <td className="num">{r.comtras === undefined ? "—" : <Diff value={r.comtras - r.xbsWhole} d={1} />}</td>
    </>
  );
}

function Lines({ input, basket, onlyDiff }: { input: ReconInput; basket: string; onlyDiff: boolean }) {
  const all = basketLines(input, basket);
  const ls = onlyDiff ? all.filter((r) => Math.abs(r.physical - r.xbs) >= 0.05) : all;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Outturn</th>
            <th>Grade</th>
            <th>Where</th>
            <th className="num">Physical</th>
            <th className="num">XBS (whole lot)</th>
            <th className="num">Difference</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          {ls.slice(0, 120).map((r, i) => (
            <tr key={i}>
              <td>
                <Code>{r.outturn}</Code>
              </td>
              <td>{r.grade}</td>
              <td className="muted">{r.where}</td>
              <td className="num">{r.counted ? n(r.physical, 1) : "—"}</td>
              <td className="num">{r.xbs > 0 ? n(r.xbs, 1) : "—"}</td>
              <td className="num">{r.counted || r.xbs > 0 ? <Diff value={r.physical - r.xbs} d={1} /> : "—"}</td>
              <td className="muted small">{r.note}</td>
            </tr>
          ))}
          {!ls.length && (
            <tr>
              <td colSpan={7} className="muted">
                No differences in this basket.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {ls.length > 120 && <p className="muted small pad">Showing 120 of {ls.length}, biggest differences first. Tick "Only rows with a difference" to narrow.</p>}
    </div>
  );
}

function totalRow(rows: ReconRow[], hasComtras: boolean): ReconRow {
  const xbsWhole = sum(rows, (r) => r.xbsWhole);
  const xbs = sum(rows, (r) => r.xbs);
  return {
    key: "total",
    label: "Total",
    xbsWhole,
    xbsWholePack: sum(rows, (r) => r.xbsWholePack ?? 0),
    xbs,
    physical: sum(rows, (r) => r.physical),
    physicalPack: sum(rows, (r) => r.physicalPack ?? 0),
    comtras: hasComtras ? sum(rows, (r) => r.comtras ?? 0) : undefined,
    cover: xbsWhole ? xbs / xbsWhole : 0,
  };
}

const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
