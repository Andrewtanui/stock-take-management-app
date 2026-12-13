// stk-import: server-side import worker. Fetches the monthly/weekly files NKG drops in
// `automation.nkgea@nkg.coffee`'s OneDrive ("IBKY Uploads/") via Microsoft Graph, imports them
// create-only into EA Dataverse by reusing the Hub's parsers, then moves each file to an
// `Imported/` subfolder. Built into one Node-20 file by `npm run import:build`
// (engine/dist/stk-import.mjs); only extra bundled dep is read-excel-file.
//
//   node stk-import.mjs                 import every Received/ file into the active stock take
//   node stk-import.mjs --check-graph   just list the OneDrive inboxes + file counts (access test)
//   node stk-import.mjs --dry-run       read + parse + report, write/move nothing
//   node stk-import.mjs --folder 06     only that numbered folder
//   node stk-import.mjs --stocktake <id>  import into a specific stock take (default: active)
//
// Sign-in (environment variables):
//   DATAVERSE_URL                                         e.g. https://org505f9402.crm4.dynamics.com
//   AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET  the "IBKY Stock Automation" app, OR
//   DATAVERSE_TOKEN / GRAPH_TOKEN                          ready tokens (local runs)
//   GRAPH_DRIVE_ID            the OneDrive drive id, OR
//   GRAPH_DRIVE_USER          the OneDrive owner UPN (automation.nkgea@nkg.coffee) to resolve it
//   IBKY_UPLOADS_PATH         root folder (default "IBKY Uploads")
//   MAIL_FROM, MAIL_TO        failure-report email (needs Graph Mail.Send); logs only if unset
//
// Needs the app to hold Graph Files.ReadWrite.All (OneDrive) + a Dataverse app user with STK Importer.

import { parseP526 } from "../data/comtras-parse";
import { parseDirect } from "../data/direct-parse";
import { parseSubProducts } from "../data/subproducts-parse";
import { parse537 } from "../data/contracts-parse";
import { parseTracker } from "../data/shipments-parse";
import { parseShipped } from "../data/xbs-shipped-parse";
import { parseReport, siteResolver, toLines } from "../data/xbs-parse";
import type { SiteCode } from "../data/types";

const XBS_STATUS = { VALIDATING: 614500000, IMPORTED: 614500001, FAILED: 614500002, SUPERSEDED: 614500003 };
const pad2 = (n: number) => String(n).padStart(2, "0");

// Choice-field codes (label -> option value), mirroring code() in dataverse.ts.
const SUBPRODUCT_KIND: Record<number, string> = { 614500000: "Ex-office sweepings", 614500001: "Clean sweepings", 614500002: "Franchise gains", 614500003: "Franchise bulked" };
const SUBPRODUCT_REGISTER: Record<number, string> = { 614500000: "Sub-products report", 614500001: "Franchise inventory" };
const CONTRACT_SIDE: Record<number, string> = { 614500000: "Customer", 614500001: "Supplier" };
const codeOf = (map: Record<number, string>, label: string): number | null => { const hit = Object.entries(map).find(([, v]) => v === label); return hit ? Number(hit[0]) : null; };

declare const process: { argv: string[]; env: Record<string, string | undefined>; exitCode?: number };
declare const Buffer: { from(data: ArrayBuffer | Uint8Array): Uint8Array & { toString(enc: string): string } };
// Node builtins are declared in node-shims.d.ts (the Hub's browser tsconfig has no node types).

const args = process.argv.slice(2);
const has = (f: string) => args.includes(f);
const val = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const DRY = has("--dry-run");
const CHECK = has("--check-graph");
const SUPERSEDE = has("--supersede"); // mark older XBS imports Superseded (off by default: a live take references one)
const ONLY_FOLDER = val("--folder");
const ONLY_TAKE = val("--stocktake");
const env = (k: string, alt?: string) => process.env[k] ?? (alt ? process.env[alt] : undefined);

const DV_URL = (env("DATAVERSE_URL", "IBKY_DV_URL") ?? "").replace(/\/$/, "");
const DV_API = `${DV_URL}/api/data/v9.2/`;
const GRAPH = "https://graph.microsoft.com/v1.0";
const UPLOADS_ROOT = env("IBKY_UPLOADS_PATH") ?? "IBKY Uploads";

