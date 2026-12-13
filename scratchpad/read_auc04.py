import sys, openpyxl
p = sys.argv[1]
wb = openpyxl.load_workbook(p, data_only=True, read_only=True)
print("SHEETS:", wb.sheetnames)
for ws in wb.worksheets:
    print(f"\n===== {ws.title}  max_row={ws.max_row} max_col={ws.max_column} =====")
    n = 0
    for row in ws.iter_rows(values_only=True):
        # skip fully-empty rows
        if all(c is None or (isinstance(c, str) and not c.strip()) for c in row):
            continue
        vals = ["" if c is None else (round(c, 2) if isinstance(c, float) else c) for c in row]
        # trim trailing empties
        while vals and vals[-1] == "":
            vals.pop()
        print(f"r{n+1}:", vals)
        n += 1
        if n >= 45:
            print("...(truncated)")
            break
