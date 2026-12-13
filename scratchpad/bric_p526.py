import sys, openpyxl, re
p = sys.argv[1]
wb = openpyxl.load_workbook(p, data_only=True, read_only=True)
ws = wb.worksheets[0]
rows = list(ws.iter_rows(values_only=True))
# find header row: contains "Ctr.No." / "LineTyp" / "Origin" / "60 Kgs Bag" etc.
hdr_i = None
for i, r in enumerate(rows[:40]):
    vals = [str(c).strip() if c is not None else "" for c in r]
    if any(v in ("LineTyp", "LineType", "Line Type") for v in vals) or ("Origin" in vals and any("60" in v for v in vals)):
        hdr_i = i; break
if hdr_i is None:
    # fallback: find row with 'Origin'
    for i, r in enumerate(rows[:40]):
        if any(str(c).strip() == "Origin" for c in (r or [])):
            hdr_i = i; break
if hdr_i is None:
    for i, r in enumerate(rows[:60]):
        if any(str(c).strip() in ("LineTyp","LineType") for c in (r or [])): hdr_i = i; break
hdr = [str(c).strip() if c is not None else "" for c in rows[hdr_i]]
def col(*names):
    for n in names:
        for j, h in enumerate(hdr):
            if h.lower() == n.lower(): return j
    for n in names:
        for j, h in enumerate(hdr):
            if n.lower() in h.lower(): return j
    return None
ci = {k: col(*v) for k, v in {
    "line": ["LineTyp", "LineType", "Line Type", "Line text", "LineText"],
    "origin": ["Origin", "Variety"],
    "acc": ["Acc.", "Account", "Acc"],
    "cp": ["Matchcode", "Counterparty", "Match code"],
    "bags60": ["60 Kgs Bag", "60 Kgs Bags", "60Kg", "60 kg bag"],
    "kg": ["kgs", "Kg", "Weight", "Net kg"],
    "ctr": ["Ctr.No.", "Contract", "Ctr No"],
}.items()}
print("header row", hdr_i, "cols:", {k: (hdr[v] if v is not None else None) for k, v in ci.items()})
def num(x):
    if x is None: return 0.0
    try: return float(str(x).replace(",", ""))
    except: return 0.0
def txt(x): return (str(x).strip() if x is not None else "")
isKenya = lambda o: bool(re.search("kenya", o, re.I)) or o.strip() == "1430"
inv = longs = dsale = accD = 0.0; nInv = 0; accvals = {}
for r in rows[hdr_i+1:]:
    lt = txt(r[ci["line"]]) if ci["line"] is not None else ""
    if not lt: continue
    o = txt(r[ci["origin"]]) if ci["origin"] is not None else ""
    if not isKenya(o): continue
    b = num(r[ci["bags60"]]) if ci["bags60"] is not None else (num(r[ci["kg"]]) / 60.0 if ci["kg"] is not None else 0.0)
    acc = txt(r[ci["acc"]]).upper() if ci["acc"] is not None else ""
    cp = txt(r[ci["cp"]]) if ci["cp"] is not None else ""
    if re.search("short", lt, re.I): continue
    accvals[acc or "(blank)"] = accvals.get(acc or "(blank)", 0) + b
    if acc == "D": accD += b; continue
    if re.search("direct sal", cp, re.I): dsale += b; continue
    if re.search("inventory", lt, re.I): inv += b; nInv += 1
    elif re.search("long", lt, re.I): longs += b
print(f"Kenya Inventory (excl D, direct): {inv:.2f}  ({nInv} lines)")
print(f"Kenya Longs: {longs:.2f}")
print(f"BRIC = Inventory + Longs: {inv+longs:.2f}")
print(f"  (account-D Kenya excluded: {accD:.2f}; direct-sale excluded: {dsale:.2f})")
print(f"  account values seen: " + ", ".join(f"{k}={v:.1f}" for k,v in sorted(accvals.items(), key=lambda x:-x[1])))
