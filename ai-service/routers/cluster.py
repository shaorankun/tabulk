import math
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from auth import require_internal_key
from services import clustering

router = APIRouter(tags=["cluster"])

MAX_CLUSTER_ITEMS = 500
MAX_VECTOR_DIM = 2048
MAX_TITLE_LENGTH = 512


class ClusterRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    vectors: list[list[float]] = Field(description="Embedding vectors, one per tab")
    titles: list[str] = Field(description="Tab titles, aligned with vectors")
    k: Optional[int] = Field(
        default=None,
        ge=2,
        le=8,
        description="Optional; auto-selected when omitted",
    )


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
    if len(req.vectors) > MAX_CLUSTER_ITEMS:
        raise HTTPException(status_code=400, detail=f"at most {MAX_CLUSTER_ITEMS} vectors allowed")
    if any(len(t) > MAX_TITLE_LENGTH for t in req.titles):
        raise HTTPException(status_code=400, detail=f"title exceeds {MAX_TITLE_LENGTH} chars")
    dim = len(req.vectors[0])
    if dim == 0 or dim > MAX_VECTOR_DIM:
        raise HTTPException(status_code=400, detail=f"vector dimension must be 1..{MAX_VECTOR_DIM}")
    if any(len(v) != dim for v in req.vectors):
        raise HTTPException(status_code=400, detail="vector dimension not consistent")
    if any(not math.isfinite(x) for v in req.vectors for x in v):
        raise HTTPException(status_code=400, detail="vectors must contain only finite numbers")
    if req.k is not None and req.k > len(req.vectors):
        raise HTTPException(status_code=400, detail="k must not exceed number of vectors")


def _remap_contiguous(labels: list[int]) -> list[int]:
    mapping = {lb: idx for idx, lb in enumerate(sorted(set(labels)))}
    return [mapping[lb] for lb in labels]


@router.post(
    "/cluster",
    response_model=ClusterResponse,
    dependencies=[Depends(require_internal_key)],
)
def cluster(
    req: ClusterRequest,
    svc: Annotated[object, Depends(get_clustering_service)],
) -> ClusterResponse:
    _validate(req)
    raw_labels = (
        svc.allocate_k(req.vectors)[0] if req.k is None else svc.kmeans(req.vectors, k=req.k)
    )
    labels = _remap_contiguous(raw_labels)
    if len(set(labels)) <= 1:
        return ClusterResponse(labels=labels, names=[""])
    names = svc.suggest_names(labels, req.titles, len(set(labels)))
    return ClusterResponse(labels=labels, names=names)