from __future__ import annotations

import re
from collections import Counter

STOPWORDS = {
    "the", "and", "for", "with", "from", "into", "over", "your", "have",
    "how", "what", "why", "when", "https", "http", "www", "com", "org",
    "using", "use", "guide", "docs", "documentation", "javascript",
}


def _distance(a: list[float], b: list[float]) -> float:
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** 0.5


def kmeans(vectors: list[list[float]], k: int = 2, max_iter: int = 10) -> list[int]:
    """Simple k-means in pure Python, init centers as farthest-first."""
    if k <= 1 or len(vectors) < k:
        raise ValueError("kmeans: k must be >= 2 with at least k vectors")
    init = [0]
    while len(init) < k:
        best, best_d = 0, -1.0
        for i, v in enumerate(vectors):
            d = min(_distance(v, vectors[t]) for t in init)
            if d > best_d:
                best, best_d = i, d
        init.append(best)
    centers = [list(vectors[t]) for t in init]

    labels = [0] * len(vectors)
    for _ in range(max_iter):
        changed = False
        new_labels: list[int] = []
        for v in vectors:
            c = min(range(k), key=lambda j: _distance(v, centers[j]))
            new_labels.append(c)
        if new_labels != labels:
            labels = new_labels
            changed = True
            for j in range(k):
                group = [vectors[i] for i, lb in enumerate(labels) if lb == j]
                if group:
                    centers[j] = [sum(x[dim] for x in group) / len(group)
                                  for dim in range(len(group[0]))]
        if not changed:
            break
    return labels


def suggest_names(labels: list[int], titles: list[str], k: int) -> list[str]:
    """Pick the token most distinctive to each cluster (selective keyword)."""
    def tokens(title: str) -> list[str]:
        words = re.findall(r"[a-z]+", title.lower())
        return [w for w in words if len(w) >= 3 and w not in STOPWORDS]

    per = [Counter() for _ in range(k)]
    for lb, title in zip(labels, titles):
        per[lb].update(tokens(title))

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