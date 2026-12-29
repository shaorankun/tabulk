from __future__ import annotations

import logging
import threading

import numpy as np

from config import settings

logger = logging.getLogger(__name__)


class EmbeddingService:
    """Wraps the embedding model — lazy load, checks the contract dimension.

    To swap in another model: write a class with an `encode(text) -> list[float]`
    method of 384 dimensions; the rest (router/worker/test) needs no changes.
    """

    def __init__(self, model_name: str | None = None, embedding_dim: int | None = None) -> None:
        self.model_name = model_name or settings.model_name
        self.embedding_dim = embedding_dim or settings.embedding_dim
        self._model = None
        self._load_lock = threading.Lock()

    @property
    def model_loaded(self) -> bool:
        return self._model is not None

    def _load(self) -> None:
        # Slow import: only pull in torch/sentence-transformers when encode is really needed
        from sentence_transformers import SentenceTransformer

        logger.info("Loading model %s ...", self.model_name)
        self._model = SentenceTransformer(self.model_name)

    def encode(self, text: str) -> list[float]:
        if not text.strip():
            raise ValueError("text must not be empty")

        if self._model is None:
            with self._load_lock:
                if self._model is None:
                    self._load()

        vec = self._model.encode([text], convert_to_numpy=True)[0]
        dim = int(vec.shape[0])
        if dim != self.embedding_dim:
            raise ValueError(
                f"Model output {dim}D != {self.embedding_dim}D (backend vector(384)) — "
                "change EMBEDDING_DIM or pick a matching model"
            )
        return vec.astype(float).tolist()


embedding_service = EmbeddingService()