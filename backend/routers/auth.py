from fastapi import APIRouter, HTTPException, Request, status
from backend.database import get_connection
from backend.auth import hash_password, verify_password, create_access_token
from backend.models.user import UserCreate, UserLogin, UserOut
from backend.limiter import limiter

router = APIRouter(prefix="/auth", tags=["auth"])

TOKEN_EXPIRE_MINUTES = 8 * 60  # 8h


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def register(body: UserCreate):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", (body.email,))
            if cur.fetchone():
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Un compte existe déjà avec cet email.",
                )

            hashed = hash_password(body.password)
            cur.execute(
                """
                INSERT INTO users (id, nom, prenom, email, hashed_password, role, actif)
                VALUES (uuid_generate_v4(), %s, %s, %s, %s, 'lecteur', TRUE)
                RETURNING id, nom, prenom, email, role, actif
                """,
                (body.nom, body.prenom, body.email, hashed),
            )
            user = cur.fetchone()
            conn.commit()

    return user


@router.post("/login")
@limiter.limit("5/minute")
def login(request: Request, body: UserLogin):
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, nom, prenom, email, hashed_password, role FROM users WHERE email = %s AND actif = TRUE",
                (body.email,),
            )
            user = cur.fetchone()

    if not user or not verify_password(body.password, user["hashed_password"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email ou mot de passe incorrect.",
        )

    token = create_access_token(
        data={"sub": str(user["id"]), "email": user["email"], "role": user["role"]},
        expire_minutes=TOKEN_EXPIRE_MINUTES,
    )
    return {"access_token": token, "token_type": "bearer"}
