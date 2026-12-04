import { useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, FileText, Keyboard, Upload } from "lucide-react";
import { readThirdPartyCountPdf, type TPCountUpload } from "../data/thirdparty-parse";
import type { TPExpectedLot, TPImportResult } from "../data/source/types";
import type { SiteCode } from "../data/types";
import { useStore } from "../data/store";
import { Chip, n } from "../ui/kit";

/**
 * Physical count import › Third-party warehouse report. Two ways to load a third party's stock:
 *  • Upload PDF — a warehouse that sends a real text report (e.g. Maxa); it is parsed automatically.
 *  • Enter manually — a scanned report (KCCE, Mitchel Cotts): pick the warehouse, tick the lots it
 *    confirms present (its XBS lots, with their bag/pocket split pre-filled), edit a bag count if it
 *    differs, Load. Either way the count is matched to XBS and Level 1 runs. AGL is NOT here.
 */
export default function ThirdPartyImport({ allowed }: { allowed: boolean }) {
  const store = useStore();
  const picker = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"upload" | "manual">("upload");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TPImportResult | null>(null);

  // Upload
  const [upload, setUpload] = useState<TPCountUpload | null>(null);
  const [reading, setReading] = useState(false);

  // Manual
  const [site, setSite] = useState<SiteCode | "">("");
  const [expected, setExpected] = useState<TPExpectedLot[]>([]);
  const [loadingLots, setLoadingLots] = useState(false);
  const [present, setPresent] = useState<Set<string>>(new Set());
  const [bags, setBags] = useState<Record<string, string>>({}); // what the report says — blank until typed
  const [pocketKg, setPocketKg] = useState<Record<string, string>>({});

  const thirdParties = useMemo(() => store.sites.filter((s) => s.thirdParty && s.code !== "AGL"), [store.sites]);
  const key = (l: { outturn: string; grade: string }) => `${l.outturn}|${l.grade}`;
  const reset = () => {
    setError(null);
    setResult(null);
    setUpload(null);
  };

  const chooseFile = async (list: FileList | null) => {
    if (!list?.length) return;
    const f = list[0];
    if (picker.current) picker.current.value = "";
    setReading(true);
    reset();
    try {
      const u = await readThirdPartyCountPdf(f);
      if (!u) throw new Error(`${f.name} isn't a text report we can read (so far: Maxa). For a scanned report (KCCE, Mitchel Cotts) use "Enter manually".`);
      setUpload(u);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
    }
  };

  const pickSite = async (code: SiteCode | "") => {
    setSite(code);
    reset();
    setExpected([]);
    if (!code) return;
    setLoadingLots(true);
    const lots = await store.thirdPartyExpected(code);
    setLoadingLots(false);
    setExpected(lots);
    setPresent(new Set(lots.map(key)));
    setBags({});
    setPocketKg({});
  };

  const loadUpload = async () => {
    if (!upload) return;
    setBusy(true);
    const r = await store.importThirdPartyCount(upload);
    setBusy(false);
    if (r) setResult(r);
  };

  const loadManual = async () => {
    if (!site) return;
    const siteName = store.sites.find((s) => s.code === site)?.name ?? site;
    const lines = expected
      .filter((l) => present.has(key(l)))
      .map((l) => {
        const k = key(l);
        const b = Math.max(0, Math.round(Number(bags[k]) || 0));
        const pk = Math.max(0, Number(pocketKg[k]) || 0);
        const pb = pk > 0 ? 1 : 0;
        return { outturn: l.outturn, grade: l.grade, bags: b, pocketBags: pb, pocketKg: pk, units: b + pb };
      });
    if (!lines.length) {
      setError("Tick at least one lot that's present.");
      return;
    }
    if (lines.every((l) => l.units === 0)) {
      setError("Type the bags (and any pocket) the report shows for the lots that are present.");
      return;
    }
    setBusy(true);
    const r = await store.importThirdPartyCount({ warehouse: site, warehouseName: siteName, file: `Manual entry — ${site}`, lines });
    setBusy(false);
    if (r) setResult(r);
  };

  const presentCount = expected.filter((l) => present.has(key(l))).length;

  return (
    <section className="panel">
      <div className="row-between">
        <h2 className="h3">Third-party warehouse report</h2>
        <Chip tone="neutral">Stock-balance</Chip>
      </div>
      <p className="muted small">
        A third party's own stamped stock-balance report, loaded as that warehouse's count and matched to its XBS lots so Level 1 confirms what is held.{" "}
        <strong>AGL is counted in the app, not here.</strong> Nothing is written until Load.
      </p>

      {allowed && (
        <span className="seg" role="group" aria-label="How to load the report" style={{ marginBottom: "0.5rem", display: "inline-flex" }}>
          <button type="button" aria-pressed={mode === "upload"} onClick={() => { setMode("upload"); reset(); }}>
            <Upload size={15} aria-hidden /> Upload PDF
          </button>
          <button type="button" aria-pressed={mode === "manual"} onClick={() => { setMode("manual"); reset(); }}>
            <Keyboard size={15} aria-hidden /> Enter manually
          </button>
        </span>
      )}

      {/* ---- Upload mode ---- */}
      {allowed && mode === "upload" && (
        <button type="button" className="btn" disabled={reading} onClick={() => picker.current?.click()}>
          <Upload size={16} aria-hidden /> {reading ? "Reading the report…" : "Choose the warehouse's PDF report"}
          <input ref={picker} type="file" accept=".pdf,application/pdf" hidden onChange={(e) => chooseFile(e.target.files)} />
        </button>
      )}

      {/* ---- Manual mode ---- */}
      {allowed && mode === "manual" && !result && (
        <>
          <label className="field">
            <span className="field-label">Warehouse</span>
            <select className="input" value={site} onChange={(e) => pickSite(e.target.value as SiteCode | "")}>
              <option value="">Choose a third-party warehouse…</option>
              {thirdParties.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {loadingLots && <p className="muted small">Reading {site}'s XBS lots…</p>}
          {!loadingLots && site && expected.length === 0 && <p className="readonly">XBS lists no stock at {site} for this stock take.</p>}
          {expected.length > 0 && (
            <>
              <p className="muted small">
                Tick the lots the report lists; untick anything it doesn't. Then <strong>type the bags and any pocket weight the report shows</strong> — the XBS column is only a reference. Level 1 flags anything that doesn't match.
              </p>
              <div className="table-wrap">
                <table className="table table-tight">
                  <thead>
                    <tr>
                      <th style={{ width: "2rem" }}></th>
                      <th>Outturn</th>
                      <th>Grade</th>
                      <th className="num">XBS (ref)</th>
                      <th className="num">Bags</th>
                      <th className="num">Pocket kg</th>
                      <th className="num">Units</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expected.map((l) => {
                      const k = key(l);
                      const on = present.has(k);
                      const b = Math.max(0, Math.round(Number(bags[k]) || 0));
                      const pk = Math.max(0, Number(pocketKg[k]) || 0);
                      return (
                        <tr key={k} style={on ? undefined : { opacity: 0.45 }}>
                          <td>
                            <input
                              type="checkbox"
                              checked={on}
                              onChange={(e) => setPresent((p) => { const nx = new Set(p); if (e.target.checked) nx.add(k); else nx.delete(k); return nx; })}
                            />
                          </td>
                          <td><code>{l.outturn}</code></td>
                          <td>{l.grade}</td>
                          <td className="num muted small">{l.bags}{l.pocketBags ? `+${l.pocketBags}p` : ""} · {l.units}u</td>
                          <td className="num">
                            <input className="input input-sm" type="number" min={0} placeholder="—" value={bags[k] ?? ""} disabled={!on} style={{ width: "4rem", textAlign: "right" }} onChange={(e) => setBags((x) => ({ ...x, [k]: e.target.value }))} />
                          </td>
                          <td className="num">
                            <input className="input input-sm" type="number" min={0} placeholder="—" value={pocketKg[k] ?? ""} disabled={!on} style={{ width: "4rem", textAlign: "right" }} onChange={(e) => setPocketKg((x) => ({ ...x, [k]: e.target.value }))} />
                          </td>
                          <td className="num">{on ? b + (pk > 0 ? 1 : 0) : 0}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <button type="button" className="btn btn-primary" style={{ marginTop: "0.5rem" }} disabled={busy || !presentCount} onClick={loadManual}>
                {busy ? "Loading…" : `Load ${site} (${presentCount} lot${presentCount === 1 ? "" : "s"})`}
              </button>
            </>
          )}
        </>
      )}

      {error && (
        <p className="readonly" role="alert" style={{ marginTop: "0.5rem" }}>
          <CircleAlert size={16} aria-hidden /> {error}
        </p>
      )}

      {/* ---- Upload preview ---- */}
      {mode === "upload" && upload && !result && (
        <>
          <div className="row-between" style={{ marginTop: "0.75rem" }}>
            <h3 className="h3">
              <FileText size={16} aria-hidden /> {upload.warehouseName} — {upload.dealer ?? "Ibero"}
            </h3>
            <span className="muted small">
              {upload.lines.length} lots · {n(upload.lines.reduce((a, l) => a + l.bags, 0))} bags · {n(upload.lines.reduce((a, l) => a + l.units, 0))} units
            </span>
          </div>
          <div className="table-wrap">
            <table className="table table-tight">
              <thead>
                <tr>
                  <th>Outturn</th>
                  <th>Grade</th>
                  <th className="num">Bags</th>
                  <th className="num">Pockets</th>
                  <th className="num">Units</th>
                  <th>Mark</th>
                </tr>
              </thead>
              <tbody>
                {upload.lines.map((l, i) => (
                  <tr key={`${l.outturn}-${l.grade}-${i}`}>
                    <td><code>{l.outturn}</code></td>
                    <td>{l.grade}</td>
                    <td className="num">{l.bags}</td>
                    <td className="num">{l.pocketBags ? `${l.pocketBags} (${n(l.pocketKg, 1)} kg)` : "—"}</td>
                    <td className="num">{l.units}</td>
                    <td className="muted">{l.mark ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {allowed && (
            <button type="button" className="btn btn-primary" style={{ marginTop: "0.75rem" }} disabled={busy} onClick={loadUpload}>
              {busy ? "Loading…" : `Load ${upload.warehouse} (${upload.lines.length} lots)`}
            </button>
          )}
        </>
      )}

      {result && (
        <p className="readonly" role="status" style={{ marginTop: "0.5rem" }}>
          <CircleCheck size={16} aria-hidden /> {result.warehouse} loaded: {n(result.created)} count line{result.created === 1 ? "" : "s"} of {n(result.lots)}. Level 1 is running on it.
          {result.notInXbs.length > 0 && <> {result.notInXbs.length} lot(s) not in XBS here were loaded as found stock: {result.notInXbs.join(", ")}.</>}
        </p>
      )}
    </section>
  );
}
