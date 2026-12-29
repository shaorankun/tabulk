from __future__ import annotations

import math
import re
from collections import Counter

import numpy as np
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score

MIN_SILHOUETTE = 0.2

STOPWORDS = {
    "the", "and", "for", "with", "from", "into", "over", "your", "have",
    "how", "what", "why", "when", "https", "http", "www", "com", "org",
    "using", "use", "guide", "docs", "documentation", "javascript",
    "voi", "cua", "va", "cho", "cac", "mot", "khi", "trong", "khong",
    "duoc", "ban", "la", "nay", "thi", "nhu", "nhung", "cach", "nguoi",
    "moi", "sau", "truoc",
    "với", "của", "và", "cho", "các", "một", "khi", "trong", "không",
    "được", "bạn", "là", "này", "thì", "như", "nhưng", "cách", "người",
    "mới", "sau", "trước",
}


def kmeans(
    vectors: list[list[float]] | np.ndarray,
    k: int = 2,
    n_init: int = 10,
    random_state: int = 0,
) -> list[int]:
    """KMeans via scikit-learn (k-means++ init, deterministic)."""
    if k <= 1 or len(vectors) < k:
        raise ValueError("kmeans: k must be >= 2 with at least k vectors")
    arr = vectors if isinstance(vectors, np.ndarray) else np.asarray(vectors, dtype=float)
    model = KMeans(n_clusters=k, n_init=n_init, random_state=random_state)
    labels = model.fit_predict(arr)
    return [int(x) for x in labels]


def allocate_k(vectors: list[list[float]], k_max: int = 8) -> tuple[list[int], int]:
    """Chooses K automatically in 2..k_max via silhouette; returns (labels, k) — k=0 = no-split."""
    n = len(vectors)
    max_k = min(k_max, n // 2)
    if max_k < 2:
        return [0] * n, 0
    arr = np.asarray(vectors, dtype=float)
    best_labels: list[int] = [0] * n
    best_k = 0
    best_silh = -1.0
    for k in range(2, max_k + 1):
        labels = kmeans(arr, k)
        if len(set(labels)) < 2:
            continue
        silh = float(silhouette_score(arr, labels))
        if math.isnan(silh) or silh <= best_silh:
            continue
        best_silh, best_k, best_labels = silh, k, labels
    if best_k < 2 or best_silh < MIN_SILHOUETTE:
        return [0] * n, 0
    return best_labels, best_k


def tokenize(title: str) -> list[str]:
    words = re.findall(r"[\w\u00E0-\u1EF9]+", title.lower())
    return [w for w in words if len(w) >= 3 and w not in STOPWORDS]


def suggest_names(labels: list[int], titles: list[str], k: int) -> list[str]:
    """Pick the token most distinctive to each cluster (selective keyword)."""
    per = [Counter() for _ in range(k)]
    for lb, title in zip(labels, titles):
        per[lb].update(tokenize(title))

    names: list[str] = []
    for j in range(k):
        others = Counter()
        for m in range(k):
            if m != j:
                others.update(per[m])
        best_word, best_score = "", -1.0
        for word, count in per[j].items():
            score = count / (1 + others[word])
            if score > best_score:
                best_word, best_score = word, score
        if best_score >= 1.0:
            names.append(best_word.capitalize())
        else:
            names.append("")
    return names