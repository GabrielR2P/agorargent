from uuid import UUID
from datetime import datetime
from typing import Optional
from pydantic import BaseModel


class CorbeilleOut(BaseModel):
    id: UUID
    table_source: str
    enregistrement_id: UUID
    donnees: dict
    supprime_par: Optional[UUID] = None
    supprime_le: datetime
    expire_le: datetime
