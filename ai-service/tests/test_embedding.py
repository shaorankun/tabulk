import threading
import time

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


def test_concurrent_encode_loads_model_only_once() -> None:
    svc = EmbeddingService(model_name="fake", embedding_dim=384)
    load_calls = 0
    count_lock = threading.Lock()
    barrier = threading.Barrier(4)

    def fake_load() -> None:
        nonlocal load_calls
        time.sleep(0.05)
        with count_lock:
            load_calls += 1
        svc._model = FakeModel(384)  # noqa: SLF001

    svc._load = fake_load  # type: ignore[method-assign]
    errors: list[Exception] = []

    def run_encode() -> None:
        try:
            barrier.wait()
            vec = svc.encode("hello")
            assert len(vec) == 384
        except Exception as exc:  # pragma: no cover - surfaced by assertion below
            errors.append(exc)

    threads = [threading.Thread(target=run_encode) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert errors == []
    assert load_calls == 1