from uuid import UUID
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.routers._utils import insert_corbeille
from backend.models.evenement import EvenementCreate, EvenementUpdate, EvenementOut

router = APIRouter(prefix="/evenements", tags=["evenements"])

_LIST_QUERY = """
    SELECT e.*,
        COALESCE(SUM(CASE WHEN t.type = 'recette' THEN t.montant ELSE 0 END), 0) AS rr,
        COALESCE(SUM(CASE WHEN t.type = 'depense' THEN t.montant ELSE 0 END), 0) AS dr
    FROM evenements e
    LEFT JOIN transactions t ON t.evenement_id = e.id
    WHERE TRUE
"""


def _build_row(d: dict) -> dict:
    rp = float(d.get("recettes_prevues") or 0)
    bp = float(d.get("budget_prevu") or 0)
    rr = float(d.pop("rr", 0) or 0)
    dr = float(d.pop("dr", 0) or 0)
    d["recettes_reelles"] = rr
    d["depenses_reelles"] = dr
    d["bilan_prevu"] = rp - bp
    d["bilan_reel"] = rr - dr
    return d


def _bilan_for(cur, ev_id: str) -> dict:
    cur.execute(
        """
        SELECT COALESCE(SUM(CASE WHEN type='recette' THEN montant ELSE 0 END),0) AS rr,
               COALESCE(SUM(CASE WHEN type='depense' THEN montant ELSE 0 END),0) AS dr
        FROM transactions WHERE evenement_id = %s
        """,
        (ev_id,),
    )
    b = cur.fetchone()
    return {"rr": float(b["rr"] or 0), "dr": float(b["dr"] or 0)}


def _fetch_transactions(cur, evenement_id: UUID) -> list:
    cur.execute(
        "SELECT * FROM transactions WHERE evenement_id = %s ORDER BY date DESC",
        (str(evenement_id),),
    )
    return cur.fetchall()


def _evenement_or_404(cur, evenement_id: UUID) -> dict:
    cur.execute("SELECT * FROM evenements WHERE id = %s", (str(evenement_id),))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail=f"Événement {evenement_id} introuvable.")
    return dict(row)


@router.get("", response_model=list[EvenementOut])
def list_evenements(
    statut: Optional[str] = Query(None),
    date_debut: Optional[str] = Query(None),
    date_fin: Optional[str] = Query(None),
    _token: dict = Depends(decode_token),
):
    query = _LIST_QUERY
    params: list = []
    if statut:
        query += " AND e.statut = %s"
        params.append(statut)
    if date_debut:
        query += " AND e.date_debut >= %s"
        params.append(date_debut)
    if date_fin:
        query += " AND e.date_debut <= %s"
        params.append(date_fin)
    query += " GROUP BY e.id ORDER BY e.date_debut DESC"

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            return [dict(_build_row(dict(r)), transactions=[]) for r in cur.fetchall()]


@router.post("", response_model=EvenementOut, status_code=status.HTTP_201_CREATED)
def create_evenement(
    body: EvenementCreate,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO evenements
                    (id, nom, date_debut, date_fin, budget_prevu, recettes_prevues, description, statut)
                VALUES (uuid_generate_v4(), %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (body.nom, body.date_debut, body.date_fin,
                 body.budget_prevu, body.recettes_prevues, body.description, body.statut),
            )
            d = dict(cur.fetchone())
            conn.commit()
    d.update({"rr": 0.0, "dr": 0.0})
    return dict(_build_row(d), transactions=[])


@router.get("/{evenement_id}", response_model=EvenementOut)
def get_evenement(
    evenement_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            d = _evenement_or_404(cur, evenement_id)
            b = _bilan_for(cur, str(evenement_id))
            d.update(b)
            transactions = _fetch_transactions(cur, evenement_id)
    return dict(_build_row(d), transactions=transactions)


@router.put("/{evenement_id}", response_model=EvenementOut)
def update_evenement(
    evenement_id: UUID,
    body: EvenementUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail="Aucun champ à mettre à jour.")

    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [str(evenement_id)]

    with get_connection() as conn:
        with conn.cursor() as cur:
            _evenement_or_404(cur, evenement_id)
            cur.execute(
                f"UPDATE evenements SET {set_clause} WHERE id = %s RETURNING *",
                values,
            )
            d = dict(cur.fetchone())
            b = _bilan_for(cur, str(evenement_id))
            d.update(b)
            transactions = _fetch_transactions(cur, evenement_id)
            conn.commit()
    return dict(_build_row(d), transactions=transactions)


@router.delete("/{evenement_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_evenement(
    evenement_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            row = _evenement_or_404(cur, evenement_id)
            insert_corbeille(cur, "evenements", row, _token.get("sub"))
            cur.execute("DELETE FROM evenements WHERE id = %s", (str(evenement_id),))
            conn.commit()
