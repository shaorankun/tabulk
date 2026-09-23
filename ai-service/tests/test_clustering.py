from services.clustering import kmeans, suggest_names


def test_kmeans_tach_2_cum_ro_ri():
    vectors = [[0.0, 0.0], [0.1, 0.0], [-0.1, 0.0],
               [10.0, 10.0], [10.1, 10.0], [9.9, 10.0]]
    labels = kmeans(vectors, k=2)
    # Ít nhất tách được: 3 điểm trái xa 3 điểm phải
    assert labels[0] == labels[1] == labels[2]
    assert labels[3] == labels[4] == labels[5]
    assert labels[0] != labels[3]


def test_kmeans_labels_do_dai_bang_vectors():
    vectors = [[1.0, 2.0], [3.0, 4.0], [5.0, 6.0]]
    labels = kmeans(vectors, k=2)
    assert len(labels) == 3
    assert all(isinstance(x, int) and 0 <= x < 2 for x in labels)


def test_suggest_names_chon_token_dac_trung():
    labels = [0, 0, 1, 1]
    titles = ["Prisma schema design", "NestJS schema helper",
              "React hooks tutorial", "Vue composables guide"]
    names = suggest_names(labels, titles, 2)
    assert "schema" in names[0].lower()
    assert names[1]


def test_suggest_names_fallback_rong():
    labels = [0, 1]
    titles = ["12345", "67890"]
    names = suggest_names(labels, titles, 2)
    assert names == ["", ""]