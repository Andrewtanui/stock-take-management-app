// Random, balanced counter allocation. Pure - no data access - so it can be
// tested and the same inputs + seed always give the same plan (audit).
//
// 1. Areas from the stock take's XBS lines, weighted by expected bags:
//    Ibero rows, the stacks between two rows, each third-party site. Ibero has two
//    buildings (Export Warehouse, Mill Export), each split by its own floor plan;
//    one team counts both, so a counter can get areas in either.
// 2. Anything bigger than a fair share is split: a row into bay sections, a
//    third-party site into team places (several counters, same site).
// 3. Biggest area first goes to the eligible counter with the least work;
//    the counter order is shuffled with the seed, so ties fall randomly.
//    Hard rules: no home rows / home warehouse, third parties only for counters
//    cleared to travel. Soft rule: avoid last stock take's area (rotation).
//    Soft rule: keep each counter at one warehouse where the workload allows.
// 4. Many random attempts; the best wins: nothing unassigned, fewest rotation
//    repeats, fewest people at two warehouses, then the most even workload.

import { LAYOUT_SITES, hasLayout, parseSection, parseZone, sectionRows, sectionToken, sectionWords, sortSections, zoneFits } from "../shared/sections";
import type { SiteCode } from "./types";

export interface AllocLine {
  wh: SiteCode;
  z?: string;
  bg: number;
}

export interface AllocCounter {
  id: string;
  name: string;
  /** Rows they work in day to day (never allocated to them when the rule is on). */
  homeRows?: string[];
  /** Their own warehouse; a third-party site here is not allocated to them. */
  homeSite?: SiteCode;
  /** May go to third-party sites. Undefined = no profile yet (allowed, flagged). */
  thirdPartyOk?: boolean;
  /** Area keys they had last stock take ("IBR:D1-7", "AGL"). */
  lastAreas?: string[];
  /** True when the counter has no profile: rules needing one are skipped. */
  noProfile?: boolean;
  /** Keeps the areas in `fixed` but gets nothing new (e.g. left early, during a rebalance). */
  closed?: boolean;
}

export interface AllocRules {
  homeArea: boolean;
  rotation: boolean;
  thirdPartyClearance: boolean;
}

export interface Area {
  /** "IBR:D1-7", "IBR:C/D", "AGL", "AGL#2" (second place in a team at AGL). */
  key: string;
  site: SiteCode;
  /** Section token at Ibero; empty for a third-party site (whole site). */
  section: string;
  bags: number;
  label: string;
}

export interface PlanRow {
  counterId: string;
  name: string;
  areas: Area[];
  bags: number;
  /** 100% (zero-out) only: the crew this counter is on. Undefined on Monthly/Ad hoc. */
  role?: "dispatch" | "receive";
}

export interface Plan {
  seed: number;
  rows: PlanRow[];
  unassigned: Area[];
  /** (busiest − lightest) ÷ average, in %. */
  spreadPct: number;
  rotationRepeats: number;
  /** Counters who have areas at more than one warehouse. */
  multiSite: number;
  warnings: string[];
  rules: AllocRules;
}

/** 100% stock take: one area with its paired dispatcher and receiver (area-centric). */
export interface PairedRow {
  area: Area;
  bags: number;
  dispatcherId?: string;
  dispatcherName?: string;
  receiverId?: string;
  receiverName?: string;
}

export interface PairedPlan {
  seed: number;
  areas: Area[];
  rows: PairedRow[];
  /** The per-crew plans behind it (load bars, per-crew spread). */
  dispatch: Plan;
  receive: Plan;
  /** Worse of the two crews' workload spread. */
  spreadPct: number;
  /** Areas missing a dispatcher or a receiver. */
  unassigned: PairedRow[];
  warnings: string[];
}

