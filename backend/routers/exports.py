import io
from collections import defaultdict
from datetime import date, datetime
from typing import Optional

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm
from reportlab.platypus import (
    HRFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle,
)

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from backend.auth import decode_token
from backend.database import get_connection

router = APIRouter(prefix="/exports", tags=["exports"])

# ---------------------------------------------------------------------------
# Shared constants
# ---------------------------------------------------------------------------

# ReportLab
_PDF_GOLD     = colors.HexColor("#c9a84c")
_PDF_DARK     = colors.HexColor("#1c1c28")
_PDF_GRAY     = colors.HexColor("#eeeeee")
_PDF_WHITE    = colors.white
_PDF_GREEN    = colors.HexColor("#4caf82")
_PDF_RED      = colors.HexColor("#e05c5c")
_PDF_MUTED    = colors.HexColor("#888888")

# openpyxl (RRGGBB without #)
_XL_DARK      = "1C1C28"
_XL_GRAY      = "F0F0F2"
_XL_GREEN     = "4CAF82"
_XL_RED       = "E05C5C"
_XL_GOLD      = "C9A84C"


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------

def _fmt_date(val) -> str:
    if not val:
        return "—"
    if isinstance(val, (date, datetime)):
        return val.strftime("%d/%m/%Y")
    return str(val)


def _fmt_eur(val) -> str:
    if val is None:
        return "—"
    try:
        n = float(val)
        return f"{n:,.2f} €".replace(",", " ")
    except (ValueError, TypeError):
        return str(val)


def _truncate(s, n=55) -> str:
    s = str(s or "")
    return s[:n] + "…" if len(s) > n else s


# ---------------------------------------------------------------------------
# PDF helpers
# ---------------------------------------------------------------------------

