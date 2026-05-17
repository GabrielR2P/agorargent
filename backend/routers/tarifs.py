from uuid import UUID
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.models.tarif import TarifCreate, TarifUpdate, TarifVente, TarifOut

router = APIRouter(prefix="/tarifs", tags=["tarifs"])


def _tarif_or_404(cur, tarif_id: UUID) -> dict:
    cur.execute("SELECT * FROM tarifs WHERE id = %s", (str(tarif_id),))
    row = cur.fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Tarif {tarif_id} introuvable.",
        )
    return row


@router.get("", response_model=list[TarifOut])
def list_tarifs(
    evenement_id: Optional[UUID] = Query(None),
    categorie_id: Optional[UUID] = Query(None),
    actif: bool = Query(True),
    _token: dict = Depends(decode_token),
):
    query = "SELECT * FROM tarifs WHERE actif = %s"
    params: list = [actif]
    if evenement_id:
        query += " AND evenement_id = %s"
        params.append(str(evenement_id))
    if categorie_id:
        query += " AND categorie_id = %s"
        params.append(str(categorie_id))
    query += " ORDER BY created_at DESC"

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            return [dict(r) for r in cur.fetchall()]


@router.post("", response_model=TarifOut, status_code=status.HTTP_201_CREATED)
def create_tarif(
    body: TarifCreate,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO tarifs (id, nom, description, prix, places_max,
                                    categorie_id, evenement_id)
                VALUES (uuid_generate_v4(), %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    body.nom, body.description, body.prix, body.places_max,
                    str(body.categorie_id) if body.categorie_id else None,
                    str(body.evenement_id) if body.evenement_id else None,
                ),
            )
            row = cur.fetchone()
            conn.commit()
    return dict(row)


@router.put("/{tarif_id}", response_model=TarifOut)
def update_tarif(
    tarif_id: UUID,
    body: TarifUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Aucun champ à mettre à jour.",
        )
    uuid_fields = {"categorie_id", "evenement_id"}
    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = [str(v) if k in uuid_fields else v for k, v in fields.items()]
    values.append(str(tarif_id))

    with get_connection() as conn:
        with conn.cursor() as cur:
            _tarif_or_404(cur, tarif_id)
            cur.execute(
                f"UPDATE tarifs SET {set_clause} WHERE id = %s RETURNING *",
                values,
            )
            row = cur.fetchone()
            conn.commit()
    return dict(row)


@router.delete("/{tarif_id}", status_code=status.HTTP_204_NO_CONTENT)
def deactivate_tarif(
    tarif_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            _tarif_or_404(cur, tarif_id)
            cur.execute(
                "UPDATE tarifs SET actif = FALSE WHERE id = %s",
                (str(tarif_id),),
            )
            conn.commit()


@router.post("/{tarif_id}/vente", response_model=TarifOut)
def vendre_tarif(
    tarif_id: UUID,
    body: TarifVente,
    _token: dict = Depends(decode_token),
):
    if body.quantite < 1:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="La quantité doit être au moins 1.",
        )

    with get_connection() as conn:
        with conn.cursor() as cur:
            tarif = dict(_tarif_or_404(cur, tarif_id))

            if not tarif["actif"]:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Ce tarif est désactivé.",
                )

            if tarif["places_max"] is not None:
                restantes = tarif["places_max"] - tarif["places_vendues"]
                if body.quantite > restantes:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Places insuffisantes. Disponibles : {restantes}.",
                    )

            montant = float(tarif["prix"]) * body.quantite
            description = f"Vente : {tarif['nom']} × {body.quantite}"

            cur.execute(
                """
                INSERT INTO transactions (
                    id, date, montant, type, description, source_paiement,
                    evenement_id
                ) VALUES (
                    uuid_generate_v4(), NOW()::date, %s, 'recette', %s, 'Vente tarif', %s
                )
                RETURNING id
                """,
                (
                    montant,
                    description,
                    str(tarif["evenement_id"]) if tarif.get("evenement_id") else None,
                ),
            )

            cur.execute(
                """
                UPDATE tarifs SET places_vendues = places_vendues + %s
                WHERE id = %s RETURNING *
                """,
                (body.quantite, str(tarif_id)),
            )
            updated = cur.fetchone()
            conn.commit()
    return dict(updated)
