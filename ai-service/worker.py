"""BullMQ consumer — reads raw Redis, embeds, calls back the backend.

No BullMQ Python package is used. The Redis layout has been verified:
- bull:<queue>:wait       = LIST of jobIds (strings), tail=LEFT, head=RIGHT
- bull:<queue>:active     = LIST of in-flight jobIds
- bull:<queue>:failed     = ZSET of failed jobIds (score=timestamp ms)
- bull:<queue>:<jobId>    = HASH { name, data(JSON {tabId,title,url}), opts(JSON), timestamp }
Once embedding is done -> POST /internal/vectors/{tabId} with x-internal-key.
"""

from __future__ import annotations

import argparse
import json
import logging
import signal
import time

import redis
import requests

from config import settings
from services.embedding import embedding_service

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)

BLPOP_TIMEOUT = 5
# redis-py >= 8 defaults to socket_timeout=5s: if BLMOVE blocks until the socket
# timeout it raises TimeoutError -> crash-loop. The socket timeout must be greater
# than the server wait time so the server returns nil before the client cuts. See redis-py#2807.
REDIS_SOCKET_TIMEOUT = 10
PERMANENT_DROP_STATUSES = {400, 404, 422}
MAX_BACKOFF_SEC = 30.0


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
        self._stop = False
        self.r = redis.Redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_timeout=REDIS_SOCKET_TIMEOUT,
        )
        self.queue_prefix = f"bull:{settings.queue_name}:"
        self.wait_key = f"{self.queue_prefix}wait"
        self.active_key = f"{self.queue_prefix}active"
        self.failed_key = f"{self.queue_prefix}failed"
        self.retry_prefix = f"ai-service:retry:{settings.queue_name}:"
        self.backend = settings.backend_url.rstrip("/")
        self.stats = {"ok": 0, "failed": 0, "skipped": 0, "embed_seconds": 0.0}

    def request_stop(self, *_args) -> None:
        self._stop = True

    def post_vector(self, tab_id: str, vector: list[float]) -> str:
        try:
            r = requests.post(
                f"{self.backend}/internal/vectors/{tab_id}",
                json={"vector": vector},
                headers={"x-internal-key": settings.internal_api_key},
                timeout=10,
            )
        except requests.RequestException as e:
            logger.warning("callback backend failed tab %s: %s", tab_id, e)
            return "retry"
        if r.status_code == 200:
            return "ok"
        if r.status_code in PERMANENT_DROP_STATUSES:
            logger.warning("callback backend permanent %s tab %s — dropping job", r.status_code, tab_id)
            return "drop"
        logger.warning("callback backend HTTP %s tab %s — will retry", r.status_code, tab_id)
        return "retry"

    def callback_backend(self, tab_id: str, vector: list[float]) -> bool:
        return self.post_vector(tab_id, vector) == "ok"

    def _finish_active(self, job_id: str) -> None:
        self.r.lrem(self.active_key, 1, job_id)

    def process_one(self) -> str:
        # Bull pushes new jobs with LPUSH (tail=LEFT) and pops from RIGHT (head=RIGHT).
        job_id = self.r.blmove(self.wait_key, self.active_key, BLPOP_TIMEOUT, "RIGHT", "LEFT")
        if job_id is None:
            return "timeout"

        job_key = f"{self.queue_prefix}{job_id}"
        fields = self.r.hgetall(job_key)
        if not fields:
            self._finish_active(job_id)
            return "missing"

        try:
            name, data = parse_job(fields)
            if not isinstance(data, dict):
                raise ValueError("job data must be an object")
        except (KeyError, json.JSONDecodeError, TypeError, ValueError) as e:
            logger.warning("corrupt job %s: %s", job_id, e)
            self.r.delete(job_key)
            self.r.delete(f"{self.retry_prefix}{job_id}")
            self._finish_active(job_id)
            self.stats["skipped"] += 1
            return "skipped"

        if (
            name != "embed"
            or "tabId" not in data
            or not isinstance(data.get("title"), str)
            or not isinstance(data.get("url"), str)
        ):
            self.r.delete(job_key)
            self.r.delete(f"{self.retry_prefix}{job_id}")
            self._finish_active(job_id)
            self.stats["skipped"] += 1
            return "skipped"

        t0 = time.perf_counter()
        try:
            vector = embedding_service.encode(build_text(data["title"], data["url"]))
        except Exception as e:
            logger.exception("embedding failed for job %s: %s", job_id, e)
            return self._retry_or_fail(job_id)
        status = self.post_vector(data["tabId"], vector)
        self.stats["embed_seconds"] += time.perf_counter() - t0

        if status == "ok":
            self.r.delete(job_key)
            self.r.delete(f"{self.retry_prefix}{job_id}")
            self._finish_active(job_id)
            self.stats["ok"] += 1
            return "ok"
        if status == "drop":
            self.r.delete(job_key)
            self.r.delete(f"{self.retry_prefix}{job_id}")
            self._finish_active(job_id)
            self.stats["skipped"] += 1
            return "dropped"
        return self._retry_or_fail(job_id)

    def _retry_or_fail(self, job_id: str) -> str:
        retry_key = f"{self.retry_prefix}{job_id}"
        n = self.r.incr(retry_key)
        if n <= settings.worker_retry_max:
            delay = min(settings.worker_retry_backoff_sec * (2 ** (n - 1)), MAX_BACKOFF_SEC)
            if delay > 0:
                time.sleep(delay)
            # Re-enqueue at the FIFO tail (LEFT) so fresher jobs are not starved.
            self.r.lpush(self.wait_key, job_id)
            self._finish_active(job_id)
            return "retry"
        self.r.zadd(self.failed_key, {job_id: int(time.time() * 1000)})
        self.r.delete(retry_key)
        self._finish_active(job_id)
        self.stats["failed"] += 1
        return "failed"

    def run(self) -> None:
        try:
            signal.signal(signal.SIGTERM, self.request_stop)
            signal.signal(signal.SIGINT, self.request_stop)
        except ValueError:
            # signal handlers can only be registered on the main thread
            pass
        logger.info(
            "worker start queue=%s backend=%s max_jobs=%s",
            settings.queue_name, self.backend, self.max_jobs,
        )
        done = 0
        while not self._stop and (self.max_jobs is None or done < self.max_jobs):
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
    parser.add_argument(
        "--max-jobs",
        type=int,
        default=None,
        help="Process at most N jobs and exit (benchmark/smoke); runs indefinitely by default",
    )
    args = parser.parse_args()
    Worker(max_jobs=args.max_jobs).run()


if __name__ == "__main__":
    main()