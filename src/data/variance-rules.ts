// Turns count lines into variances: compares what was counted on each
// submitted stack with every XBS line of the same lot there, and suggests a
// cause with the evidence behind it. Pure — no data access — so it can be
// tested and later moved into a Power Automate flow or plug-in.
//
// A lot is one batch at one place: at Ibero the stack (XBS zone); at third
// parties the whole site, because XBS has no stack locations there.

import { MATCH_TOLERANCE_KG } from "../shared/count-rules";
import type { RootCause, SiteCode, XbsLine } from "./types";

export interface CountFact {
  lineId: string;
  site: SiteCode;
  stack: string;
  batch: string;
  outturn: string;
  grade: string;
  units: number;
  kg: number;
  by: string;
  at: string;
  other: boolean;
  /** The blind recount this line answers (its R-### name); its lines replace earlier ones for the lot. */
  recount?: string;
}

export interface VarianceDraft {
  /** Stable identity: `${site}||${batch}|${gradeKey}` — bay-independent, but one draft per grade
   * of a batch so each grade nets within itself (matching the floor / XBS reconciliation). */
  key: string;
  site: SiteCode;
  stack: string;
  batch: string;
  outturn: string;
  grade: string;
  expectedUnits: number;
  countedUnits: number;
  expectedKg: number;
  countedKg: number;
  cause: RootCause;
  why: string;
  lineId?: string;
  counter: string;
  at: string;
}

const n = (x: number) => x.toLocaleString("en-GB", { maximumFractionDigits: 1 });

/**
 * The grade as it keys a lot: the primary grade only (before any " · " suffix), upper-cased and
 * trimmed, so a count ("AA") and its XBS line ("AA") share one key while the two sides of a real
 * multi-grade batch (AA vs PB) stay separate — the same granularity the floor reconciliation uses.
 */
export const gradeKey = (g?: string) => (g ?? "").split("·")[0].trim().toUpperCase();

/**
 * A lot XBS took in within this many days (at the snapshot) is still settling
 * after delivery: Logistics see partial "shuttle" deliveries and weight lost on
 * the way, both handled with the third-party warehouse (discovery, Logistics).
 */
const RECENT_DAYS = 14;
/** "Wrong lot number": the weight of the counted lot and the XBS lot agree within this (kg, or share of the XBS weight). */
const WRONG_LOT_KG = 5;
const WRONG_LOT_SHARE = 0.01;
/** Start of the why of a lot counted under a mistyped number; the likely XBS outturn follows it. */
export const WRONG_LOT_MARK = "Wrong lot number? Probably";
const plural = (x: number, w: string) => `${n(Math.abs(x))} ${w}${Math.abs(x) === 1 ? "" : "s"}`;

/** Edits (insert, delete, change one character) between two outturns: "KC8181" -> "KCS8181" is 1. */
export function typos(a: string, b: string) {
  const x = a.toUpperCase(), y = b.toUpperCase();
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
}

/**
 * A third-party site closed: reported empty, or finished (every stack counted) - either way every
 * lot XBS has there that wasn't counted counts as 0 - or not counted on purpose (its lots are differences
 * at 0, carried to the reconciliation).
 */
export interface EmptySite {
  site: SiteCode;
  /** The site's marker stack ("Whole site"). */
  stack: string;
  by: string;
  at: string;
  reason: string;
  /** Finished after counting its stacks (rather than found empty). */
  finished?: boolean;
  /**
   * Not counted on purpose (too little to count): every lot XBS has there is a difference at 0, with
   * the cause "Third party not counted", carried to the reconciliation as a reconciling item.
   */
  notCounted?: boolean;
}

