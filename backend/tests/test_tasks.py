from datetime import datetime, timedelta, timezone


def test_create_and_list_tasks_sorted_and_filtered(client):
    r1 = client.post(
        "/tasks",
        json={
            "title": "Low priority cleanup",
            "priority": "low",
            "tags": ["Chore", "chore"],
            "estimated_minutes": 15,
            "work_date": "2026-12-02",
        },
    )
    assert r1.status_code == 201
    low_task = r1.json()
    assert low_task["tags"] == ["chore"]
    assert low_task["status"] == "todo"
    assert low_task["completed_at"] is None

    r2 = client.post(
        "/tasks",
        json={
            "title": "High priority auth middleware",
            "priority": "high",
            "tags": ["backend", "API"],
            "estimated_minutes": 90,
            "due_at": "2026-12-02T11:00:00+05:30",
            "work_date": "2026-12-02",
        },
    )
    assert r2.status_code == 201
    high_task = r2.json()
    assert high_task["tags"] == ["backend", "api"]
    # Verify stored due_at is UTC (+05:30 11:00 -> 05:30 UTC)
    parsed_due = datetime.fromisoformat(high_task["due_at"])
    assert parsed_due.utcoffset() == timedelta(0)
    assert parsed_due.hour == 5 and parsed_due.minute == 30

    r3 = client.post(
        "/tasks",
        json={
            "title": "Medium docs update",
            "priority": "medium",
            "work_date": "2026-12-02",
        },
    )
    assert r3.status_code == 201

    # Different work_date task should not appear when filtering for 2026-12-02
    r4 = client.post(
        "/tasks",
        json={
            "title": "Tomorrow task",
            "priority": "high",
            "work_date": "2026-12-03",
        },
    )
    assert r4.status_code == 201

    res = client.get("/tasks", params={"work_date": "2026-12-02"})
    assert res.status_code == 200
    items = res.json()
    assert [item["priority"] for item in items] == ["high", "medium", "low"]

    # Filter by priority & status
    res_high = client.get("/tasks", params={"work_date": "2026-12-02", "priority": "high", "status": "todo"})
    assert res_high.status_code == 200
    assert len(res_high.json()) == 1
    assert res_high.json()[0]["id"] == high_task["id"]


def test_patch_task_status_transitions_and_404(client):
    created = client.post(
        "/tasks",
        json={"title": "Implement endpoints", "work_date": "2026-12-02"},
    ).json()
    task_id = created["id"]

    # Move to in_progress
    res_prog = client.patch(f"/tasks/{task_id}", json={"status": "in_progress"})
    assert res_prog.status_code == 200
    assert res_prog.json()["status"] == "in_progress"
    assert res_prog.json()["completed_at"] is None

    # Move to done -> completed_at populated
    res_done = client.patch(f"/tasks/{task_id}", json={"status": "done"})
    assert res_done.status_code == 200
    assert res_done.json()["status"] == "done"
    assert res_done.json()["completed_at"] is not None

    # Move back to todo -> completed_at cleared
    res_todo = client.patch(f"/tasks/{task_id}", json={"status": "todo"})
    assert res_todo.status_code == 200
    assert res_todo.json()["status"] == "todo"
    assert res_todo.json()["completed_at"] is None

    # Missing ID returns 404
    res_missing = client.patch("/tasks/non-existent-id", json={"title": "Nope"})
    assert res_missing.status_code == 404


def test_delete_task_and_404(client):
    created = client.post(
        "/tasks",
        json={"title": "Temporary task", "work_date": "2026-12-02"},
    ).json()
    task_id = created["id"]

    del_res = client.delete(f"/tasks/{task_id}")
    assert del_res.status_code == 204

    del_again = client.delete(f"/tasks/{task_id}")
    assert del_again.status_code == 404


def test_carryover_moves_only_incomplete_tasks(client):
    t_todo = client.post(
        "/tasks",
        json={"title": "Unfinished task 1", "status": "todo", "work_date": "2026-12-01"},
    ).json()
    t_prog = client.post(
        "/tasks",
        json={"title": "Unfinished task 2", "status": "in_progress", "work_date": "2026-12-01"},
    ).json()
    t_done = client.post(
        "/tasks",
        json={"title": "Finished task", "status": "done", "work_date": "2026-12-01"},
    ).json()

    carry_res = client.post(
        "/tasks/carryover",
        json={"from_date": "2026-12-01", "to_date": "2026-12-02"},
    )
    assert carry_res.status_code == 200
    body = carry_res.json()
    assert body["moved_count"] == 2
    assert set(body["task_ids"]) == {t_todo["id"], t_prog["id"]}

    dec1_tasks = client.get("/tasks", params={"work_date": "2026-12-01"}).json()
    assert [t["id"] for t in dec1_tasks] == [t_done["id"]]

    dec2_tasks = client.get("/tasks", params={"work_date": "2026-12-02"}).json()
    assert {t["id"] for t in dec2_tasks} == {t_todo["id"], t_prog["id"]}
