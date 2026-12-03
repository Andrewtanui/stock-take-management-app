// Grants prvReadRole (Global depth) to the five STK management roles, so the Hub can read a
// signed-in user's security roles and map them to app roles. Idempotent; prints what it does.
// Dev by default; DATAVERSE_URL=<EA> to target EA. Dry run unless --go.
import { dv } from "./api.mjs";

const GO = process.argv.includes("--go");
const MGMT = ["STK Operations Admin", "STK Warehouse Manager", "STK Trading", "STK Finance", "STK IT Admin"];
const DEPTH_GLOBAL = "Global"; // PrivilegeDepth enum: Basic | Local | Deep | Global

const priv = (await dv("GET", "privileges?$select=privilegeid,name&$filter=" + encodeURIComponent("name eq 'prvReadRole'"))).value[0];
if (!priv) throw new Error("prvReadRole not found");
const bu = (await dv("GET", "businessunits?$select=businessunitid&$filter=" + encodeURIComponent("parentbusinessunitid eq null"))).value[0];
const roles = (await dv("GET", `roles?$select=roleid,name&$filter=` + encodeURIComponent(`_businessunitid_value eq ${bu.businessunitid} and startswith(name,'STK ')`))).value;

for (const name of MGMT) {
  const role = roles.find((r) => r.name === name);
  if (!role) { console.log(`- ${name}: NOT FOUND, skipped`); continue; }
  const held = (await dv("GET", `roles(${role.roleid})/roleprivileges_association?$select=name`)).value.map((p) => p.name);
  if (held.includes("prvReadRole")) { console.log(`- ${name}: already has prvReadRole`); continue; }
  if (!GO) { console.log(`- ${name}: WOULD add prvReadRole (Global)`); continue; }
  await dv("POST", `roles(${role.roleid})/Microsoft.Dynamics.CRM.AddPrivilegesRole`, { Privileges: [{ Depth: DEPTH_GLOBAL, PrivilegeId: priv.privilegeid }] });
  const now = (await dv("GET", `roles(${role.roleid})/roleprivileges_association?$select=name&$filter=name eq 'prvReadRole'`)).value.length;
  console.log(`- ${name}: added prvReadRole${now ? " ✓" : " (verify FAILED)"}`);
}
console.log(GO ? "\nDone." : "\nDry run. Re-run with --go to apply.");
