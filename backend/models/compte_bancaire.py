from uuid import UUID
from typing import Optional, Literal
from pydantic import BaseModel


class CompteBancaireCreate(BaseModel):
    nom: str
    type: Literal["courant", "livret", "especes", "autre"]
    solde_initial: float = 0.0


class CompteBancaireUpdate(BaseModel):
    nom: Optional[str] = None
    type: Optional[Literal["courant", "livret", "especes", "autre"]] = None
    solde_initial: Optional[float] = None


class CompteBancaireOut(BaseModel):
    id: UUID
    nom: str
    type: str
    solde_initial: float
    solde_reel: float = 0.0
    nb_transactions: int = 0
    actif: bool