def _pdf_table_style() -> TableStyle:
    return TableStyle([
        ("BACKGROUND",    (0, 0), (-1, 0),  _PDF_DARK),
        ("TEXTCOLOR",     (0, 0), (-1, 0),  _PDF_WHITE),
        ("FONTNAME",      (0, 0), (-1, 0),  "Helvetica-Bold"),
        ("FONTSIZE",      (0, 0), (-1, -1), 8),
        ("ROWBACKGROUNDS",(0, 1), (-1, -1), [_PDF_WHITE, _PDF_GRAY]),
        ("GRID",          (0, 0), (-1, -1), 0.25, colors.HexColor("#cccccc")),
        ("LEFTPADDING",   (0, 0), (-1, -1), 5),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 5),
        ("TOPPADDING",    (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("VALIGN",        (0, 0), (-1, -1), "MIDDLE"),
    ])


def _pdf_section(title: str, style: ParagraphStyle) -> list:
    return [
        Paragraph(title, style),
        HRFlowable(width="100%", thickness=1, color=_PDF_GOLD, spaceAfter=8),
    ]


# ---------------------------------------------------------------------------
# Excel helpers
# ---------------------------------------------------------------------------

def _xl_header(ws, headers: list, row: int = 1) -> None:
    hdr_fill   = PatternFill("solid", fgColor=_XL_DARK)
    hdr_font   = Font(bold=True, color="F0F0F0", name="Calibri", size=10)
    hdr_border = Border(bottom=Side(style="medium", color=_XL_GOLD))
    for col, text in enumerate(headers, start=1):
        cell = ws.cell(row=row, column=col, value=text)
        cell.fill      = hdr_fill
        cell.font      = hdr_font
        cell.border    = hdr_border
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[row].height = 22


def _xl_auto_width(ws) -> None:
    for col in ws.columns:
        max_len = max((len(str(c.value or "")) for c in col), default=8)
        ws.column_dimensions[get_column_letter(col[0].column)].width = min(max_len + 4, 42)


_ALT_FILL = PatternFill("solid", fgColor=_XL_GRAY)
_EUR_FMT  = '#,##0.00 €'


def _xl_cell(ws, row, col, value, alt=False, num_fmt=None, bold=False, color=None):
    cell = ws.cell(row=row, column=col, value=value)
    if alt:
        cell.fill = _ALT_FILL
    if num_fmt:
        cell.number_format = num_fmt
    font_kwargs = {}
    if bold:
        font_kwargs["bold"] = True
    if color:
        font_kwargs["color"] = color
    if font_kwargs:
        cell.font = Font(**font_kwargs)
    cell.alignment = Alignment(vertical="center")
    return cell


# ---------------------------------------------------------------------------
# GET /exports/bilan — full PDF report
# ---------------------------------------------------------------------------

@router.get("/bilan")
def export_bilan(
    exercice: Optional[int] = Query(default=None),
    date_debut: Optional[str] = Query(default=None),
    date_fin: Optional[str] = Query(default=None),
    _token: dict = Depends(decode_token),
):
    if exercice is None:
        exercice = datetime.now().year

    with get_connection() as conn:
        with conn.cursor() as cur:
            if date_debut or date_fin:
                tx_q = ("SELECT date, description, type, montant, type_special "
                        "FROM transactions WHERE TRUE")
                tx_p: list = []
                if date_debut:
                    tx_q += " AND date >= %s"
                    tx_p.append(date_debut)
                if date_fin:
                    tx_q += " AND date <= %s"
                    tx_p.append(date_fin)
                tx_q += " ORDER BY date DESC"
                cur.execute(tx_q, tx_p)
            else:
                cur.execute(
                    "SELECT date, description, type, montant, type_special FROM transactions "
                    "WHERE EXTRACT(YEAR FROM date) = %s ORDER BY date DESC",
                    (exercice,),
                )
            transactions = cur.fetchall()

            cur.execute("SELECT * FROM membres WHERE actif = TRUE ORDER BY nom, prenom")
            membres = cur.fetchall()

            cur.execute("SELECT * FROM cotisations WHERE exercice = %s", (exercice,))
            cotis_map = {str(c["membre_id"]): c for c in cur.fetchall()}

            cur.execute(
                "SELECT financeur, objet, montant_accorde, montant_verse, statut "
                "FROM subventions ORDER BY date_accord DESC NULLS LAST"
            )
            subventions = cur.fetchall()

            cur.execute(
                "SELECT nom, date_debut, budget_prevu, statut "
                "FROM evenements ORDER BY date_debut DESC"
            )
            evenements = cur.fetchall()

            if date_debut or date_fin:
                vir_q = (
                    "SELECT v.date, v.description, v.montant, "
                    "cs.nom AS compte_source, cd.nom AS compte_destination "
                    "FROM virements v "
                    "JOIN comptes_bancaires cs ON cs.id = v.compte_source_id "
                    "JOIN comptes_bancaires cd ON cd.id = v.compte_destination_id "
                    "WHERE TRUE"
                )
                vir_p: list = []
                if date_debut:
                    vir_q += " AND v.date >= %s"
                    vir_p.append(date_debut)
                if date_fin:
                    vir_q += " AND v.date <= %s"
                    vir_p.append(date_fin)
                vir_q += " ORDER BY v.date DESC"
                cur.execute(vir_q, vir_p)
            else:
                cur.execute(
                    """
                    SELECT v.date, v.description, v.montant,
                           cs.nom AS compte_source, cd.nom AS compte_destination
                    FROM virements v
                    JOIN comptes_bancaires cs ON cs.id = v.compte_source_id
                    JOIN comptes_bancaires cd ON cd.id = v.compte_destination_id
                    WHERE EXTRACT(YEAR FROM v.date) = %s
                    ORDER BY v.date DESC
                    """,
                    (exercice,),
                )
            virements_bilan = cur.fetchall()

    real_tx   = [t for t in transactions if t.get("type_special") != "virement"]
    total_rec = sum(float(t["montant"] or 0) for t in real_tx if t["type"] == "recette")
    total_dep = sum(float(t["montant"] or 0) for t in real_tx if t["type"] == "depense")
    solde     = total_rec - total_dep
    nb_cotis  = sum(1 for c in cotis_map.values() if c["statut"] == "payee")

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=A4,
        rightMargin=2*cm, leftMargin=2*cm,
        topMargin=2*cm, bottomMargin=2*cm,
        title=f"Bilan {exercice} — AgorArgent",
    )

    styles     = getSampleStyleSheet()
    title_st   = ParagraphStyle("T", parent=styles["Title"],  fontSize=28, textColor=_PDF_DARK,
                                spaceAfter=4, alignment=TA_CENTER, fontName="Helvetica-Bold")
    sub_st     = ParagraphStyle("S", parent=styles["Normal"], fontSize=12, textColor=_PDF_GOLD,
                                spaceAfter=4, alignment=TA_CENTER, fontName="Helvetica-Bold")
    meta_st    = ParagraphStyle("M", parent=styles["Normal"], fontSize=9,  textColor=_PDF_MUTED,
                                alignment=TA_CENTER)
    section_st = ParagraphStyle("H", parent=styles["Heading2"], fontSize=12, textColor=_PDF_DARK,
                                spaceBefore=18, spaceAfter=5, fontName="Helvetica-Bold")

    W = 17 * cm  # usable width

    story = [
        Spacer(1, 2.5*cm),
        Paragraph("AGORARGENT", title_st),
        Paragraph(f"Bilan de l'exercice {exercice}", sub_st),
        Spacer(1, 0.4*cm),
        HRFlowable(width="55%", thickness=2, color=_PDF_GOLD, hAlign="CENTER", spaceAfter=12),
        Spacer(1, 0.4*cm),
        Paragraph(f"Généré le {datetime.now().strftime('%d/%m/%Y à %H:%M')}", meta_st),
        Spacer(1, 1.5*cm),
    ]

    # ── Summary ──────────────────────────────────────────────────────────────
    sum_data = [
        ["Indicateur", "Valeur"],
        ["Solde de l'exercice",           _fmt_eur(solde)],
        ["Total recettes",                _fmt_eur(total_rec)],
        ["Total dépenses",                _fmt_eur(total_dep)],
        ["Membres actifs",                str(len(membres))],
        [f"Cotisations payées ({exercice})", str(nb_cotis)],
    ]
    sum_style = _pdf_table_style()
    sum_style.add("TEXTCOLOR", (1, 1), (1, 1), _PDF_GREEN if solde >= 0 else _PDF_RED)
    sum_style.add("FONTNAME",  (1, 1), (1, 1), "Helvetica-Bold")
    sum_tbl = Table(sum_data, colWidths=[10*cm, 7*cm])
    sum_tbl.setStyle(sum_style)
    story += _pdf_section("Résumé financier", section_st)
    story.append(sum_tbl)

    # ── Transactions (hors virements) ────────────────────────────────────────
    tx_data = [["Date", "Description", "Type", "Montant"]]
    for t in real_tx:
        tx_data.append([
            _fmt_date(t["date"]),
            _truncate(t["description"]),
            str(t["type"] or ""),
            _fmt_eur(t["montant"]),
        ])
    if len(tx_data) == 1:
        tx_data.append(["—", "Aucune transaction pour cet exercice", "", ""])
    tx_tbl = Table(tx_data, colWidths=[2.5*cm, 8.5*cm, 2.5*cm, 3.5*cm])
    tx_tbl.setStyle(_pdf_table_style())
    story += _pdf_section(f"Transactions {exercice}  ({len(real_tx)})", section_st)
    story.append(tx_tbl)

    # ── Membres ───────────────────────────────────────────────────────────────
    mb_data = [["Nom", "Prénom", "Type adhésion", f"Cotisation {exercice}"]]
    for m in membres:
        cot = cotis_map.get(str(m["id"]))
        mb_data.append([
            _truncate(m["nom"], 25),
            _truncate(m["prenom"], 25),
            str(m["type_adhesion"] or ""),
            cot["statut"].replace("_", " ") if cot else "non enregistrée",
        ])
    if len(mb_data) == 1:
        mb_data.append(["—", "Aucun membre", "", ""])
    mb_tbl = Table(mb_data, colWidths=[4.25*cm, 4.25*cm, 4.25*cm, 4.25*cm])
    mb_tbl.setStyle(_pdf_table_style())
    story += _pdf_section(f"Membres actifs  ({len(membres)})", section_st)
    story.append(mb_tbl)

    # ── Subventions ───────────────────────────────────────────────────────────
    sv_data = [["Financeur", "Objet", "Accordé", "Versé", "Statut"]]
    for sv in subventions:
        sv_data.append([
            _truncate(sv["financeur"], 22),
            _truncate(sv["objet"], 22),
            _fmt_eur(sv["montant_accorde"]),
            _fmt_eur(sv["montant_verse"]),
            str(sv["statut"] or "").replace("_", " "),
        ])
    if len(sv_data) == 1:
        sv_data.append(["Aucune subvention", "", "", "", ""])
    sv_tbl = Table(sv_data, colWidths=[3.6*cm, 3.6*cm, 3*cm, 3*cm, 3.8*cm])
    sv_tbl.setStyle(_pdf_table_style())
    story += _pdf_section(f"Subventions  ({len(subventions)})", section_st)
    story.append(sv_tbl)

    # ── Événements ────────────────────────────────────────────────────────────
    ev_data = [["Nom", "Date début", "Budget prévu", "Statut"]]
    for ev in evenements:
        ev_data.append([
            _truncate(ev["nom"], 40),
            _fmt_date(ev["date_debut"]),
            _fmt_eur(ev["budget_prevu"]),
            str(ev["statut"] or "").replace("_", " "),
        ])
    if len(ev_data) == 1:
        ev_data.append(["Aucun événement", "", "", ""])
    ev_tbl = Table(ev_data, colWidths=[7*cm, 3*cm, 3.5*cm, 3.5*cm])
    ev_tbl.setStyle(_pdf_table_style())
    story += _pdf_section(f"Événements  ({len(evenements)})", section_st)
    story.append(ev_tbl)

    # ── Virements ─────────────────────────────────────────────────────────────
    vir_data = [["Date", "Description", "Compte source", "Compte destination", "Montant"]]
    for v in virements_bilan:
        vir_data.append([
            _fmt_date(v["date"]),
            _truncate(v["description"], 35),
            _truncate(v["compte_source"], 20),
            _truncate(v["compte_destination"], 20),
            _fmt_eur(v["montant"]),
        ])
    if len(vir_data) == 1:
        vir_data.append(["—", "Aucun virement pour cet exercice", "", "", ""])
    vir_tbl = Table(vir_data, colWidths=[2.5*cm, 5*cm, 3*cm, 3*cm, 3.5*cm])
    vir_tbl.setStyle(_pdf_table_style())
    story += _pdf_section(f"Virements internes {exercice}  ({len(virements_bilan)})", section_st)
    story.append(vir_tbl)

    doc.build(story)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="bilan_{exercice}.pdf"'},
    )


