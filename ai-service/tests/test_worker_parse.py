import pytest

from worker import build_text, parse_job


def test_parse_job_matches_actual_bullmq_redis_layout() -> None:
    # Copied verbatim from a real HGETALL captured off Redis
    fields = {
        "data": '{"tabId":"cmucjx1uh000d2lp6shvxst7k","title":"MDN","url":"https://developer.mozilla.org"}',
        "name": "embed",
        "priority": "0",
        "delay": "0",
        "opts": '{"attempts":1,"delay":0,"timestamp":1790074129065}',
        "timestamp": "1790074129065",
    }
    name, data = parse_job(fields)
    assert name == "embed"
    assert data == {
        "tabId": "cmucjx1uh000d2lp6shvxst7k",
        "title": "MDN",
        "url": "https://developer.mozilla.org",
    }


def test_build_text_joins_title_and_url() -> None:
    assert build_text("MDN", "https://developer.mozilla.org") == "MDN https://developer.mozilla.org"


def test_parse_job_missing_data_raises() -> None:
    with pytest.raises(KeyError):
        parse_job({"name": "embed"})