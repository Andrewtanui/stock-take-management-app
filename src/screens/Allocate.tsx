import { useMemo, useState } from "react";
import { ArrowLeftRight, RotateCcw, Send, Shuffle, TriangleAlert } from "lucide-react";
import { allocate, allocatePaired, buildAreas, rebalanceAllocation, ruleBreaks, rng, shuffle, type AllocCounter, type Area, type PairedPlan, type Plan } from "../data/allocate";
import { lineInScope } from "../data/scope";
import { SITES, allLines } from "../data/repository";
import { useStore } from "../data/store";
import type { AllocationChange, CounterProfile, CountRow, SiteCode } from "../data/types";
import { hasLayout, layoutOf, zoneInSection } from "../shared/sections";
import { Chip, PageHead, ReadOnly, Stat, Tabs, n } from "../ui/kit";

const now = () => new Date().toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });
const siteName = (c: SiteCode) => SITES.find((s) => s.code === c)?.short ?? c;
const RULE_TEXT = { homeArea: "No home rows", rotation: "Rotation", thirdPartyClearance: "Third parties: cleared counters only" } as const;

export default function Allocate() {
  const store = useStore();
  const [tab, setTab] = useState<"allocate" | "profiles">("allocate");
  const { profiles } = store.allocation;
  return (
    <div className="page">
      <PageHead
        title="Allocate counters"
        sub="Counters are given their rows and sites at random, balanced by the bags XBS expects, so nobody knows in advance what they'll count or counts their own stock. Preview, adjust, then publish; every allocation is kept for audit."
      />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          ["allocate", "Allocate"],
          ["profiles", "Counter profiles", profiles.length],
        ]}
      />
      {tab === "profiles" ? (
        <ProfilesTab />
      ) : store.setup ? (
        <p className="empty">Start the stock take first (Stock takes › New stock take); counters are allocated on it. Counter profiles can be set up now.</p>
      ) : (
        <AllocateTab />
      )}
    </div>
  );
}

/* ---------- allocate ---------- */

