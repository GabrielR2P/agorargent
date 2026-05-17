import json
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.models.corbeille import CorbeilleOut

router = APIRouter(prefix="/corbeille", tags=["corbeille"])

_SAFE_TABLES = frozenset({"transactions", "membres", "evenements", "subventions"})


@router.get("", response_model=list[CorbeilleOut])
def list_corbeille(_token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM corbeille WHERE expire_le > NOW() ORDER BY supprime_le DESC"
            )
            return cur.fetchall()


@router.post("/{item_id}/restaurer")
def restaurer(item_id: UUID, _token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM corbeille WHERE id = %s", (str(item_id),))
            item = cur.fetchone()
            if not item:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Élément introuvable dans la corbeille.",
                )

            table = item["table_source"]
            enr_id = str(item["enregistrement_id"])
            donnees = item["donnees"]  # psycopg2 deserialises JSONB → dict

            if table not in _SAFE_TABLES:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Table source invalide.",
                )

            if table == "membres":
                # Soft-delete: the row still exists, just re-activate it.
                cur.execute(
                    "UPDATE membres SET actif = TRUE WHERE id = %s", (enr_id,)
                )
            else:
                # Hard-delete: re-insert the archived row via json_populate_record.
                cur.execute(
                    f"""
                    INSERT INTO {table}
                    SELECT * FROM json_populate_record(NULL::{table}, %s::json)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (json.dumps(donnees),),
                )

            cur.execute("DELETE FROM corbeille WHERE id = %s", (str(item_id),))
            conn.commit()

    return {"status": "restauré", "table": table, "id": enr_id}


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def supprimer_definitif(item_id: UUID, _token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM corbeille WHERE id = %s", (str(item_id),))
            if not cur.fetchone():
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Élément introuvable dans la corbeille.",
                )
            cur.execute("DELETE FROM corbeille WHERE id = %s", (str(item_id),))
            conn.commit()
