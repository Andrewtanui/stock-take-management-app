// Shapes the Stock Management app works with. The mock repository fills them
// from the 2 Mar 2026 XBS snapshot plus scripted samples; in the real app they
// come from the NKG_config, Stock Takes and Count Sheets SharePoint lists, the
// Dataverse staging tables and the Comtras/BRIC extracts.

export type SiteCode = "IBR" | "IBM" | "AGL" | "KPCU" | "MAXA" | "MCF" | "KCCE";

/** W = XBS "Warehouse" stock, B = XBS "Blocked for Processing" stock. */
export type StockType = "W" | "B";

/** One row of the XBS "Current Stock – Batch Wise Detail" report. */
export interface XbsLine {
  t: StockType;
  wh: SiteCode;
  z?: string; // zone, e.g. "B-02/03-2"; "TEMP-0-0" = no location
  b: string; // batch no.
  o: string; // outturn no.
  i: string; // item (grade)
  bc?: string; // secondary basket code
  bn?: string; // secondary basket name
  bg: number; // full bags
  pk: number; // pockets (loose kg)
  u: number; // units = physical bag objects
  kg: number;
  g?: string; // grower marks
  wr?: string; // warrant no.
  c?: string; // certification
  cs?: string; // cup score
  bl: boolean;
  so?: string; // sales contract blocked to
  in?: string; // processing instruction
  d?: number; // days in stock
  cy?: string; // crop year
}

export interface Site {
  code: SiteCode;
  name: string;
  short: string;
  thirdParty: boolean;
  manualEntry: boolean;
}

/** Who is using the app. Drives what they can change and which sign-off step is theirs. */
export type Role = "Operations Admin" | "Warehouse Manager" | "Trading" | "Finance" | "Logistics" | "Quality" | "IT Admin";

export type StockTakeType = "Monthly stock take" | "100% stock take" | "Ad hoc stock take";
export type StockTakeStatus = "Count in progress" | "Reconciliation" | "Sign-off" | "Completed";

export interface StockTake {
  id: string;
  title: string;
  type: StockTakeType;
  status: StockTakeStatus;
  countDate: string;
  importId: string;
  sites: SiteCode[];
  /** What is counted (ad hoc counts); none = everything. */
  scope?: import("./scope").StockScope;
  createdBy: string;
  sheets: { total: number; approved: number; pending: number; rejected: number };
}

export type ImportStatus = "Validated" | "Imported" | "Failed" | "Superseded";
export interface XbsImport {
  id: string;
  at: string;
  /** Snapshot date as ISO yyyy-mm-dd, for date math (the weekly forecast period). */
  date?: string;
  by: string;
  files: string[];
  rows: number;
  status: ImportStatus;
  issues: number;
}

export interface ImportCheck {
  id: string;
  label: string;
  result: "pass" | "warn" | "fail";
  detail: string;
  /** Example rows (some checks list only the first few). */
  rows: { ref: string; info: string }[];
  /** How many rows the check found in all; `rows` may be a sample. */
  count?: number;
}

export type SheetStatus = "In progress" | "Submitted" | "Approved" | "Rejected";
/** One physical count line, as the reports read it. */
export interface CountRow {
  /** Dataverse count line id (absent in the demo data). */
  id?: string;
  site: SiteCode;
  stack: string;
  batch: string;
  outturn: string;
  grade: string;
  bags: number;
  /** 0 = no pocket; a pocket counts as one unit. */
  pocketKg: number;
  units: number;
  kg: number;
  by: string;
  /** Dataverse user id of the counter (absent in the demo data). */
  byId?: string;
  /** ISO time the line was counted. */
  countedOn?: string;
  found: boolean;
  other: boolean;
  category?: string;
  reason?: string;
  /** 100% (zero-out) only: the crew that made this count (Dispatch counts origin, Receive counts the new location). */
  role?: "dispatch" | "receive";
  /** A blind recount line; it replaces earlier lines for the same lot. */
  recount: boolean;
  /** Which recount round this line is (1, 2, …); 0/absent = the original (non-recount) count. Used to
   *  keep only the governing round when netting, so a superseded round isn't summed on top of it. */
  recountRound?: number;
  /** Count sheet the line belongs to (its name). */
  sheet?: string;
  /** Dataverse Note id of the photo of the tag, if one was taken. */
  photo?: string;
  /** An open blind recount of this line (its R-### name), if one was asked for. */
  recountOpen?: string;
}

/** A stack on the active stock take and where it is in the approval flow. */
export interface StackInfo {
  site: SiteCode;
  name: string;
  status: string;
  /** A third-party site with nothing counted on purpose: reported empty, or not counted (too little to count). Its XBS lots compare with 0. */
  empty?: boolean;
}

export interface CountSheet {
  id: string;
  counter: string;
  site: SiteCode;
  area: string;
  status: SheetStatus;
  lots: number;
  variances: number;
  bags: number;
  submittedAt?: string;
  comment?: string;
  /** 100% (zero-out) only: the crew. Dispatch sheets don't go to count approval — only Receive does. */
  role?: "dispatch" | "receive";
}

/** Variance reasons agreed in the discovery session. */
export type RootCause =
  | "Split lot"
  | "Unposted receipt"
  | "Unposted gate-out"
  | "Duplicate entry"
  | "Mapping error"
  | "Pocket / unit difference"
  | "Wrong basket on sale"
  | "In transit"
  | "Cancelled contract"
  | "Partial delivery: rest still at third party"
  | "Weight loss: claim from warehouse"
  | "Posting timing / late posting"
  | "Third party not counted"
  | "Not yet known";

