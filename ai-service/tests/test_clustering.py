import math

import pytest

from services import clustering
from services.clustering import kmeans, suggest_names


def test_kmeans_calls_sklearn_with_config(monkeypatch):
    calls: list[tuple[int, int, int]] = []

    class FakeKMeans:
        def __init__(self, n_clusters, n_init=10, random_state=0):
            self.n_clusters = n_clusters
            self.n_init = n_init
            self.random_state = random_state

        def fit_predict(self, X):
            calls.append((self.n_clusters, self.n_init, self.random_state))
            return [i % self.n_clusters for i in range(len(X))]

    monkeypatch.setattr(clustering, "KMeans", FakeKMeans)
    labels = clustering.kmeans([[0.0, 0.0]] * 4, k=2)
    assert labels == [0, 1, 0, 1]
    assert calls == [(2, 10, 0)]
    assert isinstance(labels[0], int)


def test_allocate_k_picks_highest_silhouette_k(monkeypatch):
    n = 12  # n//2 = 6 -> scan k=2..6
    vectors = [[0.0, 0.0] for _ in range(n)]

    monkeypatch.setattr(clustering, "kmeans", lambda v, k: [i % k for i in range(n)])
    silh = {2: 0.3, 3: 0.4, 4: 0.5, 5: 0.2, 6: 0.1}
    monkeypatch.setattr(
        clustering,
        "silhouette_score",
        lambda _X, y: silh[len(set(y))],
    )

    labels, k = clustering.allocate_k(vectors)
    assert k == 4
    assert len(set(labels)) == 4


def test_allocate_k_no_split_when_too_few_points():
    labels, k = clustering.allocate_k([[0.0, 0.0], [0.1, 0.0], [1.0, 1.0]])
    assert k == 0
    assert labels == [0, 0, 0]


def test_allocate_k_no_split_when_silhouette_low(monkeypatch):
    n = 10
    monkeypatch.setattr(clustering, "kmeans", lambda v, k: [i % k for i in range(len(v))])
    monkeypatch.setattr(clustering, "silhouette_score", lambda _X, _y: 0.05)
    labels, k = clustering.allocate_k([[0.0, 0.0]] * n)
    assert k == 0
    assert labels == [0] * n


def test_allocate_k_no_split_when_silhouette_nan(monkeypatch):
    monkeypatch.setattr(clustering, "kmeans", lambda v, k: [i % k for i in range(len(v))])
    monkeypatch.setattr(clustering, "silhouette_score", lambda _X, _y: float("nan"))
    labels, k = clustering.allocate_k([[0.0, 0.0]] * 8)
    assert k == 0
    assert labels == [0] * 8


def test_kmeans_splits_two_distinct_clusters():
    vectors = [[0.0, 0.0], [0.1, 0.0], [-0.1, 0.0],
               [10.0, 10.0], [10.1, 10.0], [9.9, 10.0]]
    labels = kmeans(vectors, k=2)
    # At minimum it splits: 3 points on the left, 3 on the right
    assert labels[0] == labels[1] == labels[2]
    assert labels[3] == labels[4] == labels[5]
    assert labels[0] != labels[3]


def test_kmeans_labels_length_matches_vectors():
    vectors = [[1.0, 2.0], [3.0, 4.0], [5.0, 6.0]]
    labels = kmeans(vectors, k=2)
    assert len(labels) == 3
    assert all(isinstance(x, int) and 0 <= x < 2 for x in labels)


def test_suggest_names_picks_distinctive_token():
    labels = [0, 0, 1, 1]
    titles = ["Prisma schema design", "NestJS schema helper",
              "React hooks tutorial", "Vue composables guide"]
    names = suggest_names(labels, titles, 2)
    assert "schema" in names[0].lower()
    assert names[1]


def test_suggest_names_falls_back_to_empty():
    # All stopwords -> no tokens left -> empty names
    labels = [0, 1]
    titles = ["the guide", "the docs"]
    names = suggest_names(labels, titles, 2)
    assert names == ["", ""]


from services.clustering import tokenize


def test_tokenize_keeps_accented_vietnamese_tokens():
    toks = tokenize("Hướng dẫn NestJS guard")
    assert "hướng" in toks
    assert "dẫn" in toks
    assert "nestjs" in toks


def test_tokenize_removes_vietnamese_stopwords():
    toks = tokenize("cách học NestJS cho người mới")
    assert "cách" not in toks
    assert "cho" not in toks
    assert "người" not in toks
    assert "mới" not in toks
    assert "học" in toks
    assert "nestjs" in toks


def test_suggest_names_names_from_accented_vietnamese():
    labels = [0, 0, 1, 1]
    titles = ["Hướng dẫn NestJS guard", "Hướng dẫn NestJS guard 2", "Công nghệ mới", "Công nghệ AI"]
    names = suggest_names(labels, titles, 2)
    assert "hướng" in names[0].lower()
    assert "công" in names[1].lower()