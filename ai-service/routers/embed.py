from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, field_validator

from auth import require_internal_key
from services.embedding import EmbeddingService, embedding_service

router = APIRouter(tags=["embed"])

MAX_EMBED_TEXT_LENGTH = 8192


class EmbedRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    text: str = Field(
        min_length=1,
        max_length=MAX_EMBED_TEXT_LENGTH,
        description="Text to embed",
    )

    @field_validator("text")
    @classmethod
    def not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("text must not be empty")
        return v


class EmbedResponse(BaseModel):
    vector: list[float]


def get_embedding_service() -> EmbeddingService:
    return embedding_service


@router.post(
    "/embed",
    response_model=EmbedResponse,
    dependencies=[Depends(require_internal_key)],
)
def embed(
    req: EmbedRequest,
    svc: Annotated[EmbeddingService, Depends(get_embedding_service)],
) -> EmbedResponse:
    vector = svc.encode(req.text)
    return EmbedResponse(vector=vector)