/* ---------- seeded random (mulberry32) ---------- */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffle<T>(xs: T[], rand: () => number) {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- areas ---------- */

/** "Ibero bay 1" (bay column), "AGL" (whole third-party site). */
const words = (site: SiteCode, section: string, siteName: (c: SiteCode) => string) => {
  if (!hasLayout(site)) return siteName(site);
  if (section.startsWith("#")) return `${siteName(site)} bay ${section.slice(1)}`;
  const w = sectionWords(section, site);
  return `${siteName(site)} ${w[0].toLowerCase()}${w.slice(1)}`;
};

/**
 * The areas to hand out. Ibero is allocated by **bay columns** (ISS-53): one area per bay number,
 * spanning every row of a building — the stacks at A1, B1, … G1 are one area, "bay 1". This balances
 * the uneven rows (a counter's column cuts through all of them) and labels the work by number. Bays
 * that hold no coffee are skipped: the `pathBays` set (e.g. the walkways at bays 2 and 13 of the
 * Export Warehouse) and, as a backstop, any empty bay. Third-party sites are counted whole (split
 * into a team when one site is bigger than a fair share). `counters` only sizes third-party teams.
 */
export function buildAreas(
  lines: AllocLine[],
  counters: number,
  thirdParty: Set<SiteCode>,
  siteName: (c: SiteCode) => string,
  pathBays?: Partial<Record<SiteCode, Set<number>>>,
): Area[] {
  const areas: Area[] = [];
  // Ibero: bags per bay column (bay number) per building. A stack counts in its first bay; a
  // between-rows stack (A/B-01) folds into that bay's column like any other.
  const bayBags = new Map<string, number>();
  for (const l of lines) {
    if (!hasLayout(l.wh) || !l.z || !zoneFits(l.z, l.wh)) continue;
    const k = `${l.wh}#${parseZone(l.z)!.bay}`;
    bayBags.set(k, (bayBags.get(k) ?? 0) + l.bg);
  }
  const cols = [...bayBags.entries()]
    .map(([k, bags]) => { const [site, bay] = k.split("#"); return { site: site as SiteCode, bay: +bay, bags }; })
    .sort((a, b) => LAYOUT_SITES.indexOf(a.site) - LAYOUT_SITES.indexOf(b.site) || a.bay - b.bay);
  for (const { site, bay, bags } of cols) {
    if (!bags || pathBays?.[site]?.has(bay)) continue;
    const section = `#${bay}`;
    areas.push({ key: `${site}:${section}`, site, section, bags, label: `${siteName(site)} bay ${bay}` });
  }
  // Third-party sites: counted whole; a big one becomes a team of several counters at one site.
  const total = lines.reduce((a, l) => a + l.bg, 0);
  const fair = counters > 0 ? total / counters : total;
  const bySite = new Map<SiteCode, number>();
  for (const l of lines) if (thirdParty.has(l.wh)) bySite.set(l.wh, (bySite.get(l.wh) ?? 0) + l.bg);
  for (const [site, bags] of bySite) {
    if (!bags) continue;
    // Nearest whole team: rounding up would leave every site counter lighter than the rest.
    const team = Math.max(1, Math.round(bags / fair));
    for (let i = 1; i <= team; i++)
      areas.push({ key: i === 1 ? site : `${site}#${i}`, site, section: "", bags: bags / team, label: team > 1 ? `${siteName(site)} (team of ${team})` : siteName(site) });
  }
  return areas;
}

/* ---------- allocation ---------- */

// Strip only a third-party team suffix (AGL#2 → AGL). Ibero bay-column keys ("IBR:#1") keep their
// number — each bay column is a distinct area, so a counter may hold several of them.
const baseKey = (a: Area) => (a.key.includes(":") ? a.key : a.key.replace(/#\d+$/, ""));
/** Where a counter works for the one-warehouse rule: Ibero's two buildings share a compound, so they count as one place. */
const place = (site: SiteCode) => (hasLayout(site) ? "IBERO" : site);

function eligible(c: AllocCounter, a: Area, rules: AllocRules, thirdParty: Set<SiteCode>) {
  if (rules.homeArea && !c.noProfile) {
    // Home rows are rows of the counter's home building (Export Warehouse unless set): row D at
    // Mill Export isn't the home row D of an Export Warehouse counter. A third-party home is the whole site.
    if (hasLayout(a.site) && (c.homeSite ?? "IBR") === a.site && sectionRows(a.section, a.site).some((r) => c.homeRows?.includes(r))) return false;
    if (!hasLayout(a.site) && c.homeSite === a.site) return false;
  }
  if (rules.thirdPartyClearance && thirdParty.has(a.site) && c.thirdPartyOk === false) return false;
  return true;
}

function attempt(areas: Area[], counters: AllocCounter[], rules: AllocRules, thirdParty: Set<SiteCode>, seed: number, fixed: Map<string, Area[]>) {
  const rand = rng(seed);
  const order = shuffle(counters, rand);
  const load = new Map(order.map((c) => [c.id, (fixed.get(c.id) ?? []).reduce((s, a) => s + a.bags, 0)]));
  const given = new Map(order.map((c) => [c.id, [...(fixed.get(c.id) ?? [])]]));
  const unassigned: Area[] = [];
  let repeats = 0;
  // Slack for keeping someone at one warehouse: a quarter of a fair share.
  const slack = (areas.reduce((s, a) => s + a.bags, 0) / Math.max(1, counters.length)) * 0.25;
  // Biggest first; equal sizes in random order.
  const queue = shuffle(areas, rand).sort((a, b) => b.bags - a.bags);
  for (const a of queue) {
    const ok = order.filter((c) => !c.closed && eligible(c, a, rules, thirdParty) && !given.get(c.id)!.some((g) => baseKey(g) === baseKey(a)));
    if (!ok.length) {
      unassigned.push(a);
      continue;
    }
    const fresh = rules.rotation ? ok.filter((c) => !c.lastAreas?.includes(baseKey(a))) : ok;
    const pool = fresh.length ? fresh : ok;
    if (rules.rotation && !fresh.length) repeats++;
    // Prefer counters already at this warehouse (or with nothing yet), so nobody travels
    // between sites mid-count - unless that would load them far more than the lightest.
    const min = Math.min(...pool.map((c) => load.get(c.id)!));
    const sameSite = pool.filter((c) => given.get(c.id)!.every((g) => place(g.site) === place(a.site)));
    const sameMin = sameSite.length ? Math.min(...sameSite.map((c) => load.get(c.id)!)) : Infinity;
    const from = sameMin <= min + slack ? sameSite : pool;
    const best = Math.min(...from.map((c) => load.get(c.id)!));
    const pick = from.find((c) => load.get(c.id)! === best)!; // `order` is shuffled, so ties are random
    given.get(pick.id)!.push(a);
    load.set(pick.id, load.get(pick.id)! + a.bags);
  }
  const loads = order.filter((c) => !c.closed).map((c) => load.get(c.id)!);
  const avg = loads.reduce((s, x) => s + x, 0) / Math.max(1, loads.length);
  const spreadPct = avg ? ((Math.max(...loads) - Math.min(...loads)) / avg) * 100 : 0;
  const multiSite = order.filter((c) => new Set(given.get(c.id)!.map((g) => place(g.site))).size > 1).length;
  return { order, given, load, unassigned, repeats, spreadPct, multiSite };
}

/**
 * Allocates areas to the counters present. `fixed` keeps areas already
 * handed out (e.g. counted ones during a rebalance) with their counter.
 */
export function allocate(input: {
  lines: AllocLine[];
  counters: AllocCounter[];
  rules: AllocRules;
  thirdParty: Set<SiteCode>;
  siteName: (c: SiteCode) => string;
  seed?: number;
  attempts?: number;
  /** Areas to hand out instead of building them from the lines (rebalance). */
  areas?: Area[];
  fixed?: { counterId: string; area: Area }[];
  /** Bay numbers per building that hold no coffee (walkways) — never allocated. */
  pathBays?: Partial<Record<SiteCode, Set<number>>>;
}): Plan {
  const seed = input.seed ?? Math.floor(Math.random() * 2 ** 31);
  const rules = input.rules;
  const warnings: string[] = [];
  if (!input.counters.length) return { seed, rows: [], unassigned: [], spreadPct: 0, rotationRepeats: 0, multiSite: 0, warnings: ["No counters present."], rules };
  const areas = input.areas ?? buildAreas(input.lines, input.counters.length, input.thirdParty, input.siteName, input.pathBays);
  const fixed = new Map<string, Area[]>();
  for (const f of input.fixed ?? []) fixed.set(f.counterId, [...(fixed.get(f.counterId) ?? []), f.area]);

  // Many tries from one seed; keep the most even plan (fewest rotation repeats on a tie).
  const tries = input.attempts ?? 200;
  const next = rng(seed);
  let best: (ReturnType<typeof attempt> & { seed: number }) | null = null;
  for (let i = 0; i < tries; i++) {
    const s = i === 0 ? seed : Math.floor(next() * 2 ** 31);
    const r = attempt(areas, input.counters, rules, input.thirdParty, s, fixed);
    // Unassigned areas worst, then rotation repeats, then people at two warehouses, then unevenness.
    const score = (x: typeof r) => x.unassigned.length * 1e6 + x.repeats * 1e3 + x.multiSite * 15 + x.spreadPct;
    if (!best || score(r) < score(best)) best = { ...r, seed: s };
  }
  const b = best!;
  for (const c of input.counters) if (c.noProfile) warnings.push(`${c.name} has no counter profile: home-area and third-party rules weren't applied to them.`);
  if (b.unassigned.length) warnings.push(`${b.unassigned.length} area(s) had no eligible counter: ${b.unassigned.map((a) => a.label).join(", ")}.`);
  if (b.repeats) warnings.push(`${b.repeats} area(s) went to someone who had them last time (no one else was eligible).`);
  if (b.multiSite) warnings.push(`${b.multiSite} counter(s) work at two warehouses, to keep the workload even.`);
  const rows: PlanRow[] = b.order
    .map((c) => ({ counterId: c.id, name: c.name, areas: b.given.get(c.id)!, bags: Math.round(b.load.get(c.id)!) }))
    .sort((x, y) => x.name.localeCompare(y.name));
  return { seed: b.seed, rows, unassigned: b.unassigned, spreadPct: Math.round(b.spreadPct * 10) / 10, rotationRepeats: b.repeats, multiSite: b.multiSite, warnings, rules };
}

/**
 * 100% (zero-out) stock take: every area is counted twice, by a **dispatcher** (counts bags out) and a
 * paired **receiver** (counts bags in), who are blind to each other. Two fixed crews: the dispatch crew
 * and the receive crew (disjoint, so dispatcher ≠ receiver is guaranteed). The same areas are shared out
 * within each crew by the normal rules (no home rows, rotation, third-party clearance, one warehouse),
 * then zipped per area. Deterministic from the seed.
 */
export function allocatePaired(input: {
  lines: AllocLine[];
  dispatchers: AllocCounter[];
  receivers: AllocCounter[];
  rules: AllocRules;
  thirdParty: Set<SiteCode>;
  siteName: (c: SiteCode) => string;
  seed?: number;
  attempts?: number;
  pathBays?: Partial<Record<SiteCode, Set<number>>>;
}): PairedPlan {
  const seed = input.seed ?? Math.floor(Math.random() * 2 ** 31);
  const empty: Plan = { seed, rows: [], unassigned: [], spreadPct: 0, rotationRepeats: 0, multiSite: 0, warnings: [], rules: input.rules };
  if (!input.dispatchers.length || !input.receivers.length) {
    const warnings = [!input.dispatchers.length ? "No dispatch crew: mark at least one present counter as Dispatch." : "", !input.receivers.length ? "No receive crew: mark at least one present counter as Receive." : ""].filter(Boolean);
    return { seed, areas: [], rows: [], dispatch: empty, receive: empty, spreadPct: 0, unassigned: [], warnings };
  }

  // Build the areas once from the biggest crew, so both crews stay busy, then hand the SAME areas to each.
  const crewMax = Math.max(input.dispatchers.length, input.receivers.length);
  const areas = buildAreas(input.lines, crewMax, input.thirdParty, input.siteName, input.pathBays);
  const run = (counters: AllocCounter[], s: number) =>
    allocate({ lines: input.lines, counters, rules: input.rules, thirdParty: input.thirdParty, siteName: input.siteName, areas, seed: s, attempts: input.attempts });
  const dispatch = run(input.dispatchers, seed);
  const receive = run(input.receivers, seed + 1);

  const owner = (plan: Plan) => {
    const m = new Map<string, { id: string; name: string }>();
    for (const r of plan.rows) for (const a of r.areas) m.set(a.key, { id: r.counterId, name: r.name });
    return m;
  };
  const dispOf = owner(dispatch);
  const recvOf = owner(receive);
  const rows: PairedRow[] = areas
    .map((area) => {
      const d = dispOf.get(area.key);
      const r = recvOf.get(area.key);
      return { area, bags: Math.round(area.bags), dispatcherId: d?.id, dispatcherName: d?.name, receiverId: r?.id, receiverName: r?.name };
    })
    .sort((a, b) => b.bags - a.bags);

  const unassigned = rows.filter((r) => !r.dispatcherId || !r.receiverId);
  const warnings = [...dispatch.warnings.map((w) => `Dispatch: ${w}`), ...receive.warnings.map((w) => `Receive: ${w}`)];
  if (unassigned.length) warnings.unshift(`${unassigned.length} area(s) are missing a dispatcher or receiver (crews too small or blocked by a rule).`);
  if (input.dispatchers.length === 1) warnings.push("Only one dispatcher: they take every area.");
  if (input.receivers.length === 1) warnings.push("Only one receiver: they take every area.");

  return { seed, areas, rows, dispatch, receive, spreadPct: Math.max(dispatch.spreadPct, receive.spreadPct), unassigned, warnings };
}

/**
 * Rebalance in progress: hand the **uncounted** work out again among the counters here, re-split for
 * how many are present now (not the chunks the first plan happened to make). Counted work stays with
 * whoever counted it — judged per **bay**, so the bays a counter hasn't reached yet in a row they
 * started are freed and shared out, while their done bays stay theirs. A counter who isn't here keeps
 * what they counted and gets nothing new.
 *
 * `counts` = one entry per saved count line (its counter and, at an Ibero building, its location).
 */
export function rebalanceAllocation(input: {
  lines: AllocLine[];
  counts: { counterId: string; site: SiteCode; zone?: string }[];
  present: AllocCounter[];
  nameOf: (id: string) => string;
  rules: AllocRules;
  thirdParty: Set<SiteCode>;
  siteName: (c: SiteCode) => string;
  seed?: number;
  attempts?: number;
}): Plan {
  const { lines, counts, present, nameOf, rules, thirdParty, siteName } = input;
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => m.set(k, [...(m.get(k) ?? []), v]);
  const bayKey = (site: SiteCode, z: string) => {
    const p = parseZone(z)!;
    return `${site}|${p.row}|${p.rowTo}|${p.bay}`;
  };

  // Bags XBS expects per bay (Ibero) and per third-party site.
  const bayBags = new Map<string, number>();
  const siteBags = new Map<SiteCode, number>();
  for (const l of lines) {
    if (hasLayout(l.wh)) {
      if (l.z && zoneFits(l.z, l.wh)) bayBags.set(bayKey(l.wh, l.z), (bayBags.get(bayKey(l.wh, l.z)) ?? 0) + l.bg);
    } else siteBags.set(l.wh, (siteBags.get(l.wh) ?? 0) + l.bg);
  }

  // Who counted each bay / started each third-party site (most count lines wins).
  const bayTally = new Map<string, Map<string, number>>();
  const siteTally = new Map<SiteCode, Map<string, number>>();
  const bump = (t: Map<string, number>, id: string) => t.set(id, (t.get(id) ?? 0) + 1);
  for (const c of counts) {
    if (hasLayout(c.site)) {
      if (!c.zone || !zoneFits(c.zone, c.site)) continue;
      const k = bayKey(c.site, c.zone);
      bump(bayTally.get(k) ?? bayTally.set(k, new Map()).get(k)!, c.counterId);
    } else bump(siteTally.get(c.site) ?? siteTally.set(c.site, new Map()).get(c.site)!, c.counterId);
  }
  const owner = (t: Map<string, number>) => [...t.entries()].sort((a, b) => b[1] - a[1])[0][0];

  // Uncounted work only: bays with no count, third-party sites not started. Re-split for the present crew.
  const uncountedLines = lines.filter((l) =>
    hasLayout(l.wh) ? !(l.z && zoneFits(l.z, l.wh) && bayTally.has(bayKey(l.wh, l.z))) : !siteTally.has(l.wh),
  );

  // Counted work stays with its counter: Ibero bays grouped into contiguous runs, each a kept section.
  const fixed: { counterId: string; area: Area }[] = [];
  const byOwner = new Map<string, { site: SiteCode; row: string; rowTo: string; bay: number }[]>();
  for (const [key, t] of bayTally) {
    const [site, row, rowTo, bay] = key.split("|");
    push(byOwner, owner(t), { site: site as SiteCode, row, rowTo, bay: +bay });
  }
  const runs = (ns: number[]): [number, number][] => {
    const out: [number, number][] = [];
    for (const nb of [...new Set(ns)].sort((a, b) => a - b)) {
      const last = out[out.length - 1];
      if (last && nb === last[1] + 1) last[1] = nb;
      else out.push([nb, nb]);
    }
    return out;
  };
  for (const [counterId, bays] of byOwner) {
    const groups = new Map<string, number[]>();
    for (const b of bays) push(groups, `${b.site}|${b.row}|${b.rowTo}`, b.bay);
    for (const [k, nums] of groups) {
      const [site, row, rowTo] = k.split("|");
      for (const [from, to] of runs(nums)) {
        let bags = 0;
        for (let b = from; b <= to; b++) bags += bayBags.get(`${site}|${row}|${rowTo}|${b}`) ?? 0;
        const section = sectionToken(row, rowTo, from, to, site);
        fixed.push({ counterId, area: { key: `${site}:${section}`, site: site as SiteCode, section, bags, label: words(site as SiteCode, section, siteName) } });
      }
    }
  }
  for (const [site, t] of siteTally) fixed.push({ counterId: owner(t), area: { key: site, site, section: "", bags: siteBags.get(site) ?? 0, label: words(site, "", siteName) } });

  const hereIds = new Set(present.map((c) => c.id));
  const gone = [...new Set(fixed.map((f) => f.counterId))].filter((id) => !hereIds.has(id)).map((id) => ({ id, name: nameOf(id), closed: true }) as AllocCounter);

  // Clamp each fresh area to the bays that actually have uncounted stock, so a section's token never
  // spans the counted bays a neighbour kept (buildAreas splits over the whole row's bay range).
  const uncountedBays = new Map<string, Set<number>>();
  for (const l of uncountedLines) {
    if (!hasLayout(l.wh) || !l.z || !zoneFits(l.z, l.wh)) continue;
    const p = parseZone(l.z)!;
    const k = `${l.wh}|${p.row}|${p.rowTo}`;
    (uncountedBays.get(k) ?? uncountedBays.set(k, new Set()).get(k)!).add(p.bay);
  }
  const tight = (a: Area): Area => {
    const s = hasLayout(a.site) ? parseSection(a.section, a.site) : null;
    if (!s) return a;
    const inRange = [...(uncountedBays.get(`${a.site}|${s.row}|${s.rowTo}`) ?? [])].filter((b) => b >= s.bayFrom && b <= s.bayTo).sort((x, y) => x - y);
    if (!inRange.length || (inRange[0] === s.bayFrom && inRange[inRange.length - 1] === s.bayTo)) return a;
    const section = sectionToken(s.row, s.rowTo, inRange[0], inRange[inRange.length - 1], a.site);
    return { ...a, section, key: `${a.site}:${section}`, label: words(a.site, section, siteName) };
  };
  const areas = buildAreas(uncountedLines, present.length, thirdParty, siteName).map(tight);
  return allocate({ lines: uncountedLines, counters: [...present, ...gone], rules, thirdParty, siteName, areas, fixed, seed: input.seed, attempts: input.attempts });
}

/** Rules a set of areas breaks for a counter (used to flag a supervisor's swap). */
export function ruleBreaks(c: AllocCounter, areas: Area[], rules: AllocRules, thirdParty: Set<SiteCode>) {
  const out: string[] = [];
  for (const a of areas) {
    if (!eligible(c, a, { ...rules, thirdPartyClearance: false }, thirdParty)) out.push(`${a.label} is ${c.name}'s home area`);
    else if (!eligible(c, a, rules, thirdParty)) out.push(`${c.name} isn't cleared for third-party sites (${a.label})`);
    else if (rules.rotation && c.lastAreas?.includes(baseKey(a))) out.push(`${c.name} had ${a.label} last time`);
  }
  return out;
}

/** The assignment fields for one counter's areas at one site. */
export function assignmentFor(areas: Area[]) {
  const site = areas[0]?.site ?? "IBR";
  const sections = sortSections([...new Set(areas.filter((a) => hasLayout(a.site)).map((a) => a.section))], site);
  return { sections: sections.join(","), bags: Math.round(areas.reduce((s, a) => s + a.bags, 0)) };
}

/**
 * Who does a blind recount: a different counter, present today, not the one who
 * counted, not someone whose home area it is (and cleared for third parties).
 * Fewest open recounts first, so the load is spread; then random.
 */
export function pickRecounter(o: {
  site: SiteCode;
  stack: string;
  exclude: string[];
  counters: AllocCounter[];
  openRecounts: Record<string, number>;
  rules: AllocRules;
  thirdParty: Set<SiteCode>;
  rand?: () => number;
}): AllocCounter | undefined {
  const z = hasLayout(o.site) ? parseZone(o.stack) : null;
  const area: Area = { key: "", site: o.site, section: z ? sectionToken(z.row, z.rowTo, undefined, undefined, o.site) : "", bags: 0, label: o.stack || o.site };
  const ok = o.counters.filter((c) => !o.exclude.includes(c.id) && eligible(c, area, o.rules, o.thirdParty));
  if (!ok.length) return undefined;
  const least = Math.min(...ok.map((c) => o.openRecounts[c.id] ?? 0));
  const pool = ok.filter((c) => (o.openRecounts[c.id] ?? 0) === least);
  return pool[Math.floor((o.rand ?? Math.random)() * pool.length)];
}