export function draftVariances(
  counts: CountFact[],
  xbs: XbsLine[],
  submittedStacks: { site: SiteCode; stack: string }[],
  thirdParty: Set<SiteCode>,
  siteShort: (s: SiteCode) => string,
  emptySites: EmptySite[] = [],
): VarianceDraft[] {
  // A lot is one batch-and-grade at one site, regardless of which bay it sits in. The stack segment is
  // kept blank (as it always has been for third parties) so a lot's XBS lines and its counts share ONE
  // key even when the coffee was counted at a different bay than XBS books it — the two no longer split
  // into a "+ counted / expects 0" over and a "− counted 0 / expects N" short. The bay is carried on
  // the draft (where it was counted) for targeting and the location note, not in the key.
  // Grade IS in the key: a batch booked across grades (e.g. AA and PB) nets within each grade, matching
  // the XBS floor reconciliation — collapsing grades into one net hid a real per-grade short behind the
  // other grade's over. A count's grade and its XBS line's grade are normalised the same way (gradeKey).
  const lotKey = (site: SiteCode, batch: string, grade: string) => `${site}||${batch}|${gradeKey(grade)}`;
  const where = (l: XbsLine) => `${siteShort(l.wh)}${!thirdParty.has(l.wh) && l.z ? " " + l.z : ""}`;

  // Counted, by lot. Once a lot is recounted, only the latest recount's lines
  // count: it is usually done by a different counter, and isn't a duplicate.
  const counted = new Map<string, CountFact[]>();
  for (const c of counts) {
    if (c.other) continue;
    const k = lotKey(c.site, c.batch, c.grade);
    counted.set(k, [...(counted.get(k) ?? []), c]);
  }
  // Keep the latest recount round's lines — but PER BAY, not per lot. A blind recount is of one bay
  // (stack), so it supersedes only that bay's earlier count, never the whole lot's other bays. Since
  // the lot key is now bay-independent, a lot can hold several bays; superseding across the lot would
  // wrongly drop the bays a recount didn't touch (e.g. a lot booked over 4 zones, one bay recounted,
  // the other three discarded). EXCEPT a round that found nothing (0 units) does not supersede an
  // earlier round that found stock: 0 means the recounter could not locate it here, not that it's gone.
  const rn = (x?: string) => Number((x ?? "").replace(/\D/g, "")) || 0; // 0 = the first (non-recount) count
  const roundUnits = (ls: CountFact[]) => ls.reduce((t, c) => t + c.units, 0);
  for (const [k, cs] of counted) {
    if (!cs.some((c) => c.recount)) continue;
    const byBay = new Map<string, CountFact[]>();
    for (const c of cs) byBay.set(c.stack, [...(byBay.get(c.stack) ?? []), c]);
    const kept: CountFact[] = [];
    for (const bayCs of byBay.values()) {
      if (!bayCs.some((c) => c.recount)) {
        kept.push(...bayCs);
        continue;
      }
      const rounds = new Map<number, CountFact[]>();
      for (const c of bayCs) rounds.set(rn(c.recount), [...(rounds.get(rn(c.recount)) ?? []), c]);
      const order = [...rounds.keys()].sort((a, b) => b - a); // highest round first
      const governing = order.find((r) => roundUnits(rounds.get(r)!) > 0) ?? order[0];
      kept.push(...rounds.get(governing)!);
    }
    counted.set(k, kept);
  }

  // Which lots to judge: every expected lot on a submitted Ibero stack, and
  // every counted lot on a submitted stack anywhere.
  const judge = new Set<string>();
  const submitted = new Set(submittedStacks.map((s) => `${s.site}|${s.stack}`));
  for (const s of submittedStacks)
    if (!thirdParty.has(s.site)) for (const l of xbs) if (l.wh === s.site && l.z === s.stack) judge.add(lotKey(l.wh, l.b, l.i));
  for (const [k, cs] of counted) if (cs.some((c) => submitted.has(`${c.site}|${c.stack}`))) judge.add(k);
  // A site reported empty or finished: every lot XBS has there is judged (not counted = 0).
  const emptyAt = new Map(emptySites.filter((e) => thirdParty.has(e.site)).map((e) => [e.site, e]));
  for (const l of xbs) if (emptyAt.has(l.wh)) judge.add(lotKey(l.wh, l.b, l.i));

  // A counted lot XBS has, at the same place, with the same units and weight and an outturn at most
  // two characters away: the twin of a lot XBS doesn't have.
  const xbsBatches = new Set(xbs.map((l) => `${l.wh}|${l.b}`));
  const typedTwin = (site: SiteCode, stack: string, batch: string, outturn: string, units: number, kg: number) => {
    for (const [k, cs] of counted) {
      const [s2, st2, b2] = k.split("|");
      if (s2 !== site || st2 !== stack || b2 === batch || !xbsBatches.has(`${site}|${b2}`)) continue;
      const u = cs.reduce((a, c) => a + c.units, 0);
      const w = cs.reduce((a, c) => a + c.kg, 0);
      if (u === units && Math.abs(w - kg) < MATCH_TOLERANCE_KG && typos(cs[0].outturn, outturn) <= 2) return cs[0];
    }
    return undefined;
  };
  let twin: CountFact | undefined;

  // A counted outturn XBS has nowhere, but XBS has exactly one lot (any site, Blocked for processing
  // too) one or two characters off with the same grade and about the same weight: most likely the
  // same coffee under a mistyped number (Oct 2026: 51MH1001 counted at Ibero C-11, XBS 51MG1001 at
  // AGL, 440 vs 438 kg). Lot numbers run in sequence, so the grade and weight are what make it one.
  const xbsLots = new Map<string, { site: SiteCode; outturn: string; grade: string; kg: number; at: Set<string> }>();
  for (const l of xbs) {
    const k = `${l.wh}|${l.o.toUpperCase()}|${l.i.trim().toUpperCase()}`;
    const lot = xbsLots.get(k) ?? { site: l.wh, outturn: l.o, grade: l.i.trim().toUpperCase(), kg: 0, at: new Set<string>() };
    lot.kg += l.kg;
    lot.at.add(where(l));
    xbsLots.set(k, lot);
  }
  const likelyLot = (outturn: string, grade: string, kg: number) => {
    const g = grade.trim().toUpperCase();
    const hits = [...xbsLots.values()].filter(
      (x) => (!g || !x.grade || x.grade === g) && Math.abs(x.kg - kg) <= Math.max(WRONG_LOT_KG, x.kg * WRONG_LOT_SHARE) && typos(x.outturn, outturn) <= 2,
    );
    return hits.length === 1 ? hits[0] : undefined;
  };
  let likely: ReturnType<typeof likelyLot>;

  // Grades present per batch at a site, on each side — to tell a genuine grade mismatch (same lot
  // counted under grade X, XBS books it as grade Y) from an outturn that isn't in XBS at all.
  const bkeyOf = (site: SiteCode, batch: string) => `${site}|${batch}`;
  const xbsGradesByBatch = new Map<string, Set<string>>();
  for (const l of xbs) (xbsGradesByBatch.get(bkeyOf(l.wh, l.b)) ?? xbsGradesByBatch.set(bkeyOf(l.wh, l.b), new Set()).get(bkeyOf(l.wh, l.b))!).add(gradeKey(l.i));
  const countedGradesByBatch = new Map<string, Set<string>>();
  for (const c of counts) if (!c.other && c.units > 0) (countedGradesByBatch.get(bkeyOf(c.site, c.batch)) ?? countedGradesByBatch.set(bkeyOf(c.site, c.batch), new Set()).get(bkeyOf(c.site, c.batch))!).add(gradeKey(c.grade));

  const drafts: VarianceDraft[] = [];
  for (const k of judge) {
    const [site, , batch, grade] = k.split("|") as [SiteCode, string, string, string];
    const cs = counted.get(k) ?? [];
    // Every XBS line of this lot and grade at the site, across all bays (keyed bay-independently).
    const expected = xbs.filter((l) => l.wh === site && l.b === batch && gradeKey(l.i) === grade);
    const head = expected[0];
    const mark = !cs.length ? emptyAt.get(site) : undefined;
    const skipped = mark?.notCounted ? mark : undefined;
    const empty = mark && !mark.finished && !mark.notCounted ? mark : undefined;
    const notFound = mark?.finished ? mark : undefined;
    // Target where it was counted (the physical truth); fall back to the XBS bay for a lot nobody found.
    const stack = cs[0]?.stack || expected.find((l) => l.z)?.z || mark?.stack || "";
    const outturn = head?.o ?? cs[0]?.outturn ?? batch;
    const expectedUnits = expected.reduce((a, l) => a + l.u, 0);
    const expectedKg = expected.reduce((a, l) => a + l.kg, 0);
    const countedUnits = cs.reduce((a, c) => a + c.units, 0);
    const countedKg = cs.reduce((a, c) => a + c.kg, 0);
    const people = [...new Set(cs.map((c) => c.by))];
    // A duplicate is two counters recording the SAME bay — not a lot genuinely split across bays (which
    // now shares one lot key and nets together). So judge duplicates per bay, not per lot.
    const perBay = new Map<string, Set<string>>();
    for (const c of cs) (perBay.get(c.stack) ?? perBay.set(c.stack, new Set()).get(c.stack)!).add(c.by);
    const dupAtBay = [...perBay.values()].some((by) => by.size > 1);
    // Where XBS books this lot vs where it was actually counted — a location mismatch to note (and to fix
    // in XBS), not a phantom over-count.
    const xbsZones = [...new Set(expected.map((l) => l.z).filter(Boolean))] as string[];
    const countZones = [...new Set(cs.map((c) => c.stack).filter(Boolean))];
    const movedNote =
      expected.length && countZones.length && xbsZones.length && !countZones.some((z) => xbsZones.includes(z))
        ? ` Counted at ${countZones.join(", ")}; XBS books it at ${xbsZones.join(", ")} — correct the bay in XBS.`
        : "";

    // Nothing counted and nothing in XBS for this lot: no difference to reconcile.
    if (countedUnits === 0 && expectedUnits === 0 && countedKg < MATCH_TOLERANCE_KG && !mark) continue;

    // Quantity (and weight) match: a clean lot, including one simply sitting at a different bay than XBS
    // books — nets to no difference, so it isn't a variance. (A same-bay double shows as dupAtBay below.)
    if (!dupAtBay && countedUnits === expectedUnits && Math.abs(countedKg - expectedKg) < MATCH_TOLERANCE_KG) continue;

    // Same outturn in XBS but NOT as this lot here (another batch, or another site): a cross-location
    // split / unposted transfer, kept for the not-in-XBS-here branches below.
    const elsewhere = xbs.filter((l) => l.o === outturn && !(l.wh === site && l.b === batch));
    const elsewhereUnits = elsewhere.reduce((a, l) => a + l.u, 0);
    const elsewhereWhere = [...new Set(elsewhere.map(where))].slice(0, 3).join(", ");
    const d = countedUnits - expectedUnits;
    const days = expected.map((l) => l.d).filter((x): x is number => typeof x === "number");
    const recentDays = days.length ? Math.min(...days) : undefined;
    const recent = recentDays !== undefined && recentDays <= RECENT_DAYS;
    // Grades of THIS batch at THIS site on the other side: a genuine grade mismatch (same lot, counted
    // under one grade, XBS books it as another) rather than an outturn missing from XBS. The over on one
    // grade and the short on the other are two drafts that offset — exactly as the floor reconciliation shows.
    const otherXbsGrades = [...(xbsGradesByBatch.get(bkeyOf(site, batch)) ?? [])].filter((g) => g && g !== grade);
    const otherCountedGrades = [...(countedGradesByBatch.get(bkeyOf(site, batch)) ?? [])].filter((g) => g && g !== grade);

    let cause: RootCause;
    let why: string;
    if (skipped) {
      cause = "Third party not counted";
      why = `${siteShort(site)} wasn't counted on purpose (${skipped.reason}). XBS has ${plural(expectedUnits, "unit")} of ${outturn} here: carried to the reconciliation as a reconciling item.`;
    } else if (empty) {
      cause = "Unposted gate-out";
      why = `${siteShort(site)} was reported empty by ${empty.by}${empty.at ? ` at ${empty.at}` : ""}: "${empty.reason}". XBS still has ${plural(expectedUnits, "unit")} of ${outturn} here. If the bags left before the count date, post the gate-out in XBS; if after, it's a timing difference.`;
    } else if (dupAtBay) {
      cause = "Duplicate entry";
      const bay = [...perBay.entries()].find(([, by]) => by.size > 1)?.[0] ?? cs[0]?.at;
      why = `More than one counter recorded this lot at the same bay (${bay}): ${cs.map((c) => `${c.by} ${c.units} units at ${c.at}`).join(", ")}. XBS expects ${expectedUnits}.`;
    } else if (!expected.length && otherXbsGrades.length) {
      // Same batch at the same site, but XBS books it under a different grade: a grade mismatch, not a
      // missing lot. The bags counted under this grade offset the short on ${otherXbsGrades} below.
      cause = "Mapping error";
      why = `${countedUnits} units of ${outturn} were counted as grade ${grade || "—"}, but XBS books this lot at ${siteShort(site)} as grade ${otherXbsGrades.join("/")}. It looks like a grade mismatch: correct the grade on the count or in XBS — it offsets the short recorded against ${otherXbsGrades.join("/")}.`;
    } else if (!expected.length && elsewhere.length) {
      // The outturn is in XBS, but NOT as this lot at this site — another batch, or another site. The
      // bags counted here are the same coffee recorded elsewhere: an unposted transfer / cross-site split.
      cause = "Split lot";
      why = `${outturn} isn't in XBS at ${siteShort(site)} as this lot, but XBS has ${plural(elsewhereUnits, "unit")} of it at ${elsewhereWhere}. The ${countedUnits} units counted here are the same coffee recorded elsewhere — a location mismatch, not an unposted receipt (the lot is already in the books). Correct the location in XBS; it offsets the short at ${elsewhereWhere}.`;
    } else if (!expected.length && (twin = typedTwin(site, "", batch, outturn, countedUnits, countedKg))) {
      // The same bags at the same place under an outturn one or two characters off, which XBS has:
      // the lot typed twice (Aug 2026: KC8181 typed for KCS8181, 50 bags counted twice).
      cause = "Duplicate entry";
      why = `${outturn} isn't in XBS, but ${twin.outturn} was counted at the same place with the same ${plural(countedUnits, "unit")} (${twin.by} at ${twin.at}). It looks like the same lot typed twice: remove one of the two lines.`;
    } else if (!expected.length && !elsewhere.length && (likely = likelyLot(outturn, cs[0]?.grade ?? "", countedKg))) {
      // Kept as a mapping error (the number doesn't map to XBS); the why names the likely lot, and
      // starts with WRONG_LOT_MARK so auto-decide can find it.
      cause = "Mapping error";
      const edits = typos(likely.outturn, outturn);
      const there = likely.site === site ? [...likely.at].join(", ") : siteShort(likely.site);
      why = `${WRONG_LOT_MARK} ${likely.outturn}. ${outturn} isn't in XBS, but ${likely.outturn} is (${there}): ${edits} character${edits === 1 ? "" : "s"} different, the same grade, ${n(countedKg)} kg counted against ${n(likely.kg)} kg in XBS. Correct the lot number on the count${likely.site === site ? "" : `; XBS has it at ${siteShort(likely.site)}, so check whether a transfer to ${siteShort(site)} wasn't posted`}.`;
    } else if (!expected.length) {
      cause = "Mapping error";
      why = `${outturn} isn't in XBS anywhere. Check the tag against the lots expected on this stack — it may be misread, or missing from XBS.`;
    } else if (countedUnits === 0 && otherCountedGrades.length) {
      // XBS books this grade, but the lot was counted under a different grade at the same site: the
      // short here offsets the over on ${otherCountedGrades}. A grade mismatch, not a missing lot.
      cause = "Mapping error";
      why = `XBS has ${plural(expectedUnits, "unit")} of ${outturn} grade ${grade || "—"} at ${siteShort(site)}, but it was counted under grade ${otherCountedGrades.join("/")}. It looks like a grade mismatch: correct the grade — this short offsets the over recorded against ${otherCountedGrades.join("/")}.`;
    } else if (countedUnits === 0 && elsewhere.length) {
      cause = "Split lot";
      why = `Nothing found here, but XBS also has ${plural(elsewhereUnits, "unit")} of this outturn at ${elsewhereWhere}. The bags may be stacked there.`;
    } else if (d === 0 && countedKg < expectedKg && recent) {
      cause = "Weight loss: claim from warehouse";
      why = `The bag count matches XBS (${countedUnits}) but the weight is ${n(expectedKg - countedKg)} kg under. XBS took this lot in ${recentDays} day${recentDays === 1 ? "" : "s"} ago; weight lost on delivery is claimed from the third-party warehouse.`;
    } else if (d === 0) {
      cause = "Pocket / unit difference";
      why = `The bag count matches XBS (${countedUnits}); the weight differs by ${n(countedKg - expectedKg)} kg. Check pocket weights and the packing type.`;
    } else if (d < 0 && recent && !elsewhere.length) {
      cause = "Partial delivery: rest still at third party";
      why = `${plural(d, "unit")} short. XBS took this lot in ${recentDays} day${recentDays === 1 ? "" : "s"} ago, so the rest of the delivery may still be at the third-party warehouse. Check with Logistics before recounting.`;
    } else if (elsewhere.length) {
      cause = "Split lot";
      why = `${plural(d, "unit")} ${d < 0 ? "short" : "over"}. XBS also has ${plural(elsewhereUnits, "unit")} of this outturn at ${elsewhereWhere}, so bags may have been stacked in the wrong place.`;
    } else {
      cause = "Not yet known";
      why = `${plural(d, "unit")} ${d < 0 ? "short" : "over"} with no matching movement, duplicate or split found. A blind recount will confirm it.`;
    }

    why += movedNote;
    if (notFound) why = `Not found at ${siteShort(site)}: ${notFound.by} finished the site${notFound.at ? ` at ${notFound.at}` : ""} without counting this lot. ${why}`;

    drafts.push({
      key: k,
      site,
      stack,
      batch,
      outturn,
      grade: [head?.i, head?.g].filter(Boolean).join(" · ") || cs[0]?.grade || "",
      expectedUnits,
      countedUnits,
      expectedKg,
      countedKg,
      cause,
      why,
      lineId: cs[0]?.lineId,
      counter: people.join(", ") || mark?.by || "—",
      at: cs[0]?.at ?? mark?.at ?? "",
    });
  }
  return drafts;
}