// ---------- auth: client credentials for two resources (Dataverse + Graph) ----------
async function clientToken(scope: string): Promise<string> {
  const tenant = env("AZURE_TENANT_ID", "IBKY_DV_TENANT_ID");
  const client = env("AZURE_CLIENT_ID", "IBKY_DV_CLIENT_ID");
  const secret = env("AZURE_CLIENT_SECRET", "IBKY_DV_CLIENT_SECRET");
  if (!tenant || !client || !secret) throw new Error("Set AZURE_TENANT_ID/CLIENT_ID/CLIENT_SECRET (or ready DATAVERSE_TOKEN/GRAPH_TOKEN).");
  const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: client, client_secret: secret, scope }),
  });
  const j = (await res.json()) as { access_token?: string; error_description?: string };
  if (!j.access_token) throw new Error(`Sign-in failed (${scope}): ${j.error_description ?? res.status}`);
  return j.access_token;
}
const dvToken = () => Promise.resolve(env("DATAVERSE_TOKEN")).then((t) => t || clientToken(`${DV_URL}/.default`));
const graphToken = () => Promise.resolve(env("GRAPH_TOKEN")).then((t) => t || clientToken("https://graph.microsoft.com/.default"));

// ---------- Dataverse Web API (list + create, create-only, retries) ----------
function dvApi(bearer: string) {
  const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(path.startsWith("http") ? path : DV_API + path, {
        method,
        headers: { Authorization: `Bearer ${bearer}`, Accept: "application/json", "Content-Type": "application/json; charset=utf-8", "OData-MaxVersion": "4.0", "OData-Version": "4.0", ...extra },
        body: body ? JSON.stringify(body) : undefined,
      });
      if ((res.status === 429 || res.status >= 502) && attempt < 6) { await sleep((Number(res.headers.get("Retry-After")) || attempt * 3) * 1000); continue; }
      const text = await res.text();
      if (!res.ok) { const e = (text ? JSON.parse(text) : {}) as { error?: { code?: string; message?: string } }; throw Object.assign(new Error(`${method} ${path.split("?")[0]}: ${e.error?.message ?? res.status}`), { code: e.error?.code }); }
      return text ? JSON.parse(text) : {};
    }
  };
  return {
    async list<T>(set: string, select: string[], filter?: string, top?: number): Promise<T[]> {
      const qs = [`$select=${select.join(",")}`, filter && `$filter=${encodeURIComponent(filter)}`, top && `$top=${top}`].filter(Boolean).join("&");
      const out: T[] = []; let next: string | undefined = `${set}?${qs}`;
      while (next) { const p: { value: T[]; "@odata.nextLink"?: string } = await call("GET", next, undefined, { Prefer: "odata.maxpagesize=500" }); out.push(...p.value); next = p["@odata.nextLink"]; }
      return out;
    },
    create: (set: string, body: Record<string, unknown>) => call("POST", set, body),
    createReturn: (set: string, body: Record<string, unknown>) => call("POST", set, body, { Prefer: "return=representation" }),
    update: (set: string, id: string, body: Record<string, unknown>) => call("PATCH", `${set}(${id})`, body),
  };
}
/** The app user's own systemuser id (for stk_importedby on the XBS import). */
async function whoAmI(bearer: string): Promise<string> {
  const res = await fetch(`${DV_API}WhoAmI`, { headers: { Authorization: `Bearer ${bearer}`, Accept: "application/json" } });
  if (!res.ok) throw new Error(`WhoAmI: ${res.status}`);
  return ((await res.json()) as { UserId: string }).UserId;
}
const isDup = (e: unknown) => /duplicate|Cannot insert duplicate key/i.test((e as { code?: string; message?: string })?.code ?? (e as Error)?.message ?? "");

