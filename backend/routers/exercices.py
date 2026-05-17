from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from backend.database import get_connection
from backend.auth import decode_token

router = APIRouter(prefix="/exercices", tags=["exercices"])


class ExerciceCreate(BaseModel):
    annee: int
    date_debut: str
    date_fin: str


@router.get("")
def list_exercices(_token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM exercices ORDER BY annee DESC")
            return [dict(r) for r in cur.fetchall()]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_exercice(body: ExerciceCreate, _token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO exercices (id, annee, date_debut, date_fin, statut)
                VALUES (uuid_generate_v4(), %s, %s, %s, 'ouvert')
                RETURNING *
                """,
                (body.annee, body.date_debut, body.date_fin),
            )
            row = dict(cur.fetchone())
            conn.commit()
    return row


@router.post("/{exercice_id}/cloturer")
def cloturer_exercice(exercice_id: UUID, _token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM exercices WHERE id = %s", (str(exercice_id),))
            ex = cur.fetchone()
            if not ex:
                raise HTTPException(status_code=404, detail="Exercice introuvable.")
            if dict(ex).get("statut") == "clos":
                raise HTTPException(status_code=400, detail="Cet exercice est déjà clos.")
            cur.execute(
                """
                SELECT
                    COALESCE(SUM(CASE WHEN type = 'recette' THEN montant ELSE 0 END), 0)
                  - COALESCE(SUM(CASE WHEN type = 'depense' THEN montant ELSE 0 END), 0) AS solde
                FROM transactions
                WHERE exercice_id = %s
                """,
                (str(exercice_id),),
            )
            solde = float(cur.fetchone()["solde"] or 0)
            cur.execute(
                """
                UPDATE exercices
                SET statut = 'clos', solde_cloture = %s, cloture_par = %s, cloture_le = NOW()
                WHERE id = %s RETURNING *
                """,
                (solde, _token.get("sub"), str(exercice_id)),
            )
            row = dict(cur.fetchone())
            conn.commit()
    return row


@router.get("/{exercice_id}/bilan")
def bilan_exercice(exercice_id: UUID, _token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM exercices WHERE id = %s", (str(exercice_id),))
            ex = cur.fetchone()
            if not ex:
                raise HTTPException(status_code=404, detail="Exercice introuvable.")
            ex = dict(ex)
            cur.execute(
                """
                SELECT
                    COALESCE(SUM(CASE WHEN type = 'recette' THEN montant ELSE 0 END), 0) AS total_recettes,
                    COALESCE(SUM(CASE WHEN type = 'depense' THEN montant ELSE 0 END), 0) AS total_depenses,
                    COUNT(*) AS nb_transactions
                FROM transactions
                WHERE exercice_id = %s
                """,
                (str(exercice_id),),
            )
            stats = dict(cur.fetchone())
            cur.execute(
                """
                SELECT COUNT(DISTINCT membre_id) AS nb_cotisants
                FROM cotisations
                WHERE exercice = %s AND statut = 'payee'
                """,
                (ex["annee"],),
            )
            nb_cotisants = int(cur.fetchone()["nb_cotisants"] or 0)
    total_r = float(stats["total_recettes"])
    total_d = float(stats["total_depenses"])
    return {
        "exercice": ex,
        "total_recettes": total_r,
        "total_depenses": total_d,
        "solde": total_r - total_d,
        "nb_transactions": int(stats["nb_transactions"]),
        "nb_cotisants": nb_cotisants,
    }
