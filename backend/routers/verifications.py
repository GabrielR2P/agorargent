from uuid import UUID
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from backend.database import get_connection
from backend.auth import decode_token
from backend.models.verification import VerificationCreate, VerificationUpdate, VerificationOut

router = APIRouter(prefix="/verifications", tags=["verifications"])

_ALLOWED_STATUTS = {"ok", "alerte", "valide", "corrige"}


def _compute_theorique(cur, compte_id: str, date_verification: str) -> float:
    cur.execute(
        "SELECT solde_initial FROM comptes_bancaires WHERE id = %s AND actif = TRUE",
        (compte_id,),
    )
    compte = cur.fetchone()
    if not compte:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Compte introuvable ou inactif.",
        )
    solde_initial = float(compte["solde_initial"])

    cur.execute(
        """
        SELECT
            COALESCE(SUM(CASE WHEN type = 'recette' THEN montant ELSE 0 END), 0) AS recettes,
            COALESCE(SUM(CASE WHEN type = 'depense' THEN montant ELSE 0 END), 0) AS depenses
        FROM transactions
        WHERE compte_id = %s AND date <= %s
        """,
        (compte_id, date_verification),
    )
    row = cur.fetchone()
    return solde_initial + float(row["recettes"]) - float(row["depenses"])


# GET /verifications/preview must come BEFORE /{id} to avoid routing conflict
@router.get("/preview")
def preview_verification(
    compte_id: UUID = Query(...),
    date_verification: str = Query(...),
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            montant = _compute_theorique(cur, str(compte_id), date_verification)
    return {"montant_theorique": montant}


@router.get("", response_model=list[VerificationOut])
def list_verifications(
    compte_id: Optional[UUID] = Query(None),
    evenement_id: Optional[UUID] = Query(None),
    statut: Optional[str] = Query(None),
    _token: dict = Depends(decode_token),
):
    query = """
        SELECT vc.*, cb.nom AS compte_nom,
               ev.nom AS evenement_nom
        FROM verifications_caisse vc
        JOIN comptes_bancaires cb ON cb.id = vc.compte_id
        LEFT JOIN evenements ev ON ev.id = vc.evenement_id
        WHERE TRUE
    """
    params: list = []
    if compte_id:
        query += " AND vc.compte_id = %s"
        params.append(str(compte_id))
    if evenement_id:
        query += " AND vc.evenement_id = %s"
        params.append(str(evenement_id))
    if statut:
        query += " AND vc.statut = %s"
        params.append(statut)
    query += " ORDER BY vc.date_verification DESC, vc.created_at DESC"

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            return [dict(r) for r in cur.fetchall()]


@router.post("", response_model=VerificationOut, status_code=status.HTTP_201_CREATED)
def create_verification(
    body: VerificationCreate,
    _token: dict = Depends(decode_token),
):
    user_id = _token.get("sub")
    date_str = body.date_verification.isoformat()

    with get_connection() as conn:
        with conn.cursor() as cur:
            montant_theorique = _compute_theorique(cur, str(body.compte_id), date_str)
            ecart = body.montant_reel - montant_theorique
            statut = "ok" if abs(ecart) <= body.marge_erreur else "alerte"

            cur.execute(
                """
                INSERT INTO verifications_caisse (
                    id, compte_id, evenement_id, date_verification,
                    montant_theorique, montant_reel, ecart,
                    marge_erreur, statut, note, user_id
                ) VALUES (
                    uuid_generate_v4(), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s
                ) RETURNING *
                """,
                (
                    str(body.compte_id),
                    str(body.evenement_id) if body.evenement_id else None,
                    date_str,
                    montant_theorique,
                    body.montant_reel,
                    ecart,
                    body.marge_erreur,
                    statut,
                    body.note,
                    user_id,
                ),
            )
            row = dict(cur.fetchone())

            cur.execute(
                "SELECT nom FROM comptes_bancaires WHERE id = %s",
                (str(body.compte_id),),
            )
            cb = cur.fetchone()
            row["compte_nom"] = cb["nom"] if cb else None

            ev_nom = None
            if body.evenement_id:
                cur.execute("SELECT nom FROM evenements WHERE id = %s",
                            (str(body.evenement_id),))
                ev = cur.fetchone()
                ev_nom = ev["nom"] if ev else None
            row["evenement_nom"] = ev_nom

            conn.commit()
    return row


@router.put("/{verification_id}", response_model=VerificationOut)
def update_verification(
    verification_id: UUID,
    body: VerificationUpdate,
    _token: dict = Depends(decode_token),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Aucun champ à mettre à jour.",
        )
    if "statut" in fields and fields["statut"] not in _ALLOWED_STATUTS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Statut invalide. Valeurs acceptées : {_ALLOWED_STATUTS}",
        )

    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [str(verification_id)]

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                UPDATE verifications_caisse SET {set_clause}
                WHERE id = %s RETURNING *
                """,
                values,
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Vérification introuvable.",
                )
            row = dict(row)

            cur.execute("SELECT nom FROM comptes_bancaires WHERE id = %s",
                        (str(row["compte_id"]),))
            cb = cur.fetchone()
            row["compte_nom"] = cb["nom"] if cb else None

            ev_nom = None
            if row.get("evenement_id"):
                cur.execute("SELECT nom FROM evenements WHERE id = %s",
                            (str(row["evenement_id"]),))
                ev = cur.fetchone()
                ev_nom = ev["nom"] if ev else None
            row["evenement_nom"] = ev_nom

            conn.commit()
    return row


@router.delete("/{verification_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_verification(
    verification_id: UUID,
    _token: dict = Depends(decode_token),
):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM verifications_caisse WHERE id = %s",
                (str(verification_id),),
            )
            if cur.rowcount == 0:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Vérification introuvable.",
                )
            conn.commit()
