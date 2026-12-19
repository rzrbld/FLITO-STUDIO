"""File exports: mesh formats and Gaussian splat copies."""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

from . import meshops

MESH_FORMATS = ("glb", "obj", "stl", "ply")


def export_file(source: str | Path, destination: str | Path) -> dict[str, Any]:
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
    return {
        "path": str(destination),
        "filename": destination.name,
        "size_bytes": destination.stat().st_size,
        "format": destination.suffix.lstrip("."),
    }


def export_mesh(source: str | Path, destination: str | Path, fmt: str) -> dict[str, Any]:
    fmt = fmt.lower()
    if fmt not in MESH_FORMATS:
        raise ValueError(f"unsupported mesh format: {fmt}")
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    mesh = meshops.load_mesh(source)
    mesh.export(str(destination), file_type=fmt)
    return {
        "path": str(destination),
        "filename": destination.name,
        "size_bytes": destination.stat().st_size,
        "format": fmt,
    }
