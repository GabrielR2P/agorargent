from datetime import date as date_type
from fastapi import APIRouter, Depends, Query
from backend.database import get_connection
from backend.auth import decode_token

router = APIRouter(prefix="/projections", tags=["projections"])


@router.get("")
def get_projection(
    date_cible: str = Query(..., description="Date cible YYYY-MM-DD"),
    _token: dict = Depends(decode_token),
):
    today = date_type.today()
    target = date_type.fromisoformat(date_cible)

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT COALESCE(SUM(cb.solde_initial), 0)
                     + COALESCE(SUM(CASE WHEN t.type = 'recette'
                                          AND (t.type_special IS NULL OR t.type_special != 'virement')
                                         THEN t.montant ELSE 0 END), 0)
                     - COALESCE(SUM(CASE WHEN t.type = 'depense'
                                          AND (t.type_special IS NULL OR t.type_special != 'virement')
                                         THEN t.montant ELSE 0 END), 0)
                       AS solde_actuel
                FROM comptes_bancaires cb
                LEFT JOIN transactions t ON t.compte_id = cb.id
                WHERE cb.actif = TRUE
                """
            )
            solde_actuel = float(cur.fetchone()["solde_actuel"])

            cur.execute(
                """
                SELECT COALESCE(SUM(montant), 0) AS total FROM transactions
                WHERE type = 'recette' AND type_special IS DISTINCT FROM 'virement'
                  AND date > %s AND date <= %s
                """,
                (today, target),
            )
            recettes_prevues = float(cur.fetchone()["total"])

            cur.execute(
                """
                SELECT COALESCE(SUM(montant), 0) AS total FROM transactions
                WHERE type = 'depense' AND type_special IS DISTINCT FROM 'virement'
                  AND date > %s AND date <= %s
                """,
                (today, target),
            )
            depenses_prevues = float(cur.fetchone()["total"])

            cur.execute(
                """
                SELECT COALESCE(SUM(budget_prevu), 0) AS budget_evenements
                FROM evenements
                WHERE statut IN ('prevu', 'en_cours')
                  AND date_debut > CURRENT_DATE
                  AND date_debut <= %s
                """,
                (target,),
            )
            depenses_prevues += float(cur.fetchone()["budget_evenements"])

            cur.execute(
                """
                SELECT COALESCE(SUM(recettes_prevues), 0) AS recettes_ev
                FROM evenements
                WHERE statut IN ('prevu', 'en_cours')
                  AND date_debut > CURRENT_DATE AND date_debut <= %s
                """,
                (target,),
            )
            recettes_prevues += float(cur.fetchone()["recettes_ev"] or 0)

            cur.execute(
                """
                SELECT id, nom, date_debut, date_fin,
                       budget_prevu, recettes_prevues, statut
                FROM evenements
                WHERE statut IN ('prevu', 'en_cours') AND date_debut <= %s
                ORDER BY date_debut
                """,
                (target,),
            )
            evenements_prevus = []
            for r in cur.fetchall():
                d = dict(r)
                rp = float(d.get("recettes_prevues") or 0)
                bp = float(d.get("budget_prevu") or 0)
                d["bilan_prevu"] = rp - bp
                evenements_prevus.append(d)

            cur.execute(
                """
                SELECT id, financeur, objet, montant_accorde, montant_verse, statut
                FROM subventions WHERE statut IN ('en_attente', 'accordee')
                ORDER BY date_accord DESC NULLS LAST
                """
            )
            subventions_en_attente = [dict(r) for r in cur.fetchall()]

    solde_projete = solde_actuel + recettes_prevues - depenses_prevues

    return {
        "solde_actuel": solde_actuel,
        "recettes_prevues": recettes_prevues,
        "depenses_prevues": depenses_prevues,
        "solde_projete": solde_projete,
        "evenements_prevus": evenements_prevus,
        "subventions_en_attente": subventions_en_attente,
    }
