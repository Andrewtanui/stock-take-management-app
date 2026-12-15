import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CircleCheck, Download, Info, Upload } from "lucide-react";
import { allLines, IMPORTS, SITES } from "../data/repository";
import { weeklyForecast, type Leg, type WeeklyForecast, type WeeklyForecastInput, type WeeklyPeriodData } from "../data/weekly-position";
import { auctionTotals, readAuction, type AuctionUpload } from "../data/auction-purchases-parse";
import { readTracker, type ShipmentUpload } from "../data/shipments-parse";
import { readTransferFile, type TransferUpload } from "../data/transfers-parse";
import { readDirect, type DirectUpload } from "../data/direct-parse";
import { read537, type ContractUpload } from "../data/contracts-parse";
import { thirdPartyAgeing } from "../data/third-party-ageing";
import { exportReport } from "../data/excel";
import type { ColKind } from "../data/reports";
import { useStore } from "../data/store";
import { Code, PageHead, Stat, n, signed } from "../ui/kit";
import type { SiteCode, XbsLine } from "../data/types";

const minus7 = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - 7);
  return d.toISOString().slice(0, 10);
};

/**
 * Weekly stock forecast — single XBS upload, reconstructed by days-in-stock.
 * XBS is a frozen snapshot, so we don't compare two imports. We read ONE upload (e.g. month-end) and
 * use each lot's days-in-stock to split the chosen week into Opening (already in) + Arrivals (came in
 * this week) = Position (the XBS total). Ibero runs the full picture; a third party only takes current
 * + arrivals. The auction / direct files are a cross-check (bought vs actually in XBS), not a leg.
 */
