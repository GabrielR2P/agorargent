from uuid import UUID
from datetime import date
from typing import Optional
from pydantic import BaseModel


class EvenementCreate(BaseModel):
    nom: str
    date_debut: date
    date_fin: Optional[date] = None
    budget_prevu: float = 0
    recettes_prevues: float = 0
    description: Optional[str] = None
    statut: str


class EvenementUpdate(BaseModel):
    nom: Optional[str] = None
    date_debut: Optional[date] = None
    date_fin: Optional[date] = None
    budget_prevu: Optional[float] = None
    recettes_prevues: Optional[float] = None
    description: Optional[str] = None
    statut: Optional[str] = None


class EvenementOut(BaseModel):
    id: UUID
    nom: str
    date_debut: date
    date_fin: Optional[date] = None
    budget_prevu: float
    recettes_prevues: float = 0
    recettes_reelles: float = 0
    depenses_reelles: float = 0
    bilan_prevu: float = 0
    bilan_reel: float = 0
    description: Optional[str] = None
    statut: str
    transactions: list = []
