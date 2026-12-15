# Weekly position — Dataverse tables for the Power BI / Fabric pipeline

The Hub's **Weekly Position** page used to store each week's uploaded files as five
JSON columns on `stk_weeklyperiod` (`stk_shipments`, `stk_transfers`, `stk_directlots`,
`stk_auctionlots`, `stk_contractlines`). Those columns are still written (the app's own
roll-forward reads them) but **you no longer need to unpack them** — on every weekly
save the app also writes the rows into five child tables, below.

Point `Fact_Weekly*` straight at these tables and join to `Dim_WeeklyPeriod` on the
`stk_weeklyperiod` lookup. Live on **both** environments (dev `org6c75cfc0`, EA
`org505f9402`).

## Parent and link

| | |
|---|---|
| Parent table | `stk_weeklyperiod` (entity set `stk_weeklyperiods`) |
| Parent key (business) | `stk_weekending` (date; one row per week) |
| Child → parent lookup | column `stk_weeklyperiod`; in the Web API the foreign key is `_stk_weeklyperiod_value` |
| Child alternate key | `[stk_weeklyperiod, stk_rownumber]` (unique per week) |

Every child table also carries the standard columns: its own GUID primary key
(`stk_weekly<x>id`), `stk_name` (primary name, a human label — not for joins),
`statecode`/`statuscode`, `createdon`/`modifiedon`, and `_stk_weeklyperiod_value`
(the parent FK). A week is saved **whole**: on each save the app deletes that week's
child rows and re-creates them, so treat `_stk_weeklyperiod_value + stk_rownumber`
as the stable grain.

Types below: **string(n)** = text max n; **decimal** = precision 2; **date** = date only;
**int** = whole number.

---

## 1. `stk_weeklyshipment` — entity set `stk_weeklyshipments` (shipments out)

| Column | Type | Meaning |
|---|---|---|
| `stk_rownumber` | int | Row in the source file (grain with the period) |
| `stk_salescontract` | string(20) | Sales contract |
| `stk_purchasecontract` | string(40) | Purchase contract |
| `stk_si` | string(20) | Shipping instruction |
| `stk_buyer` | string(100) | Buyer |
| `stk_bags` | decimal | Bags |
| `stk_qualitycode` | string(10) | Quality code |
| `stk_quality` | string(100) | Quality basket / grade |
| `stk_packaging` | string(60) | Packaging |
| `stk_destination` | string(60) | Destination country |
| `stk_contractdate` | date | Contract date |
| `stk_stuffedon` | date | Stuffed on |
| `stk_sailedon` | date | Sailed on |
| `stk_etapod` | date | ETA at port of discharge |
| `stk_bl` | string(40) | B/L number |
| `stk_vessel` | string(100) | Vessel |
| `stk_status` | string(20) | Contract status (Open / Closed / Cancelled) |
| `stk_usdvalue` | decimal | USD value |

## 2. `stk_weeklytransfer` — entity set `stk_weeklytransfers` (inter-warehouse transfers)

| Column | Type | Meaning |
|---|---|---|
| `stk_rownumber` | int | Row |
| `stk_instruction` | string(30) | Instruction number |
| `stk_type` | string(100) | Instruction type |
| `stk_instructedon` | date | Instructed on |
| `stk_outturn` | string(30) | Outturn |
| `stk_batch` | string(100) | Batch |
| `stk_grade` | string(50) | Grade |
| `stk_fromzone` | string(100) | From warehouse - zone |
| `stk_tozone` | string(100) | Received at warehouse - zone (empty until received) |
| `stk_instructedkg` | decimal | Instructed kg |
| `stk_issuedkg` | decimal | Issued kg |
| `stk_issuedon` | date | Issued on |
| `stk_receivedkg` | decimal | Received kg |
| `stk_receivedon` | date | Received on |
| `stk_gainkg` | decimal | Loss / gain kg (received less issued) |
| `stk_missingkg` | decimal | Missing bags kg |
| `stk_balancekg` | decimal | Balance still to transfer kg |
| `stk_status` | string(30) | Status |
| `stk_ticket` | string(20) | Weighbridge ticket |

## 3. `stk_weeklydirectlot` — entity set `stk_weeklydirectlots` (direct purchases in)

