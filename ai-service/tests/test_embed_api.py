from fastapi.testclient import TestClient

from config import settings
from main import app
from routers import embed

client = TestClient(app)
AUTH_HEADERS = {"x-internal-key": "test-secret"}
_ORIG_KEY = ""


class FakeEmbedding:
    """Fake embedding service for the router test — does not load the model."""

    def encode(self, text: str) -> list[float]:
        return [0.5] * 384


def setup_function() -> None:
    global _ORIG_KEY
    _ORIG_KEY = settings.internal_api_key
    settings.internal_api_key = "test-secret"
    app.dependency_overrides[embed.get_embedding_service] = lambda: FakeEmbedding()


def teardown_function() -> None:
    settings.internal_api_key = _ORIG_KEY
    app.dependency_overrides.clear()


def test_embed_200_returns_vector_384() -> None:
    r = client.post("/embed", json={"text": "youtube music"}, headers=AUTH_HEADERS)
    assert r.status_code == 200
    body = r.json()
    assert "vector" in body
    assert isinstance(body["vector"], list)
    assert len(body["vector"]) == 384
    assert all(isinstance(x, float) for x in body["vector"])


def test_embed_requires_internal_key() -> None:
    assert client.post("/embed", json={"text": "hello"}).status_code == 403
    assert (
        client.post(
            "/embed",
            json={"text": "hello"},
            headers={"x-internal-key": "wrong-key"},
        ).status_code
        == 403
    )


def test_embed_blank_text_gives_422() -> None:
    r = client.post("/embed", json={"text": "   "}, headers=AUTH_HEADERS)
    assert r.status_code == 422


def test_embed_oversized_text_gives_422() -> None:
    r = client.post(
        "/embed",
        json={"text": "a" * (embed.MAX_EMBED_TEXT_LENGTH + 1)},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 422


def test_embed_missing_text_gives_422() -> None:
    r = client.post("/embed", json={}, headers=AUTH_HEADERS)
    assert r.status_code == 422