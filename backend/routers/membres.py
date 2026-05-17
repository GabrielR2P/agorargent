from uuid import UUID
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.routers._utils import insert_corbeille
from backend.services.audit import log_action
from backend.models.membre import (
    MembreCreate, MembreUpdate, MembreOut,
    CotisationCreate, CotisationUpdate, CotisationOut,
)

router = APIRouter(prefix="/membres", tags=["membres"])


def _fetch_cotisations(cur, membre_id: UUID) -> list:
    cur.execute(
        "SELECT * FROM cotisations WHERE membre_id = %s ORDER BY exercice DESC",
        (str(membre_id),),
    )
    return cur.fetchall()


def _membre_or_404(cur, membre_id: UUID) -> dict:
    cur.execute("SELECT * FROM membres WHERE id = %s", (str(membre_id),))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail=f"Membre {membre_id} introuvable.")
    return row


# ---------------------------------------------------------------------------
# Membres
# ---------------------------------------------------------------------------

@router.get("", response_model=list[MembreOut])
def list_membres(
    type_adhesion: Optional[str] = Query(None),
    _token: dict = Depends(decode_token),
):
    query = "SELECT * FROM membres WHERE actif = TRUE"
    params: list = []
    if type_adhesion:
        query += " AND type_adhesion = %s"
        params.append(type_adhesion)
    query += " ORDER BY nom, prenom"

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            membres = cur.fetchall()
            result = []
            for m in membres:
                cotisations = _fetch_cotisations(cur, m["id"])
                result.append({**m, "cotisations": cotisations})
    return result


@router.post("", response_model=MembreOut, status_code=status.HTTP_201_CREATED)
def create_membre(
    body: MembreCreate,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO membres (id, nom, prenom, email, telephone, type_adhesion, date_adhesion, actif)
                VALUES (uuid_generate_v4(), %s, %s, %s, %s, %s, %s, TRUE)
                RETURNING *
                """,
                (body.nom, body.prenom, body.email, body.telephone,
                 body.type_adhesion, body.date_adhesion),
            )
            membre = cur.fetchone()
            log_action(cur, _token.get("sub"), "CREATE", "membres", membre["id"],
                       {"nom": body.nom, "prenom": body.prenom})
            conn.commit()
    return {**membre, "cotisations": []}


@router.get("/stats-cotisations")
def stats_cotisations(exercice: int = Query(default=2026), _token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) AS total FROM membres WHERE actif = TRUE")
            total = cur.fetchone()["total"]
            cur.execute("""
                SELECT COUNT(DISTINCT membre_id) AS ont_paye,
                       COALESCE(SUM(montant), 0) AS montant_encaisse
                FROM cotisations
                WHERE exercice = %s AND statut = 'payee'
            """, (exercice,))
            row = cur.fetchone()
            cur.execute("""
                SELECT m.id, m.nom, m.prenom, m.email
                FROM membres m
                WHERE m.actif = TRUE
                AND m.id NOT IN (
                    SELECT membre_id FROM cotisations
                    WHERE exercice = %s AND statut = 'payee'
                )
                ORDER BY m.nom, m.prenom
            """, (exercice,))
            retardataires = [dict(r) for r in cur.fetchall()]
    return {
        "total_membres_actifs": total,
        "ont_paye": row["ont_paye"],
        "en_attente": total - row["ont_paye"],
        "montant_encaisse": float(row["montant_encaisse"]),
        "retardataires": retardataires
    }


@router.get("/{membre_id}", response_model=MembreOut)
def get_membre(
    membre_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            membre = _membre_or_404(cur, membre_id)
            cotisations = _fetch_cotisations(cur, membre_id)
    return {**membre, "cotisations": cotisations}


@router.put("/{membre_id}", response_model=MembreOut)
def update_membre(
    membre_id: UUID,
    body: MembreUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail="Aucun champ à mettre à jour.")

    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [str(membre_id)]

    with get_connection() as conn:
        with conn.cursor() as cur:
            _membre_or_404(cur, membre_id)
            cur.execute(
                f"UPDATE membres SET {set_clause} WHERE id = %s RETURNING *",
                values,
            )
            membre = cur.fetchone()
            cotisations = _fetch_cotisations(cur, membre_id)
            log_action(cur, _token.get("sub"), "UPDATE", "membres", membre_id,
                       {k: str(v) for k, v in fields.items()})
            conn.commit()
    return {**membre, "cotisations": cotisations}


@router.delete("/{membre_id}", status_code=status.HTTP_204_NO_CONTENT)
def deactivate_membre(
    membre_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            row = _membre_or_404(cur, membre_id)
            insert_corbeille(cur, "membres", dict(row), _token.get("sub"))
            cur.execute("UPDATE membres SET actif = FALSE WHERE id = %s", (str(membre_id),))
            log_action(cur, _token.get("sub"), "DELETE", "membres", membre_id,
                       {"nom": row.get("nom"), "prenom": row.get("prenom")})
            conn.commit()


# ---------------------------------------------------------------------------
# Cotisations
# ---------------------------------------------------------------------------

@router.get("/{membre_id}/cotisations", response_model=list[CotisationOut])
def list_cotisations(
    membre_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            _membre_or_404(cur, membre_id)
            return _fetch_cotisations(cur, membre_id)


@router.post("/{membre_id}/cotisations", response_model=CotisationOut,
             status_code=status.HTTP_201_CREATED)
def create_cotisation(
    membre_id: UUID,
    body: CotisationCreate,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            _membre_or_404(cur, membre_id)
            cur.execute(
                """
                INSERT INTO cotisations (id, membre_id, exercice, montant, date_paiement, statut)
                VALUES (uuid_generate_v4(), %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (str(membre_id), body.exercice, body.montant,
                 body.date_paiement, body.statut),
            )
            cotisation = cur.fetchone()
            conn.commit()
    return cotisation


@router.put("/{membre_id}/cotisations/{cotisation_id}", response_model=CotisationOut)
def update_cotisation(
    membre_id: UUID,
    cotisation_id: UUID,
    body: CotisationUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail="Aucun champ à mettre à jour.")

    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [str(cotisation_id), str(membre_id)]

    with get_connection() as conn:
        with conn.cursor() as cur:
            _membre_or_404(cur, membre_id)
            cur.execute(
                f"""
                UPDATE cotisations SET {set_clause}
                WHERE id = %s AND membre_id = %s
                RETURNING *
                """,
                values,
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                                    detail=f"Cotisation {cotisation_id} introuvable.")
            conn.commit()
    return row
