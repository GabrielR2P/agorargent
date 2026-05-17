from uuid import UUID
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.routers._utils import insert_corbeille
from backend.services.audit import log_action
from backend.models.subvention import SubventionCreate, SubventionUpdate, SubventionOut

router = APIRouter(prefix="/subventions", tags=["subventions"])


def _subvention_or_404(cur, subvention_id: UUID) -> dict:
    cur.execute("SELECT * FROM subventions WHERE id = %s", (str(subvention_id),))
    row = cur.fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Subvention {subvention_id} introuvable.",
        )
    return row


def _fetch_linked_evenements(cur, subvention_id: UUID) -> list:
    cur.execute(
        """
        SELECT e.* FROM evenements e
        JOIN subvention_evenements se ON se.evenement_id = e.id
        WHERE se.subvention_id = %s
        ORDER BY e.date_debut DESC
        """,
        (str(subvention_id),),
    )
    return cur.fetchall()


def _fetch_linked_transactions(cur, subvention_id: UUID) -> list:
    cur.execute(
        """
        SELECT t.* FROM transactions t
        JOIN subvention_transactions st ON st.transaction_id = t.id
        WHERE st.subvention_id = %s
        ORDER BY t.date DESC
        """,
        (str(subvention_id),),
    )
    return cur.fetchall()


# ---------------------------------------------------------------------------
# CRUD
# ---------------------------------------------------------------------------

@router.get("", response_model=list[SubventionOut])
def list_subventions(
    statut: Optional[str] = Query(None),
    date_debut: Optional[str] = Query(None),
    date_fin: Optional[str] = Query(None),
    _token: dict = Depends(decode_token),
):
    query = "SELECT * FROM subventions WHERE TRUE"
    params: list = []
    if statut:
        query += " AND statut = %s"
        params.append(statut)
    if date_debut:
        query += " AND date_accord >= %s"
        params.append(date_debut)
    if date_fin:
        query += " AND date_accord <= %s"
        params.append(date_fin)
    query += " ORDER BY date_accord DESC NULLS LAST"

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            rows = cur.fetchall()
            return [{**r, "transactions": [], "evenements": []} for r in rows]


@router.post("", response_model=SubventionOut, status_code=status.HTTP_201_CREATED)
def create_subvention(
    body: SubventionCreate,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO subventions
                    (id, financeur, objet, montant_accorde, montant_verse, date_accord, statut, conditions)
                VALUES (uuid_generate_v4(), %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (body.financeur, body.objet, body.montant_accorde, body.montant_verse,
                 body.date_accord, body.statut, body.conditions),
            )
            row = cur.fetchone()
            log_action(cur, _token.get("sub"), "CREATE", "subventions", row["id"],
                       {"financeur": body.financeur, "montant_accorde": float(body.montant_accorde)})
            conn.commit()
    return {**row, "transactions": [], "evenements": []}


@router.get("/{subvention_id}", response_model=SubventionOut)
def get_subvention(
    subvention_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            row = _subvention_or_404(cur, subvention_id)
            transactions = _fetch_linked_transactions(cur, subvention_id)
            evenements = _fetch_linked_evenements(cur, subvention_id)
    return {**row, "transactions": transactions, "evenements": evenements}


@router.put("/{subvention_id}", response_model=SubventionOut)
def update_subvention(
    subvention_id: UUID,
    body: SubventionUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Aucun champ à mettre à jour.",
        )

    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [str(subvention_id)]

    with get_connection() as conn:
        with conn.cursor() as cur:
            _subvention_or_404(cur, subvention_id)
            cur.execute(
                f"UPDATE subventions SET {set_clause} WHERE id = %s RETURNING *",
                values,
            )
            row = cur.fetchone()
            transactions = _fetch_linked_transactions(cur, subvention_id)
            evenements = _fetch_linked_evenements(cur, subvention_id)
            log_action(cur, _token.get("sub"), "UPDATE", "subventions", subvention_id,
                       {k: str(v) for k, v in fields.items()})
            conn.commit()
    return {**row, "transactions": transactions, "evenements": evenements}


@router.delete("/{subvention_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_subvention(
    subvention_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            row = _subvention_or_404(cur, subvention_id)
            insert_corbeille(cur, "subventions", dict(row), _token.get("sub"))
            cur.execute("DELETE FROM subventions WHERE id = %s", (str(subvention_id),))
            log_action(cur, _token.get("sub"), "DELETE", "subventions", subvention_id,
                       {"financeur": row.get("financeur")})
            conn.commit()


# ---------------------------------------------------------------------------
# Liaison: subvention <-> événement
# ---------------------------------------------------------------------------

@router.post(
    "/{subvention_id}/evenements/{evenement_id}",
    status_code=status.HTTP_201_CREATED,
)
def lier_evenement(
    subvention_id: UUID,
    evenement_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            _subvention_or_404(cur, subvention_id)
            cur.execute("SELECT id FROM evenements WHERE id = %s", (str(evenement_id),))
            if not cur.fetchone():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Événement introuvable.",
                )
            cur.execute(
                """
                INSERT INTO subvention_evenements (subvention_id, evenement_id)
                VALUES (%s, %s) ON CONFLICT DO NOTHING
                """,
                (str(subvention_id), str(evenement_id)),
            )
            conn.commit()
    return {"status": "lié"}


@router.delete(
    "/{subvention_id}/evenements/{evenement_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delier_evenement(
    subvention_id: UUID,
    evenement_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                DELETE FROM subvention_evenements
                WHERE subvention_id = %s AND evenement_id = %s
                """,
                (str(subvention_id), str(evenement_id)),
            )
            conn.commit()


# ---------------------------------------------------------------------------
# Liaison: subvention <-> transaction
# ---------------------------------------------------------------------------

@router.post(
    "/{subvention_id}/transactions/{transaction_id}",
    status_code=status.HTTP_201_CREATED,
)
def lier_transaction(
    subvention_id: UUID,
    transaction_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            _subvention_or_404(cur, subvention_id)
            cur.execute(
                "SELECT id FROM transactions WHERE id = %s", (str(transaction_id),)
            )
            if not cur.fetchone():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Transaction introuvable.",
                )
            cur.execute(
                """
                INSERT INTO subvention_transactions (subvention_id, transaction_id)
                VALUES (%s, %s) ON CONFLICT DO NOTHING
                """,
                (str(subvention_id), str(transaction_id)),
            )
            conn.commit()
    return {"status": "lié"}


@router.delete(
    "/{subvention_id}/transactions/{transaction_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delier_transaction(
    subvention_id: UUID,
    transaction_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                DELETE FROM subvention_transactions
                WHERE subvention_id = %s AND transaction_id = %s
                """,
                (str(subvention_id), str(transaction_id)),
            )
            conn.commit()
