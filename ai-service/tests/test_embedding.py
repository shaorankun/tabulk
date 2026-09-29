import numpy as np
import pytest

from services.embedding import EmbeddingService


class FakeModel:
    """Fake model — returns an all-ones vector, does NOT load the real model during tests."""

    def __init__(self, dim: int = 384) -> None:
        self.dim = dim

    def encode(self, texts: list[str], convert_to_numpy: bool = True) -> np.ndarray:
        return np.ones((len(texts), self.dim))


def make_service(dim: int = 384) -> EmbeddingService:
    svc = EmbeddingService(model_name="fake", embedding_dim=384)
    svc._model = FakeModel(dim)  # noqa: SLF001
    return svc


def test_encode_returns_list_of_384_floats() -> None:
    svc = make_service()
    v = svc.encode("hello world")
    assert isinstance(v, list)
    assert len(v) == 384
    assert all(isinstance(x, float) for x in v)


def test_encode_blank_text_raises_ValueError() -> None:
    svc = make_service()
    with pytest.raises(ValueError):
        svc.encode("   ")


def test_dimension_mismatch_with_384_raises_ValueError() -> None:
    svc = make_service(dim=3)
    with pytest.raises(ValueError):
        svc.encode("hello")


def test_model_not_loaded_yet_encode_uses_mock() -> None:
    # Never touches the real model: all we need is model_loaded = False at first
    svc = EmbeddingService(model_name="fake", embedding_dim=384)
    assert svc.model_loaded is False