// ---------- Microsoft Graph OneDrive client ----------
type Item = { id: string; name: string; folder?: unknown; file?: unknown; size?: number };
function graphApi(bearer: string) {
  const call = async (method: string, path: string, body?: unknown, raw = false) => {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(path.startsWith("http") ? path : GRAPH + path, { method, headers: { Authorization: `Bearer ${bearer}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
      if ((res.status === 429 || res.status >= 502) && attempt < 6) { await sleep((Number(res.headers.get("Retry-After")) || attempt * 3) * 1000); continue; }
      if (!res.ok) throw Object.assign(new Error(`${method} ${path.split("?")[0]}: ${res.status} ${(await res.text()).slice(0, 200)}`), { status: res.status });
      return raw ? res.arrayBuffer() : res.status === 204 ? {} : res.json();
    }
  };
  let driveId = env("GRAPH_DRIVE_ID");
  const base = async () => { if (!driveId) { const user = env("GRAPH_DRIVE_USER"); if (!user) throw new Error("Set GRAPH_DRIVE_ID or GRAPH_DRIVE_USER."); driveId = ((await call("GET", `/users/${encodeURIComponent(user)}/drive`)) as { id: string }).id; } return `/drives/${driveId}`; };
  const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
  return {
    drive: base,
    children: async (path: string): Promise<Item[]> => { const b = await base(); const url = path ? `${b}/root:/${enc(path)}:/children` : `${b}/root/children`; const r = (await call("GET", `${url}?$top=200`)) as { value: Item[] }; return r.value; },
    itemByPath: async (path: string): Promise<Item | undefined> => { const b = await base(); try { return (await call("GET", `${b}/root:/${enc(path)}`)) as Item; } catch (e) { if ((e as { status?: number }).status === 404) return undefined; throw e; } },
    download: async (id: string): Promise<ArrayBuffer> => { const b = await base(); return (await call("GET", `${b}/items/${id}/content`, undefined, true)) as ArrayBuffer; },
    ensureFolder: async (parentPath: string, name: string): Promise<string> => { const b = await base(); const existing = (await call("GET", `${b}/root:/${enc(parentPath)}:/children?$filter=${encodeURIComponent(`name eq '${name}'`)}`)) as { value: Item[] }; if (existing.value[0]) return existing.value[0].id; const made = (await call("POST", `${b}/root:/${enc(parentPath)}:/children`, { name, folder: {}, "@microsoft.graph.conflictBehavior": "rename" })) as Item; return made.id; },
    move: async (id: string, newParentId: string): Promise<void> => { const b = await base(); await call("PATCH", `${b}/items/${id}`, { parentReference: { id: newParentId } }); },
  };
}

// ---------- read an xlsx (bytes) into first-sheet rows + all sheets, via read-excel-file (node) ----------
// Parser Cell types vary file-to-file; use a loose row type so each pure parser accepts the data.
type Rows = (string | number | boolean | Date | null)[][];
type Load = { rows: Rows; sheets: { sheet: string; data: Rows }[]; file: string };
async function readAll(bytes: ArrayBuffer, file: string): Promise<Load> {
  const os = await import("node:os"), fs = await import("node:fs"), path = await import("node:path");
  const tmp = path.join(os.tmpdir(), `ibky-${Date.now()}-${Math.random().toString(36).slice(2)}.xlsx`);
  fs.writeFileSync(tmp, Buffer.from(bytes));
  try {
    const { default: readXlsxFile } = await import("read-excel-file/node");
    const read = readXlsxFile as unknown as (p: string, o?: Record<string, unknown>) => Promise<unknown>;
    const names = (await read(tmp, { getSheets: true })) as { name: string }[];
    const sheets: { sheet: string; data: Rows }[] = [];
    for (const s of names) sheets.push({ sheet: s.name, data: (await read(tmp, { sheet: s.name })) as Rows });
    return { rows: sheets[0]?.data ?? [], sheets, file };
  } finally { try { fs.unlinkSync(tmp); } catch { /* ignore */ } }
}

// ---------- import specs: folder number -> parser + create-only writer ----------
type Db = ReturnType<typeof dvApi>;
type Ctx = { db: Db; takeId: string };
const NOT_WIRED = Symbol("not wired");
interface Spec { key: string; name: string; handler: (load: Load, ctx: Ctx) => Promise<number> | typeof NOT_WIRED; }
const bind = (id: string) => `/stk_stocktakes(${id})`;
const r2 = (x: number) => Math.round(x * 100) / 100;
const d = (iso?: string) => iso || null;
/** Create each row create-only; duplicates (same key, re-run) are skipped. Returns rows created. */
async function createAll<T>(db: Db, set: string, rows: T[], map: (r: T) => Record<string, unknown>): Promise<number> {
  let n = 0;
  for (const r of rows) { try { await db.create(set, map(r)); n++; } catch (e) { if (!isDup(e)) throw e; } }
  return n;
}

const SPECS: Record<string, Spec> = {
  // 06 Comtras P526 -> stk_comtraspositions
  "06": { key: "comtras", name: "Comtras P526", handler: async ({ rows, file }, { db, takeId }) => {
    if ((await db.list("stk_comtraspositions", ["stk_name"], `_stk_stocktake_value eq ${takeId}`, 1)).length) throw new Error("A Comtras position is already loaded (snapshots are never re-imported).");
    const lines = parseP526(rows); if (!lines) throw new Error("Not a P526 Comtras report.");
    const today = new Date().toISOString().slice(0, 10);
    return createAll(db, "stk_comtraspositions", lines, (l) => ({
      stk_name: `${l.lineType} ${l.contract} ${l.quality}`.slice(0, 100), statecode: 0, stk_snapshotdate: today, stk_basketcode: l.quality.slice(0, 10),
      stk_bags: r2(l.bags60), stk_kg: r2(l.kg), stk_linetype: l.lineType, stk_contract: l.contract.slice(0, 20), stk_origin: l.origin.slice(0, 60),
      stk_counterparty: l.counterparty.slice(0, 60), stk_account: l.account.slice(0, 20), stk_source: file.slice(0, 200), "stk_stocktake@odata.bind": bind(takeId),
    }));
  } },
  // 04 Trading direct purchase list -> stk_directlots
  "04": { key: "direct", name: "Trading direct purchases", handler: async ({ sheets, file }, { db, takeId }) => {
    const lots = parseDirect(sheets); if (!lots.length) throw new Error("No direct purchase lots found.");
    return createAll(db, "stk_directlots", lots, (l) => ({
      stk_name: `${l.contract || "-"} · ${l.outturn} ${l.grade}`.slice(0, 100), statecode: 0, stk_rownumber: l.row, stk_source: file.slice(0, 200),
      stk_sheet: l.sheet.slice(0, 40), stk_contract: l.contract.slice(0, 20), stk_contractdate: d(l.contractDate), stk_grower: l.grower.slice(0, 100),
      stk_outturn: l.outturn.slice(0, 20), stk_grade: l.grade.slice(0, 20), stk_bags: r2(l.bags), stk_pocketkg: r2(l.pocketKg), stk_kg: r2(l.kg),
      stk_cert: l.cert.slice(0, 60), stk_primary: l.primary.slice(0, 40), stk_secondary: l.secondary.slice(0, 60), stk_warrant: l.warrant.slice(0, 40),
      stk_warrantkg: r2(l.warrantKg), stk_receivedkg: r2(l.receivedKg), stk_warehouse: l.warehouse.slice(0, 40), stk_receivedon: d(l.receivedOn), "stk_stocktake@odata.bind": bind(takeId),
    }));
  } },
  // 05 Sub-product registers -> stk_subproducts
  "05": { key: "subproducts", name: "Sub-product registers", handler: async ({ sheets, file }, { db, takeId }) => {
    const u = parseSubProducts(file, sheets); if (!u) throw new Error("Not a sub-product register.");
    const reg = codeOf(SUBPRODUCT_REGISTER, u.register);
    const keyOf = (x: typeof u.rows[number]) => `${u.register[0]}|${x.sheet.slice(0, 40)}|${x.row}`.slice(0, 60);
    return createAll(db, "stk_subproducts", u.rows, (x) => ({
      stk_name: `${x.kind} · ${x.ref || "-"} · ${x.on ?? ""}`.slice(0, 100), statecode: 0, stk_key: keyOf(x), stk_source: file.slice(0, 200), stk_register: reg,
      stk_kind: codeOf(SUBPRODUCT_KIND, x.kind), stk_bookedon: x.on ?? null, stk_ref: x.ref.slice(0, 30), stk_contract: x.contract?.slice(0, 20) ?? null,
      stk_quality: x.quality?.slice(0, 60) ?? null, stk_bags: Math.round(x.bags), stk_pockets: Math.round(x.pockets), stk_kg: r2(x.kg),
      stk_location: x.location?.slice(0, 30) ?? null, stk_status: x.status?.slice(0, 100) ?? null, stk_sheet: x.sheet.slice(0, 60), stk_rownumber: x.row, "stk_stocktake@odata.bind": bind(takeId),
    }));
  } },
  // 07 Comtras 537 contract journal -> stk_contractinvoices
  "07": { key: "contracts", name: "Comtras 537 journal", handler: async ({ rows, file }, { db, takeId }) => {
    const lines = parse537(rows); if (!lines) throw new Error("Not a 537 contract journal.");
    return createAll(db, "stk_contractinvoices", lines, (l) => ({
      stk_name: `${l.voucher} · ${l.counterparty}`.slice(0, 100), statecode: 0, stk_rownumber: l.row, stk_source: file.slice(0, 200), stk_side: codeOf(CONTRACT_SIDE, l.side),
      stk_account: l.account.slice(0, 20), stk_counterparty: l.counterparty.slice(0, 60), stk_profile: l.profile.slice(0, 10), stk_bookedon: d(l.bookedOn), stk_voucherdate: d(l.voucherDate),
      stk_voucher: l.voucher.slice(0, 20), stk_doctype: l.docType, stk_purchasecontract: l.purchaseContract.slice(0, 20), stk_purchasecontractdate: d(l.purchaseContractDate),
      stk_salescontract: l.salesContract.slice(0, 20), stk_salescontractdate: d(l.salesContractDate), stk_buybags: r2(l.buyBags), stk_buykg: r2(l.buyKg), stk_buy60: r2(l.buy60), stk_buyvalue: r2(l.buyValue),
      stk_sellbags: r2(l.sellBags), stk_sellkg: r2(l.sellKg), stk_sell60: r2(l.sell60), stk_sellvalue: r2(l.sellValue), "stk_stocktake@odata.bind": bind(takeId),
    }));
  } },
  // 08 Shipment tracker -> stk_shipments
  "08": { key: "shipments", name: "Shipment tracker", handler: async ({ rows, file }, { db, takeId }) => {
    const lines = parseTracker(rows); if (!lines) throw new Error("Not a shipment tracker.");
    return createAll(db, "stk_shipments", lines, (l) => ({
      stk_name: `${l.salesContract} · SI ${l.si || "-"}`.slice(0, 100), statecode: 0, stk_rownumber: l.row, stk_source: file.slice(0, 200), stk_salescontract: l.salesContract.slice(0, 20),
      stk_purchasecontract: l.purchaseContract.slice(0, 40), stk_si: l.si.slice(0, 20), stk_buyer: l.buyer.slice(0, 100), stk_bags: r2(l.bags), stk_qualitycode: l.qualityCode.slice(0, 10),
      stk_quality: l.quality.slice(0, 100), stk_packaging: l.packaging.slice(0, 60), stk_destination: l.destination.slice(0, 60), stk_contractdate: d(l.contractDate), stk_stuffedon: d(l.stuffedOn),
      stk_sailedon: d(l.sailedOn), stk_etapod: d(l.etaPod), stk_bl: l.bl.slice(0, 40), stk_vessel: l.vessel.slice(0, 100), stk_status: l.status.slice(0, 20), stk_usdvalue: r2(l.usdValue), "stk_stocktake@odata.bind": bind(takeId),
    }));
  } },
  // 09 XBS All-Party Shipped Quantity -> stk_xbsstuffings
  "09": { key: "xbs-shipped", name: "XBS All-Party Shipped", handler: async ({ rows, file }, { db, takeId }) => {
    const lines = parseShipped(rows); if (!lines) throw new Error("Not an XBS shipped-quantity report.");
    const keyOf = (x: typeof lines[number]) => `${x.salesContract}|${x.si}|${x.stuffedOn}`.slice(0, 60);
    return createAll(db, "stk_xbsstuffings", lines, (x) => ({
      stk_name: `${x.salesContract} · SI ${x.si || "-"} · ${x.stuffedOn}`.slice(0, 100), statecode: 0, stk_key: keyOf(x), stk_source: file.slice(0, 200),
      stk_salescontract: x.salesContract.slice(0, 20), stk_si: x.si.slice(0, 20), stk_stuffedon: x.stuffedOn, stk_bags: r2(x.bags), stk_lots: x.lots, "stk_stocktake@odata.bind": bind(takeId),
    }));
  } },
  // 01/02 XBS are imported together by the handleXbs pre-step (two files -> one locked import);
  // listed here only so --check-graph shows their inboxes. 03 physical counts stay MANUAL by design.
  "01": { key: "xbs-blocked", name: "XBS Blocked for Processing (via XBS pre-step)", handler: () => NOT_WIRED },
  "02": { key: "xbs-stock", name: "XBS Current Stock (via XBS pre-step)", handler: () => NOT_WIRED },
  "03": { key: "counts", name: "Physical counts (MANUAL — not auto-imported)", handler: () => NOT_WIRED },
};
const specFor = (folderName: string): { num: string; spec: Spec } | undefined => { const m = folderName.match(/^(\d{2})\b/); const num = m?.[1]; return num && SPECS[num] ? { num, spec: SPECS[num] } : undefined; };

// ---------- discovery: NN folders -> Received/ (monthly) + Weekly uploads/Received/ (weekly) ----------
type Inbox = { folderNum: string; spec: Spec; cadence: "monthly" | "weekly"; path: string };
async function inboxes(g: ReturnType<typeof graphApi>): Promise<Inbox[]> {
  const top = await g.children(UPLOADS_ROOT);
  const out: Inbox[] = [];
  for (const f of top) {
    if (!f.folder) continue;
    const found = specFor(f.name);
    if (!found) continue;
    if (ONLY_FOLDER && found.num !== ONLY_FOLDER.padStart(2, "0")) continue;
    out.push({ folderNum: found.num, spec: found.spec, cadence: "monthly", path: `${UPLOADS_ROOT}/${f.name}/Received` });
    out.push({ folderNum: found.num, spec: found.spec, cadence: "weekly", path: `${UPLOADS_ROOT}/${f.name}/Weekly uploads/Received` });
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function emailFailures(failures: { file: string; error: string }[]) {
  const to = env("MAIL_TO"), from = env("MAIL_FROM");
  if (!failures.length || !to || !from) return;
  try {
    const g = graphApi(await graphToken());
    const body = failures.map((f) => `• ${f.file}: ${f.error}`).join("\n");
    await fetch(`${GRAPH}/users/${encodeURIComponent(from)}/sendMail`, {
      method: "POST", headers: { Authorization: `Bearer ${await graphToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { subject: `IBKY import: ${failures.length} file(s) failed`, body: { contentType: "Text", content: body }, toRecipients: to.split(/[;,]/).map((a) => ({ emailAddress: { address: a.trim() } })) } }),
    });
    void g;
  } catch (e) { console.error("Could not send failure email:", (e as Error).message); }
}

