import json

import pytest

from fbchat_v2._features._thread import _all_thread_data as threads


def test_thread_query_defaults():
    assert threads._normalize_thread_query() == (50, None, ["INBOX"])


def test_thread_query_accepts_cursor_and_multiple_tags():
    assert threads._normalize_thread_query(25, "1710000000", ["INBOX", "ARCHIVED"]) == (
        25,
        "1710000000",
        ["INBOX", "ARCHIVED"],
    )


@pytest.mark.parametrize("limit", [0, 51, -1, True, "20", None])
def test_thread_query_rejects_invalid_limit(limit):
    with pytest.raises(ValueError, match="limit"):
        threads._normalize_thread_query(limit)


@pytest.mark.parametrize("cursor", ["", "  ", "bad\nvalue", "x" * 129])
def test_thread_query_rejects_invalid_cursor(cursor):
    with pytest.raises(ValueError, match="cursor"):
        threads._normalize_thread_query(20, cursor)


@pytest.mark.parametrize("tags", [[], "INBOX", [""], [1]])
def test_thread_query_rejects_invalid_tags(tags):
    with pytest.raises(ValueError, match="tags"):
        threads._normalize_thread_query(20, None, tags)


def test_build_form_passes_pagination_to_graphql(monkeypatch):
    monkeypatch.setattr(threads, "formAll", lambda _session, requireGraphql=False: {})
    form = threads._build_form(
        {"cookieFacebook": "test"},
        limit=17,
        before="1710000000",
        tags=["INBOX", "ARCHIVED"],
    )
    query = json.loads(form["queries"])["o0"]["query_params"]
    assert query["limit"] == 17
    assert query["before"] == "1710000000"
    assert query["tags"] == ["INBOX", "ARCHIVED"]
