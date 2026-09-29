import requests

import worker as worker_mod
from worker import BLPOP_TIMEOUT, Worker


JOB_FIELDS = {
    "name": "embed",
    "data": '{"tabId":"t1","title":"MDN","url":"https://developer.mozilla.org"}',
}


class FakeRedis:
    """Fake Redis — implements only the commands the worker uses."""

    def __init__(self, fields: dict) -> None:
        self.fields = fields
        # BLPOP returns (list name, jobId)
        self.wait: list[tuple[str, str]] = [("bull:embed-jobs:wait", "job1")]
        self.pushed: list[str] = []
        self.failed: list[str] = []
        self.deleted: list[str] = []
        self.retry_count = 0

    def blpop(self, key: str, timeout: int):
        return self.wait.pop(0) if self.wait else None

    def hgetall(self, key: str) -> dict:
        return self.fields

    def delete(self, key: str) -> None:
        self.deleted.append(key)

    def incr(self, key: str) -> int:
        self.retry_count += 1
        return self.retry_count

    def lpush(self, key: str, job_id: str) -> None:
        self.pushed.append(job_id)

    def rpush(self, key: str, job_id: str) -> None:
        self.failed.append(job_id)


def test_callback_backend_connection_error_returns_false_no_raise(monkeypatch) -> None:
    def boom(*_a, **_kw):
        raise requests.ConnectionError("backend đang restart")

    monkeypatch.setattr(worker_mod.requests, "post", boom)
    assert Worker(max_jobs=1).callback_backend("t1", [0.1]) is False


def test_worker_redis_socket_timeout_greater_than_blpop_timeout(monkeypatch) -> None:
    """redis-py 8 changed the socket_timeout default to 5s; if BLPOP blocks for exactly
    the socket timeout it raises TimeoutError (a crash loop) instead of returning None.
    Requires socket_timeout > BLPOP timeout so the server returns nil before the client times out."""
    captured: dict = {}
    real_from_url = worker_mod.redis.Redis.from_url

    def spy(url, **kwargs):
        captured.update(kwargs)
        return real_from_url(url, **kwargs)

    monkeypatch.setattr(worker_mod.redis.Redis, "from_url", spy)

    Worker(max_jobs=0)

    assert "socket_timeout" in captured
    assert captured["socket_timeout"] > BLPOP_TIMEOUT


def test_process_one_connection_error_requeues_job_instead_of_crashing(monkeypatch) -> None:
    def boom(*_a, **_kw):
        raise requests.ConnectionError("backend đang restart")

    w = Worker(max_jobs=1)
    w.r = FakeRedis(JOB_FIELDS)
    monkeypatch.setattr(worker_mod.requests, "post", boom)
    monkeypatch.setattr(worker_mod.embedding_service, "encode", lambda _text: [0.1] * 384)

    assert w.process_one() == "retry"
    assert w.r.pushed == ["job1"]
    assert w.r.failed == []
    assert w.r.deleted == []
