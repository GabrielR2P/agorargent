from uuid import UUID
from datetime import date, datetime
from decimal import Decimal
from typing import Optional, Literal
from pydantic import BaseModel


class TransactionCreate(BaseModel):
    date: date
    montant: Decimal
    type: Literal["recette", "depense"]
    description: str
    source_paiement: str
    compte_id: Optional[UUID] = None
    categorie_id: Optional[UUID] = None
    exercice_id: Optional[UUID] = None
    evenement_id: Optional[UUID] = None
    subvention_id: Optional[UUID] = None


class TransactionUpdate(BaseModel):
    date: Optional[date] = None
    montant: Optional[Decimal] = None
    type: Optional[Literal["recette", "depense"]] = None
    description: Optional[str] = None
    source_paiement: Optional[str] = None
    compte_id: Optional[UUID] = None
    categorie_id: Optional[UUID] = None
    exercice_id: Optional[UUID] = None
    evenement_id: Optional[UUID] = None
    subvention_id: Optional[UUID] = None


class JustificatifOut(BaseModel):
    id: UUID
    transaction_id: UUID
    filename: str
    url: str
    content_type: str
    uploaded_at: datetime


class TransactionOut(BaseModel):
    id: UUID
    date: date
    montant: float
    type: str
    description: str
    source_paiement: str
    compte_id: Optional[UUID] = None
    categorie_id: Optional[UUID] = None
    exercice_id: Optional[UUID] = None
    evenement_id: Optional[UUID] = None
    subvention_id: Optional[UUID] = None
    type_special: Optional[str] = None
    justificatifs: list = []
