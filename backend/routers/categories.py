from uuid import UUID
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.models.categorie import CategorieCreate, CategorieUpdate, CategorieOut

router = APIRouter(prefix="/categories", tags=["categories"])


def _categorie_or_404(cur, categorie_id: UUID) -> dict:
    cur.execute("SELECT * FROM categories WHERE id = %s", (str(categorie_id),))
    row = cur.fetchone()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Catégorie {categorie_id} introuvable.",
        )
    return row


@router.get("", response_model=list[CategorieOut])
def list_categories(
    type: Optional[str] = Query(None),
    _token: dict = Depends(decode_token),
):
    query = "SELECT * FROM categories WHERE actif = TRUE"
    params: list = []
    if type:
        query += " AND type = %s"
        params.append(type)
    query += " ORDER BY type, nom"

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            return cur.fetchall()


@router.post("", response_model=CategorieOut, status_code=status.HTTP_201_CREATED)
def create_categorie(
    body: CategorieCreate,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO categories (id, nom, type, couleur, actif)
                VALUES (uuid_generate_v4(), %s, %s, %s, TRUE)
                RETURNING *
                """,
                (body.nom, body.type, body.couleur),
            )
            row = cur.fetchone()
            conn.commit()
    return row


@router.put("/{categorie_id}", response_model=CategorieOut)
def update_categorie(
    categorie_id: UUID,
    body: CategorieUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Aucun champ à mettre à jour.",
        )
    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [str(categorie_id)]

    with get_connection() as conn:
        with conn.cursor() as cur:
            _categorie_or_404(cur, categorie_id)
            cur.execute(
                f"UPDATE categories SET {set_clause} WHERE id = %s RETURNING *",
                values,
            )
            row = cur.fetchone()
            conn.commit()
    return row


@router.delete("/{categorie_id}", status_code=status.HTTP_204_NO_CONTENT)
def deactivate_categorie(
    categorie_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            _categorie_or_404(cur, categorie_id)
            cur.execute(
                "UPDATE categories SET actif = FALSE WHERE id = %s",
                (str(categorie_id),),
            )
            conn.commit()
