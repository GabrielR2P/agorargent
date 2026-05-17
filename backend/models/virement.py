from uuid import UUID
from datetime import date
from typing import Optional
from pydantic import BaseModel


class VirementCreate(BaseModel):
    compte_source_id: UUID
    compte_destination_id: UUID
    montant: float
    date: date
    description: str


class VirementOut(BaseModel):
    id: UUID
    compte_source_id: UUID
    compte_destination_id: UUID
    montant: float
    date: date
    description: str
    tx_source_id: Optional[UUID] = None
    tx_destination_id: Optional[UUID] = None
