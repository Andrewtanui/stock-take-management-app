import sys, json, openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

data = json.load(open(sys.argv[1], encoding="utf-8"))
out = sys.argv[2]
rows = data["rows"]

wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Recount list"
NAVY = "1E2761"; HEAD = "CADCFC"; LITE = "EEF3FB"
thin = Side(style="thin", color="BBBBBB"); border = Border(left=thin, right=thin, top=thin, bottom=thin)
AR = lambda **k: Alignment(**k)

# Title block
ws.merge_cells("A1:L1"); ws["A1"] = "IBERO KENYA — STOCK TAKE RECOUNT LIST"
ws["A1"].font = Font(name="Arial", size=15, bold=True, color="FFFFFF"); ws["A1"].fill = PatternFill("solid", fgColor=NAVY); ws["A1"].alignment = AR(horizontal="center", vertical="center"); ws.row_dimensions[1].height = 26
ws.merge_cells("A2:L2"); ws["A2"] = f'{data["take"]}   •   {data["site"]}   •   Prepared for: Margaret'
ws["A2"].font = Font(name="Arial", size=10, italic=True); ws["A2"].alignment = AR(horizontal="center")
ws.merge_cells("A3:L3"); ws["A3"] = ('Why these lots: XBS expects this coffee but the 30/11 count found less, and no cause is yet recorded ("Not yet known"). '
    "Please recount each lot at the bay shown and enter what you find. A confirmed short becomes a shrinkage/write-off; a miscount is corrected.")
ws["A3"].font = Font(name="Arial", size=9); ws["A3"].alignment = AR(wrap_text=True, vertical="top"); ws.row_dimensions[3].height = 34

headers = ["#", "Outturn", "Grade", "Batch / Marks", "Bay", "XBS bags", "XBS (60kg)", "Counted (60kg)", "Short (60kg)", "Recount bags (fill)", "Found? (Y/N)", "Notes"]
hr = 5
for c, h in enumerate(headers, 1):
    cell = ws.cell(hr, c, h); cell.font = Font(name="Arial", size=9, bold=True, color=NAVY)
    cell.fill = PatternFill("solid", fgColor=HEAD); cell.alignment = AR(horizontal="center", vertical="center", wrap_text=True); cell.border = border
ws.row_dimensions[hr].height = 30

r = hr + 1
for i, x in enumerate(rows, 1):
    vals = [i, x["outturn"], x["grade"], x["batch"], x["zones"], x["xbsBags"], x["xbsEq60"], x["countedEq60"], x["shortEq60"], "", "", ""]
    for c, v in enumerate(vals, 1):
        cell = ws.cell(r, c, v); cell.border = border; cell.font = Font(name="Arial", size=9)
        if c in (6, 7, 8, 9): cell.alignment = AR(horizontal="right"); cell.number_format = "#,##0.0" if c in (7, 8, 9) else "#,##0"
        elif c == 1: cell.alignment = AR(horizontal="center")
        if c in (10, 11, 12): cell.fill = PatternFill("solid", fgColor="FFFDE7")  # fill-in cells highlighted
    if i % 2 == 0:
        for c in range(1, 10): ws.cell(r, c).fill = PatternFill("solid", fgColor=LITE)
    r += 1

# total row
ws.cell(r, 5, "TOTAL").font = Font(name="Arial", size=9, bold=True); ws.cell(r, 5).alignment = AR(horizontal="right")
tc = ws.cell(r, 9, round(sum(x["shortEq60"] for x in rows), 1)); tc.font = Font(name="Arial", size=9, bold=True); tc.number_format = "#,##0.0"; tc.border = border
for c in (5, 6, 7, 8): ws.cell(r, c).border = border

widths = [4, 12, 8, 26, 12, 9, 10, 12, 10, 16, 11, 22]
for c, w in enumerate(widths, 1): ws.column_dimensions[get_column_letter(c)].width = w
ws.freeze_panes = "A6"; ws.print_options.horizontalCentered = True
ws.page_setup.orientation = "landscape"; ws.page_setup.fitToWidth = 1; ws.sheet_properties.pageSetUpPr = openpyxl.worksheet.properties.PageSetupProperties(fitToPage=True)
wb.save(out); print("wrote", out, "rows", len(rows))
