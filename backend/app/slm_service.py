from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
import json
import re
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from pydantic import BaseModel, ValidationError

from app.config import settings
from app.models import TaskModel
from app.schemas import (
    DailySummaryMetrics,
    GenerationSource,
    ParsedTaskDraft,
    SLMDailySummaryPayload,
    SLMParseTasksPayload,
    TaskPriority,
)

_HIGH_PRIORITY_RE = re.compile(r"\b(urgent|asap|high(?:\s+priority)?|critical|p0|p1)\b", re.IGNORECASE)
_LOW_PRIORITY_RE = re.compile(r"\b(low(?:\s+priority)?|later|someday|whenever|p3)\b", re.IGNORECASE)
_TOMORROW_RE = re.compile(r"\btomorrow\b", re.IGNORECASE)
_DURATION_MIN_RE = re.compile(r"\b(\d{1,3})\s*(?:mins?|minutes?|m)\b", re.IGNORECASE)
_DURATION_HR_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s*(?:hrs?|hours?|h)\b", re.IGNORECASE)
_TIME_RE = re.compile(r"\b(?:by|before|at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b", re.IGNORECASE)
_HASHTAG_RE = re.compile(r"#([a-zA-Z0-9_-]+)")
_LEADING_BULLET_RE = re.compile(r"^\s*(?:[-*]|\d+[.)])\s+")


def _strip_code_fences(content: str) -> str:
    text = content.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    return text


def _safe_zoneinfo(tz_name: str) -> ZoneInfo | timezone:
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        return timezone.utc


def _extract_due_at(segment: str, target_date: date, tz_name: str) -> datetime | None:
    match = _TIME_RE.search(segment)
    if not match:
        return None
    hour = int(match.group(1))
    minute = int(match.group(2) or "0")
    meridiem = (match.group(3) or "").lower()
    if meridiem == "pm" and hour < 12:
        hour += 12
    elif meridiem == "am" and hour == 12:
        hour = 0
    if hour > 23 or minute > 59:
        return None
    tz = _safe_zoneinfo(tz_name)
    return datetime.combine(target_date, time(hour=hour, minute=minute), tzinfo=tz)


def _extract_estimated_minutes(segment: str) -> int | None:
    min_match = _DURATION_MIN_RE.search(segment)
    if min_match:
        minutes = int(min_match.group(1))
        return max(5, min(480, minutes))

    hr_match = _DURATION_HR_RE.search(segment)
    if hr_match:
        minutes = round(float(hr_match.group(1)) * 60)
        return max(5, min(480, minutes))

    return None


def _detect_priority(segment: str) -> TaskPriority:
    if _HIGH_PRIORITY_RE.search(segment):
        return "high"
    if _LOW_PRIORITY_RE.search(segment):
        return "low"
    return "medium"


def _extract_tags(segment: str) -> list[str]:
    tags: list[str] = []
    for match in _HASHTAG_RE.findall(segment):
        cleaned = match.strip().lower()
        if cleaned and cleaned not in tags:
            tags.append(cleaned)

    lowered = segment.lower()
    keyword_tags = [
        ("pr ", "code-review"),
        ("pr#", "code-review"),
        ("pull request", "code-review"),
        ("fastapi", "backend"),
        ("backend", "backend"),
        ("api", "api"),
        ("postgres", "database"),
        ("mobile", "mobile"),
        ("expo", "mobile"),
        ("react", "frontend"),
        ("deploy", "deployment"),
        ("test", "testing"),
    ]
    for needle, tag in keyword_tags:
        if needle in lowered and tag not in tags:
            tags.append(tag)
    return tags


def parse_tasks_fallback(
    raw_text: str,
    reference_date: date,
    timezone_name: str = "UTC",
) -> list[ParsedTaskDraft]:
    """Deterministic rule-based parser used when the local SLM is unavailable or invalid."""
    segments = [
        _LEADING_BULLET_RE.sub("", part).strip()
        for part in re.split(r"[\n;]+", raw_text)
        if part.strip()
    ]
    if not segments:
        segments = [raw_text.strip()]

    drafts: list[ParsedTaskDraft] = []
    for segment in segments:
        if not segment:
            continue
        target_date = reference_date + timedelta(days=1) if _TOMORROW_RE.search(segment) else reference_date
        priority = _detect_priority(segment)
        estimated_minutes = _extract_estimated_minutes(segment)
        due_at = _extract_due_at(segment, target_date, timezone_name)
        tags = _extract_tags(segment)

        title = _HASHTAG_RE.sub("", segment).strip(" ,.-")
        title = re.sub(r"\s+", " ", title).strip()
        if not title:
            title = segment[:240]
        if len(title) > 240:
            title = title[:237] + "..."

        drafts.append(
            ParsedTaskDraft(
                title=title,
                notes=segment if segment != title else None,
                priority=priority,
                tags=tags,
                estimated_minutes=estimated_minutes,
                due_at=due_at,
                work_date=target_date,
            )
        )
    return drafts


