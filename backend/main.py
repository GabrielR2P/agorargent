from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.utils import get_openapi
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from dotenv import load_dotenv
from backend.limiter import limiter
from backend.routers import auth as auth_router
from backend.routers import transactions as transactions_router
from backend.routers import membres as membres_router
from backend.routers import evenements as evenements_router
from backend.routers import subventions as subventions_router
from backend.routers import corbeille as corbeille_router
from backend.routers import exports as exports_router
from backend.routers import comptes_bancaires as comptes_bancaires_router
from backend.routers import categories as categories_router
from backend.routers import utilisateurs as utilisateurs_router
from backend.routers import virements as virements_router
from backend.routers import projections as projections_router
from backend.routers import budgets as budgets_router
from backend.routers import tarifs as tarifs_router
from backend.routers import verifications as verifications_router
from backend.routers import exercices as exercices_router
from backend.routers import audit as audit_router

load_dotenv()

app = FastAPI(
    title="AgoraRgent API",
    version="1.0.0",
)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.include_router(auth_router.router)
app.include_router(transactions_router.router)
app.include_router(membres_router.router)
app.include_router(evenements_router.router)
app.include_router(subventions_router.router)
app.include_router(corbeille_router.router)
app.include_router(exports_router.router)
app.include_router(comptes_bancaires_router.router)
app.include_router(categories_router.router)
app.include_router(utilisateurs_router.router)
app.include_router(virements_router.router)
app.include_router(projections_router.router)
app.include_router(budgets_router.router)
app.include_router(tarifs_router.router)
app.include_router(verifications_router.router)
app.include_router(exercices_router.router)
app.include_router(audit_router.router)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def custom_openapi():
    if app.openapi_schema:
        return app.openapi_schema
    schema = get_openapi(
        title="AgoraRgent API",
        version="1.0.0",
        routes=app.routes,
    )
    schema["components"]["securitySchemes"] = {
        "BearerAuth": {
            "type": "http",
            "scheme": "bearer",
            "bearerFormat": "JWT",
        }
    }
    for path in schema["paths"].values():
        for method in path.values():
            method["security"] = [{"BearerAuth": []}]
    app.openapi_schema = schema
    return schema


app.openapi = custom_openapi


@app.get("/")
def root():
    return {"status": "ok", "message": "AgoraRgent API is running"}


@app.get("/health")
def health():
    return {"status": "healthy"}