export default function WeeklyPosition() {
  const store = useStore();
  const [openWh, setOpenWh] = useState<string | null>(null);
  const [openWatch, setOpenWatch] = useState<string | null>(null);
  const [adjOpen, setAdjOpen] = useState(false);
  const [auction, setAuction] = useState<AuctionUpload | null>(null);
  const [auErr, setAuErr] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [ship, setShip] = useState<ShipmentUpload | null>(null);
  const [shErr, setShErr] = useState<string | null>(null);
  const [readingShip, setReadingShip] = useState(false);
  const shipPicker = useRef<HTMLInputElement>(null);
  const [transfer, setTransfer] = useState<TransferUpload | null>(null);
  const [trErr, setTrErr] = useState<string | null>(null);
  const [readingTr, setReadingTr] = useState(false);
  const trPicker = useRef<HTMLInputElement>(null);
  const [direct, setDirect] = useState<DirectUpload | null>(null);
  const [dirErr, setDirErr] = useState<string | null>(null);
  const [readingDir, setReadingDir] = useState(false);
  const dirPicker = useRef<HTMLInputElement>(null);
  const [contract, setContract] = useState<ContractUpload | null>(null);
  const [conErr, setConErr] = useState<string | null>(null);
  const [readingCon, setReadingCon] = useState(false);
  const conPicker = useRef<HTMLInputElement>(null);
  const [savedWeek, setSavedWeek] = useState<WeeklyPeriodData | null>(null);
  const [prior, setPrior] = useState<{ take: { id: string; countDate: string }; count: { wh: string; outturn: string; bags: number }[] } | null>(null);
  const [priorWeeks, setPriorWeeks] = useState<WeeklyPeriodData[]>([]);
  const [saving, setSaving] = useState(false);

  // XBS uploads, newest first. The forecast reads ONE upload (default the latest / month-end).
  const imports = useMemo(() => [...IMPORTS].filter((i) => i.date).sort((a, b) => (a.date! < b.date! ? 1 : -1)), []);
  const [impId, setImpId] = useState<string>(imports[0]?.id ?? "");
  const [weekStart, setWeekStart] = useState<string>("");
  const imp = imports.find((i) => i.id === impId);
  const snapshot = imp?.date ?? store.kpiCountDate ?? "";
  const effStart = weekStart || minus7(snapshot);

  const [impLines, setImpLines] = useState<XbsLine[] | null>(null);
  const [loadingXbs, setLoadingXbs] = useState(false);

  useEffect(() => {
    let live = true;
    setLoadingXbs(true);
    setWeekStart(""); // re-default the week start to the chosen upload's snapshot − 7
    (impId ? store.loadImportLines(impId) : Promise.resolve([]))
      .then((ls) => { if (live) setImpLines(ls); })
      .catch(() => { if (live) setImpLines(null); })
      .finally(() => { if (live) setLoadingXbs(false); });
    return () => { live = false; };
  }, [impId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load the saved weekly set for this week (keyed by the snapshot date = week ending), if any.
  useEffect(() => {
    let live = true;
    if (!snapshot) { setSavedWeek(null); return; }
    store.loadWeeklyPeriod(snapshot).then((w) => { if (live) setSavedWeek(w ?? null); }).catch(() => { if (live) setSavedWeek(null); });
    return () => { live = false; };
  }, [snapshot]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opening basis: the prior month-end physical count (read-only), rolled forward through the earlier
  // saved weeks of the period (week-ending after the count, before this week's start).
  useEffect(() => {
    let live = true;
    if (!effStart) { setPrior(null); setPriorWeeks([]); return; }
    store.loadPriorMonthCount(effStart).then((p) => {
      if (!live) return;
      setPrior(p ?? null);
      if (p?.take.countDate) store.loadWeeklyPeriodsBetween(p.take.countDate, effStart).then((ws) => { if (live) setPriorWeeks(ws.filter((w) => (w.weekending ?? "") !== snapshot)); }).catch(() => { if (live) setPriorWeeks([]); });
      else setPriorWeeks([]);
    }).catch(() => { if (live) { setPrior(null); setPriorWeeks([]); } });
    return () => { live = false; };
  }, [effStart, snapshot]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseAuction = async (list: FileList | null) => {
    if (!list?.length) return;
    setReading(true);
    setAuErr(null);
    try {
      setAuction(await readAuction(list[0]));
    } catch (e) {
      setAuction(null);
      setAuErr(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
      if (picker.current) picker.current.value = "";
    }
  };

  const chooseShip = async (list: FileList | null) => {
    if (!list?.length) return;
    setReadingShip(true);
    setShErr(null);
    try {
      setShip(await readTracker(list[0]));
    } catch (e) {
      setShip(null);
      setShErr(e instanceof Error ? e.message : String(e));
    } finally {
      setReadingShip(false);
      if (shipPicker.current) shipPicker.current.value = "";
    }
  };

  const chooseTransfer = async (list: FileList | null) => {
    if (!list?.length) return;
    setReadingTr(true);
    setTrErr(null);
    try {
      const up = await readTransferFile(list[0]);
      if (up.kind !== "transfers") throw new Error(`${up.file} is the ticket summary, not the Stock Transfer Instruction Summary.`);
      setTransfer(up);
    } catch (e) {
      setTransfer(null);
      setTrErr(e instanceof Error ? e.message : String(e));
    } finally {
      setReadingTr(false);
      if (trPicker.current) trPicker.current.value = "";
    }
  };

  const chooseDirect = async (list: FileList | null) => {
    if (!list?.length) return;
    setReadingDir(true);
    setDirErr(null);
    try {
      setDirect(await readDirect(list[0]));
    } catch (e) {
      setDirect(null);
      setDirErr(e instanceof Error ? e.message : String(e));
    } finally {
      setReadingDir(false);
      if (dirPicker.current) dirPicker.current.value = "";
    }
  };

  const chooseContract = async (list: FileList | null) => {
    if (!list?.length) return;
    setReadingCon(true);
    setConErr(null);
    try {
      setContract(await read537(list[0]));
    } catch (e) {
      setContract(null);
      setConErr(e instanceof Error ? e.message : String(e));
    } finally {
      setReadingCon(false);
      if (conPicker.current) conPicker.current.value = "";
    }
  };

  const saveWeek = async () => {
    setSaving(true);
    const ok = await store.saveWeeklyPeriod({
      weekending: snapshot,
      weekstart: effStart,
      snapshot: impId,
      shipments: shipmentLines ?? [],
      transfers: transferLines ?? [],
      directLots: directLots ?? [],
      auctions: auctions ?? [],
      contractLines: contractLines ?? [],
    });
    setSaving(false);
    if (ok) { const w = await store.loadWeeklyPeriod(snapshot); setSavedWeek(w ?? null); }
  };

  // Weekly is decoupled from the monthly stock take (Option 1): movements/purchases come ONLY from the
  // week's own uploads on this page, never from the stock take's store data. (XBS stays a dated snapshot
  // pick.) A weekly-scoped, persisted import is the next step (Option 2).
  // Fresh upload wins; else the week's own saved set (stk_weeklyperiod); never the stock take's data.
  const shipmentLines = ship?.lines ?? savedWeek?.shipments;
  const transferLines = transfer?.transfers ?? savedWeek?.transfers;
  const directLots = direct?.lots ?? savedWeek?.directLots;
  const auctions = auction?.lots ?? savedWeek?.auctions;
  const contractLines = contract?.lines ?? savedWeek?.contractLines;

  const xbsLines = impLines && impLines.length ? impLines : allLines();
  const wfInput: WeeklyForecastInput = {
    xbs: xbsLines,
    snapshotDate: snapshot,
    weekStart: effStart || undefined,
    shipmentLines,
    transferLines,
    contractLines, // weekly 537/adjustments: this week's own upload or the saved set (never the take's)
    auctions,
    directLots,
    sites: SITES.map((s) => ({ code: s.code, name: s.name, short: s.short, thirdParty: s.thirdParty })),
    priorCount: prior?.count.map((c) => ({ wh: c.wh as SiteCode, outturn: c.outturn, bags: c.bags })),
    countDate: prior?.take.countDate,
    priorWeeks,
  };
  const f = weeklyForecast(wfInput);
  const t = f.totals;
  const hasData = t.opening + t.arrivals > 0;
  const cc = f.crosscheck;
  const ageing = thirdPartyAgeing(xbsLines, SITES);

  // ---- Pre-count watchlist: in-month issues catchable WITHOUT a physical count (per the rules book) ----
  type WatchRow = { outturn: string; where: string; bags: number; info: string };
  type Watch = { id: string; title: string; sev: "High" | "Medium" | "Low"; owner: string; bags: number; count: number; detail: string; rows: WatchRow[] };
  const watch: Watch[] = [];
  const siteShort = (c: string) => SITES.find((s) => s.code === c)?.short ?? c;
  const zoneSite = (z?: string) => {
    const u = (z ?? "").toUpperCase();
    return SITES.find((s) => u.startsWith(s.code) || u.includes(s.short.toUpperCase()) || u.includes(s.name.toUpperCase().split(" ")[0]))?.short ?? (z || "").split(/[-–]/)[0];
  };
  const byBags = (a: WatchRow, b: WatchRow) => b.bags - a.bags;

  // Aged third-party stock past the call-off limit (pre-count check; Medium / Operations).
  const tpCodes = new Set(SITES.filter((s) => s.thirdParty).map((s) => s.code));
  const agedRows: WatchRow[] = xbsLines
    .filter((l) => l.t === "W" && tpCodes.has(l.wh) && (l.d ?? 0) > ageing.callOff)
    .map((l) => ({ outturn: l.o, where: siteShort(l.wh), bags: Math.round(l.kg / 60), info: `${l.d} days${l.i ? " · " + l.i : ""}` }))
    .sort(byBags);
  if (agedRows.length)
    watch.push({ id: "aged", title: `Third-party stock past the ${ageing.callOff}-day call-off`, sev: "Medium", owner: "Operations", bags: Math.round(agedRows.reduce((a, r) => a + r.bags, 0)), count: agedRows.length, detail: "Recall to Ibero before it ties up more storage.", rows: agedRows });

  // Shipped (stuffed) but still in XBS — lots blocked to a stuffed contract still on the book (High / Logistics).
  if (shipmentLines?.length) {
    const stuffed = new Set(shipmentLines.filter((l) => l.stuffedOn && l.salesContract).map((l) => l.salesContract));
    const rows: WatchRow[] = xbsLines.filter((l) => l.t === "W" && l.so && stuffed.has(l.so)).map((l) => ({ outturn: l.o, where: siteShort(l.wh), bags: Math.round(l.kg / 60), info: `contract ${l.so}` })).sort(byBags);
    if (rows.length) watch.push({ id: "stuffed", title: "Shipped (stuffed) but still in XBS", sev: "High", owner: "Logistics", bags: Math.round(rows.reduce((a, r) => a + r.bags, 0)), count: rows.length, detail: "The tracker shows these contracts stuffed, but the lots are still on the book — post the dispatch so they leave XBS.", rows });
  }

  // Recall issued but not fully received — in-transit (Medium / Logistics).
  if (transferLines?.length) {
    const rows: WatchRow[] = [];
    for (const tr of transferLines) { const bal = (tr.issuedKg || 0) - (tr.receivedKg || 0); if ((tr.issuedKg || 0) > 0 && bal > 1) rows.push({ outturn: tr.outturn, where: `${zoneSite(tr.fromZone)} → ${zoneSite(tr.toZone) || "Ibero"}`, bags: Math.round(bal / 60), info: tr.status || tr.instruction || "" }); }
    rows.sort(byBags);
    if (rows.length) watch.push({ id: "transit", title: "Recall issued but not fully received", sev: "Medium", owner: "Logistics", bags: Math.round(rows.reduce((a, r) => a + r.bags, 0)), count: rows.length, detail: "Sent from a third party but not yet posted received at Ibero — confirm receipt or investigate an in-transit loss.", rows });
  }

  // Bought vs arrived gap — purchases not yet in the book (Medium). Detail = bought outturns not in XBS.
  if (cc.haveAuction || cc.haveDirect) {
    if (cc.gap > 50) {
      const inBook = new Set(xbsLines.filter((l) => l.t === "W").map((l) => l.o.toUpperCase()));
      const bought = new Map<string, WatchRow>();
      const add = (outturn: string, where: string, bags: number) => { const k = outturn.toUpperCase(); const r = bought.get(k) ?? { outturn, where, bags: 0, info: "bought, not in XBS" }; r.bags += bags; bought.set(k, r); };
      for (const a of auction?.lots ?? []) add(a.outturn, zoneSite(a.warehouse), a.kg / 60);
      for (const d of store.directLots?.lots ?? []) if (d.receivedOn && d.receivedOn >= effStart && d.receivedOn <= snapshot) add(d.outturn, zoneSite(d.warehouse), (d.receivedKg || d.warrantKg || d.kg) / 60);
      const rows = [...bought.values()].filter((r) => !inBook.has(r.outturn.toUpperCase())).map((r) => ({ ...r, bags: Math.round(r.bags) })).filter((r) => r.bags > 0).sort(byBags);
      watch.push({ id: "gap", title: "Bought, not yet in XBS", sev: "Medium", owner: "Logistics", bags: Math.round(cc.gap), count: rows.length, detail: "More coffee was bought (auction/direct) than XBS shows arriving — chase the posting, or confirm it is still in transit.", rows });
    } else if (cc.gap < -50) {
      watch.push({ id: "gap", title: "More in XBS than bought", sev: "Medium", owner: "Trading", bags: Math.round(-cc.gap), count: 0, detail: "XBS shows more arrivals than the purchase files — check milling gains not in the catalogue, or duplicate receipts.", rows: [] });
    }
  }

  const SEV_RANK = { High: 0, Medium: 1, Low: 2 };
  watch.sort((a, b) => SEV_RANK[a.sev] - SEV_RANK[b.sev] || b.bags - a.bags);
  const sevClass = (s: Watch["sev"]) => (s === "High" ? "t-crit" : s === "Medium" ? "t-warn" : "muted");

  const T = "text" as ColKind, I = "int" as ColKind;
  const downloadWatch = () => {
    exportReport("Pre-count watchlist", `${snapshot} · week from ${effStart}`, {
      note: `In-month pre-count checks from the Exception & Variance Rules. XBS upload ${snapshot}, week from ${effStart}. Count-only exceptions (weight loss, found-not-in-XBS, miscounts) still need the physical count.`,
      tables: [
        {
          title: "Pre-count watchlist",
          columns: [
            { key: "sev", label: "Priority", kind: T }, { key: "title", label: "Issue", kind: T },
            { key: "owner", label: "Owner", kind: T }, { key: "bags", label: "Bags", kind: I }, { key: "count", label: "Items", kind: I },
          ],
          rows: watch.map((w) => ({ sev: w.sev, title: w.title, owner: w.owner, bags: w.bags, count: w.count })),
        },
        {
          title: "Affected outturns",
          columns: [
            { key: "sev", label: "Priority", kind: T }, { key: "check", label: "Check", kind: T }, { key: "owner", label: "Owner", kind: T },
            { key: "outturn", label: "Outturn", kind: T }, { key: "where", label: "Where", kind: T }, { key: "bags", label: "Bags", kind: I }, { key: "info", label: "Detail", kind: T },
          ],
          rows: watch.flatMap((w) => w.rows.map((r) => ({ sev: w.sev, check: w.title, owner: w.owner, outturn: r.outturn, where: r.where, bags: r.bags, info: r.info }))),
        },
      ],
    }).then(
      () => store.flash("Pre-count watchlist exported as Excel."),
      (e) => store.flash(`Couldn't create the Excel file: ${e instanceof Error ? e.message : String(e)}`),
    );
  };

  const ibero = f.warehouses.filter((w) => !w.thirdParty && w.wh !== "UNALLOC");
  const third = f.warehouses.filter((w) => w.thirdParty);
  const unalloc = f.warehouses.filter((w) => w.wh === "UNALLOC");

  return (
    <div className="page">
      <PageHead
        title="Weekly stock forecast"
        sub="XBS is a frozen snapshot, so we don't compare uploads — we read one upload (e.g. month-end) and use each lot's days-in-stock to split the week: Opening (already in) + Arrivals (came in this week) = Position. Ibero runs the full picture; a third party only takes current + arrivals (nothing ships from there until it's recalled to Ibero)."
        actions={
          imports.length > 0 ? (
            <div className="field-inline" style={{ gap: 12, flexWrap: "wrap" }}>
              <label className="field-inline">
                <span className="muted small">XBS upload</span>
                <select className="input input-sm" value={impId} onChange={(e) => setImpId(e.target.value)}>
                  {imports.map((i) => <option key={i.id} value={i.id}>{i.id} · {i.date}</option>)}
                </select>
              </label>
              <label className="field-inline">
                <span className="muted small">Week from</span>
                <input type="date" className="input input-sm" value={effStart} max={snapshot} onChange={(e) => setWeekStart(e.target.value)} />
              </label>
              {loadingXbs && <span className="muted small">loading XBS…</span>}
            </div>
          ) : undefined
        }
      />

      {/* ---- The week being reconstructed ---- */}
      <section className="panel">
        <div className="row-between">
          <h2 className="h3">Week {effStart} → {snapshot} <span className="muted small">· from the {snapshot} XBS upload</span></h2>
          <div className="field-inline" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {savedWeek ? <span className="t-ok small"><CircleCheck size={13} aria-hidden /> saved {savedWeek.savedAt ? savedWeek.savedAt.slice(0, 10) : ""}{savedWeek.savedBy ? ` by ${savedWeek.savedBy}` : ""}</span> : <span className="muted small">not saved</span>}
            <button className="btn btn-sm" disabled={saving || !snapshot} onClick={saveWeek} title="Save this week's shipments, transfers, direct and auction so they persist — separate from the stock take">
              {saving ? "Saving…" : savedWeek ? "Update weekly set" : "Save weekly set"}
            </button>
          </div>
        </div>
        <p className="muted small" style={{ marginTop: 6 }}>
          <Info size={14} aria-hidden /> Each lot in the {snapshot} snapshot is placed by its <b>days in stock</b>: lots in before {effStart} are <b>opening</b>, lots that came in between {effStart} and {snapshot} are <b>this week's arrivals</b>. Opening + arrivals = the snapshot's total position — no second import needed.
          {f.undated > 0 && <> {" "}<b>{n(f.undated)}</b> lots have no days-in-stock and are counted as opening.</>}
        </p>
      </section>

      {/* ---- Auction file (cross-check) ---- */}
      <section className="panel">
        <div className="row-between">
          <h2 className="h3">Auction file (cross-check)</h2>
          {auctions?.length ? <span className="t-ok small">loaded</span> : <span className="muted small">not loaded</span>}
        </div>
        <p className="muted small">
          Load the week's <b>auction allocation</b> file to cross-check <b>what was bought</b> against <b>what XBS shows arrived</b> — the gap is coffee bought but not yet in the book. (Not added to the position; that would double-count the arrivals XBS already shows.)
        </p>
        <div className="field-inline" style={{ gap: 10, marginTop: 6, flexWrap: "wrap" }}>
          <input ref={picker} type="file" accept=".xlsx" hidden onChange={(e) => chooseAuction(e.target.files)} />
          <button className="btn" disabled={reading} onClick={() => picker.current?.click()}>
            <Upload size={16} aria-hidden /> {reading ? "Reading…" : auction ? "Replace auction file" : "Load auction file"}
          </button>
          {auctions?.length ? (() => {
            const at = auctionTotals(auctions);
            return <span className="muted small"><CircleCheck size={14} aria-hidden /> {auction ? `${auction.file} · Sale ${auction.sale}` : "saved for this week"} · {n(at.lots)} lots · {n(Math.round(at.bags))} bags</span>;
          })() : null}
        </div>
        {auErr && <p className="readonly">{auErr}</p>}
      </section>

      {/* ---- Shipment tracker (Kenya Op PL) ---- */}
      <section className="panel">
        <div className="row-between">
          <h2 className="h3">Shipment tracker (Kenya Op PL)</h2>
          {shipmentLines?.length ? <span className="t-ok small">loaded</span> : <span className="muted small">not loaded</span>}
        </div>
        <p className="muted small">
          What went out of Ibero this week (stuffed into containers), from the shipment tracker. The XBS snapshot already excludes shipped coffee, so shipments don't lower the position — they restore the <b>true opening</b> so the flow closes: opening + arrivals − shipments = position. Third parties don't ship.
        </p>
        <div className="field-inline" style={{ gap: 10, marginTop: 6, flexWrap: "wrap" }}>
          <input ref={shipPicker} type="file" accept=".xlsx" hidden onChange={(e) => chooseShip(e.target.files)} />
          <button className="btn" disabled={readingShip} onClick={() => shipPicker.current?.click()}>
            <Upload size={16} aria-hidden /> {readingShip ? "Reading…" : ship ? "Replace tracker" : "Load shipment tracker"}
          </button>
          {shipmentLines?.length ? (
            <span className="muted small">
              <CircleCheck size={14} aria-hidden /> {ship ? ship.file : "saved for this week"} · {n(shipmentLines.length)} shipments · {n(t.shipments)} bags stuffed in {effStart}→{snapshot}
            </span>
          ) : null}
        </div>
        {shErr && <p className="readonly">{shErr}</p>}
      </section>

      {/* ---- Stock transfer instruction summary (recalls) ---- */}
      <section className="panel">
        <div className="row-between">
          <h2 className="h3">Stock transfer instruction summary (recalls)</h2>
          {transferLines?.length ? <span className="t-ok small">loaded</span> : <span className="muted small">not loaded</span>}
        </div>
        <p className="muted small">
          Coffee <b>recalled from third parties to Ibero</b> this week (so it can be shipped). The recall leaves the third party's book (restoring its true opening) and now sits in Ibero's snapshot — so it's shown as <b>− recalled</b> on the third party, not added again at Ibero.
        </p>
        <div className="field-inline" style={{ gap: 10, marginTop: 6, flexWrap: "wrap" }}>
          <input ref={trPicker} type="file" accept=".xlsx" hidden onChange={(e) => chooseTransfer(e.target.files)} />
          <button className="btn" disabled={readingTr} onClick={() => trPicker.current?.click()}>
            <Upload size={16} aria-hidden /> {readingTr ? "Reading…" : transfer ? "Replace transfer summary" : "Load transfer summary"}
          </button>
          {transferLines?.length ? <span className="muted small"><CircleCheck size={14} aria-hidden /> {transfer ? transfer.file : "saved for this week"} · {n(transferLines.length)} transfer lines</span> : null}
        </div>
        {trErr && <p className="readonly">{trErr}</p>}
      </section>

      {/* ---- Direct purchases (week's own upload — decoupled from the stock take) ---- */}
      <section className="panel">
        <div className="row-between">
          <h2 className="h3">Direct purchases (this week)</h2>
          {directLots?.length ? <span className="t-ok small">loaded</span> : <span className="muted small">not loaded</span>}
        </div>
        <p className="muted small">
          Trading's direct purchase list, uploaded for <b>this week</b> — a cross-check of what was bought direct against what XBS shows arriving. Weekly uses its own upload, not the monthly stock take's direct lots.
        </p>
        <div className="field-inline" style={{ gap: 10, marginTop: 6, flexWrap: "wrap" }}>
          <input ref={dirPicker} type="file" accept=".xlsx" hidden onChange={(e) => chooseDirect(e.target.files)} />
          <button className="btn" disabled={readingDir} onClick={() => dirPicker.current?.click()}>
            <Upload size={16} aria-hidden /> {readingDir ? "Reading…" : direct ? "Replace direct list" : "Load direct purchases"}
          </button>
          {directLots?.length ? <span className="muted small"><CircleCheck size={14} aria-hidden /> {direct ? direct.file : "saved for this week"} · {n(directLots.length)} direct lots</span> : null}
        </div>
        {dirErr && <p className="readonly">{dirErr}</p>}
      </section>

      {/* ---- 537 journal / adjustments (week's own upload — decoupled from the stock take) ---- */}
      <section className="panel">
        <div className="row-between">
          <h2 className="h3">Adjustments — Comtras 537 journal (this week)</h2>
          {contractLines?.length ? <span className="t-ok small">loaded</span> : <span className="muted small">not loaded</span>}
        </div>
        <p className="muted small">
          Finance's monthly reconciling layer — <b>credit notes and corrections</b> booked this week, from the Comtras 537 journal (D537CCPDF). Like shipments and transfers they net into the opening, so they don't move the position; they feed the <b>Book adjustments</b> panel and the ± Adj column.
        </p>
        <div className="field-inline" style={{ gap: 10, marginTop: 6, flexWrap: "wrap" }}>
          <input ref={conPicker} type="file" accept=".xlsx" hidden onChange={(e) => chooseContract(e.target.files)} />
          <button className="btn" disabled={readingCon} onClick={() => conPicker.current?.click()}>
            <Upload size={16} aria-hidden /> {readingCon ? "Reading…" : contract ? "Replace 537 journal" : "Load 537 journal"}
          </button>
          {contractLines?.length ? <span className="muted small"><CircleCheck size={14} aria-hidden /> {contract ? contract.file : "saved for this week"} · {n(contractLines.length)} journal lines</span> : null}
        </div>
        {conErr && <p className="readonly">{conErr}</p>}
      </section>

      {!hasData ? (
        <section className="panel">
          <p className="muted"><Info size={14} aria-hidden /> No XBS lines for this upload yet{loadingXbs ? " (loading…)" : ""}. Pick an XBS upload above.</p>
        </section>
      ) : (
        <>
          <div className="stats">
            <Stat label="Position (week end)" value={n(t.position, 0)} note={`60 kg bags · ${snapshot}`} />
            <Stat label="Opening (start of week)" value={n(t.opening, 0)} note={f.openingBasis === "count" ? `physical count ${f.countDate ?? ""}${priorWeeks.length ? " + prior weeks" : ""}` : t.shipments > 0 ? `${effStart} · incl. shipped` : effStart} tone={f.openingBasis === "count" ? "ok" : undefined} />
            <Stat label={f.openingBasis === "count" ? "Purchases this week" : "Arrivals this week"} value={signed(t.arrivals, 0)} note={f.openingBasis === "count" ? "auction + direct" : "came in by days-in-stock"} tone={t.arrivals > 0 ? "ok" : undefined} />
            {t.blocked > 0 && <Stat label="Blocked / milling" value={n(t.blocked, 0)} note="in processing (WIP)" />}
            {t.shipments > 0 && <Stat label="Shipped out this week" value={signed(-t.shipments, 0)} note="stuffed from Ibero" tone="warn" />}
          </div>

          {/* ---- Pre-count watchlist (catch exceptions before the count) ---- */}
          <section className="panel">
            <div className="row-between">
              <h2 className="h3">Pre-count watchlist <span className="muted small">· catch it before the count</span></h2>
              <div className="field-inline" style={{ gap: 10 }}>
                <span className="muted small">{watch.length} flagged</span>
                <button className="btn btn-sm" onClick={downloadWatch} disabled={watch.length === 0}>
                  <Download size={16} aria-hidden /> Download
                </button>
              </div>
            </div>
            {watch.length === 0 ? (
              <p className="muted small"><Info size={14} aria-hidden /> Nothing flagged from the loaded feeds. (Load the auction, shipment and transfer files to run every check.)</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Priority</th><th>Issue</th><th>Owner</th><th className="num">Bags</th><th className="num">Items</th></tr>
                  </thead>
                  <tbody>
                    {watch.map((w) => {
                      const isOpen = openWatch === w.id;
                      const can = w.rows.length > 0;
                      return (
                        <Fragment key={w.id}>
                          <tr className={can ? "clickable" + (isOpen ? " row-open" : "") : ""} onClick={() => can && setOpenWatch(isOpen ? null : w.id)}>
                            <td className={sevClass(w.sev)} style={{ fontWeight: 600 }}>{w.sev}</td>
                            <td>{can ? (isOpen ? "▾ " : "▸ ") : ""}{w.title}<div className="muted small">{w.detail}</div></td>
                            <td>{w.owner}</td>
                            <td className="num">{n(w.bags, 0)}</td>
                            <td className="num">{w.count || "—"}</td>
                          </tr>
                          {isOpen && can && (
                            <tr>
                              <td colSpan={5} style={{ padding: 0 }}>
                                <div className="table-wrap" style={{ margin: "4px 0 10px" }}>
                                  <table className="table table-tight">
                                    <thead><tr><th>Outturn</th><th>Where</th><th className="num">Bags</th><th>Detail</th></tr></thead>
                                    <tbody>
                                      {w.rows.slice(0, 50).map((r, i) => (
                                        <tr key={i}><td><Code>{r.outturn || "—"}</Code></td><td>{r.where}</td><td className="num">{n(r.bags, 0)}</td><td className="muted small">{r.info}</td></tr>
                                      ))}
                                    </tbody>
                                  </table>
                                  {w.rows.length > 50 && <p className="muted small">Showing the 50 biggest of {n(w.rows.length)}.</p>}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">
              <Info size={14} aria-hidden /> These are the <b>in-month</b> checks from the Exception &amp; Variance Rules — problems you can fix now so they don't pile up at month-end. Count-only exceptions (weight loss, found-not-in-XBS, miscounts) still need the physical count.
            </p>
          </section>

          {/* ---- Physical vs XBS (the gap right now) ---- */}
          <section className="panel">
            <div className="row-between">
              <h2 className="h3">Physical vs XBS <span className="muted small">· the gap right now</span></h2>
              <span className={`small ${Math.abs(f.physTotals.variance) >= 1 ? (f.physTotals.variance < 0 ? "t-crit" : "t-warn") : "muted"}`}>{signed(f.physTotals.variance, 0)} bags</span>
            </div>
            <p className="muted small">
              {f.openingBasis === "count"
                ? `Physical position (opening = the ${f.countDate ?? "last"} month-end physical count${priorWeeks.length ? ", rolled forward through this month's earlier weeks" : ""}, plus this week's movements) against the current XBS book. The variance is how far the book sits from the floor now; at the count date it equals the reconciliation's net variance.`
                : "No closed prior month-end count found, so opening falls back to the XBS days-in-stock split — load a snapshot after a closed Monthly take to anchor the opening on the physical count."}
            </p>
            {f.physVsXbs.length > 0 && (
              <table className="table">
                <thead><tr><th>Warehouse</th><th className="num">Physical</th><th className="num">XBS book</th><th className="num">Variance</th></tr></thead>
                <tbody>
                  {f.physVsXbs.map((r) => (
                    <tr key={r.wh}>
                      <td>{r.name}</td>
                      <td className="num">{n(r.physical, 0)}</td>
                      <td className="num">{n(r.xbs, 0)}</td>
                      <td className={`num ${Math.abs(r.variance) >= 1 ? (r.variance < 0 ? "t-crit" : "t-warn") : ""}`}>{signed(r.variance, 0)}</td>
                    </tr>
                  ))}
                  <tr className="total">
                    <td><strong>Total</strong></td>
                    <td className="num"><strong>{n(f.physTotals.physical, 0)}</strong></td>
                    <td className="num"><strong>{n(f.physTotals.xbs, 0)}</strong></td>
                    <td className="num"><strong>{signed(f.physTotals.variance, 0)}</strong></td>
                  </tr>
                </tbody>
              </table>
            )}
          </section>

          {/* ---- The formula ---- */}
          <section className="panel">
            <h2 className="h3">How the position is built</h2>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "stretch", gap: 8, marginTop: 4 }}>
              <LegCard leg={f.legs[0]} />
              <Op>+</Op>
              <LegCard leg={f.legs[1]} />
              <Op>+</Op>
              <LegCard leg={f.legs[2]} />
              <Op>−</Op>
              <LegCard leg={f.legs[3]} />
              <Op>±</Op>
              <LegCard leg={f.legs[4]} />
              <Op>±</Op>
              <LegCard leg={f.legs[5]} />
              <Op>=</Op>
              <div style={{ border: "2px solid #006330", borderRadius: 10, padding: "10px 14px", minWidth: 140, display: "flex", flexDirection: "column", justifyContent: "center" }}>
                <div className="muted small">= Position</div>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{n(t.position, 0)}</div>
                <div className="muted small">60 kg bags</div>
              </div>
            </div>
            <p className="muted small" style={{ marginTop: 10 }}>
              <Info size={14} aria-hidden /> Opening + arrivals come from the XBS upload (days-in-stock). Shipments, transfers and adjustments are later phases — a single snapshot can't show what <b>left</b>, so those need the shipment tracker and transfer summary.
            </p>
          </section>

          {/* ---- Cross-check: bought vs arrived ---- */}
          {(cc.haveAuction || cc.haveDirect) && (
            <section className="panel">
              <h2 className="h3">Bought vs arrived (cross-check)</h2>
              <div className="table-wrap">
                <table className="table table-tight">
                  <tbody>
                    {cc.haveAuction && <tr><td>Auction — bought this week</td><td className="num">{n(cc.auctionBought, 0)}</td></tr>}
                    {cc.haveDirect && <tr><td>Direct — bought this week</td><td className="num">{n(cc.directBought, 0)}</td></tr>}
                    <tr className="total"><td>Bought (purchase files)</td><td className="num">{n(cc.bought, 0)}</td></tr>
                    <tr><td>Arrived (XBS days-in-stock)</td><td className="num">{n(cc.xbsArrivals, 0)}</td></tr>
                    <tr className="total"><td>Gap (bought − arrived)</td><td className={"num " + (Math.abs(cc.gap) <= 50 ? "t-ok" : "t-crit")}>{signed(cc.gap, 0)}</td></tr>
                  </tbody>
                </table>
              </div>
              <p className="muted small"><Info size={14} aria-hidden /> A positive gap = coffee bought but not yet in XBS (in transit / not uploaded). This reconciles the purchase files with the book; it is not added to the position.</p>
            </section>
          )}

          {/* ---- Book adjustments (reconciling layer) ---- */}
          {(f.adjust.creditNotes !== 0 || f.adjust.corrections !== 0) && (
            <section className="panel">
              <div className="row-between">
                <h2 className="h3">Book adjustments <span className="muted small">· Finance monthly reconciling items</span></h2>
                <button className="link" onClick={() => setAdjOpen((v) => !v)}>{adjOpen ? "Hide" : `Show the ${n(f.adjust.lines.length)} items`}</button>
              </div>
              <div className="table-wrap">
                <table className="table table-tight">
                  <tbody>
                    <tr><td>Credit notes (Comtras 537 journal)</td><td className="num">{signed(f.adjust.creditNotes, 0)}</td></tr>
                    <tr><td>Corrections (Comtras 537 journal)</td><td className="num">{signed(f.adjust.corrections, 0)}</td></tr>
                    <tr className="total"><td>Net adjustment</td><td className="num">{signed(t.adjustments, 0)}</td></tr>
                  </tbody>
                </table>
              </div>
              <p className="muted small">
                <Info size={14} aria-hidden /> Credit notes and corrections booked this week (stock impact = purchase side − sales side). These are the reconciling items Finance works in-month — the layer exceptions resolve into. They change the book but are already in the snapshot, so they restore the opening rather than move the position.
              </p>

              {adjOpen && (
                <div className="table-wrap" style={{ marginTop: 10 }}>
                  <table className="table table-tight">
                    <thead>
                      <tr>
                        <th>Date</th><th>Type</th><th>Contract</th><th>Counterparty</th><th className="num">Bags</th><th className="num">USD</th>
                      </tr>
                    </thead>
                    <tbody>
                      {f.adjust.lines.map((l, i) => (
                        <tr key={i}>
                          <td>{l.date}</td>
                          <td>{l.kind}</td>
                          <td>{l.contract ? <Code>{l.contract}</Code> : "—"}</td>
                          <td className="small">{l.counterparty || "—"}</td>
                          <td className={"num " + (l.bags >= 0 ? "t-ok" : "t-crit")}>{signed(l.bags, 0)}</td>
                          <td className="num muted">{l.value ? n(l.value, 0) : "—"}</td>
                        </tr>
                      ))}
                      <tr className="total">
                        <td colSpan={4}>Net ({n(f.adjust.lines.length)} items)</td>
                        <td className="num">{signed(t.adjustments, 0)}</td>
                        <td className="num">{n(f.adjust.lines.reduce((a, l) => a + l.value, 0), 0)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          <WhGroup title="Ibero warehouses" note="opening + arrivals" rows={ibero} open={openWh} onToggle={setOpenWh} cells={f.cells} />
          <WhGroup title="Third-party warehouses" note="current + arrivals — nothing ships until recalled to Ibero" rows={third} open={openWh} onToggle={setOpenWh} cells={f.cells} />
          {unalloc.length > 0 && <WhGroup title="Unallocated" note="not matched to a warehouse" rows={unalloc} open={openWh} onToggle={setOpenWh} cells={f.cells} />}

          {/* ---- Third-party aging ---- */}
          {ageing.rows.length > 0 && (
            <section className="panel">
              <div className="row-between">
                <h2 className="h3">Third-party aging</h2>
                <span className="muted small">days in stock · call-off at {ageing.callOff} days</span>
              </div>
              <p className="muted small">
                <Info size={14} aria-hidden /> Third-party stock can't ship until it's recalled to Ibero, so stock sitting too long ties up money. Bags past <b>{ageing.callOff} days</b> should be called off.
              </p>
              <div className="table-wrap">
                <table className="table table-tight">
                  <thead>
                    <tr>
                      <th>Third party</th>
                      {ageing.labels.map((l) => <th key={l} className="num">{l}</th>)}
                      <th className="num">Total</th>
                      <th className="num">Over {ageing.callOff}d</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ageing.rows.map((r) => (
                      <tr key={r.site}>
                        <td><Code>{r.site}</Code> {r.name}</td>
                        {r.bags.map((b, i) => <td key={i} className="num">{b ? n(b, 0) : "—"}</td>)}
                        <td className="num">{n(r.total, 0)}</td>
                        <td className={"num " + (r.over > 0 ? "t-crit" : "t-ok")}>{r.over ? n(r.over, 0) : "—"}</td>
                      </tr>
                    ))}
                    <tr className="total">
                      <td>Total</td>
                      {ageing.labels.map((_, i) => <td key={i} className="num">{n(ageing.rows.reduce((a, r) => a + r.bags[i], 0), 0)}</td>)}
                      <td className="num">{n(ageing.rows.reduce((a, r) => a + r.total, 0), 0)}</td>
                      <td className="num t-crit">{n(ageing.rows.reduce((a, r) => a + r.over, 0), 0)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ---- Data feeds ---- */}
          <section className="panel">
            <h2 className="h3">Data feeds</h2>
            <div className="table-wrap">
              <table className="table table-tight">
                <thead>
                  <tr><th>Feed</th><th>Source</th><th>Status</th><th className="num">Contribution</th></tr>
                </thead>
                <tbody>
                  {f.legs.map((l) => (
                    <tr key={l.key}>
                      <td>{l.label}</td>
                      <td className="muted small">{l.source}</td>
                      <td>{l.loaded ? <span className="t-ok">loaded</span> : <span className="muted">not loaded — Phase {l.phase}</span>}</td>
                      <td className="num">{l.sign === "base" ? n(l.bags, 0) : signed(l.sign === "minus" ? -l.bags : l.bags, 0)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td>Auction / direct (cross-check)</td>
                    <td className="muted small">Purchase files — bought vs arrived</td>
                    <td>{cc.haveAuction || cc.haveDirect ? <span className="t-ok">loaded</span> : <span className="muted">not loaded</span>}</td>
                    <td className="num muted">{cc.bought ? n(cc.bought, 0) : "—"}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Op({ children }: { children: string }) {
  return <div style={{ display: "flex", alignItems: "center", fontSize: 20, color: "#6b7a70", fontWeight: 600 }}>{children}</div>;
}

function LegCard({ leg }: { leg: Leg }) {
  const val = leg.sign === "base" ? n(leg.bags, 0) : signed(leg.sign === "minus" ? -leg.bags : leg.bags, 0);
  return (
    <div style={{ border: "1px solid #DBE4DD", borderRadius: 10, padding: "10px 12px", minWidth: 128, opacity: leg.loaded ? 1 : 0.65 }}>
      <div className="muted small">{leg.label}</div>
      <div style={{ fontSize: 18, fontWeight: 600 }}>{val}</div>
      {leg.loaded ? <div className="muted small">loaded</div> : <div className="muted small">not loaded · Phase {leg.phase}</div>}
    </div>
  );
}

function WhGroup({
  title, note, rows, open, onToggle, cells,
}: {
  title: string; note: string;
  rows: WeeklyForecast["warehouses"];
  open: string | null; onToggle: (w: string | null) => void;
  cells: WeeklyForecast["cells"];
}) {
  if (rows.length === 0) return null;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const sum = (f: (r: (typeof rows)[number]) => number) => r1(rows.reduce((a, r) => a + f(r), 0));
  const showBlk = rows.some((w) => w.blocked);
  const showShip = rows.some((w) => w.shipments);
  const showTr = rows.some((w) => w.transfers);
  const showAdj = rows.some((w) => w.adjustments);
  return (
    <section className="panel">
      <div className="row-between">
        <h2 className="h3">{title}</h2>
        <span className="muted small">{note}</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Warehouse</th><th className="num">Opening</th><th className="num">+ Arrivals</th>{showBlk && <th className="num">+ Blocked</th>}{showShip && <th className="num">− Ship.</th>}{showTr && <th className="num">± Transf.</th>}{showAdj && <th className="num">± Adj.</th>}<th className="num">Position</th></tr>
          </thead>
          <tbody>
            {rows.map((w) => {
              const isOpen = open === w.wh;
              return (
                <tr key={w.wh} className={"clickable" + (isOpen ? " row-open" : "")} onClick={() => onToggle(isOpen ? null : w.wh)}>
                  <td>
                    {isOpen ? "▾ " : "▸ "}
                    {w.wh === "UNALLOC" ? <span className="muted">Unallocated</span> : <><Code>{w.wh}</Code> {w.name}</>}
                    <span className="muted small"> · {w.outturns} outturns</span>
                  </td>
                  <td className="num">{n(w.opening, 0)}</td>
                  <td className="num">{signed(w.arrivals, 0)}</td>
                  {showBlk && <td className="num">{w.blocked ? n(w.blocked, 0) : "—"}</td>}
                  {showShip && <td className="num">{w.shipments ? signed(-w.shipments, 0) : "—"}</td>}
                  {showTr && <td className="num">{w.transfers ? signed(w.transfers, 0) : "—"}</td>}
                  {showAdj && <td className="num">{w.adjustments ? signed(w.adjustments, 0) : "—"}</td>}
                  <td className="num">{n(w.position, 0)}</td>
                </tr>
              );
            })}
            <tr className="total">
              <td>Total</td>
              <td className="num">{n(sum((r) => r.opening), 0)}</td>
              <td className="num">{signed(sum((r) => r.arrivals), 0)}</td>
              {showBlk && <td className="num">{n(sum((r) => r.blocked), 0)}</td>}
              {showShip && <td className="num">{signed(-sum((r) => r.shipments), 0)}</td>}
              {showTr && <td className="num">{signed(sum((r) => r.transfers), 0)}</td>}
              {showAdj && <td className="num">{signed(sum((r) => r.adjustments), 0)}</td>}
              <td className="num">{n(sum((r) => r.position), 0)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {open && rows.some((w) => w.wh === open) && (() => {
        const cs = cells.filter((c) => c.wh === open).sort((a, b) => b.position - a.position).slice(0, 40);
        const w = rows.find((x) => x.wh === open);
        return (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <h3 className="h4">Outturns in {w?.name ?? open} <span className="muted small">· {cells.filter((c) => c.wh === open).length}</span></h3>
            <table className="table table-tight">
              <thead>
                <tr><th>Outturn</th><th className="num">Opening</th><th className="num">+ Arrivals</th>{showBlk && <th className="num">+ Blocked</th>}<th className="num">Position</th></tr>
              </thead>
              <tbody>
                {cs.map((c) => (
                  <tr key={c.outturn}>
                    <td><Code>{c.outturn || "—"}</Code></td>
                    <td className="num">{n(c.opening, 0)}</td>
                    <td className="num">{signed(c.arrivals, 0)}</td>
                    {showBlk && <td className="num">{c.blocked ? n(c.blocked, 0) : "—"}</td>}
                    <td className="num">{n(c.position, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {cells.filter((c) => c.wh === open).length > 40 && <p className="muted small">Showing the 40 biggest by position.</p>}
            {w?.shipments ? <p className="muted small">Shipments ({n(w.shipments)} bags) are netted at warehouse level, not by outturn; the opening here excludes the shipped-out stock.</p> : null}
            {w?.transfers ? <p className="muted small">Recalls ({n(-w.transfers)} bags) are netted at warehouse level, not by outturn; the opening here excludes the recalled stock.</p> : null}
          </div>
        );
      })()}
    </section>
  );
}
