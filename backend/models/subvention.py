from uuid import UUID
from datetime import date
from typing import Literal, Optional
from pydantic import BaseModel


_STATUTS = Literal["en_attente", "partiel", "verse", "refuse", "accordee"]


class SubventionCreate(BaseModel):
    financeur: str
    objet: str
    montant_accorde: float
    montant_verse: float = 0
    date_accord: Optional[date] = None
    statut: _STATUTS
    conditions: Optional[str] = None


class SubventionUpdate(BaseModel):
    financeur: Optional[str] = None
    objet: Optional[str] = None
    montant_accorde: Optional[float] = None
    montant_verse: Optional[float] = None
    date_accord: Optional[date] = None
    statut: Optional[_STATUTS] = None
    conditions: Optional[str] = None


class SubventionOut(BaseModel):
    id: UUID
    financeur: str
    objet: str
    montant_accorde: float
    montant_verse: float
    date_accord: Optional[date] = None
    statut: str
    conditions: Optional[str] = None
    transactions: list = []
    evenements: list = []
