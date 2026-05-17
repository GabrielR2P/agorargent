import uuid
from uuid import UUID
from typing import Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.models.transaction import JustificatifOut, TransactionCreate, TransactionUpdate, TransactionOut
from backend.services.storage import delete_file, upload_file
from backend.routers._utils import insert_corbeille
from backend.services.audit import log_action

router = APIRouter(prefix="/transactions", tags=["transactions"])

_ALLOWED_TYPES = {"application/pdf", "image/jpeg", "image/png", "image/webp"}


def _row_or_404(row, transaction_id: UUID):
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Transaction {transaction_id} introuvable.",
        )
    return row


def _fetch_justificatifs(cur, transaction_id: UUID) -> list:
    cur.execute(
        """
        SELECT id, transaction_id, filename, url, content_type, uploaded_at
        FROM justificatifs
        WHERE transaction_id = %s
        ORDER BY uploaded_at
        """,
        (str(transaction_id),),
    )
    return [dict(r) for r in cur.fetchall()]


def _fetch_justificatifs_for_many(cur, tx_ids: list) -> dict:
    """Return {transaction_id_str: [justificatif_dict, ...]} for all given tx IDs."""
    if not tx_ids:
        return {}
    cur.execute(
        """
        SELECT id, transaction_id, filename, url, content_type, uploaded_at
        FROM justificatifs
        WHERE transaction_id IN %s
        ORDER BY uploaded_at
        """,
        (tuple(tx_ids),),
    )
    result: dict = {}
    for j in cur.fetchall():
        tid = str(j["transaction_id"])
        result.setdefault(tid, []).append(dict(j))
    return result


# ---------------------------------------------------------------------------
# CRUD
# ---------------------------------------------------------------------------

@router.get("", response_model=list[TransactionOut])
def list_transactions(
    exercice_id: Optional[UUID] = Query(None),
    type: Optional[str] = Query(None),
    categorie_id: Optional[UUID] = Query(None),
    compte_id: Optional[UUID] = Query(None),
    exclude_virements: bool = Query(False),
    _token: dict = Depends(decode_token),
):
    query = "SELECT * FROM transactions WHERE TRUE"
    params: list = []

    if exercice_id:
        query += " AND exercice_id = %s"
        params.append(str(exercice_id))
    if type:
        query += " AND type = %s"
        params.append(type)
    if categorie_id:
        query += " AND categorie_id = %s"
        params.append(str(categorie_id))
    if compte_id:
        query += " AND compte_id = %s"
        params.append(str(compte_id))
    if exclude_virements:
        query += " AND type_special IS DISTINCT FROM 'virement'"

    query += " ORDER BY date DESC"

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            rows = cur.fetchall()
            tx_ids = [str(r["id"]) for r in rows]
            just_map = _fetch_justificatifs_for_many(cur, tx_ids)
            return [
                {**dict(r), "justificatifs": just_map.get(str(r["id"]), [])}
                for r in rows
            ]


