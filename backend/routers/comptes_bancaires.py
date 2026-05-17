from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.models.compte_bancaire import (
    CompteBancaireCreate, CompteBancaireUpdate, CompteBancaireOut,
)

router = APIRouter(prefix="/comptes-bancaires", tags=["comptes-bancaires"])


def _compte_or_404(cur, compte_id: UUID) -> dict:
    cur.execute("SELECT * FROM comptes_bancaires WHERE id = %s", (str(compte_id),))
    row = cur.fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Compte {compte_id} introuvable.",
        )
    return row


@router.get("", response_model=list[CompteBancaireOut])
def list_comptes(
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    cb.id, cb.nom, cb.type, cb.solde_initial, cb.actif,
                    cb.solde_initial
                        + COALESCE(SUM(CASE WHEN t.type = 'recette' THEN t.montant ELSE 0 END), 0)
                        - COALESCE(SUM(CASE WHEN t.type = 'depense' THEN t.montant ELSE 0 END), 0)
                    AS solde_reel,
                    COUNT(t.id) AS nb_transactions
                FROM comptes_bancaires cb
                LEFT JOIN transactions t ON t.compte_id = cb.id
                GROUP BY cb.id
                ORDER BY cb.nom
                """
            )
            return [dict(r) for r in cur.fetchall()]


@router.post("", response_model=CompteBancaireOut, status_code=status.HTTP_201_CREATED)
def create_compte(
    body: CompteBancaireCreate,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO comptes_bancaires (id, nom, type, solde_initial, actif)
                VALUES (uuid_generate_v4(), %s, %s, %s, TRUE)
                RETURNING *
                """,
                (body.nom, body.type, body.solde_initial),
            )
            row = cur.fetchone()
            conn.commit()
    return row


@router.put("/{compte_id}", response_model=CompteBancaireOut)
def update_compte(
    compte_id: UUID,
    body: CompteBancaireUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Aucun champ à mettre à jour.",
        )
    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [str(compte_id)]

    with get_connection() as conn:
        with conn.cursor() as cur:
            _compte_or_404(cur, compte_id)
            cur.execute(
                f"UPDATE comptes_bancaires SET {set_clause} WHERE id = %s RETURNING *",
                values,
            )
            row = cur.fetchone()
            conn.commit()
    return row


@router.delete("/{compte_id}", status_code=status.HTTP_204_NO_CONTENT)
def deactivate_compte(
    compte_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            _compte_or_404(cur, compte_id)
            cur.execute(
                "UPDATE comptes_bancaires SET actif = FALSE WHERE id = %s",
                (str(compte_id),),
            )
            conn.commit()


@router.delete("/{compte_id}/supprimer", status_code=status.HTTP_204_NO_CONTENT)
def hard_delete_compte(
    compte_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            _compte_or_404(cur, compte_id)
            cur.execute(
                "SELECT COUNT(*) AS nb FROM transactions WHERE compte_id = %s",
                (str(compte_id),),
            )
            nb = cur.fetchone()["nb"]
            if nb > 0:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Ce compte a des transactions liées, désactivez-le plutôt.",
                )
            cur.execute(
                "DELETE FROM comptes_bancaires WHERE id = %s",
                (str(compte_id),),
            )
            conn.commit()
