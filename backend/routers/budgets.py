from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from backend.database import get_connection
from backend.auth import decode_token

router = APIRouter(prefix="/budgets", tags=["budgets"])


class BudgetPosteCreate(BaseModel):
    categorie_id: UUID
    exercice: int
    montant_prevu: float


@router.get("")
def list_budgets(
    exercice: int = Query(...),
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT bp.id, bp.categorie_id, bp.exercice, bp.montant_prevu, bp.created_at,
                       c.nom AS categorie_nom, c.type AS categorie_type,
                       COALESCE(SUM(t.montant), 0) AS montant_reel
                FROM budgets_postes bp
                JOIN categories c ON c.id = bp.categorie_id
                LEFT JOIN transactions t
                    ON t.categorie_id = bp.categorie_id
                    AND EXTRACT(YEAR FROM t.date) = bp.exercice
                WHERE bp.exercice = %s
                GROUP BY bp.id, bp.categorie_id, bp.exercice, bp.montant_prevu,
                         bp.created_at, c.nom, c.type
                ORDER BY c.type, c.nom
                """,
                (exercice,),
            )
            result = []
            for r in cur.fetchall():
                d = dict(r)
                prevu = float(d["montant_prevu"] or 0)
                reel  = float(d["montant_reel"]  or 0)
                d["montant_prevu"] = prevu
                d["montant_reel"]  = reel
                d["ecart"] = prevu - reel
                d["pct"]   = round(reel / prevu * 100) if prevu else 0
                result.append(d)
    return result


@router.post("", status_code=status.HTTP_201_CREATED)
def upsert_budget(body: BudgetPosteCreate, _token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO budgets_postes (id, categorie_id, exercice, montant_prevu)
                VALUES (uuid_generate_v4(), %s, %s, %s)
                ON CONFLICT (categorie_id, exercice) DO UPDATE SET montant_prevu = EXCLUDED.montant_prevu
                RETURNING *
                """,
                (str(body.categorie_id), body.exercice, body.montant_prevu),
            )
            row = dict(cur.fetchone())
            conn.commit()
    return row


@router.delete("/{budget_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_budget(budget_id: UUID, _token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM budgets_postes WHERE id = %s", (str(budget_id),))
            if cur.rowcount == 0:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                                    detail="Poste budgétaire introuvable.")
            conn.commit()
