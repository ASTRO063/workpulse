import json

import httpx

from app.main import app
from app.slm_service import SLMClient, get_slm_client


def _slm_chat_response(content: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "id": "chatcmpl-test",
            "object": "chat.completion",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": content}}],
        },
    )


def test_parse_task_slm_success_and_auto_save(client):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/chat/completions")
        body = json.loads(request.content)
        assert body["temperature"] == 0.1
        assert body["response_format"] == {"type": "json_object"}
        return _slm_chat_response(
            json.dumps(
                {
                    "tasks": [
                        {
                            "title": "Review PR #42",
                            "notes": None,
                            "priority": "high",
                            "tags": ["code-review"],
                            "estimated_minutes": 30,
                            "due_at": "2026-12-02T16:00:00+05:30",
                            "work_date": "2026-12-02",
                        }
                    ]
                }
            )
        )

    transport = httpx.MockTransport(handler)
    app.dependency_overrides[get_slm_client] = lambda: SLMClient(
        base_url="http://mock-slm/v1",
        transport=transport,
    )

    try:
        res = client.post(
            "/ai/parse-task",
            json={
                "raw_text": "Review PR #42 before 4pm today urgent",
                "reference_date": "2026-12-02",
                "timezone": "Asia/Kolkata",
                "auto_save": True,
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["source"] == "slm"
        assert len(data["tasks"]) == 1
        assert data["tasks"][0]["title"] == "Review PR #42"
        assert len(data["saved_tasks"]) == 1
        assert data["saved_tasks"][0]["work_date"] == "2026-12-02"
    finally:
        app.dependency_overrides.pop(get_slm_client, None)


def test_parse_task_retries_once_on_invalid_json_then_succeeds(client):
    attempts = {"count": 0}

    def handler(_: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        if attempts["count"] == 1:
            return _slm_chat_response("NOT VALID JSON {{{")
        return _slm_chat_response(
            json.dumps(
                {
                    "tasks": [
                        {
                            "title": "Draft deployment checklist",
                            "notes": None,
                            "priority": "medium",
                            "tags": ["deployment"],
                            "estimated_minutes": 45,
                            "due_at": None,
                            "work_date": "2026-12-03",
                        }
                    ]
                }
            )
        )

    transport = httpx.MockTransport(handler)
    app.dependency_overrides[get_slm_client] = lambda: SLMClient(
        base_url="http://mock-slm/v1",
        transport=transport,
    )

    try:
        res = client.post(
            "/ai/parse-task",
            json={
                "raw_text": "Draft deployment checklist tomorrow 45m",
                "reference_date": "2026-12-02",
                "timezone": "Asia/Kolkata",
                "auto_save": False,
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert attempts["count"] == 2
        assert data["source"] == "slm"
        assert data["saved_tasks"] == []
        assert data["tasks"][0]["work_date"] == "2026-12-03"
    finally:
        app.dependency_overrides.pop(get_slm_client, None)


def test_parse_task_fallback_when_slm_unreachable(client):
    def handler(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("Connection refused")

    transport = httpx.MockTransport(handler)
    app.dependency_overrides[get_slm_client] = lambda: SLMClient(
        base_url="http://127.0.0.1:59999/v1",
        transport=transport,
    )

    try:
        res = client.post(
            "/ai/parse-task",
            json={
                "raw_text": "Fix FastAPI auth urgent 90m; Clean docs later tomorrow",
                "reference_date": "2026-12-02",
                "timezone": "Asia/Kolkata",
                "auto_save": False,
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["source"] == "fallback"
        assert len(data["tasks"]) == 2
        assert data["tasks"][0]["priority"] == "high"
        assert data["tasks"][0]["estimated_minutes"] == 90
        assert data["tasks"][0]["work_date"] == "2026-12-02"
        assert data["tasks"][1]["priority"] == "low"
        assert data["tasks"][1]["work_date"] == "2026-12-03"
    finally:
        app.dependency_overrides.pop(get_slm_client, None)


def test_parse_task_fallback_after_invalid_json_retry(client):
    attempts = {"count": 0}

    def handler(_: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        return _slm_chat_response('{"tasks": [{"title": "Missing work_date"}]}')

    transport = httpx.MockTransport(handler)
    app.dependency_overrides[get_slm_client] = lambda: SLMClient(
        base_url="http://mock-slm/v1",
        transport=transport,
    )

    try:
        res = client.post(
            "/ai/parse-task",
            json={
                "raw_text": "Write unit tests asap 30m",
                "reference_date": "2026-12-02",
                "timezone": "UTC",
                "auto_save": False,
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert attempts["count"] == 2
        assert data["source"] == "fallback"
        assert data["tasks"][0]["priority"] == "high"
        assert data["tasks"][0]["estimated_minutes"] == 30
    finally:
        app.dependency_overrides.pop(get_slm_client, None)


def test_daily_summary_slm_and_fallback_upsert(client):
    # Seed tasks for 2026-12-02
    client.post(
        "/tasks",
        json={
            "title": "Completed FastAPI task CRUD endpoints",
            "status": "done",
            "estimated_minutes": 120,
            "work_date": "2026-12-02",
        },
    )
    client.post(
        "/tasks",
        json={
            "title": "Verified PostgreSQL migrations",
            "status": "done",
            "estimated_minutes": 60,
            "work_date": "2026-12-02",
        },
    )
    client.post(
        "/tasks",
        json={
            "title": "Finalize mobile LAN environment config",
            "status": "todo",
            "estimated_minutes": 45,
            "work_date": "2026-12-02",
        },
    )

    # First run with SLM available
    def slm_handler(_: httpx.Request) -> httpx.Response:
        return _slm_chat_response(
            json.dumps(
                {
                    "summary_markdown": "Completed 2 of 3 planned tasks today.",
                    "highlights": [
                        "Completed FastAPI task CRUD endpoints",
                        "Verified PostgreSQL migrations",
                    ],
                    "blockers_or_carryover": ["Finalize mobile LAN environment config"],
                    "tomorrow_priorities": ["Finalize mobile LAN environment config"],
                }
            )
        )

    app.dependency_overrides[get_slm_client] = lambda: SLMClient(
        base_url="http://mock-slm/v1",
        transport=httpx.MockTransport(slm_handler),
    )

    try:
        res_slm = client.post("/ai/daily-summary", json={"work_date": "2026-12-02"})
        assert res_slm.status_code == 200
        slm_data = res_slm.json()
        assert slm_data["generation_source"] == "slm"
        assert slm_data["metrics"]["total_tasks"] == 3
        assert slm_data["metrics"]["completed_tasks"] == 2
        assert slm_data["metrics"]["total_estimated_minutes_done"] == 180
        log_id = slm_data["id"]

        # Second run with SLM timed out -> upserts same daily_logs row with fallback
        def timeout_handler(_: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("SLM timed out")

        app.dependency_overrides[get_slm_client] = lambda: SLMClient(
            base_url="http://mock-slm/v1",
            transport=httpx.MockTransport(timeout_handler),
        )
        res_fb = client.post("/ai/daily-summary", json={"work_date": "2026-12-02"})
        assert res_fb.status_code == 200
        fb_data = res_fb.json()
        assert fb_data["id"] == log_id
        assert fb_data["generation_source"] == "fallback"
        assert set(fb_data["highlights"]) == {
            "Completed FastAPI task CRUD endpoints",
            "Verified PostgreSQL migrations",
        }
        assert fb_data["blockers_or_carryover"] == ["Finalize mobile LAN environment config"]
        assert fb_data["tomorrow_priorities"] == ["Finalize mobile LAN environment config"]

        # GET endpoint returns saved rollup
        res_get = client.get("/ai/daily-summary/2026-12-02")
        assert res_get.status_code == 200
        assert res_get.json()["generation_source"] == "fallback"
    finally:
        app.dependency_overrides.pop(get_slm_client, None)
