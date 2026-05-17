from uuid import UUID
from datetime import date
from typing import Optional, Literal
from pydantic import BaseModel, EmailStr


class CotisationCreate(BaseModel):
    exercice: int
    montant: float
    date_paiement: Optional[date] = None
    statut: Literal["en_attente", "payee", "exonere"]


class CotisationUpdate(BaseModel):
    exercice: Optional[int] = None
    montant: Optional[float] = None
    date_paiement: Optional[date] = None
    statut: Optional[Literal["en_attente", "payee", "exonere"]] = None


class CotisationOut(BaseModel):
    id: UUID
    membre_id: UUID
    exercice: int
    montant: float
    date_paiement: Optional[date] = None
    statut: str


class MembreCreate(BaseModel):
    nom: str
    prenom: str
    email: Optional[EmailStr] = None
    telephone: Optional[str] = None
    type_adhesion: str
    date_adhesion: date


class MembreUpdate(BaseModel):
    nom: Optional[str] = None
    prenom: Optional[str] = None
    email: Optional[EmailStr] = None
    telephone: Optional[str] = None
    type_adhesion: Optional[str] = None
    date_adhesion: Optional[date] = None


class MembreOut(BaseModel):
    id: UUID
    nom: str
    prenom: str
    email: Optional[str] = None
    telephone: Optional[str] = None
    type_adhesion: str
    date_adhesion: date
    actif: bool
    cotisations: list[CotisationOut] = []
