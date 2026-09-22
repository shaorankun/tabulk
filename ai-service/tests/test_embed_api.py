from fastapi.testclient import TestClient

from main import app
from routers import embed

client = TestClient(app)


class FakeEmbedding:
    """Giả embedding service cho router test — không tải model."""

    def encode(self, text: str) -> list[float]:
        return [0.5] * 384


def setup_function() -> None:
    app.dependency_overrides[embed.get_embedding_service] = lambda: FakeEmbedding()


def teardown_function() -> None:
    app.dependency_overrides.clear()


def test_embed_200_tra_vector_384() -> None:
    r = client.post("/embed", json={"text": "youtube music"})
    assert r.status_code == 200
    body = r.json()
    assert "vector" in body
    assert isinstance(body["vector"], list)
    assert len(body["vector"]) == 384
    assert all(isinstance(x, float) for x in body["vector"])


def test_embed_text_rong_thi_422() -> None:
    r = client.post("/embed", json={"text": "   "})
    assert r.status_code == 422


def test_embed_thieu_text_thi_422() -> None:
    r = client.post("/embed", json={})
    assert r.status_code == 422