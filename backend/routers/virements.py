from uuid import UUID
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.models.virement import VirementCreate, VirementOut
from backend.routers._utils import insert_corbeille

router = APIRouter(prefix="/virements", tags=["virements"])


@router.get("", response_model=list[VirementOut])
def list_virements(
    compte_id: Optional[UUID] = Query(None),
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            if compte_id:
                cur.execute(
                    """
                    SELECT * FROM virements
                    WHERE compte_source_id = %s OR compte_destination_id = %s
                    ORDER BY date DESC
                    """,
                    (str(compte_id), str(compte_id)),
                )
            else:
                cur.execute("SELECT * FROM virements ORDER BY date DESC")
            return [dict(r) for r in cur.fetchall()]


@router.post("", response_model=VirementOut, status_code=status.HTTP_201_CREATED)
def create_virement(
    body: VirementCreate,
    _token: dict = Depends(decode_token),
):
    if body.compte_source_id == body.compte_destination_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Le compte source et le compte destination doivent être différents.",
        )

    desc = f"Virement : {body.description}"

    with get_connection() as conn:
        with conn.cursor() as cur:
            # Validate both accounts exist
            for label, cid in [("source", body.compte_source_id), ("destination", body.compte_destination_id)]:
                cur.execute(
                    "SELECT id FROM comptes_bancaires WHERE id = %s",
                    (str(cid),),
                )
                if not cur.fetchone():
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail=f"Compte {label} introuvable.",
                    )

            # Debit on source account (dépense)
            cur.execute(
                """
                INSERT INTO transactions (
                    id, date, montant, type, description, source_paiement,
                    compte_id, type_special
                ) VALUES (uuid_generate_v4(), %s, %s, 'depense', %s, 'Virement', %s, 'virement')
                RETURNING id
                """,
                (body.date, body.montant, desc, str(body.compte_source_id)),
            )
            tx_source_id = cur.fetchone()["id"]

            # Credit on destination account (recette)
            cur.execute(
                """
                INSERT INTO transactions (
                    id, date, montant, type, description, source_paiement,
                    compte_id, type_special
                ) VALUES (uuid_generate_v4(), %s, %s, 'recette', %s, 'Virement', %s, 'virement')
                RETURNING id
                """,
                (body.date, body.montant, desc, str(body.compte_destination_id)),
            )
            tx_destination_id = cur.fetchone()["id"]

            # Create the virement record
            cur.execute(
                """
                INSERT INTO virements (
                    id, compte_source_id, compte_destination_id,
                    montant, date, description, transaction_source_id, transaction_destination_id
                ) VALUES (uuid_generate_v4(), %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    str(body.compte_source_id), str(body.compte_destination_id),
                    body.montant, body.date, body.description,
                    str(tx_source_id), str(tx_destination_id),
                ),
            )
            row = cur.fetchone()
            conn.commit()
    return dict(row)


@router.delete("/{virement_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_virement(
    virement_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM virements WHERE id = %s", (str(virement_id),))
            virement = cur.fetchone()
            if not virement:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Virement introuvable.",
                )

            # Archive both transaction legs to corbeille then delete them
            for tx_id in [virement["tx_source_id"], virement["tx_destination_id"]]:
                if tx_id:
                    cur.execute("SELECT * FROM transactions WHERE id = %s", (str(tx_id),))
                    tx_row = cur.fetchone()
                    if tx_row:
                        insert_corbeille(cur, "transactions", dict(tx_row), _token.get("sub"))
                        cur.execute("DELETE FROM transactions WHERE id = %s", (str(tx_id),))

            cur.execute("DELETE FROM virements WHERE id = %s", (str(virement_id),))
            conn.commit()