// ---------- XBS (01 Blocked + 02 Current Stock) -> one locked stk_xbsimport + stk_xbslines ----------
type Site = { code: SiteCode; name: string; thirdParty: boolean; id: string };
async function handleXbs(g: ReturnType<typeof graphApi>, db: Db, sites: Site[], meId: string, cadence: "monthly" | "weekly"): Promise<{ file: string; error: string }[]> {
  const top = await g.children(UPLOADS_ROOT);
  const folderOf = (num: string) => top.find((f) => f.folder && f.name.match(/^(\d{2})\b/)?.[1] === num);
  const blockedF = folderOf("01"), stockF = folderOf("02");
  if (!blockedF || !stockF) return [];
  const sub = cadence === "monthly" ? "Received" : "Weekly uploads/Received";
  const stockPath = `${UPLOADS_ROOT}/${stockF.name}/${sub}`, blockedPath = `${UPLOADS_ROOT}/${blockedF.name}/${sub}`;
  const stockFiles = (await g.children(stockPath).catch(() => [])).filter((x) => x.file);
  const blockedFiles = (await g.children(blockedPath).catch(() => [])).filter((x) => x.file);
  if (!stockFiles.length && !blockedFiles.length) return [];
  if (!stockFiles.length || !blockedFiles.length)
    return [{ file: `XBS ${cadence}`, error: `need BOTH 02 Current Stock and 01 Blocked files (have stock=${stockFiles.length}, blocked=${blockedFiles.length})` }];
  try {
    const reports = [];
    for (const f of stockFiles) reports.push(parseReport(f.name, (await readAll(await g.download(f.id), f.name)).rows));
    for (const f of blockedFiles) reports.push(parseReport(f.name, (await readAll(await g.download(f.id), f.name)).rows));
    const { lines, unknownWarehouses } = toLines(reports, siteResolver(sites));
    if (unknownWarehouses.length) console.warn(`  XBS ${cadence}: ${unknownWarehouses.length} unknown warehouse(s) skipped: ${unknownWarehouses.join(", ")}`);
    const times = reports.map((r) => r.generatedAt?.getTime()).filter((t): t is number => !!t);
    const t = times.length ? new Date(Math.min(...times)) : new Date();
    const name = `IMP-${String(t.getFullYear()).slice(2)}${pad2(t.getMonth() + 1)}${pad2(t.getDate())}-${pad2(t.getHours())}${pad2(t.getMinutes())}`;
    const existing = await db.list<{ stk_xbsimportid: string; stk_name: string; stk_status: number }>("stk_xbsimports", ["stk_xbsimportid", "stk_name", "stk_status"]);
    if (existing.some((x) => x.stk_name === name)) { console.log(`  XBS ${cadence}: ${name} already imported — skipped.`); return []; }
    if (DRY) { console.log(`  XBS ${cadence}: would create ${name} with ${lines.length} lines (${reports.map((r) => r.file).join(", ")}).`); return []; }
    const siteId = new Map(sites.map((s) => [s.code, s.id]));
    const header = (await db.createReturn("stk_xbsimports", {
      stk_name: name, statecode: 0, stk_snapshotat: t.toISOString(), stk_filenames: reports.map((r) => r.file).join("\n"), stk_rowcount: lines.length,
      stk_status: XBS_STATUS.VALIDATING, stk_checks: "Imported by stk-import worker (no in-app validation).", stk_warningcount: unknownWarehouses.length, stk_failcount: 0,
      "stk_importedby@odata.bind": `/systemusers(${meId})`,
    })) as { stk_xbsimportid: string };
    const importId = header.stk_xbsimportid;
    let row = 0;
    for (const l of lines) {
      const sid = siteId.get(l.wh); if (!sid) continue;
      row++;
      await db.create("stk_xbslines", {
        stk_name: l.b, statecode: 0, stk_rownumber: row, stk_stocktype: l.t === "W" ? 614500000 : 614500001, stk_zone: l.z ?? null, stk_outturn: l.o, stk_grade: l.i,
        stk_basketcode: l.bc ?? null, stk_basketname: l.bn ?? null, stk_bags: l.bg, stk_pocketkg: l.pk, stk_units: l.u, stk_kg: l.kg, stk_growermark: l.g ?? null,
        stk_warrant: l.wr ?? null, stk_certification: l.c ?? null, stk_cupscore: l.cs ?? null, stk_blocked: l.bl, stk_salescontract: l.so ?? null, stk_instruction: l.in ?? null,
        stk_daysinstock: l.d ?? null, stk_cropyear: l.cy ?? null, "stk_import@odata.bind": `/stk_xbsimports(${importId})`, "stk_site@odata.bind": `/stk_sites(${sid})`,
      });
    }
    if (SUPERSEDE) for (const x of existing) if (x.stk_status === XBS_STATUS.IMPORTED) await db.update("stk_xbsimports", x.stk_xbsimportid, { stk_status: XBS_STATUS.SUPERSEDED });
    await db.update("stk_xbsimports", importId, { stk_status: XBS_STATUS.IMPORTED });
    console.log(`  XBS ${cadence}: imported ${row} lines as ${name}${SUPERSEDE ? " (older imports superseded)" : " (older imports left as-is; pass --supersede to retire them)"}.`);
    const stockImported = await g.ensureFolder(stockPath.replace(/\/Received$/, ""), "Imported");
    const blockedImported = await g.ensureFolder(blockedPath.replace(/\/Received$/, ""), "Imported");
    for (const f of stockFiles) await g.move(f.id, stockImported);
    for (const f of blockedFiles) await g.move(f.id, blockedImported);
    return [];
  } catch (e) { return [{ file: `XBS ${cadence}`, error: (e as Error).message }]; }
}

