from fastapi import APIRouter

from config import settings

router = APIRouter(tags=["health"])


@router.get("/health")
async def health() -> dict:
    return {
        "status": "ok",
        "model": settings.model_name,
        "embedding_dim": settings.embedding_dim,
        "queue": settings.queue_name,
    }