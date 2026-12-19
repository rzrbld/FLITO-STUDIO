"""Hardware discovery for the FLiTo runtime.

The probe runs in the ML runtime's interpreter (torch is heavy to import, so it never
happens in the studio process itself) and is cached for a while.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

PROBE_SCRIPT = r'''
import json, platform, sys
import torch

out = {
    "torch": torch.__version__,
    "cuda": False,
    "cuda_devices": [],
    "mps": False,
    "xpu_devices": [],
    "hip": getattr(torch.version, "hip", None),
    "platform": platform.system(),
}

if torch.cuda.is_available():
    out["cuda"] = True
    for i in range(torch.cuda.device_count()):
        props = torch.cuda.get_device_properties(i)
        out["cuda_devices"].append({
            "index": i,
            "name": torch.cuda.get_device_name(i),
            "total_memory": props.total_memory,
            "capability": f"{props.major}.{props.minor}",
        })

try:
    if hasattr(torch, "xpu") and torch.xpu.is_available():
        for i in range(torch.xpu.device_count()):
            props = torch.xpu.get_device_properties(i)
            out["xpu_devices"].append({
                "index": i,
                "name": torch.xpu.get_device_name(i),
                "total_memory": props.total_memory,
            })
except Exception:
    pass

try:
    out["mps"] = bool(torch.backends.mps.is_available())
except Exception:
    pass

with open(sys.argv[1], "w") as handle:
    json.dump(out, handle)
'''


def _run_probe() -> dict[str, Any]:
    with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as handle:
        out_path = handle.name
    cmd = [sys.executable, "-c", PROBE_SCRIPT, out_path]
    env = dict(os.environ)
    env.setdefault("PYTHONWARNINGS", "ignore")
    try:
        subprocess.run(
            cmd,
            check=True,
            capture_output=True,
            text=True,
            timeout=300,
            env=env,
        )
        with open(out_path) as handle:
            return json.load(handle)
    except Exception as exc:  # noqa: BLE001
        return {"error": str(exc), "torch": None, "cuda": False, "cuda_devices": [], "mps": False, "xpu_devices": [], "hip": None, "platform": sys.platform}
    finally:
        try:
            os.unlink(out_path)
        except OSError:
            pass


def _device_entries(probe: dict[str, Any]) -> list[dict[str, Any]]:
    devices: list[dict[str, Any]] = []
    is_darwin = probe.get("platform") == "Darwin"

    for entry in probe.get("cuda_devices", []):
        amd = bool(probe.get("hip"))
        devices.append(
            {
                "id": f"cuda:{entry['index']}",
                "kind": "cuda",
                "vendor": "AMD" if amd else "NVIDIA",
                "name": entry["name"],
                "vram_gb": round(entry["total_memory"] / (1024**3), 1),
                "supported": not amd,
                "reason": None if not amd else "FLiTo's CUDA decoders are built for NVIDIA; ROCm is not supported upstream.",
            }
        )

    for entry in probe.get("xpu_devices", []):
        devices.append(
            {
                "id": f"xpu:{entry['index']}",
                "kind": "xpu",
                "vendor": "Intel",
                "name": entry["name"],
                "vram_gb": round(entry["total_memory"] / (1024**3), 1),
                "supported": False,
                "reason": "FLiTo needs CUDA (NVIDIA) or Apple silicon; Intel GPUs are not supported upstream.",
            }
        )

    if probe.get("mps"):
        devices.append(
            {
                "id": "mps",
                "kind": "mps",
                "vendor": "Apple",
                "name": "Apple silicon (Metal)",
                "vram_gb": None,
                "supported": True,
                "reason": None,
            }
        )

    devices.append(
        {
            "id": "cpu",
            "kind": "cpu",
            "vendor": "CPU",
            "name": "CPU",
            "vram_gb": None,
            "supported": is_darwin,
            "reason": None if is_darwin else "On Linux the engine needs an NVIDIA GPU (CUDA) or Apple silicon.",
        }
    )
    return devices


_cache: dict[str, Any] = {"ts": 0.0, "data": None}
_lock = __import__("threading").Lock()


def refresh(force: bool = False) -> dict[str, Any]:
    with _lock:
        if not force and _cache["data"] and time.time() - _cache["ts"] < 300:
            return _cache["data"]
    raw = _run_probe()
    if "error" in raw:
        data = {
            "ok": False,
            "error": raw["error"],
            "devices": [],
            "default_device": "cpu",
        }
    else:
        devices = _device_entries(raw)
        supported = [d for d in devices if d["supported"]]
        default = supported[0]["id"] if supported else "cpu"
        data = {"ok": True, "torch": raw.get("torch"), "devices": devices, "default_device": default}
    with _lock:
        _cache["ts"] = time.time()
        _cache["data"] = data
    return data


def snapshot(force: bool = False) -> dict[str, Any]:
    with _lock:
        data = _cache["data"]
    if data is None:
        if force:
            return refresh(force=True)
        return {"ok": False, "probing": True, "devices": [], "default_device": "cpu"}
    return data