def build_daily_summary_fallback(
    work_date: date,
    tasks: list[TaskModel],
    metrics: DailySummaryMetrics,
) -> SLMDailySummaryPayload:
    """Deterministic rollup builder used when the local SLM is unavailable or invalid."""
    completed_titles = [task.title for task in tasks if task.status == "done"]
    open_titles = [task.title for task in tasks if task.status != "done"]
    tomorrow_priorities = open_titles[:3]

    if metrics.total_tasks == 0:
        summary_markdown = f"No tasks recorded for {work_date.isoformat()}."
    else:
        pct = round(metrics.completion_rate * 100)
        summary_markdown = (
            f"Completed {metrics.completed_tasks} of {metrics.total_tasks} tasks "
            f"({pct}%) on {work_date.isoformat()}, totaling "
            f"{metrics.total_estimated_minutes_done} estimated minutes completed."
        )
        if open_titles:
            summary_markdown += f" {len(open_titles)} open item(s) remain for carryover."

    return SLMDailySummaryPayload(
        summary_markdown=summary_markdown,
        highlights=completed_titles,
        blockers_or_carryover=open_titles,
        tomorrow_priorities=tomorrow_priorities,
    )


class SLMClient:
    """Async client for OpenAI-compatible local SLM chat completions with validation & fallback."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        model_name: str | None = None,
        timeout_seconds: float | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = (base_url or settings.slm_base_url).rstrip("/")
        self.model_name = model_name or settings.slm_model_name
        self.timeout_seconds = timeout_seconds if timeout_seconds is not None else settings.slm_timeout_seconds
        self.transport = transport

    async def _request_structured_json(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        schema_cls: type[BaseModel],
    ) -> BaseModel | None:
        endpoint = f"{self.base_url}/chat/completions"
        payload: dict[str, Any] = {
            "model": self.model_name,
            "temperature": 0.1,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }

        async with httpx.AsyncClient(
            timeout=self.timeout_seconds,
            transport=self.transport,
        ) as client:
            for attempt in range(2):
                try:
                    response = await client.post(endpoint, json=payload)
                    response.raise_for_status()
                    body = response.json()
                    content = body["choices"][0]["message"]["content"]
                    cleaned = _strip_code_fences(content)
                    parsed_json = json.loads(cleaned)
                    return schema_cls.model_validate(parsed_json)
                except (httpx.TimeoutException, httpx.ConnectError):
                    return None
                except (httpx.HTTPError, KeyError, IndexError, TypeError, json.JSONDecodeError, ValidationError):
                    if attempt == 0:
                        continue
                    return None
        return None

    async def parse_tasks(
        self,
        *,
        raw_text: str,
        reference_date: date,
        timezone_name: str,
    ) -> tuple[list[ParsedTaskDraft], GenerationSource]:
        system_prompt = (
            "You extract structured work tasks from natural language into strict JSON. "
            "Respond ONLY with a JSON object matching: "
            '{"tasks":[{"title":string,"notes":string|null,"priority":"low"|"medium"|"high",'
            '"tags":[string],"estimated_minutes":integer(5..480)|null,'
            '"due_at":ISO8601 string|null,"work_date":"YYYY-MM-DD"}]}. '
            "Resolve relative dates such as 'today' and 'tomorrow' from reference_date."
        )
        user_prompt = json.dumps(
            {
                "raw_text": raw_text,
                "reference_date": reference_date.isoformat(),
                "timezone": timezone_name,
            }
        )

        validated = await self._request_structured_json(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            schema_cls=SLMParseTasksPayload,
        )
        if isinstance(validated, SLMParseTasksPayload):
            return validated.tasks, "slm"

        return parse_tasks_fallback(raw_text, reference_date, timezone_name), "fallback"

    async def generate_daily_summary(
        self,
        *,
        work_date: date,
        tasks: list[TaskModel],
        metrics: DailySummaryMetrics,
    ) -> tuple[SLMDailySummaryPayload, GenerationSource]:
        system_prompt = (
            "You write concise end-of-day engineering standup summaries in strict JSON. "
            "Respond ONLY with a JSON object matching: "
            '{"summary_markdown":string,"highlights":[string],'
            '"blockers_or_carryover":[string],"tomorrow_priorities":[string]}. '
            "Keep tomorrow_priorities to at most 3 concrete items."
        )
        task_rows = [
            {
                "title": task.title,
                "status": task.status,
                "priority": task.priority,
                "tags": task.tags,
                "estimated_minutes": task.estimated_minutes,
            }
            for task in tasks
        ]
        user_prompt = json.dumps(
            {
                "work_date": work_date.isoformat(),
                "metrics": metrics.model_dump(),
                "tasks": task_rows,
            }
        )

        validated = await self._request_structured_json(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            schema_cls=SLMDailySummaryPayload,
        )
        if isinstance(validated, SLMDailySummaryPayload):
            return validated, "slm"

        return build_daily_summary_fallback(work_date, tasks, metrics), "fallback"


def get_slm_client() -> SLMClient:
    return SLMClient()
