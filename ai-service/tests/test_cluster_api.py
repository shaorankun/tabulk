from fastapi.testclient import TestClient

from main import app
from routers import cluster

client = TestClient(app)


CLEAN_VECTORS = [[0.0, 0.0], [0.1, 0.0], [10.0, 10.0], [10.1, 10.0]]
CLEAN_TITLES = ["Prisma schema", "Drizzle schema", "React hooks", "Vue hooks"]


def test_cluster_200_tra_labels_va_names():
    r = client.post("/cluster", json={"vectors": CLEAN_VECTORS, "titles": CLEAN_TITLES})
    assert r.status_code == 200
    body = r.json()
    assert len(body["labels"]) == 4
    assert len(body["names"]) == 2


def test_cluster_vectors_it_hon_2_thi_400():
    r = client.post("/cluster", json={"vectors": [[1.0, 2.0]], "titles": ["x"]})
    assert r.status_code == 400


def test_cluster_titles_khong_khop_vectors_thi_400():
    r = client.post("/cluster", json={"vectors": CLEAN_VECTORS, "titles": ["x"]})
    assert r.status_code == 400


def test_cluster_dim_khong_deu_thi_400():
    r = client.post(
        "/cluster",
        json={"vectors": [[1.0, 2.0], [1.0]], "titles": ["x", "y"]},
    )
    assert r.status_code == 400