import secrets
from uuid import UUID
from typing import Optional, Literal
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from backend.database import get_connection
from backend.auth import decode_token, verify_password, hash_password

router = APIRouter(prefix="/utilisateurs", tags=["utilisateurs"])


class UserRoleUpdate(BaseModel):
    role: Optional[Literal["admin", "tresorier", "lecteur"]] = None
    actif: Optional[bool] = None


class UserProfileUpdate(BaseModel):
    nom: Optional[str] = None
    prenom: Optional[str] = None


class UserPasswordChange(BaseModel):
    ancien_password: str
    nouveau_password: str


class UserInvite(BaseModel):
    nom: str
    prenom: str
    email: str
    role: Literal["admin", "tresorier", "lecteur"] = "lecteur"


def _require_admin(token: dict = Depends(decode_token)) -> dict:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT role FROM users WHERE id = %s AND actif = TRUE",
                (token.get("sub"),),
            )
            row = cur.fetchone()
    if not row or row["role"] != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Accès réservé aux administrateurs.",
        )
    return token


# ── /me routes MUST come before /{user_id} to avoid routing conflict ──────────

@router.get("/me")
def get_me(token: dict = Depends(decode_token)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, nom, prenom, email, role, actif FROM users WHERE id = %s",
                (token.get("sub"),),
            )
            row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Utilisateur introuvable.")
    return dict(row)


@router.put("/me")
def update_me(body: UserProfileUpdate, token: dict = Depends(decode_token)):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Aucun champ à mettre à jour.",
        )
    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [token.get("sub")]
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"UPDATE users SET {set_clause} WHERE id = %s "
                f"RETURNING id, nom, prenom, email, role, actif",
                values,
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Utilisateur introuvable.")
            conn.commit()
    return dict(row)


@router.put("/me/password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(body: UserPasswordChange, token: dict = Depends(decode_token)):
    if len(body.nouveau_password) < 8:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Le nouveau mot de passe doit contenir au moins 8 caractères.",
        )
    user_id = token.get("sub")
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT hashed_password FROM users WHERE id = %s",
                (user_id,),
            )
            row = cur.fetchone()
            if not row or not verify_password(body.ancien_password, row["hashed_password"]):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Ancien mot de passe incorrect.",
                )
            cur.execute(
                "UPDATE users SET hashed_password = %s WHERE id = %s",
                (hash_password(body.nouveau_password), user_id),
            )
            conn.commit()


# ── Admin routes ──────────────────────────────────────────────────────────────

@router.get("")
def list_utilisateurs(_token: dict = Depends(_require_admin)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, nom, prenom, email, role, actif FROM users ORDER BY nom, prenom"
            )
            return [dict(r) for r in cur.fetchall()]


@router.post("/inviter", status_code=status.HTTP_201_CREATED)
def inviter_utilisateur(body: UserInvite, _token: dict = Depends(_require_admin)):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", (body.email,))
            if cur.fetchone():
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Un compte existe déjà avec cet email.",
                )
            temp_password = secrets.token_urlsafe(8)[:8]
            hashed = hash_password(temp_password)
            cur.execute(
                """
                INSERT INTO users (id, nom, prenom, email, hashed_password, role, actif)
                VALUES (uuid_generate_v4(), %s, %s, %s, %s, %s, TRUE)
                RETURNING id, nom, prenom, email, role, actif
                """,
                (body.nom, body.prenom, body.email, hashed, body.role),
            )
            user = dict(cur.fetchone())
            conn.commit()
    user["temp_password"] = temp_password
    return user


@router.put("/{user_id}")
def update_utilisateur(
    user_id: UUID,
    body: UserRoleUpdate,
    _token: dict = Depends(_require_admin),
):
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if not fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Aucun champ à mettre à jour.",
        )
    if str(user_id) == _token.get("sub") and "role" in fields and fields["role"] != "admin":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vous ne pouvez pas modifier votre propre rôle.",
        )
    set_clause = ", ".join(f"{col} = %s" for col in fields)
    values = list(fields.values()) + [str(user_id)]
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"UPDATE users SET {set_clause} WHERE id = %s "
                f"RETURNING id, nom, prenom, email, role, actif",
                values,
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Utilisateur introuvable.",
                )
            conn.commit()
    return dict(row)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def deactivate_utilisateur(
    user_id: UUID,
    _token: dict = Depends(_require_admin),
):
    if str(user_id) == _token.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vous ne pouvez pas désactiver votre propre compte.",
        )
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE users SET actif = FALSE WHERE id = %s",
                (str(user_id),),
            )
            if cur.rowcount == 0:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Utilisateur introuvable.",
                )
            conn.commit()
