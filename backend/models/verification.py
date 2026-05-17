from uuid import UUID
from datetime import date, datetime
from typing import Optional
from pydantic import BaseModel


class VerificationCreate(BaseModel):
    compte_id: UUID
    evenement_id: Optional[UUID] = None
    date_verification: date
    montant_reel: float
    marge_erreur: float = 5.0
    note: Optional[str] = None


class VerificationUpdate(BaseModel):
    statut: Optional[str] = None
    note: Optional[str] = None


class VerificationOut(BaseModel):
    id: UUID
    compte_id: UUID
    evenement_id: Optional[UUID] = None
    date_verification: date
    montant_theorique: float
    montant_reel: float
    ecart: float
    marge_erreur: float
    statut: str
    note: Optional[str] = None
    user_id: Optional[UUID] = None
    created_at: datetime
    compte_nom: Optional[str] = None
    evenement_nom: Optional[str] = None