/** The dispatch crew's count of a lot, for the 100% (zero-out) transit check. */
export interface DispatchFact {
  site: SiteCode;
  batch: string;
  grade: string;
  units: number;
  kg: number;
}

/**
 * 100% (zero-out) transit control. The drafts above are built from the RECEIVER's count (the physical
 * truth at the destination); the dispatch crew's count is kept out so the count isn't doubled. But when
 * the dispatch crew's count of a lot TIES the XBS book and the receiver's count does NOT, the shortfall
 * or overage happened in transit between origin and destination — real coffee unaccounted, not a
 * receiver miscount or a book error. Re-tag those drafts as "In transit" with the evidence so the
 * supervisor decides them (auto-decide leaves "In transit" Open, never auto-accepted). No dispatch
 * lines (Monthly / Ad hoc) ⇒ unchanged.
 */
export function tagTransitVariances(drafts: VarianceDraft[], dispatch: DispatchFact[]): VarianceDraft[] {
  if (!dispatch.length) return drafts;
  const key = (s: SiteCode, b: string, g: string) => `${s}||${b}|${gradeKey(g)}`;
  const dispUnits = new Map<string, number>();
  const dispKg = new Map<string, number>();
  for (const d of dispatch) {
    const k = key(d.site, d.batch, d.grade);
    dispUnits.set(k, (dispUnits.get(k) ?? 0) + d.units);
    dispKg.set(k, (dispKg.get(k) ?? 0) + d.kg);
  }
  return drafts.map((v) => {
    const k = key(v.site, v.batch, v.grade);
    if (!dispUnits.has(k)) return v;
    const du = dispUnits.get(k)!;
    const dk = dispKg.get(k) ?? 0;
    const tiesXbs = du === v.expectedUnits && Math.abs(dk - v.expectedKg) < MATCH_TOLERANCE_KG;
    const receiverDiffers = v.countedUnits !== v.expectedUnits || Math.abs(v.countedKg - v.expectedKg) >= MATCH_TOLERANCE_KG;
    if (!tiesXbs || !receiverDiffers) return v;
    const diff = v.countedUnits - v.expectedUnits;
    const dir = diff < 0 ? "short" : "over";
    const why = `Short / over in transit — dispatch confirms the book. The dispatch crew counted ${n(du)} bags / ${n(dk)} kg of ${v.outturn} out at origin, matching XBS (${n(v.expectedUnits)} bags / ${n(v.expectedKg)} kg), but the receiver counted ${n(v.countedUnits)} bags / ${n(v.countedKg)} kg — ${n(Math.abs(diff))} bags ${dir} in transit. For the supervisor: coffee unaccounted between origin and destination, not a book error.`;
    return { ...v, cause: "In transit" as RootCause, why };
  });
}
