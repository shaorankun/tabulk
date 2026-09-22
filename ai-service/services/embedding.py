import logging

import numpy as np

from config import settings

logger = logging.getLogger(__name__)


class EmbeddingService:
    """Bọc model embedding — lazy load, kiểm tra contract dimension.

    Để thay model khác: viết class có method `encode(text) -> list[float]`
    384 chiều, phần còn lại (router/worker/test) không cần sửa.
    """

    def __init__(self, model_name: str | None = None, embedding_dim: int | None = None) -> None:
        self.model_name = model_name or settings.model_name
        self.embedding_dim = embedding_dim or settings.embedding_dim
        self._model = None

    @property
    def model_loaded(self) -> bool:
        return self._model is not None

    def _load(self) -> None:
        # Import chậm: chỉ khi thực sự cần encode mới kéo torch/sentence-transformers
        from sentence_transformers import SentenceTransformer

        logger.info("Loading model %s ...", self.model_name)
        self._model = SentenceTransformer(self.model_name)

    def encode(self, text: str) -> list[float]:
        if not text.strip():
            raise ValueError("text không được rỗng")

        if self._model is None:
            self._load()

        vec = self._model.encode([text], convert_to_numpy=True)[0]
        dim = int(vec.shape[0])
        if dim != self.embedding_dim:
            raise ValueError(
                f"Model output {dim}D != {self.embedding_dim}D (backend vector(384)) — "
                "đổi EMBEDDING_DIM hoặc model phù hợp"
            )
        return vec.astype(float).tolist()


embedding_service = EmbeddingService()