# ---------------------------------------------------------------------------
# GET /exports/transactions — Excel
# ---------------------------------------------------------------------------

@router.get("/transactions")
def export_transactions(
    date_debut: Optional[str] = Query(default=None),
    date_fin: Optional[str] = Query(default=None),
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            q = "SELECT * FROM transactions WHERE TRUE"
            p: list = []
            if date_debut:
                q += " AND date >= %s"
                p.append(date_debut)
            if date_fin:
                q += " AND date <= %s"
                p.append(date_fin)
            q += " ORDER BY date DESC"
            cur.execute(q, p)
            rows = cur.fetchall()

    real_rows     = [t for t in rows if t.get("type_special") != "virement"]
    virement_rows = [t for t in rows if t.get("type_special") == "virement"]

    wb = Workbook()

    # ── Sheet 1 : Transactions (hors virements) ───────────────────────────────
    ws1 = wb.active
    ws1.title = "Transactions"
    hdrs1 = ["Date", "Description", "Source paiement", "Type",
             "Montant (€)", "Catégorie", "Exercice", "Événement"]
    _xl_header(ws1, hdrs1)

    for i, t in enumerate(real_rows, start=2):
        alt = (i % 2 == 0)
        montant = float(t["montant"]) if t["montant"] is not None else 0
        color   = _XL_GREEN if t["type"] == "recette" else _XL_RED
        row_vals = [
            _fmt_date(t["date"]),
            t["description"] or "",
            t["source_paiement"] or "",
            t["type"] or "",
            montant,
            str(t["categorie_id"] or ""),
            str(t["exercice_id"] or ""),
            str(t["evenement_id"] or ""),
        ]
        for col, val in enumerate(row_vals, start=1):
            kwargs = {"alt": alt}
            if col == 5:
                kwargs.update(num_fmt=_EUR_FMT, bold=True, color=color)
            _xl_cell(ws1, i, col, val, **kwargs)

    _xl_auto_width(ws1)
    ws1.freeze_panes = "A2"

    # ── Sheet 2 : Monthly summary (hors virements) ────────────────────────────
    ws2 = wb.create_sheet("Résumé mensuel")
    _xl_header(ws2, ["Mois", "Recettes (€)", "Dépenses (€)", "Solde (€)"])

    monthly: dict = defaultdict(lambda: {"rec": 0.0, "dep": 0.0})
    for t in real_rows:
        if t["date"]:
            d = t["date"] if isinstance(t["date"], date) else date.fromisoformat(str(t["date"]))
            key = (d.year, d.month)
            if t["type"] == "recette":
                monthly[key]["rec"] += float(t["montant"] or 0)
            else:
                monthly[key]["dep"] += float(t["montant"] or 0)

    for i, (ym, v) in enumerate(sorted(monthly.items(), reverse=True), start=2):
        label  = date(ym[0], ym[1], 1).strftime("%B %Y").capitalize()
        solde_m = v["rec"] - v["dep"]
        alt     = (i % 2 == 0)
        _xl_cell(ws2, i, 1, label, alt=alt)
        _xl_cell(ws2, i, 2, v["rec"], alt=alt, num_fmt=_EUR_FMT)
        _xl_cell(ws2, i, 3, v["dep"], alt=alt, num_fmt=_EUR_FMT)
        _xl_cell(ws2, i, 4, solde_m, alt=alt, num_fmt=_EUR_FMT,
                 bold=True, color=_XL_GREEN if solde_m >= 0 else _XL_RED)

    _xl_auto_width(ws2)
    ws2.freeze_panes = "A2"

    # ── Sheet 3 : Category summary (hors virements) ───────────────────────────
    ws3 = wb.create_sheet("Résumé par catégorie")
    _xl_header(ws3, ["Catégorie", "Recettes (€)", "Dépenses (€)", "Solde (€)", "Nb transactions"])

    by_cat: dict = defaultdict(lambda: {"rec": 0.0, "dep": 0.0, "n": 0})
    for t in real_rows:
        cat = str(t["categorie_id"] or "Sans catégorie")
        if t["type"] == "recette":
            by_cat[cat]["rec"] += float(t["montant"] or 0)
        else:
            by_cat[cat]["dep"] += float(t["montant"] or 0)
        by_cat[cat]["n"] += 1

    for i, (cat, v) in enumerate(sorted(by_cat.items()), start=2):
        solde_c = v["rec"] - v["dep"]
        alt     = (i % 2 == 0)
        _xl_cell(ws3, i, 1, cat, alt=alt)
        _xl_cell(ws3, i, 2, v["rec"], alt=alt, num_fmt=_EUR_FMT)
        _xl_cell(ws3, i, 3, v["dep"], alt=alt, num_fmt=_EUR_FMT)
        _xl_cell(ws3, i, 4, solde_c, alt=alt, num_fmt=_EUR_FMT,
                 bold=True, color=_XL_GREEN if solde_c >= 0 else _XL_RED)
        _xl_cell(ws3, i, 5, v["n"], alt=alt)

    _xl_auto_width(ws3)
    ws3.freeze_panes = "A2"

    # ── Sheet 4 : Virements internes ──────────────────────────────────────────
    ws4 = wb.create_sheet("Virements internes")
    _xl_header(ws4, ["Date", "Description", "Montant (€)"])

    for i, t in enumerate(virement_rows, start=2):
        alt = (i % 2 == 0)
        montant = float(t["montant"]) if t["montant"] is not None else 0
        _xl_cell(ws4, i, 1, _fmt_date(t["date"]), alt=alt)
        _xl_cell(ws4, i, 2, t["description"] or "", alt=alt)
        _xl_cell(ws4, i, 3, montant, alt=alt, num_fmt=_EUR_FMT, bold=True, color=_XL_GOLD)

    _xl_auto_width(ws4)
    ws4.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="transactions.xlsx"'},
    )


