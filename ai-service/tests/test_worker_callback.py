import requests

import worker as worker_mod
from worker import Worker


JOB_FIELDS = {
    "name": "embed",
    "data": '{"tabId":"t1","title":"MDN","url":"https://developer.mozilla.org"}',
}


class FakeRedis:
    """Redis giả — chỉ implement các lệnh worker dùng."""

    def __init__(self, fields: dict) -> None:
        self.fields = fields
        # BLPOP trả (tên list, jobId)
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


def test_callback_backend_connection_error_tra_false_khong_raise(monkeypatch) -> None:
    def boom(*_a, **_kw):
        raise requests.ConnectionError("backend đang restart")

    monkeypatch.setattr(worker_mod.requests, "post", boom)
    assert Worker(max_jobs=1).callback_backend("t1", [0.1]) is False


def test_process_one_connection_error_requeue_job_thay_vi_crash(monkeypatch) -> None:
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