@router.post("", response_model=TransactionOut, status_code=status.HTTP_201_CREATED)
def create_transaction(
    body: TransactionCreate,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            exercice_id = body.exercice_id
            if not exercice_id:
                cur.execute(
                    """
                    SELECT id FROM exercices
                    WHERE date_debut <= %s AND date_fin >= %s AND statut = 'ouvert'
                    LIMIT 1
                    """,
                    (body.date, body.date),
                )
                ex = cur.fetchone()
                if ex:
                    exercice_id = ex["id"]

            cur.execute(
                """
                INSERT INTO transactions (
                    id, date, montant, type, description, source_paiement,
                    compte_id, categorie_id, exercice_id, evenement_id, subvention_id
                ) VALUES (
                    uuid_generate_v4(), %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s
                )
                RETURNING *
                """,
                (
                    body.date, body.montant, body.type, body.description,
                    body.source_paiement,
                    str(body.compte_id)     if body.compte_id     else None,
                    str(body.categorie_id)  if body.categorie_id  else None,
                    str(exercice_id)        if exercice_id        else None,
                    str(body.evenement_id)  if body.evenement_id  else None,
                    str(body.subvention_id) if body.subvention_id else None,
                ),
            )
            row = cur.fetchone()
            log_action(cur, _token.get("sub"), "CREATE", "transactions", row["id"],
                       {"montant": float(body.montant), "type": body.type})
            conn.commit()
    return {**dict(row), "justificatifs": []}


@router.get("/{transaction_id}", response_model=TransactionOut)
def get_transaction(
    transaction_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM transactions WHERE id = %s", (str(transaction_id),))
            row = _row_or_404(cur.fetchone(), transaction_id)
            justs = _fetch_justificatifs(cur, transaction_id)
    return {**dict(row), "justificatifs": justs}


@router.put("/{transaction_id}", response_model=TransactionOut)
def update_transaction(
    transaction_id: UUID,
    body: TransactionUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Aucun champ à mettre à jour.",
        )

    uuid_fields = {"compte_id", "categorie_id", "exercice_id", "evenement_id", "subvention_id"}
    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = [str(v) if k in uuid_fields else v for k, v in fields.items()]
    values.append(str(transaction_id))

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"UPDATE transactions SET {set_clause} WHERE id = %s RETURNING *",
                values,
            )
            row = _row_or_404(cur.fetchone(), transaction_id)
            justs = _fetch_justificatifs(cur, transaction_id)
            log_action(cur, _token.get("sub"), "UPDATE", "transactions", transaction_id,
                       {k: str(v) for k, v in fields.items()})
            conn.commit()
    return {**dict(row), "justificatifs": justs}


@router.delete("/{transaction_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transaction(
    transaction_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM transactions WHERE id = %s", (str(transaction_id),))
            row = _row_or_404(cur.fetchone(), transaction_id)
            insert_corbeille(cur, "transactions", dict(row), _token.get("sub"))
            cur.execute("DELETE FROM transactions WHERE id = %s", (str(transaction_id),))
            log_action(cur, _token.get("sub"), "DELETE", "transactions", transaction_id,
                       {"description": str(row.get("description", ""))})
            conn.commit()


# ---------------------------------------------------------------------------
# Justificatifs
# ---------------------------------------------------------------------------

@router.get("/{transaction_id}/justificatifs", response_model=list[JustificatifOut])
def list_justificatifs(
    transaction_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM transactions WHERE id = %s", (str(transaction_id),))
            _row_or_404(cur.fetchone(), transaction_id)
            return _fetch_justificatifs(cur, transaction_id)


@router.post(
    "/{transaction_id}/justificatifs",
    response_model=JustificatifOut,
    status_code=status.HTTP_201_CREATED,
)
async def add_justificatif(
    transaction_id: UUID,
    file: UploadFile = File(...),
    _token: dict = Depends(decode_token),
):
    if file.content_type not in _ALLOWED_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Format non supporté. Utilisez PDF, JPEG, PNG ou WebP.",
        )
    ext = file.filename.rsplit(".", 1)[-1].lower() if file.filename and "." in file.filename else "bin"
    just_id = str(uuid.uuid4())
    r2_key = f"justificatifs/{transaction_id}/{just_id}.{ext}"
    original_name = file.filename or f"{just_id}.{ext}"

    MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MB
    file_bytes = await file.read()
    if len(file_bytes) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Fichier trop volumineux. Maximum 10 MB.",
        )
    url = upload_file(file_bytes, r2_key, file.content_type)

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM transactions WHERE id = %s", (str(transaction_id),))
            _row_or_404(cur.fetchone(), transaction_id)
            cur.execute(
                """
                INSERT INTO justificatifs (id, transaction_id, filename, r2_key, url, content_type)
                VALUES (%s, %s, %s, %s, %s, %s)
                RETURNING id, transaction_id, filename, url, content_type, uploaded_at
                """,
                (just_id, str(transaction_id), original_name, r2_key, url, file.content_type),
            )
            row = cur.fetchone()
            conn.commit()
    return dict(row)


@router.delete(
    "/{transaction_id}/justificatifs/{justificatif_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_justificatif(
    transaction_id: UUID,
    justificatif_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT r2_key FROM justificatifs WHERE id = %s AND transaction_id = %s",
                (str(justificatif_id), str(transaction_id)),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Justificatif introuvable.",
                )
            try:
                delete_file(row["r2_key"])
            except Exception:
                pass  # don't block DB cleanup if R2 deletion fails
            cur.execute("DELETE FROM justificatifs WHERE id = %s", (str(justificatif_id),))
            conn.commit()