// ---------- main ----------
(async () => {
  const g = graphApi(await graphToken());

  if (CHECK) {
    console.log("Checking OneDrive access...");
    const drive = await g.drive();
    console.log(`  drive: ${drive}`);
    const boxes = await inboxes(g);
    for (const b of boxes) {
      const item = await g.itemByPath(b.path);
      if (!item) { console.log(`  [${b.folderNum} ${b.cadence}] ${b.path} — (no inbox folder)`); continue; }
      const files = (await g.children(b.path)).filter((x) => x.file);
      console.log(`  [${b.folderNum} ${b.cadence}] ${b.spec.name}: ${files.length} file(s)${files.length ? " — " + files.map((f) => f.name).join(", ") : ""}`);
    }
    console.log("Graph access OK.");
    return;
  }

  const db = dvApi(await dvToken());
  const takes = await db.list<{ stk_stocktakeid: string; stk_name: string; stk_status: number }>("stk_stocktakes", ["stk_stocktakeid", "stk_name", "stk_status"], ONLY_TAKE ? `stk_stocktakeid eq ${ONLY_TAKE}` : "stk_status eq 614500000");
  const take = takes[0];
  if (!take) throw new Error(ONLY_TAKE ? "Stock take not found." : "No stock take is in 'Count in progress'.");
  console.log(`${DRY ? "(dry run) " : ""}Importing into: ${take.stk_name}  ${take.stk_stocktakeid}\n`);

  const failures: { file: string; error: string }[] = [];
  let imported = 0, skipped = 0;

  // XBS (01 Blocked + 02 Current Stock) import first — two files become one locked import.
  const siteRows = await db.list<{ stk_siteid: string; stk_code: string; stk_name: string; stk_isthirdparty?: boolean }>("stk_sites", ["stk_siteid", "stk_code", "stk_name", "stk_isthirdparty"]);
  const sites: Site[] = siteRows.map((s) => ({ code: s.stk_code as SiteCode, name: s.stk_name, thirdParty: !!s.stk_isthirdparty, id: s.stk_siteid }));
  const meId = DRY ? "" : await whoAmI(await dvToken());
  if (!ONLY_FOLDER || ["01", "02"].includes(ONLY_FOLDER.padStart(2, "0")))
    for (const cadence of ["monthly", "weekly"] as const) failures.push(...(await handleXbs(g, db, sites, meId, cadence)));

  const boxes = await inboxes(g);
  for (const b of boxes) {
    if (["01", "02"].includes(b.folderNum)) continue; // handled by the XBS pre-step
    const files = (await g.children(b.path)).filter((x) => x.file);
    if (b.folderNum === "03") { if (files.length) console.log(`[03 ${b.cadence}] ${files.length} file(s) — physical counts stay MANUAL; left in place.`); continue; }
    for (const f of files) {
      const label = `[${b.folderNum} ${b.cadence}] ${f.name}`;
      try {
        const load = await readAll(await g.download(f.id), f.name);
        const res = b.spec.handler(load, { db, takeId: take.stk_stocktakeid });
        if (res === NOT_WIRED) { console.log(`${label} — SKIP (${b.spec.name} writer not yet wired)`); skipped++; continue; }
        const n = await res;
        if (DRY) { console.log(`${label} — would import ${n} rows (${b.spec.name})`); continue; }
        const importedFolder = await g.ensureFolder(b.path.replace(/\/Received$/, ""), "Imported");
        await g.move(f.id, importedFolder);
        console.log(`${label} — imported ${n} rows, moved to Imported/`);
        imported++;
      } catch (e) { const msg = (e as Error).message; console.error(`${label} — FAILED: ${msg}`); failures.push({ file: f.name, error: msg }); }
    }
  }
  console.log(`\nDone. imported ${imported}, skipped ${skipped}, failed ${failures.length}.`);
  if (failures.length) { await emailFailures(failures); process.exitCode = 1; }
})().catch((e) => { console.error("Worker error:", (e as Error).message); process.exitCode = 1; });
