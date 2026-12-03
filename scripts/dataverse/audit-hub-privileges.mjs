// READ-ONLY audit: does each STK security role actually grant the Dataverse Create/Write privileges
// that the app's PERMISSIONS matrix lets its app role DO? A gap = the app enables a button but
// Dataverse would reject the write. Dev by default; DATAVERSE_URL=<EA> to audit EA.
import { dv } from "./api.mjs";

// app role -> STK security role
const SEC = {
  "Operations Admin": "STK Operations Admin",
  "Warehouse Manager": "STK Warehouse Manager",
  Trading: "STK Trading",
  Finance: "STK Finance",
  "IT Admin": "STK IT Admin",
};

// PERMISSIONS matrix (mirror of repository.ts): area -> app roles allowed to act.
const PERMISSIONS = {
  "Create and close stock takes": ["Operations Admin"],
  "Allocate counters": ["Operations Admin"],
  "Reconciling items": ["Finance", "Operations Admin"],
  "Counter profiles": ["Operations Admin", "IT Admin"],
  "Import XBS stock": ["Operations Admin", "IT Admin"],
  "Approve or reject count sheets": ["Operations Admin", "Warehouse Manager"],
  "Decide variance causes": ["Operations Admin", "Warehouse Manager", "Finance"],
  "Request mapping changes": ["Trading", "Finance", "Operations Admin"],
  "Approve mapping changes": ["Finance"],
  "Warehouses, locations, grades, settings": ["IT Admin"],
  "User roles": ["IT Admin"],
};

// What each area WRITES in Dataverse (from the app's mutation paths): table -> required ops (C/W).
const WRITES = {
  "Create and close stock takes": { stk_stocktake: "CW" },
  "Allocate counters": { stk_allocationrun: "CW", stk_assignment: "CW", stk_recount: "C" },
  "Reconciling items": { stk_reconitem: "CW" },
  "Counter profiles": { stk_counterprofile: "CW" },
  "Import XBS stock": { stk_xbsimport: "CW", stk_xbsline: "C" },
  "Approve or reject count sheets": { stk_countsheet: "W", stk_stack: "W", stk_recount: "C" },
  "Decide variance causes": { stk_variance: "W", stk_exception: "C" },
  "Request mapping changes": { stk_mappingchange: "C" },
  "Approve mapping changes": { stk_mappingchange: "W", stk_outturnmap: "CW", stk_basketmap: "CW" },
  "Warehouses, locations, grades, settings": { stk_site: "W", stk_setting: "CW", stk_packtype: "CW" },
  "User roles": {}, // read-only screen: writes nothing
};

const OP = { C: "Create", W: "Write", R: "Read", D: "Delete", A: "Append", AT: "AppendTo" };

// Read each management role's live privileges → per table, the set of ops it grants.
const bu = (await dv("GET", "businessunits?$select=businessunitid&$filter=" + encodeURIComponent("parentbusinessunitid eq null"))).value[0];
const roleRows = (await dv("GET", `roles?$select=roleid,name&$filter=` + encodeURIComponent(`_businessunitid_value eq ${bu.businessunitid} and startswith(name,'STK ')`))).value;
const grants = {}; // STK role name -> { table -> Set(ops) }
for (const name of Object.values(SEC)) {
  const role = roleRows.find((r) => r.name === name);
  grants[name] = {};
  if (!role) { grants[name]._missing = true; continue; }
  const privs = (await dv("GET", `roles(${role.roleid})/roleprivileges_association?$select=name`)).value.map((p) => p.name);
  for (const p of privs) {
    const m = p.match(/^prv(Create|Read|Write|Delete|AppendTo|Append|Assign|Share)(stk_\w+)$/);
    if (!m) continue;
    const op = { Create: "C", Write: "W", Read: "R", Delete: "D", Append: "A", AppendTo: "AT" }[m[1]];
    (grants[name][m[2]] ??= new Set()).add(op);
  }
}

let gaps = 0;
console.log(`Hub write-privilege audit — ${process.env.DATAVERSE_URL ?? "dev"}\n`);
for (const [area, roles] of Object.entries(PERMISSIONS)) {
  const writes = WRITES[area];
  const tables = Object.keys(writes);
  for (const appRole of roles) {
    const sec = SEC[appRole];
    const g = grants[sec];
    if (g?._missing) { console.log(`GAP  ${area} · ${appRole}: security role "${sec}" not found`); gaps++; continue; }
    if (!tables.length) continue; // nothing to write
    const missing = [];
    for (const [table, need] of Object.entries(writes))
      for (const op of need) if (!g[table]?.has(op)) missing.push(`${OP[op]} ${table}`);
    if (missing.length) { console.log(`GAP  ${area} · ${appRole} (${sec}) lacks: ${missing.join(", ")}`); gaps++; }
    else console.log(`ok   ${area} · ${appRole}`);
  }
}
console.log(`\n${gaps ? `${gaps} GAP(S) — the app enables the action but Dataverse would reject the write.` : "No gaps: every enabled action is backed by the role's write privileges."}`);
