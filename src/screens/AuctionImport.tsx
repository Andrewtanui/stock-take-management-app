import { useRef, useState } from "react";
import { CircleAlert, CircleCheck, CircleX, FileSpreadsheet, Upload } from "lucide-react";
import { readAuction, type AuctionUpload } from "../data/auction-purchases-parse";
import { SITES } from "../data/repository";
import { useStore } from "../data/store";
import { Chip, n } from "../ui/kit";

/**
 * Auction purchase list for the active stock take: the "Auction NN template - basket allocations"
 * workbook ("template" sheet) — one row per lot bought at a Nairobi Coffee Exchange sale, with the
 * third-party warehouse it sits in. Saved to Dataverse (create-only, once per stock take); feeds the
 * "auction in dispatch" reconciling rule from the actual purchase list.
 */
export default function AuctionImport({ allowed }: { allowed: boolean }) {
  const store = useStore();
  const picker = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<AuctionUpload | null>(null);
  const [saleDate, setSaleDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [saved, setSaved] = useState(false);
  const st = store.stockTake;
  const lots = upload?.lots ?? [];
  const bags = lots.reduce((s, l) => s + l.bags, 0);
  const outturns = new Set(lots.map((l) => l.outturn.toUpperCase())).size;
  const warehouses = [...new Set(lots.map((l) => l.warehouse.split("--")[0].trim()).filter(Boolean))];
  const tpCodes = SITES.filter((s) => s.thirdParty).map((s) => s.code);
  const nonTp = warehouses.filter((w) => !tpCodes.some((c) => w.toUpperCase().includes(c)));

  const choose = async (list: FileList | null) => {
    if (!list?.length) return;
    setReading(true);
    setError(null);
    setSaved(false);
    try {
      const up = await readAuction(list[0]);
      setUpload(up);
      setSaleDate(up.saleDate ?? "");
    } catch (e) {
      setUpload(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
      if (picker.current) picker.current.value = "";
    }
  };

  const checks = [
    { ok: !!st, label: "A stock take to reconcile", detail: st ? `Loaded for ${st.title}.` : "Start the stock take first; the lots are loaded for it.", block: !st },
    { ok: !!upload?.sale, label: "Sale identified", detail: upload?.sale ? `Sale ${upload.sale}.` : "No sale number found in the file.", block: !!upload && !upload.sale },
    { ok: !!saleDate, label: "Sale date", detail: saleDate ? `Bought ${saleDate}${upload?.saleDate ? " (from the file)" : ""}.` : "Set the sale date below — the weekly position needs it to know which week a lot was bought.", block: !!upload && !saleDate },
    { ok: lots.length > 0, label: "Lots found", detail: `${n(lots.length)} lots · ${n(outturns)} outturns · ${n(Math.round(bags))} bags.` },
    {
      ok: nonTp.length === 0,
      label: "Third-party warehouses",
      detail: nonTp.length ? `Unexpected warehouse(s): ${nonTp.join(", ")}. Auction coffee lands at a third party first.` : warehouses.length ? `All at third parties: ${warehouses.join(", ")}.` : "No warehouse column read.",
    },
  ];

  return (
    <section className="panel">
      <div className="row-between">
        <h2 className="h3">Auction purchases (template)</h2>
        {saved ? <Chip tone="ok">Loaded</Chip> : <Chip tone="neutral">Not loaded</Chip>}
      </div>
      <p className="muted small">
        The "Auction NN template - basket allocations" workbook's <strong>template</strong> sheet: each lot bought at a Nairobi Coffee Exchange sale, with
        the third-party warehouse it sits in. Saved once per stock take and never changed. It feeds the "auction in dispatch" reconciling rule.
      </p>

      {allowed && (
        <div className="drop">
          <Upload size={28} aria-hidden />
          <p>
            The <strong>auction template</strong> workbook (e.g. "Auction 08 template - basket allocations.xlsx"). The whole file is one sale.
          </p>
          <input ref={picker} type="file" accept=".xlsx" hidden onChange={(e) => choose(e.target.files)} />
          <button className="btn" disabled={reading} onClick={() => picker.current?.click()}>
            {reading ? "Reading…" : "Choose the file"}
          </button>
        </div>
      )}
      {error && <p className="readonly">{error}</p>}
      {saved && (
        <p className="readonly ok">
          <CircleCheck size={16} aria-hidden /> Loaded {n(lots.length)} auction purchase lots (sale {upload?.sale}).
        </p>
      )}
      {upload && !saved && (
        <ul className="file-list">
          <li>
            <FileSpreadsheet size={18} aria-hidden /> {upload.file} · sale {upload.sale}
          </li>
        </ul>
      )}

      {lots.length > 0 && !saved && (
        <>
          <div className="stats">
            <div className="stat">
              <div className="stat-label">Lots</div>
              <div className="stat-value">{n(lots.length)}</div>
              <div className="stat-note">{n(outturns)} outturns</div>
            </div>
            <div className="stat">
              <div className="stat-label">Bags bought</div>
              <div className="stat-value">{n(Math.round(bags))}</div>
              <div className="stat-note">sale {upload?.sale}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Third parties</div>
              <div className="stat-value">{n(warehouses.length)}</div>
              <div className="stat-note">{warehouses.join(", ") || "—"}</div>
            </div>
          </div>
          <ul className="check-list">
            {checks.map((c) => (
              <li key={c.label}>
                <div className="check-row">
                  {c.ok ? <CircleCheck className="ic-ok" size={20} aria-label="Passed" /> : c.block ? <CircleX className="ic-crit" size={20} aria-label="Failed" /> : <CircleAlert className="ic-warn" size={20} aria-label="Warning" />}
                  <span className="check-text">
                    <strong>{c.label}</strong>
                    <span className="muted small">{c.detail}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <div className="field" style={{ marginTop: 8 }}>
            <label htmlFor="auction-saledate">
              <strong>Sale date</strong> <span className="muted small">— when the sale was held (the weekly position buckets purchases by it)</span>
            </label>
            <input id="auction-saledate" type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} />
            {upload?.saleDate && <span className="muted small"> Prefilled from the file name — change it if the date is wrong.</span>}
          </div>
          {allowed && (
            <button
              className="btn btn-primary"
              disabled={!st || store.setup || !!progress || !saleDate}
              onClick={async () => {
                const ok = await store.importAuctionLots({ ...upload!, saleDate }, (d, total) => setProgress({ done: d, total }));
                setProgress(null);
                if (ok) setSaved(true);
              }}
            >
              {progress ? `Loading… ${n(progress.done)} of ${n(progress.total)} lots` : !saleDate ? "Set the sale date to load" : "Load the auction purchase lots"}
            </button>
          )}
        </>
      )}
    </section>
  );
}
