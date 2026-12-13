# Count Integrity Guardrails — build spec

**Written for:** the build team (counter app · Hub · Level 1 engine).
**Context:** guardrails from the November 2026 (30/11) go-live. Each item is grounded in
something that actually went wrong this count. Almost everything traces to **two roots**:

1. **Counting is tracked at the *lot* level but must be tracked at the *bay* level** —
   "counted" must be a per‑bay fact; cross‑bay visibility is *context*, never *completion*.
2. **Data integrity at capture** — a count line must carry correct, matchable keys (site, outturn).

Status tags: **[new]** · **[extend]** existing feature · **[built — verify live]**.

---

## A. Counter app — prevent at capture

- **G1 · Per‑bay counting completeness** **[new]**
  *Saw:* 05IM0031 (140 booked) read "counted" because 39 was counted at another bay, so the
  **101 at F‑01‑2 was skipped** and the sheet submitted as‑is.
  *Fix:* a lot's "counted" status is **per bay**. A count at another bay shows as context
  ("39 counted at A‑14‑2") but never green‑ticks this bay. A bay can't be submitted until each
  XBS lot booked there is counted **or** explicitly "nothing here".

- **G2 · Duplicate prevention** **[new]**
  *Saw:* counters could see each other's lots → same bags counted twice (158 duplicate lines /
  4,077 bags removed).
  *Fix:* **lock a bay to one counter** once counting/submitted; on re‑entry of an already‑counted
  lot at a bay, **warn** ("Robert already counted KDI5390 here — recount?").

- **G3 · Span ownership = lower bay** **[new]**
  *Saw:* span locations (`5/6`, `2/3`, `C/D`) owned by nobody or both → clashes/misses. Bay spans
  were filed under the first bay; row spans showed to **both** rows — inconsistent.
  *Fix:* a span **always belongs to its lower bay/row**, applied identically in the checklist
  (and in allocation — see G3b).

- **G6 · Outturn "O vs 0" normalization** **[new]**
  *Saw:* `O5IM0075` vs `05IM0075` — leading zero typed as the letter O split one lot into two
  keys; count and XBS didn't match.
  *Fix:* normalize a leading `O`→`0` on entry; flag an outturn that matches no XBS lot.

- **G7 · Count‑site integrity** **[new]**
  *Saw:* Millicent's AGL lines landed under **Ibero** (the app fell back to `assignment[0]`);
  "Temp"/Add‑a‑location stacks with **no site**.
  *Fix:* every count line carries its **real counted site**; drop the `assignment[0]` fallback in
  `ensureSheet`; no stack submits without a site.

- **G8 · The "0‑unit counted" trap** **[new]**
  *Saw:* zero‑count placeholder lines made lots read "counted", masking real stock.
  *Fix:* a 0‑unit line must be an explicit **"nothing here"**; a 0/placeholder line never
  satisfies a bay checklist or marks a lot counted. (Pairs with G1.)

## B. Hub — detect / gate before close

- **G1b/G2b · Coverage + duplicate close gate** **[extend]**
  The close gate (already blocks on undecided variances) also blocks on: **any XBS bay not
  visited** (counted or "nothing here"), and **any suspected duplicate** (same bay+outturn+grade
  counted by 2+ counters).

- **G3b · Span allocation** **[new]**
  Allocation applies **lower‑bay‑owns** and must cover **every stocked lower bay** (no gaps), and
  show span bays so the allocator sees ownership.

- **G5 · Count history / audit view** **[new, read‑only]**
  *Saw:* every count‑lifecycle question this cycle needed a Dataverse query.
  *Fix:* a per‑lot **"Count history"** panel — 1st count → recount rounds (who/when) → the
  governing count → duplicates removed → variance decision (decided‑by/on) — and a **drill‑down
  from each bridge reconciling item**. Data already exists in Dataverse (`createdby`, `countedon`,
  recount records, `decidedby`/`decidedon`).

- **G9 · Third‑party coverage auto‑booking** **[new]**
  *Saw:* AGL/KPCU uncounted lots didn't become variances until the site was "finished" — booked
  by hand (`book-agl-tp`).
  *Fix:* on **finishing** a third‑party site, auto‑create reconciling items for its uncounted XBS
  lots (not counted / in dispatch).

- **G10 · Stale‑tab / Level‑1 re‑run protection** **[Level1Freeze built; version check new]**
  *Saw:* a stale Hub tab re‑ran Level 1 and **flooded the take 560→1,201** twice.
  *Fix:* keep `Level1Freeze` **plus** a deployed‑code/version check so an old tab running old code
  can't regenerate variances on a curated take.

## C. Level 1 engine — resolve

- **G2c · Dedup key = bay + outturn + grade (not sub‑batch)** **[new]**
  *Saw:* a KDI5390 duplicate hid under different **sub‑batch tags** (`-002` / `-005`) and escaped
  exact‑match dedup.
  *Fix:* dedup/resolution keys on **bay + outturn + grade**, so a sub‑batch tag can never mask a
  same‑pile duplicate.

- **G4 · Recount loop** **[target‑counted‑bay new; rest built — verify]**
  *Saw:* recounts dispatched to the **empty XBS bay** (not where the lot was counted) → found 0 →
  bounced between counters; a 0‑unit recount overrode the correct floor count (02IM0068).
  *Fix:* **target the recount at the counted bay**; never blind‑recount a *moved/split/location*
  cause (→ review, "correct the bay in XBS"); cap at **one round** then escalate; a 0‑unit recount
  never supersedes a found count; net the whole lot across bays before deciding to recount.

## D. Already built this cycle — verify live on EA

- Bay‑independent variance key (moved lots net to one variance).
- Per‑bay recount superseding; a 0‑unit round doesn't supersede one that found stock.
- `AutoRecountMinBags` + no‑second‑recount + `recountOnlyWhenReady` guards.
- `Level1Freeze` gate.
- Bridge netting aligned to `currentCounts` so both columns tie to the same position.

---

## Root cause summary

| Theme | Items |
|---|---|
| **Per‑bay discipline** ("counted" is per bay; visibility ≠ completion) | G1, G2, G3, G4, G8 |
| **Data integrity at capture** (correct, matchable keys) | G6, G7, G9 |
| **Governance / safety nets** | G1b/G2b close gate, G5 audit view, G10 stale‑tab |

**One design rule fixes most of it:** *"Counted" is a per‑bay fact. Cross‑bay counts are shown
for context but never satisfy another bay's checklist, and a span always belongs to its lower bay.*
