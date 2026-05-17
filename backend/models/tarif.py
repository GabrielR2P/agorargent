from uuid import UUID
from datetime import datetime
from typing import Optional
from pydantic import BaseModel


class TarifCreate(BaseModel):
    nom: str
    description: Optional[str] = None
    prix: float
    places_max: Optional[int] = None
    categorie_id: Optional[UUID] = None
    evenement_id: Optional[UUID] = None


class TarifUpdate(BaseModel):
    nom: Optional[str] = None
    description: Optional[str] = None
    prix: Optional[float] = None
    places_max: Optional[int] = None
    categorie_id: Optional[UUID] = None
    evenement_id: Optional[UUID] = None
    actif: Optional[bool] = None


class TarifVente(BaseModel):
    quantite: int


class TarifOut(BaseModel):
    id: UUID
    nom: str
    description: Optional[str] = None
    prix: float
    places_max: Optional[int] = None
    places_vendues: int
    categorie_id: Optional[UUID] = None
    evenement_id: Optional[UUID] = None
    actif: bool
    created_at: datetime
