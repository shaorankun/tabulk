import numpy as np
import pytest

from services.embedding import EmbeddingService


class FakeModel:
    """Model giả — trả vector toàn 1s, KHÔNG tải model thật khi test."""

    def __init__(self, dim: int = 384) -> None:
        self.dim = dim

    def encode(self, texts: list[str], convert_to_numpy: bool = True) -> np.ndarray:
        return np.ones((len(texts), self.dim))


def make_service(dim: int = 384) -> EmbeddingService:
    svc = EmbeddingService(model_name="fake", embedding_dim=384)
    svc._model = FakeModel(dim)  # noqa: SLF001
    return svc


def test_encode_tra_list_float_384_chieu() -> None:
    svc = make_service()
    v = svc.encode("hello world")
    assert isinstance(v, list)
    assert len(v) == 384
    assert all(isinstance(x, float) for x in v)


def test_encode_rong_text_raise_ValueError() -> None:
    svc = make_service()
    with pytest.raises(ValueError):
        svc.encode("   ")


def test_dimension_khong_khop_384_raise_ValueError() -> None:
    svc = make_service(dim=3)
    with pytest.raises(ValueError):
        svc.encode("hello")


def test_model_chua_load_thi_encode_se_co_the_mock() -> None:
    # Không đụng tới model thật: chỉ cần model_loaded = False ban đầu
    svc = EmbeddingService(model_name="fake", embedding_dim=384)
    assert svc.model_loaded is False