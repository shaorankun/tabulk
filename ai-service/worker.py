"""BullMQ consumer — reads raw Redis, embeds, calls back the backend.

No BullMQ Python package is used. The Redis layout has been verified:
- bull:<queue>:wait       = LIST of jobIds (strings)
- bull:<queue>:<jobId>    = HASH { name, data(JSON {tabId,title,url}), opts(JSON), timestamp }
Once embedding is done -> POST /internal/vectors/{tabId} with x-internal-key.
"""

import argparse
import json
import logging
import time

import redis
import requests

from config import settings
from services.embedding import embedding_service

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)

BLPOP_TIMEOUT = 5
# redis-py >= 8 defaults to socket_timeout=5s: if BLPOP blocks until the socket
# timeout it raises TimeoutError -> crash-loop. The socket timeout must be greater
# than the server wait time so the server returns nil before the client cuts. See redis-py#2807.
REDIS_SOCKET_TIMEOUT = 10


def parse_job(fields: dict) -> tuple[str, dict]:
    """fields = HGETALL hash BullMQ -> (name, data)."""
    name = fields["name"]
    data = json.loads(fields["data"])
    return name, data


def build_text(title: str, url: str) -> str:
    return f"{title} {url}"


class Worker:
    def __init__(self, max_jobs: int | None = None) -> None:
        self.max_jobs = max_jobs
        self.r = redis.Redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_timeout=REDIS_SOCKET_TIMEOUT,
        )
        self.queue_prefix = f"bull:{settings.queue_name}:"
        self.wait_key = f"{self.queue_prefix}wait"
        self.failed_key = f"{self.queue_prefix}failed"
        self.retry_prefix = f"ai-service:retry:{settings.queue_name}:"
        self.backend = settings.backend_url.rstrip("/")
        self.stats = {"ok": 0, "failed": 0, "skipped": 0, "embed_seconds": 0.0}

    def callback_backend(self, tab_id: str, vector: list[float]) -> bool:
        try:
            r = requests.post(
                f"{self.backend}/internal/vectors/{tab_id}",
                json={"vector": vector},
                headers={"x-internal-key": settings.internal_api_key},
                timeout=10,
            )
        except requests.RequestException as e:
            # Backend restart / network error -> return False so process_one goes
            # through _retry_or_fail (if it raised instead, the job just popped by
            # BLPOP would be lost and could not be retried).
            logger.warning("callback backend lỗi tab %s: %s", tab_id, e)
            return False
        return r.status_code == 200

    def process_one(self) -> str:
        item = self.r.blpop(self.wait_key, timeout=BLPOP_TIMEOUT)
        if item is None:
            return "timeout"

        _, job_id = item
        job_key = f"{self.queue_prefix}{job_id}"
        fields = self.r.hgetall(job_key)
        if not fields:
            return "missing"

        name, data = parse_job(fields)
        if name != "embed" or "tabId" not in data:
            self.r.delete(job_key)
            self.stats["skipped"] += 1
            return "skipped"

        t0 = time.perf_counter()
        vector = embedding_service.encode(build_text(data["title"], data["url"]))
        ok = self.callback_backend(data["tabId"], vector)
        self.stats["embed_seconds"] += time.perf_counter() - t0

        if ok:
            self.r.delete(job_key)
            self.r.delete(f"{self.retry_prefix}{job_id}")
            self.stats["ok"] += 1
            return "ok"
        return self._retry_or_fail(job_id)

    def _retry_or_fail(self, job_id: str) -> str:
        retry_key = f"{self.retry_prefix}{job_id}"
        n = self.r.incr(retry_key)
        if n <= settings.worker_retry_max:
            self.r.lpush(self.wait_key, job_id)
            return "retry"
        self.r.rpush(self.failed_key, job_id)
        self.r.delete(retry_key)
        self.stats["failed"] += 1
        return "failed"

    def run(self) -> None:
        logger.info(
            "worker start queue=%s backend=%s max_jobs=%s",
            settings.queue_name, self.backend, self.max_jobs,
        )
        done = 0
        while self.max_jobs is None or done < self.max_jobs:
            result = self.process_one()
            if result == "timeout":
                continue
            done += 1
            if done % 10 == 0:
                self._log_progress()
        self._log_summary()

    def _log_progress(self) -> None:
        s = self.stats
        rate = s["ok"] / s["embed_seconds"] if s["embed_seconds"] else 0
        logger.info(
            "progress ok=%d failed=%d skipped=%d rate=%.1f tabs/s",
            s["ok"], s["failed"], s["skipped"], rate,
        )

    def _log_summary(self) -> None:
        s = self.stats
        rate = s["ok"] / s["embed_seconds"] if s["embed_seconds"] else 0
        avg_ms = s["embed_seconds"] / max(s["ok"], 1) * 1000
        logger.info(
            "DONE ok=%d failed=%d skipped=%d avg=%.1fms/embed rate=%.1f tabs/s",
            s["ok"], s["failed"], s["skipped"], avg_ms, rate,
        )
        print(json.dumps({
            "ok": s["ok"], "failed": s["failed"], "skipped": s["skipped"],
            "avg_ms_per_embed": round(avg_ms, 1), "tabs_per_sec": round(rate, 1),
        }))


def main() -> None:
    parser = argparse.ArgumentParser(description="Tab Manager AI worker")
    parser.add_argument("--max-jobs", type=int, default=None,
                        help="Xử lý tối đa N job rồi thoát (benchmark/smoke); mặc định chạy vô hạn")
    args = parser.parse_args()
    Worker(max_jobs=args.max_jobs).run()


if __name__ == "__main__":
    main()