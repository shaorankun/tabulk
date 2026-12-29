import requests

import worker as worker_mod
from config import settings
from worker import BLPOP_TIMEOUT, Worker


JOB_FIELDS = {
    "name": "embed",
    "data": '{"tabId":"t1","title":"MDN","url":"https://developer.mozilla.org"}',
}


class FakeResponse:
    def __init__(self, status_code: int) -> None:
        self.status_code = status_code


class FakeRedis:
    """Fake Redis — implements only the commands the worker uses."""

    def __init__(self, fields: dict, job_id: str = "job1") -> None:
        self.fields = fields
        self.wait: list[str] = [job_id]
        self.active: list[str] = []
        self.pushed: list[str] = []
        self.failed_zset: dict[str, int] = {}
        self.deleted: list[str] = []
        self.retry_count = 0

    def blmove(
        self,
        first_list: str,
        second_list: str,
        timeout: int,
        src: str = "RIGHT",
        dest: str = "LEFT",
    ):
        if not self.wait:
            return None
        job_id = self.wait.pop() if src == "RIGHT" else self.wait.pop(0)
        if dest == "LEFT":
            self.active.insert(0, job_id)
        else:
            self.active.append(job_id)
        return job_id

    def lrem(self, key: str, count: int, value: str) -> None:
        if key.endswith(":active") and value in self.active:
            self.active.remove(value)

    def hgetall(self, key: str) -> dict:
        return self.fields

    def delete(self, key: str) -> None:
        self.deleted.append(key)

    def incr(self, key: str) -> int:
        self.retry_count += 1
        return self.retry_count

    def lpush(self, key: str, job_id: str) -> None:
        self.pushed.append(job_id)
        self.wait.insert(0, job_id)

    def zadd(self, key: str, mapping: dict) -> None:
        self.failed_zset.update(mapping)


def test_callback_backend_connection_error_returns_false_no_raise(monkeypatch) -> None:
    def boom(*_a, **_kw):
        raise requests.ConnectionError("backend restarting")

    monkeypatch.setattr(worker_mod.requests, "post", boom)
    assert Worker(max_jobs=1).callback_backend("t1", [0.1]) is False


def test_worker_redis_socket_timeout_greater_than_blpop_timeout(monkeypatch) -> None:
    """redis-py 8 changed the socket_timeout default to 5s; if BLMOVE blocks for exactly
    the socket timeout it raises TimeoutError (a crash loop) instead of returning None."""
    captured: dict = {}
    real_from_url = worker_mod.redis.Redis.from_url

    def spy(url, **kwargs):
        captured.update(kwargs)
        return real_from_url(url, **kwargs)

    monkeypatch.setattr(worker_mod.redis.Redis, "from_url", spy)

    Worker(max_jobs=0)

    assert "socket_timeout" in captured
    assert captured["socket_timeout"] > BLPOP_TIMEOUT


def test_process_one_happy_path_cleans_hash_retry_and_active(monkeypatch) -> None:
    w = Worker(max_jobs=1)
    w.r = FakeRedis(JOB_FIELDS)
    monkeypatch.setattr(worker_mod.embedding_service, "encode", lambda _text: [0.1] * 384)
    monkeypatch.setattr(worker_mod.requests, "post", lambda *_a, **_kw: FakeResponse(200))

    assert w.process_one() == "ok"
    assert w.r.active == []
    assert "bull:embed-jobs:job1" in w.r.deleted
    assert "ai-service:retry:embed-jobs:job1" in w.r.deleted
    assert w.stats["ok"] == 1


def test_process_one_connection_error_requeues_job_instead_of_crashing(monkeypatch) -> None:
    monkeypatch.setattr(settings, "worker_retry_backoff_sec", 0.0)

    def boom(*_a, **_kw):
        raise requests.ConnectionError("backend restarting")

    w = Worker(max_jobs=1)
    w.r = FakeRedis(JOB_FIELDS)
    monkeypatch.setattr(worker_mod.requests, "post", boom)
    monkeypatch.setattr(worker_mod.embedding_service, "encode", lambda _text: [0.1] * 384)

    assert w.process_one() == "retry"
    assert w.r.pushed == ["job1"]
    assert w.r.active == []
    assert w.r.failed_zset == {}
    assert w.r.deleted == []


def test_process_one_drops_permanent_404_and_400_immediately(monkeypatch) -> None:
    monkeypatch.setattr(worker_mod.embedding_service, "encode", lambda _text: [0.1] * 384)
    for status in (404, 400):
        w = Worker(max_jobs=1)
        w.r = FakeRedis(JOB_FIELDS)
        monkeypatch.setattr(
            worker_mod.requests,
            "post",
            lambda *_a, _s=status, **_kw: FakeResponse(_s),
        )
        assert w.process_one() == "dropped"
        assert w.r.pushed == []
        assert w.r.failed_zset == {}
        assert w.r.active == []
        assert "bull:embed-jobs:job1" in w.r.deleted
        assert "ai-service:retry:embed-jobs:job1" in w.r.deleted


def test_process_one_retry_exhaustion_stores_failed_in_zset(monkeypatch) -> None:
    monkeypatch.setattr(settings, "worker_retry_backoff_sec", 0.0)
    monkeypatch.setattr(settings, "worker_retry_max", 1)
    monkeypatch.setattr(worker_mod.embedding_service, "encode", lambda _text: [0.1] * 384)
    monkeypatch.setattr(worker_mod.requests, "post", lambda *_a, **_kw: FakeResponse(500))

    w = Worker(max_jobs=2)
    w.r = FakeRedis(JOB_FIELDS)
    assert w.process_one() == "retry"
    assert w.process_one() == "failed"
    assert "job1" in w.r.failed_zset
    assert w.r.active == []
    assert "ai-service:retry:embed-jobs:job1" in w.r.deleted
    assert w.stats["failed"] == 1


def test_process_one_handles_corrupt_json_and_encode_error() -> None:
    w = Worker(max_jobs=1)
    w.r = FakeRedis({"name": "embed", "data": "{not-json"})
    assert w.process_one() == "skipped"
    assert w.r.active == []
    assert "bull:embed-jobs:job1" in w.r.deleted


def test_process_one_encode_exception_retries_without_crashing(monkeypatch) -> None:
    monkeypatch.setattr(settings, "worker_retry_backoff_sec", 0.0)

    def boom(_text):
        raise RuntimeError("encoder exploded")

    w = Worker(max_jobs=1)
    w.r = FakeRedis(JOB_FIELDS)
    monkeypatch.setattr(worker_mod.embedding_service, "encode", boom)

    assert w.process_one() == "retry"
    assert w.r.pushed == ["job1"]
    assert w.r.active == []


def test_request_stop_halts_run_loop() -> None:
    w = Worker()
    w.r = FakeRedis(JOB_FIELDS)
    w.r.wait = []
    w.request_stop()
    w.run()
    assert w.stats["ok"] == 0
