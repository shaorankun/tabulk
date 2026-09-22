import pytest

from worker import build_text, parse_job


def test_parse_job_theo_dung_redis_layout_bullmq() -> None:
    # Copy nguyên dạng HGETALL đo được từ Redis thật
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


def test_build_text_gop_title_va_url() -> None:
    assert build_text("MDN", "https://developer.mozilla.org") == "MDN https://developer.mozilla.org"


def test_parse_job_thieu_data_raise() -> None:
    with pytest.raises(KeyError):
        parse_job({"name": "embed"})