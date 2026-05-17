from uuid import UUID
from typing import Optional, Literal
from pydantic import BaseModel


class CategorieCreate(BaseModel):
    nom: str
    type: Literal["recette", "depense"]
    couleur: str = "#c9a84c"


class CategorieUpdate(BaseModel):
    nom: Optional[str] = None
    type: Optional[Literal["recette", "depense"]] = None
    couleur: Optional[str] = None


class CategorieOut(BaseModel):
    id: UUID
    nom: str
    type: str
    couleur: str
    actif: bool