| Column | Type | Meaning |
|---|---|---|
| `stk_rownumber` | int | Order in the upload |
| `stk_sheet` | string(40) | Sheet |
| `stk_contract` | string(20) | Contract |
| `stk_contractdate` | date | Contract date |
| `stk_grower` | string(100) | Grower / mark |
| `stk_outturn` | string(20) | Outturn |
| `stk_grade` | string(20) | Grade |
| `stk_bags` | decimal | Bags |
| `stk_pocketkg` | decimal | Pocket kg (odd last bag) |
| `stk_kg` | decimal | Kg bought |
| `stk_cert` | string(60) | Certification |
| `stk_primary` | string(40) | Primary basket |
| `stk_secondary` | string(60) | Secondary basket |
| `stk_warrant` | string(40) | Warrant |
| `stk_warrantkg` | decimal | Warrant kg |
| `stk_receivedkg` | decimal | Received kg |
| `stk_warehouse` | string(40) | Warehouse |
| `stk_receivedon` | date | Received on |

## 4. `stk_weeklyauctionlot` — entity set `stk_weeklyauctionlots` (auction purchases in)

| Column | Type | Meaning |
|---|---|---|
| `stk_rownumber` | int | Order in the upload |
| `stk_sale` | string(40) | Sale as written (e.g. "2026/2027-8") |
| `stk_saleno` | string(10) | Sale number (e.g. "8") |
| `stk_saledate` | date | Sale date (the week it was bought) |
| `stk_outturn` | string(20) | Outturn |
| `stk_grade` | string(20) | Grade |
| `stk_warehouse` | string(60) | Warehouse |
| `stk_mktagent` | string(40) | Market agent / selling body |
| `stk_bags` | decimal | Bags |
| `stk_pocketkg` | decimal | Pocket kg (odd last bag) |
| `stk_kg` | decimal | Kg bought |
| `stk_quality` | string(60) | Basket / quality allocation |
| `stk_buyer` | string(60) | Buyer |

## 5. `stk_weeklycontractline` — entity set `stk_weeklycontractlines` (Comtras 537 journal)

| Column | Type | Meaning |
|---|---|---|
| `stk_rownumber` | int | Row in the file |
| `stk_side` | string(10) | **Plain text** "Customer" / "Supplier" (not a choice) |
| `stk_account` | string(20) | Account |
| `stk_counterparty` | string(60) | Counterparty |
| `stk_profile` | string(10) | Profile |
| `stk_bookedon` | date | Booked on |
| `stk_voucherdate` | date | Voucher date |
| `stk_voucher` | string(20) | Voucher |
| `stk_doctype` | int | Document type |
| `stk_purchasecontract` | string(20) | Purchase contract |
| `stk_purchasecontractdate` | date | Purchase contract date |
| `stk_salescontract` | string(20) | Sales contract |
| `stk_salescontractdate` | date | Sales contract date |
| `stk_buybags` | decimal | Bought: bags |
| `stk_buykg` | decimal | Bought: kg |
| `stk_buy60` | decimal | Bought: 60 kg bags |
| `stk_buyvalue` | decimal | Bought: value |
| `stk_sellbags` | decimal | Sold: bags |
| `stk_sellkg` | decimal | Sold: kg |
| `stk_sell60` | decimal | Sold: 60 kg bags |
| `stk_sellvalue` | decimal | Sold: value |

---

### Notes for the pipeline

- **Grain:** `_stk_weeklyperiod_value` + `stk_rownumber`. Join each `Fact_Weekly*` to
  `Dim_WeeklyPeriod` on `_stk_weeklyperiod_value` → `stk_weeklyperiodid`.
- **Re-saves are full replacements** of a week's rows, not incremental — a refresh that
  reads the current rows always has the latest set; there are no soft-deleted rows to filter
  (rows are hard-deleted and re-created), but all rows are `statecode = 0` (Active) so you
  can filter on that for safety.
- The five JSON columns on `stk_weeklyperiod` are now redundant for reporting — keep reading
  `Dim_WeeklyPeriod` (week name / dates / snapshot / saved-by) but drop the JSON unpack.
- `stk_name` on each child is a display label only; don't key on it.
