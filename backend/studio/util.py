"""Shared helpers: SSE encoding, engine HTTP access, small utilities."""

from __future__ import annotations

import json
from typing import Any, AsyncIterator

import httpx
from fastapi.responses import StreamingResponse


def sse_response(events: AsyncIterator[dict]) -> StreamingResponse:
    async def encoded() -> AsyncIterator[str]:
        async for event in events:
            yield f"data: {json.dumps(event)}\n\n"

    return StreamingResponse(
        encoded(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


async def sse_lines(response: httpx.Response) -> AsyncIterator[dict]:
    """Parse `data: {...}` SSE lines from a streaming httpx response."""
    async for line in response.aiter_lines():
        if not line or not line.startswith("data: "):
            continue
        payload = line[6:]
        try:
            yield json.loads(payload)
        except json.JSONDecodeError:
            continue


def human_size(num: float | None) -> str:
    if num is None:
        return "—"
    value = float(num)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024 or unit == "TB":
            return f"{value:.0f} {unit}" if unit == "B" else f"{value:.1f} {unit}"
        value /= 1024
    return f"{value:.1f} TB"


def now_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def clean_error(exc: BaseException) -> str:
    text = str(exc).strip()
    return text or exc.__class__.__name__


def merge_event(base: dict, extra: dict[str, Any]) -> dict:
    out = dict(base)
    out.update(extra)
    return out
