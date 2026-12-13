import sys, json, openpyxl, re
wb = openpyxl.load_workbook(sys.argv[1], data_only=True, read_only=True); ws = wb.worksheets[0]
rows = list(ws.iter_rows(values_only=True))
# header: row0 = group, row1 = column name
at = next(i for i, r in enumerate(rows) if r and any(str(c).strip() == "Number" for c in r) and any(str(c).strip() == "Outturn Number" for c in r))
groups = [str(c).strip() if c is not None else "" for c in rows[at-1]]
names = [str(c).strip() if c is not None else "" for c in rows[at]]
col = {}
for i, nm in enumerate(names):
    g = ""
    for j in range(i, -1, -1):
        if groups[j]: g = groups[j]; break
    k = f"{g}|{nm}"
    if k not in col: col[k] = i
def c(key):
    return col.get(key)
need = {"instruction":"Instruction Details|Number","outturn":"Instruction Details|Outturn Number","batch":"Instruction Details|Batch No.",
 "grade":"Instruction Details|Item Name","fromZone":"Instruction Details|From WareHouse - Zone","toZone":"Instruction Details|To Warehouse -Zone",
 "recvDate":"Transferred Details|Transaction Date","recvQty":"Transferred Details|Qty.","recvZone":"Transferred Details|Warehouse-Zone",
 "issDate":"Issued Details|Transaction Date","status":"Stock Transfer Status|Stock Transfer Status","balQty":"Balance To Transfer|Qty."}
ci = {k: c(v) for k, v in need.items()}
def txt(r, k):
    i = ci.get(k);
    if i is None or i >= len(r) or r[i] is None: return ""
    return str(r[i]).strip()
def num(r, k):
    i = ci.get(k)
    if i is None or i >= len(r) or r[i] is None: return 0.0
    try: return float(str(r[i]).replace(",", ""))
    except: return 0.0
def day(s):
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", s); return m.group(0) if m else ""
carry = {}
out = []
for r in rows[at+1:]:
    for k in ["instruction","outturn","fromZone","toZone"]:
        v = txt(r, k)
        if v and v != "-": carry[k] = v
    batch = txt(r, "batch")
    if not batch: continue
    out.append({
        "instruction": carry.get("instruction",""), "outturn": txt(r,"outturn") or carry.get("outturn",""),
        "batch": batch, "grade": txt(r,"grade"),
        "fromZone": (txt(r,"fromZone") if txt(r,"fromZone") not in ("","-") else carry.get("fromZone","")),
        "recvZone": txt(r,"recvZone"), "recvDate": day(txt(r,"recvDate")), "recvKg": num(r,"recvQty"),
        "issDate": day(txt(r,"issDate")), "status": txt(r,"status"), "balKg": num(r,"balQty"),
    })
print(f"COLS matched: {[k for k,v in ci.items() if v is not None]}", file=sys.stderr)
json.dump(out, open(sys.argv[2],"w"))
# quick summary
COUNT="2026-11-30"
agl = [x for x in out if re.search("AGL", x["fromZone"], re.I)]
post = [x for x in agl if x["recvKg"]>0 and x["recvDate"]>COUNT]
print(f"total lines {len(out)}; AGL-from lines {len(agl)}; AGL received AFTER {COUNT}: {len(post)} lines, eq60 {sum(x['recvKg'] for x in post)/60:.1f}")
toIbero = [x for x in post if re.search('ibero|export', x['recvZone'], re.I)]
print(f"  of those, received at Ibero: {len(toIbero)} lines, eq60 {sum(x['recvKg'] for x in toIbero)/60:.1f}")
print(f"  recv-zone samples: {sorted(set(x['recvZone'] for x in post))[:6]}")
print(f"  recv-date range: {min((x['recvDate'] for x in post),default='')} .. {max((x['recvDate'] for x in post),default='')}")
