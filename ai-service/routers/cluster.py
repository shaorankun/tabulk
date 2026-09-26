from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from services import clustering

router = APIRouter(tags=["cluster"])


class ClusterRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    vectors: list[list[float]] = Field(description="Embedding vectors, one per tab")
    titles: list[str] = Field(description="Tab titles, aligned with vectors")
    k: int | None = Field(default=None, ge=2, le=8, description="Optional; auto-selected when omitted")


class ClusterResponse(BaseModel):
    labels: list[int]
    names: list[str]


def get_clustering_service():
    return clustering


def _validate(req: ClusterRequest) -> None:
    if len(req.vectors) < 2 or len(req.titles) < 2:
        raise HTTPException(status_code=400, detail="at least 2 vectors and 2 titles required")
    if len(req.titles) != len(req.vectors):
        raise HTTPException(status_code=400, detail="titles length != vectors length")
    dim = len(req.vectors[0])
    if any(len(v) != dim for v in req.vectors):
        raise HTTPException(status_code=400, detail="vector dimension not consistent")


@router.post("/cluster", response_model=ClusterResponse)
def cluster(
    req: ClusterRequest,
    svc: Annotated[object, Depends(get_clustering_service)],
) -> ClusterResponse:
    _validate(req)
    labels = (
        svc.allocate_k(req.vectors)[0] if req.k is None else svc.kmeans(req.vectors, k=req.k)
    )
    if len(set(labels)) <= 1:
        return ClusterResponse(labels=labels, names=[""])
    names = svc.suggest_names(labels, req.titles, len(set(labels)))
    return ClusterResponse(labels=labels, names=names)