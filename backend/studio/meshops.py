"""Mesh corrections: simplify, smooth, repair, clean, recenter, colour grade.

The SDF mesh from FLiTo carries vertex colours (COLOR_0), so every geometric operation
either preserves them (smoothing) or re-projects them from the source mesh with a KD-tree
(simplify / repair / clean), keeping the result looking like the original.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import trimesh
from scipy.spatial import cKDTree


def load_mesh(path: str | Path) -> trimesh.Trimesh:
    mesh = trimesh.load(str(path), force="mesh", process=False)
    if not isinstance(mesh, trimesh.Trimesh):
        raise ValueError(f"{path} did not load as a triangle mesh")
    _restore_glb_colours(mesh, path)
    return mesh


def _read_glb_colours(path: str | Path) -> np.ndarray | None:
    """Read COLOR_0 straight from the GLB.

    trimesh 5.x loads float COLOR_0 as an empty TextureVisuals, losing the colours; the SDF mesh
    stores them as float VEC4. Parsing the accessor keeps corrections colourful.
    """
    import json
    import struct

    try:
        data = Path(path).read_bytes()
        if data[:4] != b"glTF":
            return None
        offset = 12
        document: dict | None = None
        binary = b""
        while offset + 8 <= len(data):
            length, kind = struct.unpack_from("<II", data, offset)
            chunk = data[offset + 8 : offset + 8 + length]
            if kind == 0x4E4F534A:
                document = json.loads(chunk.decode("utf-8"))
            elif kind == 0x004E4942:
                binary = chunk
            offset += 8 + length
        if document is None:
            return None

        components = {5120: "i1", 5121: "u1", 5122: "<i2", 5123: "<u2", 5125: "<u4", 5126: "<f4"}
        widths = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
        chunks: list[np.ndarray] = []
        for mesh in document.get("meshes", []):
            for primitive in mesh.get("primitives", []):
                accessor_index = primitive.get("attributes", {}).get("COLOR_0")
                if accessor_index is None:
                    return None
                accessor = document["accessors"][accessor_index]
                view = document["bufferViews"][accessor["bufferView"]]
                dtype = np.dtype(components[accessor["componentType"]])
                width = widths[accessor["type"]]
                start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
                count = accessor["count"]
                stride = view.get("byteStride") or dtype.itemsize * width
                if stride == dtype.itemsize * width:
                    values = np.frombuffer(binary, dtype=dtype, count=count * width, offset=start).reshape(count, width)
                else:
                    values = np.stack(
                        [np.frombuffer(binary, dtype=dtype, count=width, offset=start + index * stride) for index in range(count)]
                    )
                values = values.astype(np.float32)
                if accessor.get("normalized") or dtype.kind == "u":
                    values = values / np.array(255.0 if dtype.itemsize == 1 else 65535.0, dtype=np.float32)
                chunks.append(values[:, :3])
        if not chunks:
            return None
        return np.concatenate(chunks, axis=0)
    except Exception:
        return None


def _restore_glb_colours(mesh: trimesh.Trimesh, path: str | Path) -> None:
    colours = _read_glb_colours(path)
    if colours is None or len(colours) != len(mesh.vertices):
        return
    rgba = np.empty((len(colours), 4), dtype=np.uint8)
    rgba[:, :3] = np.clip(colours[:, :3] * 255.0 + 0.5, 0, 255).astype(np.uint8)
    rgba[:, 3] = 255
    mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, vertex_colors=rgba)


def colors_of(mesh: trimesh.Trimesh) -> np.ndarray | None:
    try:
        if mesh.visual.kind == "vertex":
            colors = np.asarray(mesh.visual.vertex_colors)
            if colors.ndim == 2 and len(colors) == len(mesh.vertices):
                return colors[:, :3].astype(np.uint8).copy()
    except Exception:
        pass
    return None


def set_colors(mesh: trimesh.Trimesh, colors: np.ndarray) -> None:
    rgba = np.empty((len(colors), 4), dtype=np.uint8)
    rgba[:, :3] = colors
    rgba[:, 3] = 255
    mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, vertex_colors=rgba)


def _transfer(source_vertices: np.ndarray, source_colors: np.ndarray, target_vertices: np.ndarray) -> np.ndarray:
    if len(source_vertices) == 0 or len(target_vertices) == 0:
        return np.zeros((len(target_vertices), 3), dtype=np.uint8)
    tree = cKDTree(source_vertices)
    _, indices = tree.query(target_vertices, k=1)
    return source_colors[indices]


def simplify(mesh: trimesh.Trimesh, ratio: float) -> trimesh.Trimesh:
    import open3d as o3d

    ratio = float(np.clip(ratio, 0.02, 1.0))
    if ratio >= 0.999:
        return mesh.copy()
    colors = colors_of(mesh)
    target = max(64, int(len(mesh.faces) * ratio))
    geometry = o3d.geometry.TriangleMesh(
        o3d.utility.Vector3dVector(np.asarray(mesh.vertices, dtype=np.float64)),
        o3d.utility.Vector3iVector(np.asarray(mesh.faces, dtype=np.int32)),
    )
    geometry = geometry.simplify_quadric_decimation(target_number_of_triangles=target)
    vertices = np.asarray(geometry.vertices)
    faces = np.asarray(geometry.triangles)
    new_mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
    if colors is not None:
        set_colors(new_mesh, _transfer(np.asarray(mesh.vertices), colors, vertices))
    return new_mesh


def smooth(mesh: trimesh.Trimesh, iterations: int) -> trimesh.Trimesh:
    iterations = int(np.clip(iterations, 0, 30))
    if iterations == 0:
        return mesh.copy()
    new_mesh = mesh.copy()
    for _ in range(iterations):
        try:
            trimesh.smoothing.filter_taubin(new_mesh, lamb=0.5, nu=0.53, iterations=1)
        except Exception:
            try:
                trimesh.smoothing.filter_humphrey(new_mesh, alpha=0.1, beta=0.5, iterations=1)
            except Exception:
                break
    return new_mesh


def repair(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    import open3d as o3d

    colors = colors_of(mesh)
    geometry = o3d.geometry.TriangleMesh(
        o3d.utility.Vector3dVector(np.asarray(mesh.vertices, dtype=np.float64)),
        o3d.utility.Vector3iVector(np.asarray(mesh.faces, dtype=np.int32)),
    )
    geometry = (
        geometry.remove_duplicated_vertices()
        .remove_duplicated_triangles()
        .remove_degenerate_triangles()
        .remove_unreferenced_vertices()
        .remove_non_manifold_edges()
    )
    vertices = np.asarray(geometry.vertices)
    faces = np.asarray(geometry.triangles)
    new_mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
    try:
        trimesh.repair.fix_normals(new_mesh)
    except Exception:
        pass
    try:
        trimesh.repair.fill_holes(new_mesh)
    except Exception:
        pass
    new_mesh.remove_unreferenced_vertices()
    if colors is not None:
        set_colors(new_mesh, _transfer(np.asarray(mesh.vertices), colors, np.asarray(new_mesh.vertices)))
    return new_mesh


def remove_floating(mesh: trimesh.Trimesh, min_faces: int = 200) -> trimesh.Trimesh:
    parts = mesh.split(only_watertight=False)
    if len(parts) <= 1:
        return mesh.copy()
    keep = [part for part in parts if len(part.faces) >= max(1, int(min_faces))]
    if not keep:
        return mesh.copy()
    merged = trimesh.util.concatenate(keep)
    return merged


def recenter(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    new_mesh = mesh.copy()
    center = new_mesh.bounding_box.centroid
    new_mesh.apply_translation(-center)
    return new_mesh


def grade(
    mesh: trimesh.Trimesh,
    exposure: float = 0.0,
    contrast: float = 1.0,
    saturation: float = 1.0,
    temperature: float = 0.0,
) -> trimesh.Trimesh:
    new_mesh = mesh.copy()
    colors = colors_of(new_mesh)
    if colors is None:
        return new_mesh
    values = colors.astype(np.float32) / 255.0
    if exposure:
        values = np.clip(values * (2.0**float(exposure)), 0.0, 1.0)
    if contrast != 1.0:
        values = np.clip((values - 0.5) * float(contrast) + 0.5, 0.0, 1.0)
    if saturation != 1.0:
        luminance = values @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
        values = np.clip(luminance[..., None] + (values - luminance[..., None]) * float(saturation), 0.0, 1.0)
    if temperature:
        values[..., 0] = np.clip(values[..., 0] * (1.0 + 0.15 * float(temperature)), 0.0, 1.0)
        values[..., 2] = np.clip(values[..., 2] * (1.0 - 0.15 * float(temperature)), 0.0, 1.0)
    set_colors(new_mesh, (values * 255.0 + 0.5).astype(np.uint8))
    return new_mesh


def label_for_ops(ops: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for op in ops:
        kind = op.get("type")
        if kind == "simplify":
            parts.append(f"Simplify {int(float(op.get('ratio', 0.5)) * 100)}%")
        elif kind == "smooth":
            parts.append(f"Smooth ×{int(op.get('iterations', 1))}")
        elif kind == "repair":
            parts.append("Repair")
        elif kind == "clean":
            parts.append("Clean")
        elif kind == "recenter":
            parts.append("Recenter")
        elif kind == "color":
            parts.append("Colour")
        else:
            parts.append(str(kind))
    return " · ".join(parts) or "Adjusted"


def apply_ops(source: str | Path, destination: str | Path, ops: list[dict[str, Any]]) -> dict[str, Any]:
    mesh = load_mesh(source)
    for op in ops:
        kind = op.get("type")
        if kind == "simplify":
            mesh = simplify(mesh, float(op.get("ratio", 0.5)))
        elif kind == "smooth":
            mesh = smooth(mesh, int(op.get("iterations", 1)))
        elif kind == "repair":
            mesh = repair(mesh)
        elif kind == "clean":
            mesh = remove_floating(mesh, int(op.get("min_faces", 200)))
        elif kind == "recenter":
            mesh = recenter(mesh)
        elif kind == "color":
            mesh = grade(
                mesh,
                exposure=float(op.get("exposure", 0.0)),
                contrast=float(op.get("contrast", 1.0)),
                saturation=float(op.get("saturation", 1.0)),
                temperature=float(op.get("temperature", 0.0)),
            )
        else:
            raise ValueError(f"unknown correction: {kind}")

    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    mesh.export(str(destination), file_type="glb")
    return {
        "vertices": int(len(mesh.vertices)),
        "faces": int(len(mesh.faces)),
        "watertight": bool(mesh.is_watertight),
    }


def stats(path: str | Path) -> dict[str, Any]:
    mesh = load_mesh(path)
    return {
        "vertices": int(len(mesh.vertices)),
        "faces": int(len(mesh.faces)),
        "watertight": bool(mesh.is_watertight),
    }