export interface Variance {
  id: string;
  /** Dataverse Note id of the counter's photo of the tag, if one was taken. */
  photo?: string;
  site: SiteCode;
  zone: string;
  outturn: string;
  grade: string;
  /** XBS batch no. of the lot (from the lot key), when known. */
  batch?: string;
  expected: number;
  counted: number;
  /** Weights, when known; a lot can match on units and still differ in kg. */
  expectedKg?: number;
  countedKg?: number;
  cause: RootCause;
  why: string;
  counter: string;
  /** Dataverse user id of the counter (absent in the demo data). */
  counterId?: string;
  at: string;
  state: "open" | "recount" | "accepted" | "exception";
  ageHours: number;
  /** ISO times: when the variance was raised and decided (governance KPIs). */
  createdOn?: string;
  decidedOn?: string;
  /** Decided by the Level 1 rules, not a person. */
  auto?: boolean;
}

export interface Check {
  id: string;
  title: string;
  detail: string;
  severity: "high" | "medium" | "low";
  owner: string;
  count: number;
  bags: number;
  unit: string;
  rows: { ref: string; where: string; info: string; bags: number }[];
}

export interface Counter {
  name: string;
  site: SiteCode;
  /** Every warehouse the counter is assigned to (first = `site`); `area` then names them all. */
  sites?: SiteCode[];
  area: string;
  bagsSoFar: number;
  startedAt: number;
  recounts: number;
}

export type Dept = "Operations" | "Warehouse" | "Trading" | "Finance" | "Logistics" | "Quality";
export interface Exception {
  id: string;
  title: string;
  kind: string;
  ref: string;
  dept: Dept;
  owner: string;
  raised: string;
  dueDays: number; // working days left; negative = overdue
  ageDays: number;
  status: "Open" | "In progress" | "Escalated" | "Closed";
  escalation: number; // 0 = owner, 1 = HOD, 2 = Country Finance Manager
  bags: number;
  /** "IBKY engine": raised by the Stock Assistant's engine (mass balance, master data, ...). */
  source: "Count" | "Import" | "Pre-count check" | "Reconciliation" | "IBKY engine";
  /** How it was fixed; required to close. */
  resolution?: string;
  /** By size in 60 kg bags; Low ones are grouped into one list per warehouse. */
  priority?: Priority;
  /** ISO times and the stock take it belongs to (its name), for the governance KPIs. */
  raisedOn?: string;
  closedOn?: string;
  stockTake?: string;
}

export type Priority = "High" | "Medium" | "Low";

/** One comment in the thread on an exception or a variance. Never edited or deleted once saved. */
export interface ThreadComment {
  id?: string;
  on: "Exception" | "Variance";
  /** EX-### for an exception, the variance's id for a variance. */
  target: string;
  text: string;
  /** The department the comment speaks for. */
  dept: Dept;
  by?: string;
  at?: string;
}

export type PrimaryBasket = "Plus" | "FAQ" | "Grinder";
export interface BasketMap {
  code: string;
  name: string;
  primary: PrimaryBasket;
  bags: number;
}
export interface MappingChange {
  id: string;
  what: string;
  from: string;
  to: string;
  by: string;
  at: string;
  reason: string;
  state: "Pending" | "Approved" | "Rejected";
}

export interface DirectPurchase {
  contract: string;
  supplier: string;
  kind: "Co-operative" | "Agent";
  outturn?: string;
  warrant?: string;
  grade: string;
  bagsContracted: number;
  bagsInvoiced: number;
  bagsDelivered: number;
  invoiceDate: string;
}

export interface Issue {
  /** Unique record id (Dataverse GUID). Used for selection and updates. */
  id: string;
  /** Human reference shown on the card (e.g. "C-121"); not unique, display only. */
  ref?: string;
  category: string;
  site: SiteCode;
  screen: string;
  text: string;
  by: string;
  at: string;
  status: "Open" | "In progress" | "Resolved";
  owner?: string;
  resolution?: string;
  linkedCause?: RootCause;
  /** Dataverse Note id of the counter's photo, if one was sent. */
  photo?: string;
  /** "Lot not on the list": the lot the counter found, captured so it can be added to the count. */
  lot?: { outturn: string; grade: string; location: string; bags: number; pocketKg: number };
  /** True once the reported lot has been added to the physical count (drops off the pending list). */
  addedToCount?: boolean;
}

export interface AuditEntry {
  at: string;
  by: string;
  list: string;
  item: string;
  change: string;
}

export interface UserRow {
  name: string;
  email: string;
  role: Role | "Counter";
  sites: string;
}

/* ---------- counter allocation ---------- */

/** Who counts, and where they normally work (never allocated to them). */
export interface CounterProfile {
  /** Dataverse id; absent until saved. */
  id?: string;
  userId: string;
  name: string;
  homeSite?: SiteCode;
  homeRows: string[];
  thirdPartyOk: boolean;
  active: boolean;
  notes?: string;
}

/** A supervisor's change to a generated plan, kept with the run for audit. */
export interface AllocationChange {
  at: string;
  by: string;
  what: string;
}

/** One published random allocation (stk_allocationrun). */
export interface AllocationRun {
  id: string;
  name: string;
  status: "Draft" | "Published" | "Superseded";
  seed: number;
  spreadPct: number;
  /** User ids of the counters present. */
  present: string[];
  plan: import("./allocate").Plan;
  changes: AllocationChange[];
  by?: string;
  at?: string;
}

/** A line of Finance's bridge from the Comtras (BRIC) total to the Ibero stock position. */
export interface ReconItem {
  id?: string;
  label: string;
  kind: "Coffee afloat" | "Reconciling item";
  /** 60 kg bags. Positive: BRIC has it, the warehouses don't (afloat, delivered after the count…). */
  bags: number;
  /** Also applies to the XBS column (e.g. afloat, longs); otherwise physical only. */
  inXbs: boolean;
  note?: string;
  by?: string;
  at?: string;
}
