from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, field_validator

from services.embedding import EmbeddingService, embedding_service

router = APIRouter(tags=["embed"])


class EmbedRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    text: str = Field(min_length=1, description="Text cần embed")

    @field_validator("text")
    @classmethod
    def not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("text không được rỗng")
        return v


class EmbedResponse(BaseModel):
    vector: list[float]


def get_embedding_service() -> EmbeddingService:
    return embedding_service


@router.post("/embed", response_model=EmbedResponse)
def embed(
    req: EmbedRequest,
    svc: Annotated[EmbeddingService, Depends(get_embedding_service)],
) -> EmbedResponse:
    vector = svc.encode(req.text)
    return EmbedResponse(vector=vector)