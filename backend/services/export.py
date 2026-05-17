from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
import openpyxl
import io


def export_to_pdf(data: list[dict], title: str = "Export") -> bytes:
    buffer = io.BytesIO()
    c = canvas.Canvas(buffer, pagesize=A4)
    c.setTitle(title)
    c.drawString(50, 800, title)
    y = 770
    for row in data:
        c.drawString(50, y, str(row))
        y -= 20
        if y < 50:
            c.showPage()
            y = 800
    c.save()
    return buffer.getvalue()


def export_to_excel(data: list[dict], sheet_name: str = "Sheet1") -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = sheet_name
    if data:
        ws.append(list(data[0].keys()))
        for row in data:
            ws.append(list(row.values()))
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()