function AllocateTab() {
  const store = useStore();
  const allowed = store.can("Allocate counters");
  const { profiles, runs, rules, lastAreas, pathBays } = store.allocation;
  const st = store.stockTake;
  const published = runs.find((r) => r.status === "Published");
  const active = profiles.filter((p) => p.active);
  const [present, setPresent] = useState<Set<string>>(() => new Set(published?.present.length ? published.present : active.map((p) => p.userId)));
  const [plan, setPlan] = useState<Plan | null>(null);
  const [mode, setMode] = useState<"new" | "rebalance">("new");
  const [changes, setChanges] = useState<AllocationChange[]>([]);
  const [pick, setPick] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // 100% (zero-out): every area is counted by a dispatcher + a receiver, from two fixed crews.
  const is100 = st?.type === "100% stock take";
  const [paired, setPaired] = useState<PairedPlan | null>(null);
  const [crew, setCrew] = useState<Record<string, "dispatch" | "receive">>({});
  // Default crew: split the active counters evenly; the supervisor adjusts with the toggle.
  const defaultDispatch = useMemo(() => new Set(active.filter((_, i) => i % 2 === 0).map((p) => p.userId)), [active]);
  const roleOf = (id: string): "dispatch" | "receive" => crew[id] ?? (defaultDispatch.has(id) ? "dispatch" : "receive");
  const presentIn = (r: "dispatch" | "receive") => active.filter((p) => present.has(p.userId) && roleOf(p.userId) === r);

  const thirdParty = useMemo(() => new Set(SITES.filter((s) => s.thirdParty).map((s) => s.code)), []);
  // Only the stock take's scope is allocated: an ad hoc on row A hands out row A, never the whole warehouse.
  const scope = st?.scope;
  const lines = useMemo(() => allLines().filter((l) => lineInScope(scope, l.wh, l.z)).map((l) => ({ wh: l.wh, z: l.z, bg: l.bg })), [scope]);
  const counterOf = (p: CounterProfile, closed = false): AllocCounter => ({
    id: p.userId,
    name: p.name,
    homeRows: p.homeRows,
    homeSite: p.homeSite,
    thirdPartyOk: p.thirdPartyOk,
    lastAreas: lastAreas[p.userId],
    closed,
  });

  // Allocation phase. Ibero and third parties are usually counted on different days, so the supervisor
  // allocates one at a time. Ibero/Mill is random (bay columns); third parties are chosen BY HAND below.
  const [phase, setPhase] = useState<"ibero" | "third">("ibero");
  const scopedLines = useMemo(
    () => (is100 ? lines : lines.filter((l) => (phase === "ibero" ? !thirdParty.has(l.wh) : thirdParty.has(l.wh)))),
    [lines, phase, thirdParty, is100],
  );
  // Third-party sites in scope, by bags (biggest first).
  const tpSites = useMemo(() => {
    const m = new Map<SiteCode, number>();
    for (const l of lines) if (thirdParty.has(l.wh)) m.set(l.wh, (m.get(l.wh) ?? 0) + l.bg);
    return [...m.entries()].map(([site, bags]) => ({ site, bags })).sort((a, b) => b.bags - a.bags);
  }, [lines, thirdParty]);
  // Manual third-party allocation: counterId -> site (one site per counter; a site takes several).
  const [tpAssign, setTpAssign] = useState<Record<string, SiteCode>>({});
  const changePhase = (p: "ibero" | "third") => {
    setPhase(p);
    setPlan(null);
    setPaired(null);
    setPick([]);
  };
  const toggleTp = (cid: string, site: SiteCode) =>
    setTpAssign((a) => {
      const x = { ...a };
      if (x[cid] === site) delete x[cid];
      else x[cid] = site;
      return x;
    });

  /** Builds a Plan from the hand-picked third-party assignments: one (counter, site) per pick, a site
   * split evenly across its counters. Sites with no counter are left out (counted another day). */
  const buildThirdPartyPlan = (): Plan => {
    const presentActive = active.filter((p) => present.has(p.userId));
    const bySite = new Map<SiteCode, string[]>();
    for (const p of presentActive) {
      const s = tpAssign[p.userId];
      if (s) bySite.set(s, [...(bySite.get(s) ?? []), p.userId]);
    }
    const rows = presentActive
      .map((p) => {
        const site = tpAssign[p.userId];
        if (!site) return { counterId: p.userId, name: p.name, areas: [] as Area[], bags: 0 };
        const team = bySite.get(site)!;
        const bags = Math.round((tpSites.find((x) => x.site === site)?.bags ?? 0) / team.length);
        const idx = team.indexOf(p.userId);
        const area: Area = { key: idx === 0 ? site : `${site}#${idx + 1}`, site, section: "", bags, label: team.length > 1 ? `${siteName(site)} (team of ${team.length})` : siteName(site) };
        return { counterId: p.userId, name: p.name, areas: [area], bags };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    const unassignedSites = tpSites.filter((x) => !bySite.has(x.site));
    const loads = rows.filter((r) => r.bags > 0).map((r) => r.bags);
    const spreadPct = loads.length ? Math.round(((Math.max(...loads) - Math.min(...loads)) / Math.max(...loads)) * 100) : 0;
    const warnings = unassignedSites.length ? [`No counter yet (count another day, or assign one): ${unassignedSites.map((x) => siteName(x.site)).join(", ")}`] : [];
    return { seed: 0, rows, unassigned: [], spreadPct, rotationRepeats: 0, multiSite: 0, warnings, rules };
  };
  const buildTp = () => {
    setPlan(buildThirdPartyPlan());
    setMode("new");
    setChanges([{ at: now(), by: store.me, what: `Third-party sites assigned by hand` }]);
    setPick([]);
  };

  /**
   * A fresh random plan. If counting has already started, every area with counts
   * stays with whoever counted most of it (at a third-party site, one team place
   * per person who counted there); someone not here today keeps theirs and gets
   * nothing new. Everything else is shared out at random.
   */
  const generate = () => {
    const counters = active.filter((p) => present.has(p.userId)).map((p) => counterOf(p));
    const idOf = (c: CountRow) => c.byId ?? profiles.find((p) => p.name === c.by)?.userId ?? store.allocation.people.find((p) => p.name === c.by)?.id;
    const fixed: { counterId: string; area: Area }[] = [];
    const rest: Area[] = [];
    const placed = new Map<SiteCode, Set<string>>();
    const built = buildAreas(scopedLines, counters.length, thirdParty, siteName, pathBays);
    for (const a of built) {
      const tally = new Map<string, number>();
      for (const c of store.counts) {
        if (hasLayout(a.site) ? c.site !== a.site || !zoneInSection(c.stack, a.section, a.site) : c.site !== a.site) continue;
        const id = idOf(c);
        if (id) tally.set(id, (tally.get(id) ?? 0) + 1);
      }
      const taken = placed.get(a.site) ?? new Set<string>();
      const who = [...tally.entries()].filter(([id]) => !taken.has(id)).sort((x, y) => y[1] - x[1])[0]?.[0];
      if (!who) {
        rest.push(a);
        continue;
      }
      fixed.push({ counterId: who, area: a });
      if (!hasLayout(a.site)) placed.set(a.site, taken.add(who));
    }
    const nameOf = (id: string) => profiles.find((p) => p.userId === id)?.name ?? store.allocation.people.find((p) => p.id === id)?.name ?? "Counter";
    const gone = [...new Set(fixed.map((f) => f.counterId))].filter((id) => !present.has(id)).map((id) => ({ id, name: nameOf(id), closed: true }) as AllocCounter);
    let next: Plan;
    if (fixed.length) {
      next = allocate({ lines: scopedLines, counters: [...counters, ...gone], rules, thirdParty, siteName, areas: rest, fixed });
      next.warnings = [`${fixed.length} area(s) already counted stay with whoever counted them.`, ...next.warnings];
    } else {
      // Auto-cap: a scope splits into only so many non-overlapping areas; if more counters are present
      // than that, only as many as there are areas are needed and the rest sit this count out (picked at random).
      let used = counters;
      let spare: AllocCounter[] = [];
      if (built.length < counters.length) {
        const sh = shuffle(counters, rng(Math.floor(Math.random() * 2 ** 31)));
        used = sh.slice(0, built.length);
        spare = sh.slice(built.length);
      }
      next = allocate({ lines: scopedLines, counters: used, rules, thirdParty, siteName, areas: built });
      if (spare.length) {
        next.rows = [...next.rows, ...spare.map((c) => ({ counterId: c.id, name: c.name, areas: [], bags: 0 }))].sort((a, b) => a.name.localeCompare(b.name));
        next.warnings = [
          `This scope splits into ${built.length} area(s); ${spare.length} of ${counters.length} counters aren't needed for it (${spare.map((c) => c.name).join(", ")}). Untick them, or widen the scope.`,
          ...next.warnings,
        ];
      }
    }
    setPlan(next);
    setMode("new");
    setChanges(fixed.length ? [{ at: now(), by: store.me, what: `Counting has started: ${fixed.length} counted area(s) kept with their counters, ${rest.length} shared out at random` }] : []);
    setPick([]);
  };

  /**
   * Keeps the bays each counter has already counted with them, and shares every **uncounted** bay out
   * again — re-split for the counters here now — so a tired counter's unreached bays go to the others,
   * even in a row they'd started. Someone not here keeps what they counted and gets nothing new.
   */
  const rebalance = () => {
    if (!published) return;
    const idOf = (c: CountRow) => c.byId ?? profiles.find((p) => p.name === c.by)?.userId ?? store.allocation.people.find((p) => p.name === c.by)?.id;
    const nameOf = (id: string) => profiles.find((p) => p.userId === id)?.name ?? store.allocation.people.find((p) => p.id === id)?.name ?? "Counter";
    const counts = store.counts
      .map((c) => ({ counterId: idOf(c), site: c.site, zone: hasLayout(c.site) ? c.stack : undefined }))
      .filter((c): c is { counterId: string; site: SiteCode; zone: string | undefined } => !!c.counterId);
    const presentCounters = active.filter((p) => present.has(p.userId)).map((p) => counterOf(p));
    const next = rebalanceAllocation({ lines: scopedLines, counts, present: presentCounters, nameOf, rules, thirdParty, siteName });
    setPlan(next);
    setMode("rebalance");
    const kept = counts.length;
    setChanges([{ at: now(), by: store.me, what: `Rebalanced ${published.name}: counted bays kept, uncounted bays re-split among ${presentCounters.length} counter(s) here` + (kept ? "" : " (nothing counted yet)") }]);
    setPick([]);
  };

  const swap = () => {
    if (!plan || pick.length !== 2) return;
    const [a, b] = pick.map((id) => plan.rows.find((r) => r.counterId === id)!);
    const rows = plan.rows.map((r) => (r === a ? { ...r, areas: b.areas, bags: b.bags } : r === b ? { ...r, areas: a.areas, bags: a.bags } : r));
    // A swap is the supervisor's call, so it's allowed - but any rule it breaks is shown and logged.
    const prof = (id: string) => profiles.find((p) => p.userId === id);
    const breaks = [
      ...(prof(a.counterId) ? ruleBreaks(counterOf(prof(a.counterId)!), b.areas, rules, thirdParty) : []),
      ...(prof(b.counterId) ? ruleBreaks(counterOf(prof(b.counterId)!), a.areas, rules, thirdParty) : []),
    ];
    setPlan({ ...plan, rows, warnings: [...plan.warnings, ...breaks.map((x) => `Override: ${x}.`)] });
    setChanges((c) => [...c, { at: now(), by: store.me, what: `Swapped ${a.name} and ${b.name}${breaks.length ? ` (overrides: ${breaks.join("; ")})` : ""}` }]);
    setPick([]);
  };

  const publish = async () => {
    if (!plan) return;
    setBusy(true);
    const name = await store.publishAllocation({ plan, present: [...present], changes });
    setBusy(false);
    if (name) setPlan(null);
  };

  /** 100%: pair the dispatch crew with the receive crew over the same areas. */
  const generatePaired = () => {
    const toCounter = (p: CounterProfile) => counterOf(p);
    setPaired(
      allocatePaired({
        lines: scopedLines,
        dispatchers: presentIn("dispatch").map(toCounter),
        receivers: presentIn("receive").map(toCounter),
        rules,
        thirdParty,
        siteName,
        pathBays,
      }),
    );
    setChanges([]);
    setPick([]);
  };

  /** 100%: merge the two per-crew plans into one role-tagged Plan and publish (two assignments per area). */
  const publishPaired = async () => {
    if (!paired) return;
    const mergedPlan: Plan = {
      seed: paired.seed,
      rows: [
        ...paired.dispatch.rows.filter((r) => r.areas.length).map((r) => ({ ...r, role: "dispatch" as const })),
        ...paired.receive.rows.filter((r) => r.areas.length).map((r) => ({ ...r, role: "receive" as const })),
      ],
      unassigned: paired.unassigned.map((u) => u.area),
      spreadPct: paired.spreadPct,
      rotationRepeats: paired.dispatch.rotationRepeats + paired.receive.rotationRepeats,
      multiSite: paired.dispatch.multiSite + paired.receive.multiSite,
      warnings: paired.warnings,
      rules,
    };
    setBusy(true);
    const name = await store.publishAllocation({ plan: mergedPlan, present: [...present], changes });
    setBusy(false);
    if (name) setPaired(null);
  };

  if (!st) return <p className="empty">There's no stock take in progress. Create one under Stock takes first.</p>;
  const shown = plan ?? published?.plan ?? null;
  const max = Math.max(1, ...(shown?.rows.map((r) => r.bags) ?? [1]));
  const presentCount = active.filter((p) => present.has(p.userId)).length;

  return (
    <>
      {!allowed && <ReadOnly who="Operations Admin" />}
      <div className="stats">
        <Stat label="Stock take" value={st.title.replace(/^Monthly Stock Take - /, "")} note={st.type} />
        <Stat label="Counters present" value={`${presentCount} of ${active.length}`} note="Active counter profiles" />
        <Stat label="Expected bags" value={n(scopedLines.reduce((s, l) => s + l.bg, 0))} note={is100 ? "From the stock take's XBS import" : phase === "ibero" ? "Ibero & Mill only" : "Third parties only"} />
        <Stat
          label="Current allocation"
          value={published ? published.name : "None yet"}
          note={published ? `Published ${published.at ?? ""}${published.by ? ` by ${published.by}` : ""}` : "Counters keep their old rows until one is published"}
        />
      </div>

      {!is100 && (
        <section className="panel">
          <div className="row-between">
            <h2 className="h3">What to allocate</h2>
            <span className="muted small">{phase === "third" ? "Choose who goes to each site by hand" : "Ibero & Mill bays, shared out at random"}</span>
          </div>
          <span className="seg" role="group" aria-label="What to allocate">
            <button type="button" disabled={!allowed} aria-pressed={phase === "ibero"} onClick={() => changePhase("ibero")}>
              Ibero &amp; Mill
            </button>
            <button type="button" disabled={!allowed} aria-pressed={phase === "third"} onClick={() => changePhase("third")}>
              Third parties
            </button>
          </span>
          <p className="muted small">Ibero and the third parties are often counted on different days — allocate one, publish, then the other. Third-party publishing replaces the current assignments; counts already taken are never moved.</p>
        </section>
      )}

      <section className="panel">
        <div className="row-between">
          <h2 className="h3">1. Who's here today</h2>
          <span className="rule-chips">
            {(Object.keys(RULE_TEXT) as (keyof typeof RULE_TEXT)[]).map((k) => (
              <Chip key={k} tone={rules[k] ? "ok" : "neutral"}>
                {RULE_TEXT[k]}: {rules[k] ? "on" : "off"}
              </Chip>
            ))}
          </span>
        </div>
        {!active.length ? (
          <p className="muted">No counter profiles yet. Add the people who count under Counter profiles.</p>
        ) : (
          <ul className="present-list">
            {active.map((p) => (
              <li key={p.userId}>
                <label className="check-line">
                  <input
                    type="checkbox"
                    disabled={!allowed}
                    checked={present.has(p.userId)}
                    onChange={(e) =>
                      setPresent((s) => {
                        const x = new Set(s);
                        if (e.target.checked) x.add(p.userId);
                        else x.delete(p.userId);
                        return x;
                      })
                    }
                  />
                  <span>
                    <strong>{p.name}</strong>
                    <span className="muted small">
                      {" "}
                      · home {p.homeSite ? siteName(p.homeSite) : "—"}
                      {p.homeRows.length ? ` rows ${p.homeRows.join(", ")}` : ""}
                      {p.thirdPartyOk ? " · third parties" : ""}
                    </span>
                  </span>
                </label>
                {is100 && present.has(p.userId) && (
                  <span className="seg" role="group" aria-label={`${p.name}'s crew`}>
                    <button type="button" disabled={!allowed} aria-pressed={roleOf(p.userId) === "dispatch"} onClick={() => setCrew((c) => ({ ...c, [p.userId]: "dispatch" }))}>
                      Dispatch
                    </button>
                    <button type="button" disabled={!allowed} aria-pressed={roleOf(p.userId) === "receive"} onClick={() => setCrew((c) => ({ ...c, [p.userId]: "receive" }))}>
                      Receive
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {is100 && !!presentCount && (
          <p className="muted small">
            Dispatch crew: {presentIn("dispatch").length} · Receive crew: {presentIn("receive").length} — each area is paired, one from each crew.
          </p>
        )}
        {allowed && (
          <div className="btn-row">
            {is100 ? (
              <button className="btn btn-primary" disabled={!presentIn("dispatch").length || !presentIn("receive").length} onClick={generatePaired}>
                <Shuffle size={18} aria-hidden /> {paired ? "Reshuffle pairs" : "Generate pairs"}
              </button>
            ) : phase === "third" ? (
              <span className="muted small">Pick who goes to each site below, then build the plan.</span>
            ) : (
              <>
                <button className="btn btn-primary" disabled={!presentCount} onClick={generate}>
                  <Shuffle size={18} aria-hidden /> {plan && mode === "new" ? "Reshuffle" : "Generate allocation"}
                </button>
                {published && (
                  <button className="btn" disabled={!presentCount} onClick={rebalance}>
                    <RotateCcw size={18} aria-hidden /> Rebalance what's not counted yet
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {!is100 && phase === "third" && (
        <section className="panel">
          <h2 className="h3">2. Who counts each third-party site</h2>
          <p className="muted small">
            Tap a counter to send them to a site. A counter goes to one site; a site can take several (e.g. AGL). Leave a site empty to count it another day.
          </p>
          {!tpSites.length ? (
            <p className="muted">No third-party sites in this stock take's scope.</p>
          ) : !active.some((p) => present.has(p.userId)) ? (
            <p className="muted">Tick who's here today above first, then assign them to sites.</p>
          ) : (
            tpSites.map((s, i) => {
              const here = active.filter((p) => present.has(p.userId) && tpAssign[p.userId] === s.site);
              return (
                <div key={s.site} style={i ? { marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--line, #e2e8f0)" } : undefined}>
                  <div className="row-between">
                    <strong>{siteName(s.site)}</strong>
                    <span className="muted small">
                      {n(s.bags)} bags · {here.length} counter{here.length === 1 ? "" : "s"}
                      {here.length ? ` · ~${n(Math.round(s.bags / here.length))} bags each` : ""}
                    </span>
                  </div>
                  <ul className="present-list">
                    {active
                      .filter((p) => present.has(p.userId))
                      .map((p) => {
                        const on = tpAssign[p.userId] === s.site;
                        const elsewhere = tpAssign[p.userId] && !on ? tpAssign[p.userId] : undefined;
                        return (
                          <li key={p.userId}>
                            <label className="check-line">
                              <input type="checkbox" disabled={!allowed} checked={on} onChange={() => toggleTp(p.userId, s.site)} />
                              <span>
                                <strong>{p.name}</strong>
                                {elsewhere && <span className="muted small"> · at {siteName(elsewhere)}</span>}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              );
            })
          )}
          {allowed && tpSites.length > 0 && (
            <div className="btn-row">
              <button className="btn btn-primary" disabled={!Object.keys(tpAssign).length} onClick={buildTp}>
                <Send size={18} aria-hidden /> Build the plan
              </button>
              {Object.keys(tpAssign).length > 0 && (
                <button className="btn" onClick={() => setTpAssign({})}>
                  Clear
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {is100 && paired && (
        <section className="panel">
          <div className="row-between">
            <h2 className="h3">2. Preview — dispatch/receive pairs (not published yet)</h2>
            <span>
              <Chip tone={paired.spreadPct <= 35 ? "ok" : "warn"}>Workload spread {paired.spreadPct}%</Chip> <Chip tone="neutral">Seed {paired.seed}</Chip>
            </span>
          </div>
          {paired.warnings.length > 0 && (
            <div className="callout callout-warn">
              <TriangleAlert size={16} aria-hidden />
              <ul className="plain">
                {paired.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Area</th>
                  <th>Dispatcher</th>
                  <th>Receiver</th>
                  <th className="num">Bags</th>
                </tr>
              </thead>
              <tbody>
                {paired.rows.map((r) => (
                  <tr key={r.area.key}>
                    <td>
                      <Chip tone={hasLayout(r.area.site) ? "info" : "warn"}>{r.area.label}</Chip>
                    </td>
                    <td>{r.dispatcherName ?? <span className="t-crit">— none</span>}</td>
                    <td>{r.receiverName ?? <span className="t-crit">— none</span>}</td>
                    <td className="num">{n(r.bags)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {allowed && (
            <div className="btn-row">
              <button className="btn btn-primary" disabled={busy || paired.unassigned.length > 0} onClick={publishPaired}>
                <Send size={18} aria-hidden /> {busy ? "Publishing…" : "Publish to the counters"}
              </button>
              <button className="btn" onClick={() => setPaired(null)}>
                Discard
              </button>
            </div>
          )}
          <p className="hint">
            Each area is published as two assignments — a dispatcher and a receiver — who count it blind to each other. Reshuffle, or change the crews above and regenerate, to adjust.
          </p>
        </section>
      )}

      {!(is100 && paired) && shown && (
        <section className="panel">
          <div className="row-between">
            <h2 className="h3">{plan ? (mode === "rebalance" ? "2. Rebalanced plan (not published yet)" : `${phase === "third" ? "3" : "2"}. Preview (not published yet)`) : `Published plan · ${published!.name}`}</h2>
            <span>
              <Chip tone={shown.spreadPct <= 35 ? "ok" : "warn"}>Workload spread {shown.spreadPct}%</Chip> <Chip tone="neutral">Seed {shown.seed}</Chip>
            </span>
          </div>
          {shown.warnings.length > 0 && (
            <div className="callout callout-warn">
              <TriangleAlert size={16} aria-hidden />
              <ul className="plain">
                {shown.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {plan && allowed && <th aria-label="Pick to swap" />}
                  <th>Counter</th>
                  <th>Areas</th>
                  <th className="num">Bags</th>
                  <th>Load</th>
                </tr>
              </thead>
              <tbody>
                {shown.rows.map((r) => (
                  <tr key={r.counterId}>
                    {plan && allowed && (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Pick ${r.name} to swap`}
                          checked={pick.includes(r.counterId)}
                          onChange={(e) => setPick((p) => (e.target.checked ? [...p, r.counterId].slice(-2) : p.filter((x) => x !== r.counterId)))}
                        />
                      </td>
                    )}
                    <td>
                      <strong>{r.name}</strong>
                      {plan && !present.has(r.counterId) && <span className="muted small"> · left, keeps what they counted</span>}
                    </td>
                    <td>
                      <span className="area-chips">
                        {r.areas.length ? r.areas.map((a) => <Chip key={a.key} tone={hasLayout(a.site) ? "info" : "warn"}>{a.label}</Chip>) : <span className="muted">Nothing</span>}
                      </span>
                    </td>
                    <td className="num">{n(r.bags)}</td>
                    <td>
                      <span className="bar-track load-bar">
                        <span className="bar-fill" style={{ width: `${(r.bags / max) * 100}%` }} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan && allowed && (
            <>
              {changes.length > 0 && (
                <ul className="plain muted small">
                  {changes.map((c, i) => (
                    <li key={i}>
                      {c.at} · {c.by}: {c.what}
                    </li>
                  ))}
                </ul>
              )}
              <div className="btn-row">
                <button className="btn" disabled={pick.length !== 2} onClick={swap}>
                  <ArrowLeftRight size={18} aria-hidden /> Swap the two ticked counters
                </button>
                <button className="btn btn-primary" disabled={busy || plan.unassigned.length > 0} onClick={publish}>
                  <Send size={18} aria-hidden /> {busy ? "Publishing…" : "Publish to the counters"}
                </button>
                <button className="btn" onClick={() => setPlan(null)}>
                  Discard
                </button>
              </div>
              <p className="hint">
                Publishing replaces {published ? published.name : "the current assignments"}: each counter sees their areas in the Stock Take app straight away. Counted work is never
                moved.
              </p>
            </>
          )}
          {!plan && published && published.changes.length > 0 && (
            <ul className="plain muted small">
              {published.changes.map((c, i) => (
                <li key={i}>
                  {c.at} · {c.by}: {c.what}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {runs.length > 1 && (
        <section className="block">
          <h2 className="h3">Earlier allocations on this stock take</h2>
          <ul className="plain muted small">
            {runs
              .filter((r) => r.status !== "Published")
              .map((r) => (
                <li key={r.id}>
                  {r.name} · {r.status} · {r.at ?? ""} {r.by ? `· ${r.by}` : ""} · {r.plan.rows.length} counters · spread {r.spreadPct}%
                </li>
              ))}
          </ul>
        </section>
      )}
    </>
  );
}

/* ---------- counter profiles ---------- */

const BLANK = (userId = "", name = ""): CounterProfile => ({ userId, name, homeSite: "IBR", homeRows: [], thirdPartyOk: false, active: true });

function ProfilesTab() {
  const store = useStore();
  const allowed = store.can("Counter profiles");
  const { profiles, people } = store.allocation;
  const [edit, setEdit] = useState<CounterProfile | null>(null);
  const [rows, setRows] = useState("");
  const free = people.filter((p) => !profiles.some((x) => x.userId === p.id));
  const open = (p: CounterProfile) => {
    setEdit(p);
    setRows(p.homeRows.join(", "));
  };
  const save = () => {
    if (!edit?.userId) return;
    // Home rows are rows of the home building (Export Warehouse A–G, Mill Export A–J).
    const valid = layoutOf(hasLayout(edit.homeSite) ? edit.homeSite : "IBR").rows;
    store.saveCounterProfile({ ...edit, homeRows: rows.toUpperCase().split(/[,\s]+/).filter((r) => r.length === 1 && valid.includes(r)) });
    setEdit(null);
  };

  return (
    <>
      {!allowed && <ReadOnly who="Operations Admin or IT Admin" />}
      <p className="muted">
        Who counts, and where they normally work. Home rows and home warehouse are never allocated to that person. Only counters cleared for third parties are sent to
        third-party sites.
      </p>
      {allowed && !edit && (
        <div className="btn-row">
          <button className="btn btn-primary" disabled={!free.length} onClick={() => open(BLANK())}>
            Add a counter
          </button>
        </div>
      )}
      {edit && (
        <section className="panel">
          <h2 className="h3">{edit.id ? `Edit ${edit.name}` : "Add a counter"}</h2>
          <div className="form-grid">
            {!edit.id && (
              <label className="field">
                <span className="field-label">Person</span>
                <select
                  className="input"
                  value={edit.userId}
                  onChange={(e) => setEdit({ ...edit, userId: e.target.value, name: people.find((p) => p.id === e.target.value)?.name ?? "" })}
                >
                  <option value="">Choose…</option>
                  {free.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              <span className="field-label">Home warehouse</span>
              <select className="input" value={edit.homeSite ?? ""} onChange={(e) => setEdit({ ...edit, homeSite: (e.target.value || undefined) as SiteCode | undefined })}>
                <option value="">None</option>
                {SITES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.short}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Home rows (in the home Ibero building)</span>
              <input className="input" value={rows} onChange={(e) => setRows(e.target.value)} placeholder="e.g. D, E" />
            </label>
            <label className="check-line">
              <input type="checkbox" checked={edit.thirdPartyOk} onChange={(e) => setEdit({ ...edit, thirdPartyOk: e.target.checked })} /> Cleared for third-party sites
            </label>
            <label className="check-line">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active counter
            </label>
          </div>
          <div className="btn-row">
            <button className="btn btn-primary" disabled={!edit.userId} onClick={save}>
              Save
            </button>
            <button className="btn" onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Counter</th>
              <th>Home warehouse</th>
              <th>Home rows</th>
              <th>Third parties</th>
              <th>Status</th>
              {allowed && <th aria-label="Edit" />}
            </tr>
          </thead>
          <tbody>
            {[...profiles]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => (
                <tr key={p.userId}>
                  <td>{p.name}</td>
                  <td>{p.homeSite ? siteName(p.homeSite) : "—"}</td>
                  <td>{p.homeRows.join(", ") || "—"}</td>
                  <td>{p.thirdPartyOk ? "Cleared" : "No"}</td>
                  <td>{p.active ? <Chip tone="ok">Active</Chip> : <Chip tone="neutral">Inactive</Chip>}</td>
                  {allowed && (
                    <td>
                      <button className="link" onClick={() => open(p)}>
                        Edit
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            {!profiles.length && (
              <tr>
                <td colSpan={6} className="muted">
                  No counter profiles yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
