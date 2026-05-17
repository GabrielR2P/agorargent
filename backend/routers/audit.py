from typing import Optional
from fastapi import APIRouter, Depends, Query
from backend.database import get_connection
from backend.auth import decode_token

router = APIRouter(prefix="/audit-log", tags=["audit"])


@router.get("")
def list_audit_log(
    table_name: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None),
    _token: dict = Depends(decode_token),
):
    query = """
        SELECT al.id, al.action, al.table_name, al.record_id, al.details, al.created_at,
               u.email AS user_email,
               CONCAT(u.prenom, ' ', u.nom) AS user_fullname
        FROM audit_log al
        LEFT JOIN users u ON u.id = al.user_id
        WHERE TRUE
    """
    params: list = []
    if table_name:
        query += " AND al.table_name = %s"
        params.append(table_name)
    if user_id:
        query += " AND al.user_id = %s"
        params.append(user_id)
    query += " ORDER BY al.created_at DESC LIMIT 100"
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            return [dict(r) for r in cur.fetchall()]
