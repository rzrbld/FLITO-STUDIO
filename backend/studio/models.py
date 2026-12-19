"""FLiTo model catalog and checkpoint downloads from the Hugging Face Hub."""

from __future__ import annotations

import os
import threading
import time
from pathlib import Path
from typing import Any

REPO_ID = "apple/FLiTo"

MODELS: list[dict[str, Any]] = [
    {
        "id": "flito_1step",
        "name": "FLiTo 1-step",
        "file": "flito_1step.ckpt",
        "quality": "Prototyping",
        "speed": "Fastest",
        "size_bytes": 4_100_000_000,
        "description": "One-step generator. Great for iterating; seconds per result on a consumer GPU.",
        "default_steps": 1,
        "default_mode": "meanflow",
        "default_method": "euler",
        "default_cfg": 3.0,
    },
    {
        "id": "flito_4step_dmdinit",
        "name": "FLiTo 4-step · DMD",
        "file": "flito_4step_dmdinit.ckpt",
        "quality": "High",
        "speed": "Fast",
        "size_bytes": 3_600_000_000,
        "description": "Four-step generator distilled with DMD. Noticeably sharper than 1-step.",
        "default_steps": 4,
        "default_mode": "flow_matching",
        "default_method": "heun",
        "default_cfg": 3.0,
    },
    {
        "id": "flito_4step_mfinit",
        "name": "FLiTo 4-step · MF",
        "file": "flito_4step_mfinit.ckpt",
        "quality": "High",
        "speed": "Fast",
        "size_bytes": 4_100_000_000,
        "description": "Four-step generator distilled from the MeanFlow teacher.",
        "default_steps": 4,
        "default_mode": "meanflow",
        "default_method": "euler",
        "default_cfg": 3.0,
    },
    {
        "id": "flito_teacher_fm",
        "name": "LiTo teacher",
        "file": "flito_teacher_fm.ckpt",
        "quality": "Highest",
        "speed": "Slow",
        "size_bytes": 3_600_000_000,
        "description": "25-step flow-matching teacher. Best quality, minutes per result on a consumer GPU.",
        "default_steps": 25,
        "default_mode": "flow_matching",
        "default_method": "heun",
        "default_cfg": 3.0,
    },
]

TOKENIZER_ID = "lito_new_ft_voxel"
TOKENIZER_FILE = "lito_new_ft_voxel.ckpt"
TOKENIZER_SIZE = 1_100_000_000

_state_lock = threading.Lock()
_state: dict[str, dict[str, Any]] = {}


def _entry(key: str) -> dict[str, Any]:
    with _state_lock:
        return dict(_state.get(key, {"status": "idle", "received": 0, "total": 0, "pct": 0}))


def _set(key: str, **values: Any) -> None:
    with _state_lock:
        entry = _state.setdefault(key, {"status": "idle", "received": 0, "total": 0, "pct": 0})
        entry.update(values)


def model_info(model_id: str) -> dict[str, Any]:
    for model in MODELS:
        if model["id"] == model_id:
            return model
    raise KeyError(model_id)


def model_ids() -> list[str]:
    return [m["id"] for m in MODELS]


def checkpoint_path(model_id: str, checkpoints_dir: Path) -> Path:
    return checkpoints_dir / model_info(model_id)["file"]


def tokenizer_path(checkpoints_dir: Path) -> Path:
    return checkpoints_dir / TOKENIZER_FILE


def is_downloaded(model_id: str, checkpoints_dir: Path) -> bool:
    return checkpoint_path(model_id, checkpoints_dir).exists()


def tokenizer_downloaded(checkpoints_dir: Path) -> bool:
    return tokenizer_path(checkpoints_dir).exists()


def _partial_bytes(local_dir: Path, filename: str) -> int:
    sizes: list[int] = []
    final = local_dir / filename
    if final.exists():
        sizes.append(final.stat().st_size)
    for pattern in ("**/*.incomplete", ".huggingface/download/**/*.incomplete", ".locks/**/*.incomplete"):
        for path in local_dir.glob(pattern):
            try:
                sizes.append(path.stat().st_size)
            except OSError:
                pass
    return max(sizes, default=0)


def _download(filename: str, local_dir: Path, total_hint: int) -> str:
    from huggingface_hub import hf_hub_download

    local_dir.mkdir(parents=True, exist_ok=True)
    path = hf_hub_download(repo_id=REPO_ID, filename=filename, local_dir=str(local_dir))
    return str(path)


def download_model(model_id: str, checkpoints_dir: Path) -> str:
    info = model_info(model_id)
    key = f"model:{model_id}"
    _set(key, status="downloading", received=0, total=info["size_bytes"], pct=0, error=None)
    try:
        path = _download(info["file"], checkpoints_dir, info["size_bytes"])
        _set(key, status="done", received=os.path.getsize(path), total=os.path.getsize(path), pct=100, path=path)
        return path
    except Exception as exc:  # noqa: BLE001
        _set(key, status="error", error=str(exc))
        raise


def download_tokenizer(checkpoints_dir: Path) -> str:
    key = "tokenizer"
    _set(key, status="downloading", received=0, total=TOKENIZER_SIZE, pct=0, error=None)
    try:
        path = _download(TOKENIZER_FILE, checkpoints_dir, TOKENIZER_SIZE)
        _set(key, status="done", received=os.path.getsize(path), total=os.path.getsize(path), pct=100, path=path)
        return path
    except Exception as exc:  # noqa: BLE001
        _set(key, status="error", error=str(exc))
        raise


def progress(key: str, checkpoints_dir: Path | None = None, filename: str | None = None) -> dict[str, Any]:
    entry = _entry(key)
    if entry.get("status") == "downloading" and checkpoints_dir is not None and filename:
        received = _partial_bytes(checkpoints_dir, filename)
        total = entry.get("total") or 0
        pct = int(received / total * 100) if total else 0
        entry.update(received=received, pct=min(pct, 99))
    return entry


def ensure_model(model_id: str, checkpoints_dir: Path) -> Path:
    path = checkpoint_path(model_id, checkpoints_dir)
    if path.exists():
        return path
    return Path(download_model(model_id, checkpoints_dir))


def ensure_tokenizer(checkpoints_dir: Path) -> Path:
    path = tokenizer_path(checkpoints_dir)
    if path.exists():
        return path
    return Path(download_tokenizer(checkpoints_dir))


def catalog(checkpoints_dir: Path) -> list[dict[str, Any]]:
    out = []
    for model in MODELS:
        downloaded = is_downloaded(model["id"], checkpoints_dir)
        entry = dict(model)
        entry["downloaded"] = downloaded
        if downloaded:
            entry["size_on_disk"] = checkpoint_path(model["id"], checkpoints_dir).stat().st_size
        out.append(entry)
    return out


def wait_until_downloaded(model_id: str, checkpoints_dir: Path, timeout: float = 60 * 60) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if is_downloaded(model_id, checkpoints_dir):
            return True
        if _entry(f"model:{model_id}").get("status") == "error":
            return False
        time.sleep(1.0)
    return False