# ---------------------------------------------------------------------------
# GET /exports/membres — Excel
# ---------------------------------------------------------------------------

@router.get("/membres")
def export_membres(
    _token: dict = Depends(decode_token),
):
    exercice = datetime.now().year

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM membres ORDER BY actif DESC, nom, prenom")
            membres = cur.fetchall()
            cur.execute("SELECT * FROM cotisations ORDER BY exercice DESC")
            all_cotis = cur.fetchall()

    # Group cotisations by membre
    cot_by_mb: dict = defaultdict(list)
    for c in all_cotis:
        cot_by_mb[str(c["membre_id"])].append(c)

    # Current-year cotisation per membre
    cot_current = {
        str(c["membre_id"]): c
        for c in all_cotis
        if c["exercice"] == exercice
    }

    wb = Workbook()

    # ── Sheet 1 : Members + current cotisation ────────────────────────────────
    ws1 = wb.active
    ws1.title = "Membres"
    hdrs1 = [
        "Nom", "Prénom", "Email", "Téléphone",
        "Type adhésion", "Date adhésion", "Actif",
        f"Statut cotisation {exercice}", f"Montant {exercice} (€)",
    ]
    _xl_header(ws1, hdrs1)

    for i, m in enumerate(membres, start=2):
        alt = (i % 2 == 0)
        cot = cot_current.get(str(m["id"]))
        row_vals = [
            m["nom"] or "",
            m["prenom"] or "",
            m["email"] or "",
            m["telephone"] or "",
            m["type_adhesion"] or "",
            _fmt_date(m["date_adhesion"]),
            "Oui" if m["actif"] else "Non",
            cot["statut"].replace("_", " ") if cot else "non enregistrée",
            float(cot["montant"]) if cot else None,
        ]
        for col, val in enumerate(row_vals, start=1):
            kwargs = {"alt": alt}
            if col == 9 and val is not None:
                kwargs["num_fmt"] = _EUR_FMT
            _xl_cell(ws1, i, col, val, **kwargs)

    _xl_auto_width(ws1)
    ws1.freeze_panes = "A2"

    # ── Sheet 2 : Full cotisation history ─────────────────────────────────────
    ws2 = wb.create_sheet("Historique cotisations")
    hdrs2 = ["Nom", "Prénom", "Exercice", "Montant (€)", "Date paiement", "Statut"]
    _xl_header(ws2, hdrs2)

    row_idx = 2
    for m in membres:
        for c in cot_by_mb.get(str(m["id"]), []):
            alt = (row_idx % 2 == 0)
            vals = [
                m["nom"] or "",
                m["prenom"] or "",
                c["exercice"],
                float(c["montant"]) if c["montant"] else 0,
                _fmt_date(c["date_paiement"]),
                c["statut"].replace("_", " "),
            ]
            for col, val in enumerate(vals, start=1):
                kwargs = {"alt": alt}
                if col == 4:
                    kwargs["num_fmt"] = _EUR_FMT
                _xl_cell(ws2, row_idx, col, val, **kwargs)
            row_idx += 1

    _xl_auto_width(ws2)
    ws2.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="membres.xlsx"'},
    )
