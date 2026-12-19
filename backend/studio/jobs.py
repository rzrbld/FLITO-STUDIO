"""Job history persisted as JSON files under the data directory."""

from __future__ import annotations

import json
import shutil
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def new_job_id() -> str:
    return f"{datetime.now().strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}"


@dataclass
class Job:
    id: str
    created_at: str
    model_id: str
    model_name: str
    device: str | None = None
    params: dict[str, Any] = field(default_factory=dict)
    preprocess: dict[str, Any] = field(default_factory=dict)
    input_file: str | None = None
    preview_file: str | None = None
    result_id: str | None = None
    engine_model_id: str | None = None
    session_id: str | None = None
    spz_file: str | None = None
    ply_file: str | None = None
    spz_size_bytes: int | None = None
    ply_size_bytes: int | None = None
    timings: dict[str, Any] = field(default_factory=dict)
    mesh_versions: list[dict[str, Any]] = field(default_factory=list)
    active_version: str | None = None
    status: str = "generated"
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Job":
        allowed = set(cls.__dataclass_fields__)
        return cls(**{key: value for key, value in data.items() if key in allowed})

    def active_mesh(self) -> dict[str, Any] | None:
        for version in self.mesh_versions:
            if version["id"] == self.active_version:
                return version
        return self.mesh_versions[-1] if self.mesh_versions else None


class JobStore:
    def __init__(self, root: Path) -> None:
        self.root = root

    def _dir(self, job_id: str) -> Path:
        return self.root / job_id

    def _file(self, job_id: str) -> Path:
        return self._dir(job_id) / "job.json"

    def path(self, job_id: str) -> Path:
        return self._dir(job_id)

    def create(self, job: Job) -> Job:
        self._dir(job.id).mkdir(parents=True, exist_ok=True)
        self.save(job)
        return job

    def save(self, job: Job) -> None:
        self._file(job.id).write_text(json.dumps(job.to_dict(), indent=2))

    def get(self, job_id: str) -> Job:
        path = self._file(job_id)
        if not path.exists():
            raise KeyError(job_id)
        return Job.from_dict(json.loads(path.read_text()))

    def list(self) -> list[Job]:
        jobs: list[Job] = []
        for path in sorted(self.root.glob("*/job.json"), reverse=True):
            try:
                jobs.append(Job.from_dict(json.loads(path.read_text())))
            except Exception:
                continue
        return jobs

    def delete(self, job_id: str) -> None:
        shutil.rmtree(self._dir(job_id), ignore_errors=True)

    def version(self, job: Job, version_id: str | None = None) -> dict[str, Any]:
        target = version_id or job.active_version
        for version in job.mesh_versions:
            if version["id"] == target:
                return version
        raise KeyError(target or "<none>")

    def version_path(self, job: Job, version_id: str | None = None) -> Path:
        return self._dir(job.id) / self.version(job, version_id)["file"]

    def file(self, job_id: str, name: str) -> Path:
        return self._dir(job_id) / Path(name).name
