"""Lifecycle and HTTP access for the FLiTo engine (the upstream FastAPI demo)."""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import time
import uuid
from collections import deque
from pathlib import Path
from typing import Any, AsyncIterator

import httpx
import requests

from . import devices, models
from .config import Settings
from .util import sse_lines


class Engine:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.process: subprocess.Popen[str] | None = None
        self.state = "stopped"  # stopped | starting | ready | error
        self.model_id: str | None = None
        self.device: str | None = None
        self.engine_model_id: str | None = None
        self.error: str | None = None
        self.log: deque[str] = deque(maxlen=500)
        self.rembg_model: str = settings.rembg_model
        self.session_id: str = uuid.uuid4().hex[:12]
        self._lock = threading.Lock()
        self._stop_poll = threading.Event()
        self._session = requests.Session()
        self._session.trust_env = False

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.settings.engine_port}"

    # ---------------------------------------------------------------- process

    def _child_env(self) -> dict[str, str]:
        env = dict(os.environ)
        prefix = Path(sys.prefix)
        bin_dir = prefix / "bin"
        if (bin_dir / "nvcc").exists():
            env.setdefault("CUDA_HOME", str(prefix))
            env.setdefault("CUDA_PATH", str(prefix))
            env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
            includes = [
                str(prefix / "targets/x86_64-linux/include"),
                str(prefix / "include"),
            ]
            if env.get("CPATH"):
                includes.append(env["CPATH"])
            env["CPATH"] = ":".join(includes)
            env["CPLUS_INCLUDE_PATH"] = env["CPATH"]
            libs = [str(prefix / "lib"), str(prefix / "lib64")]
            if env.get("LD_LIBRARY_PATH"):
                libs.append(env["LD_LIBRARY_PATH"])
            env["LD_LIBRARY_PATH"] = ":".join(libs)
        env["PYTHONUNBUFFERED"] = "1"
        # The installed lito package resolves its vendored TRELLIS relative to the checkout.
        trellis = self.settings.flito_dir / "third_party" / "TRELLIS"
        if trellis.exists():
            env.setdefault("TRELLIS_REPO_DIR", str(trellis))
        env.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
        env.setdefault("PYTORCH_ALLOC_CONF", "expandable_segments:True")
        # TRELLIS's sparse-conv backend: torchsparse is compiled for the local GPU, spconv's
        # prebuilt wheels may not carry kernels for every architecture.
        if sys.platform.startswith("linux"):
            env.setdefault("SPARSE_BACKEND", "torchsparse")
        return env

    def _reader(self, stream) -> None:
        try:
            for line in iter(stream.readline, ""):
                line = line.rstrip()
                if line:
                    self.log.append(line)
        except Exception:
            pass
        finally:
            try:
                stream.close()
            except Exception:
                pass

    def _poll(self) -> None:
        while not self._stop_poll.is_set():
            process = self.process
            if process is None:
                return
            if process.poll() is not None:
                self.state = "error"
                self.error = f"engine exited with code {process.returncode}"
                return
            try:
                response = self._session.get(f"{self.base}/health", timeout=4)
                data = response.json()
                if data.get("status") == "healthy" and data.get("model_ids"):
                    self.engine_model_id = data["model_ids"][0]
                    if self.state != "ready":
                        self.log.append(f"[img23d] engine ready on {data.get('devices')}")
                    self.state = "ready"
                    self.error = None
            except Exception:
                pass
            self._stop_poll.wait(1.0)

    def _flexicubes_device(self) -> str | None:
        """FlexiCubes at 256³ does not fit next to the generator on small GPUs; run it on the CPU there."""
        if not (self.device or "").startswith("cuda"):
            return None
        info = devices.snapshot()
        for entry in info.get("devices", []):
            if entry.get("id") == self.device and entry.get("vram_gb") is not None:
                return "cpu" if entry["vram_gb"] < 32 else None
        return "cpu"

    def start(self, model_id: str, device: str | None = None, rembg_model: str | None = None) -> None:
        with self._lock:
            # Flip the state before tearing the old process down, so health never reports a
            # ready engine while its process is being replaced.
            self.state = "starting"
            self.error = None
            self.engine_model_id = None
            self._stop_locked()
            self.model_id = model_id
            self.device = device or self.settings.device or "cuda"
            if rembg_model:
                self.rembg_model = rembg_model
            self.session_id = uuid.uuid4().hex[:12]

        try:
            model_path = models.ensure_model(model_id, self.settings.checkpoints_dir)
            tokenizer_path = models.ensure_tokenizer(self.settings.checkpoints_dir)
        except Exception as exc:  # noqa: BLE001
            self.state = "error"
            self.error = f"checkpoint download failed: {exc}"
            return

        args = [
            sys.executable,
            str(self.settings.demo_path),
            "--port",
            str(self.settings.engine_port),
            "--checkpoint_url",
            str(model_path),
            "--device",
            self.device,
            "--rembg_model",
            self.rembg_model,
            "--first_splat_format",
            "spz",
            "--sdf_mesh",
            "auto",
            "--voxel_decoder_checkpoint_url",
            str(tokenizer_path),
        ]
        flexicubes_device = self._flexicubes_device()
        if flexicubes_device:
            args += ["--sdf_mesh_flexicubes_device", flexicubes_device]

        try:
            self.process = subprocess.Popen(
                args,
                cwd=str(self.settings.flito_dir),
                env=self._child_env(),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
            )
        except Exception as exc:  # noqa: BLE001
            self.state = "error"
            self.error = f"failed to launch engine: {exc}"
            return

        assert self.process.stdout is not None
        threading.Thread(target=self._reader, args=(self.process.stdout,), daemon=True).start()
        self._stop_poll.clear()
        threading.Thread(target=self._poll, daemon=True).start()

    def _stop_locked(self) -> None:
        self._stop_poll.set()
        process = self.process
        self.process = None
        if process is None:
            return
        try:
            process.terminate()
            process.wait(timeout=15)
        except Exception:
            try:
                process.kill()
            except Exception:
                pass
        self.engine_model_id = None

    def stop(self) -> None:
        with self._lock:
            self._stop_locked()
            self.state = "stopped"

    def restart(self, model_id: str, device: str | None = None, rembg_model: str | None = None) -> None:
        self.start(model_id, device, rembg_model)

    # ------------------------------------------------------------------- http

    def status(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "model_id": self.model_id,
            "device": self.device,
            "engine_model_id": self.engine_model_id,
            "session_id": self.session_id,
            "error": self.error,
            "port": self.settings.engine_port,
            "log_tail": list(self.log)[-8:],
        }

    def logs(self, limit: int = 300) -> list[str]:
        return list(self.log)[-limit:]

    def ready(self) -> bool:
        return self.state == "ready" and self.engine_model_id is not None

    def get_json(self, path: str, timeout: float = 60) -> dict[str, Any]:
        response = self._session.get(f"{self.base}{path}", timeout=timeout)
        response.raise_for_status()
        return response.json()

    def post_json(self, path: str, data: dict | None = None, timeout: float = 900) -> dict[str, Any]:
        response = self._session.post(f"{self.base}{path}", data=data, timeout=timeout)
        response.raise_for_status()
        return response.json()

    def post_files(self, path: str, files: dict, data: dict, timeout: float = 900) -> dict[str, Any]:
        response = self._session.post(f"{self.base}{path}", files=files, data=data, timeout=timeout)
        response.raise_for_status()
        return response.json()

    async def stream(self, path: str, data: dict) -> AsyncIterator[dict[str, Any]]:
        timeout = httpx.Timeout(None, connect=20.0)
        async with httpx.AsyncClient(timeout=timeout, trust_env=False) as client:
            async with client.stream("POST", f"{self.base}{path}", data=data) as response:
                response.raise_for_status()
                async for event in sse_lines(response):
                    yield event
