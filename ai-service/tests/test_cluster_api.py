from fastapi.testclient import TestClient

from config import settings
from main import app
from routers import cluster
from services import clustering

client = TestClient(app)
AUTH_HEADERS = {"x-internal-key": "test-secret"}
_ORIG_KEY = ""

CLEAN_VECTORS = [[0.0, 0.0], [0.1, 0.0], [10.0, 10.0], [10.1, 10.0]]
CLEAN_TITLES = ["Prisma schema", "Drizzle schema", "React hooks", "Vue hooks"]


def setup_function() -> None:
    global _ORIG_KEY
    _ORIG_KEY = settings.internal_api_key
    settings.internal_api_key = "test-secret"


def teardown_function() -> None:
    settings.internal_api_key = _ORIG_KEY


def test_cluster_requires_internal_key():
    payload = {"vectors": CLEAN_VECTORS, "titles": CLEAN_TITLES}
    assert client.post("/cluster", json=payload).status_code == 403
    assert (
        client.post("/cluster", json=payload, headers={"x-internal-key": "wrong"}).status_code
        == 403
    )


def test_cluster_200_returns_labels_and_names():
    r = client.post(
        "/cluster",
        json={"vectors": CLEAN_VECTORS, "titles": CLEAN_TITLES},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 200
    body = r.json()
    assert len(body["labels"]) == 4
    assert len(body["names"]) == 2


def test_cluster_fewer_than_2_vectors_returns_400():
    r = client.post(
        "/cluster",
        json={"vectors": [[1.0, 2.0]], "titles": ["x"]},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 400


def test_cluster_mismatched_titles_returns_400():
    r = client.post(
        "/cluster",
        json={"vectors": CLEAN_VECTORS, "titles": ["x"]},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 400


def test_cluster_inconsistent_dim_returns_400():
    r = client.post(
        "/cluster",
        json={"vectors": [[1.0, 2.0], [1.0]], "titles": ["x", "y"]},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 400


def test_cluster_zero_dim_vectors_return_400():
    r = client.post(
        "/cluster",
        json={"vectors": [[], []], "titles": ["x", "y"]},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 400


def test_cluster_k_greater_than_vectors_returns_400():
    r = client.post(
        "/cluster",
        json={"vectors": [[0.0, 0.0], [1.0, 1.0]], "titles": ["x", "y"], "k": 3},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 400


def test_cluster_exceeding_max_items_returns_400():
    n = cluster.MAX_CLUSTER_ITEMS + 1
    r = client.post(
        "/cluster",
        json={"vectors": [[0.0, 0.0]] * n, "titles": ["x"] * n},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 400


def test_cluster_non_contiguous_labels_remapped_without_index_error(monkeypatch):
    monkeypatch.setattr(clustering, "kmeans", lambda vectors, k: [0, 0, 2, 2])
    r = client.post(
        "/cluster",
        json={"vectors": CLEAN_VECTORS, "titles": CLEAN_TITLES, "k": 2},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 200
    body = r.json()
    assert body["labels"] == [0, 0, 1, 1]
    assert len(body["names"]) == 2


def test_cluster_auto_allocate_k_when_omitted(monkeypatch):
    monkeypatch.setattr(clustering, "allocate_k", lambda vectors, k_max=8: ([0, 0, 1, 1], 2))
    monkeypatch.setattr(clustering, "suggest_names", lambda labels, titles, k: ["schema", "react"])
    r = client.post(
        "/cluster",
        json={"vectors": CLEAN_VECTORS, "titles": CLEAN_TITLES},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 200
    assert r.json() == {"labels": [0, 0, 1, 1], "names": ["schema", "react"]}


def test_cluster_no_split_returns_zero_labels_and_empty_name(monkeypatch):
    monkeypatch.setattr(clustering, "allocate_k", lambda vectors, k_max=8: ([0, 0, 0, 0], 0))
    r = client.post(
        "/cluster",
        json={"vectors": CLEAN_VECTORS, "titles": CLEAN_TITLES},
        headers=AUTH_HEADERS,
    )
    assert r.status_code == 200
    assert r.json() == {"labels": [0, 0, 0, 0], "names": [""]}