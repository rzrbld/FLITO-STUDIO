"""img23d studio backend: FastAPI glue between the desktop shell and the FLiTo engine."""

from __future__ import annotations

import asyncio
import base64
import io
import os
import json
import shutil
import sys
import threading
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, ConfigDict

from . import devices, exports, jobs, meshops, models
from .config import Settings, parse_args
from .engine import Engine
from .util import clean_error, now_iso, sse_response

MEDIA_TYPES = {
    ".spz": "application/octet-stream",
    ".ply": "application/octet-stream",
    ".glb": "model/gltf-binary",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".json": "application/json",
}


class GenerateRequest(BaseModel):
    preprocess_id: str
    steps: int = 1
    cfg: float = 3.0
    mode: str = "meanflow"
    method: str = "euler"
    input_file: str | None = None
    preview_file: str | None = None
    preprocess: dict[str, Any] = {}


class MeshRequest(BaseModel):
    cells: str | None = None
    colour: str = "gaussians"


class CorrectionOp(BaseModel):
    model_config = ConfigDict(extra="allow")
    type: str


class CorrectRequest(BaseModel):
    ops: list[CorrectionOp]


class ExportRequest(BaseModel):
    format: str
    version_id: str | None = None


class EngineRequest(BaseModel):
    model_id: str
    device: str | None = None
    rembg_model: str | None = None


def create_app(settings: Settings) -> FastAPI:
    settings.ensure_dirs()
    engine = Engine(settings)
    job_store = jobs.JobStore(settings.jobs_dir)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        threading.Thread(target=devices.refresh, daemon=True).start()
        saved = settings.load_saved()
        model_id = saved.get("active_model") or "flito_1step"
        if models.is_downloaded(model_id, settings.checkpoints_dir):
            threading.Thread(
                target=engine.start,
                args=(model_id, saved.get("device")),
                daemon=True,
            ).start()
        yield
        engine.stop()

    app = FastAPI(title="img23d studio", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    engine_models_cache: dict[str, Any] = {"ts": 0.0, "data": None}

    def catalog_with_engine_defaults() -> list[dict[str, Any]]:
        entries = models.catalog(settings.checkpoints_dir)
        if not engine.ready():
            return entries
        import time as _time

        if _time.time() - engine_models_cache["ts"] > 5 or engine_models_cache["data"] is None:
            try:
                engine_models_cache["data"] = engine.get_json("/models", timeout=10)
                engine_models_cache["ts"] = _time.time()
            except Exception:
                engine_models_cache["data"] = None
        data = engine_models_cache["data"]
        if not data:
            return entries
        by_id = {item.get("model_id"): item for item in data.get("models", [])}
        slot = by_id.get(engine.engine_model_id)
        if not slot:
            return entries
        for entry in entries:
            if entry["id"] == engine.model_id:
                entry["default_steps"] = slot.get("default_sampling_steps", entry["default_steps"])
                entry["default_mode"] = slot.get("default_inference_mode", entry["default_mode"])
                entry["default_method"] = slot.get("default_ode_sampling_method", entry["default_method"])
                entry["default_cfg"] = slot.get("default_cfg_scale", entry["default_cfg"])
        return entries

    # ------------------------------------------------------------------ status

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        device_info = devices.snapshot()
        return {
            "ok": True,
            "app": {"name": "img23d", "version": "0.1.0"},
            "runtime": {
                "flito_dir": str(settings.flito_dir),
                "python": sys.executable,
                "torch": device_info.get("torch"),
            },
            "engine": engine.status(),
            "devices": device_info,
            "models": catalog_with_engine_defaults(),
            "tokenizer": {
                "downloaded": models.tokenizer_downloaded(settings.checkpoints_dir)
            },
            "active_model": engine.model_id,
        }

    @app.get("/api/devices")
    def list_devices() -> dict[str, Any]:
        return devices.snapshot()

    @app.post("/api/devices/refresh")
    def refresh_devices() -> dict[str, Any]:
        threading.Thread(target=devices.refresh, kwargs={"force": True}, daemon=True).start()
        return {"ok": True}

    @app.get("/api/engine/logs")
    def engine_logs() -> dict[str, Any]:
        return {"lines": engine.logs()}

    @app.get("/api/jobs")
    def list_jobs() -> dict[str, Any]:
        return {"jobs": [job.to_dict() for job in job_store.list()]}

    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: str) -> dict[str, Any]:
        try:
            return job_store.get(job_id).to_dict()
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="job not found") from exc

    @app.delete("/api/jobs/{job_id}")
    def delete_job(job_id: str) -> dict[str, Any]:
        job_store.delete(job_id)
        return {"ok": True}

    @app.get("/api/files/{job_id}/{filename}")
    def serve_file(job_id: str, filename: str) -> FileResponse:
        path = job_store.file(job_id, filename)
        if not path.is_file():
            raise HTTPException(status_code=404, detail="file not found")
        return FileResponse(path, media_type=MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream"))

    # ------------------------------------------------------------------ models

    @app.post("/api/models/{model_id}/download")
    async def download_model(model_id: str):
        if model_id not in models.model_ids():
            raise HTTPException(status_code=404, detail="unknown model")
        info = models.model_info(model_id)
        key = f"model:{model_id}"

        async def events() -> AsyncIterator[dict[str, Any]]:
            done = threading.Event()

            def worker() -> None:
                try:
                    models.download_model(model_id, settings.checkpoints_dir)
                except Exception:
                    pass
                finally:
                    done.set()

            threading.Thread(target=worker, daemon=True).start()
            while not done.is_set():
                state = models.progress(key, settings.checkpoints_dir, info["file"])
                yield {"type": "progress", "model_id": model_id, **state}
                await asyncio.sleep(0.4)
            state = models.progress(key, settings.checkpoints_dir, info["file"])
            yield {
                "type": "complete" if state.get("status") == "done" else "error",
                "model_id": model_id,
                **state,
            }

        return sse_response(events())

    @app.post("/api/engine")
    def set_engine(payload: EngineRequest) -> dict[str, Any]:
        if payload.model_id not in models.model_ids():
            raise HTTPException(status_code=404, detail="unknown model")
        if not models.is_downloaded(payload.model_id, settings.checkpoints_dir):
            raise HTTPException(status_code=400, detail="download the model first")
        saved = settings.load_saved()
        saved["active_model"] = payload.model_id
        if payload.device:
            saved["device"] = payload.device
        if payload.rembg_model:
            saved["rembg_model"] = payload.rembg_model
        settings.save_saved(saved)
        threading.Thread(
            target=engine.restart,
            args=(payload.model_id, payload.device, payload.rembg_model),
            daemon=True,
        ).start()
        return {"ok": True}

    # -------------------------------------------------------------- generation

    @app.post("/api/preprocess")
    async def preprocess(
        image: UploadFile = File(...),
        remove_bg: bool = Form(True),
        crop: bool = Form(True),
        keep_optical_axis: bool = Form(True),
        alpha_power: float = Form(1.0),
        alpha_sharpness: float = Form(1.0),
        decontaminate: bool = Form(False),
    ) -> dict[str, Any]:
        raw = await image.read()
        if not raw:
            raise HTTPException(status_code=400, detail="empty upload")
        try:
            pil = Image.open(io.BytesIO(raw))
            pil.load()
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=400, detail=f"could not read image: {exc}") from exc

        original_name = f"upload-{uuid.uuid4().hex[:12]}.png"
        pil.convert("RGBA").save(settings.uploads_dir / original_name)

        files = {"image": (image.filename or "image", raw, image.content_type or "application/octet-stream")}
        data = {
            "crop": str(bool(crop)).lower(),
            "remove_bg": str(bool(remove_bg)).lower(),
            "keep_optical_axis": str(bool(keep_optical_axis)).lower(),
            "alpha_power": str(alpha_power),
            "alpha_sharpness": str(alpha_sharpness),
            "decontaminate": str(bool(decontaminate)).lower(),
            "rotation_mask_fusion": "min",
        }
        try:
            result = await run_in_threadpool(engine.post_files, "/preprocess", files, data)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=502, detail=f"engine preprocess failed: {clean_error(exc)}") from exc

        preview_name = None
        if result.get("image_base64"):
            preview_name = f"preview-{uuid.uuid4().hex[:12]}.png"
            try:
                (settings.uploads_dir / preview_name).write_bytes(base64.b64decode(result["image_base64"]))
            except Exception:
                preview_name = None
        result["preview_file"] = preview_name
        result["input_file"] = original_name
        result["options"] = {
            "remove_bg": remove_bg,
            "crop": crop,
            "keep_optical_axis": keep_optical_axis,
            "alpha_power": alpha_power,
            "alpha_sharpness": alpha_sharpness,
            "decontaminate": decontaminate,
        }
        return result

    @app.post("/api/generate")
    async def generate(payload: GenerateRequest):
        if not engine.ready():
            raise HTTPException(status_code=409, detail="engine is not ready")
        if engine.model_id is None:
            raise HTTPException(status_code=409, detail="no model loaded")
        slot = engine.engine_model_id
        model_meta = models.model_info(engine.model_id)
        form = {
            "preprocess_id": payload.preprocess_id,
            "sampling_steps_by_model": json.dumps({slot: int(payload.steps)}),
            "cfg_scale_by_model": json.dumps({slot: float(payload.cfg)}),
            "inference_mode_by_model": json.dumps({slot: payload.mode}),
            "ode_sampling_method_by_model": json.dumps({slot: payload.method}),
            "model_ids": slot,
            "compress_spz": "true",
        }

        async def events() -> AsyncIterator[dict[str, Any]]:
            job: jobs.Job | None = None
            try:
                async for event in engine.stream("/generate-stream", form):
                    kind = event.get("type")
                    if kind == "complete" and job is None:
                        job = jobs.Job(
                            id=jobs.new_job_id(),
                            created_at=now_iso(),
                            model_id=engine.model_id,
                            model_name=model_meta["name"],
                            device=engine.device,
                            params={
                                "steps": payload.steps,
                                "cfg": payload.cfg,
                                "mode": payload.mode,
                                "method": payload.method,
                            },
                            preprocess=dict(payload.preprocess),
                            result_id=event.get("result_id"),
                            engine_model_id=slot,
                            session_id=engine.session_id,
                            timings=event.get("timings") or {},
                            status="complete",
                        )
                        job_dir = job_store.path(job.id)
                        job_dir.mkdir(parents=True, exist_ok=True)
                        spz_name = event.get("spz_filename")
                        if spz_name and (settings.engine_assets_dir / spz_name).exists():
                            spz_source = settings.engine_assets_dir / spz_name
                            shutil.copy2(spz_source, job_dir / "result.spz")
                            job.spz_file = "result.spz"
                            job.spz_size_bytes = spz_source.stat().st_size
                        if payload.input_file and (settings.uploads_dir / payload.input_file).exists():
                            shutil.copy2(settings.uploads_dir / payload.input_file, job_dir / "input.png")
                            job.input_file = "input.png"
                        if payload.preview_file and (settings.uploads_dir / payload.preview_file).exists():
                            shutil.copy2(settings.uploads_dir / payload.preview_file, job_dir / "preview.png")
                            job.preview_file = "preview.png"
                        job_store.save(job)
                        event = dict(event, type="job", job=job.to_dict())
                    elif kind == "ply_ready" and job is not None:
                        ply_name = event.get("ply_filename")
                        if ply_name and (settings.engine_assets_dir / ply_name).exists():
                            ply_source = settings.engine_assets_dir / ply_name
                            shutil.copy2(ply_source, job_store.path(job.id) / "result.ply")
                            job.ply_file = "result.ply"
                            job.ply_size_bytes = ply_source.stat().st_size
                            job_store.save(job)
                            event = dict(event, job=job.to_dict())
                    yield event
            except Exception as exc:  # noqa: BLE001
                yield {"type": "error", "message": clean_error(exc)}

        return sse_response(events())

    # -------------------------------------------------------------------- mesh

    @app.post("/api/jobs/{job_id}/mesh")
    async def extract_mesh(job_id: str, payload: MeshRequest):
        try:
            job = job_store.get(job_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="job not found") from exc
        if not job.result_id:
            raise HTTPException(status_code=400, detail="this job has no generation tokens")
        if not engine.ready():
            raise HTTPException(status_code=409, detail="engine is not ready")
        form = {
            "result_id": job.result_id,
            "model_id": job.engine_model_id or engine.engine_model_id,
            "colour": payload.colour,
        }
        if payload.cells:
            form["cells"] = payload.cells

        async def events() -> AsyncIterator[dict[str, Any]]:
            try:
                async for event in engine.stream("/decode-sdf-mesh-stream", form):
                    if event.get("type") == "complete":
                        glb_name = event.get("glb_filename")
                        source = settings.engine_assets_dir / glb_name if glb_name else None
                        if source and source.exists():
                            destination = job_store.path(job.id) / "mesh-v0.glb"
                            shutil.copy2(source, destination)
                            stats = await run_in_threadpool(meshops.stats, destination)
                            version = {
                                "id": "v0",
                                "label": "SDF mesh",
                                "file": "mesh-v0.glb",
                                "vertices": stats["vertices"],
                                "faces": stats["faces"],
                                "ops": [],
                                "created_at": now_iso(),
                            }
                            job.mesh_versions = [version]
                            job.active_version = "v0"
                            job_store.save(job)
                            event = dict(event, type="mesh", version=version, job=job.to_dict())
                    yield event
            except Exception as exc:  # noqa: BLE001
                yield {"type": "error", "message": clean_error(exc)}

        return sse_response(events())

    @app.post("/api/jobs/{job_id}/correct")
    async def correct_mesh(job_id: str, payload: CorrectRequest):
        try:
            job = job_store.get(job_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="job not found") from exc
        if not job.mesh_versions:
            raise HTTPException(status_code=400, detail="extract a mesh first")
        source = job_store.version_path(job)
        ops = [op.model_dump() for op in payload.ops]
        version_id = f"v{len(job.mesh_versions)}"
        destination = job_store.path(job.id) / f"mesh-{version_id}.glb"
        try:
            stats = await run_in_threadpool(meshops.apply_ops, source, destination, ops)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=500, detail=clean_error(exc)) from exc
        version = {
            "id": version_id,
            "label": meshops.label_for_ops(ops),
            "file": f"mesh-{version_id}.glb",
            "vertices": stats["vertices"],
            "faces": stats["faces"],
            "ops": ops,
            "created_at": now_iso(),
        }
        job.mesh_versions.append(version)
        job.active_version = version_id
        job_store.save(job)
        return {"version": version, "job": job.to_dict()}

    @app.post("/api/jobs/{job_id}/versions/{version_id}/activate")
    def activate_version(job_id: str, version_id: str) -> dict[str, Any]:
        try:
            job = job_store.get(job_id)
            job_store.version(job, version_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="version not found") from exc
        job.active_version = version_id
        job_store.save(job)
        return {"job": job.to_dict()}

    # ------------------------------------------------------------------ export

    @app.post("/api/jobs/{job_id}/export")
    async def export_job(job_id: str, payload: ExportRequest):
        try:
            job = job_store.get(job_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="job not found") from exc
        fmt = payload.format.lower()
        exports_dir = job_store.path(job_id) / "exports"
        exports_dir.mkdir(parents=True, exist_ok=True)
        stem = f"img23d-{job.id}"
        try:
            info: dict[str, Any]
            if fmt in exports.MESH_FORMATS:
                if not job.mesh_versions:
                    raise HTTPException(status_code=400, detail="extract a mesh first")
                source = job_store.version_path(job, payload.version_id)
                destination = exports_dir / f"{stem}-{job.active_version}.{fmt}"
                info = await run_in_threadpool(exports.export_mesh, source, destination, fmt)
            elif fmt == "spz":
                if not job.spz_file:
                    raise HTTPException(status_code=400, detail="no splats for this job")
                info = await run_in_threadpool(
                    exports.export_file,
                    job_store.path(job_id) / job.spz_file,
                    exports_dir / f"{stem}-splats.spz",
                )
            elif fmt == "splat_ply":
                if not job.ply_file:
                    raise HTTPException(status_code=400, detail="splat PLY is not ready yet")
                info = await run_in_threadpool(
                    exports.export_file,
                    job_store.path(job_id) / job.ply_file,
                    exports_dir / f"{stem}-splats.ply",
                )
            else:
                raise HTTPException(status_code=400, detail=f"unsupported format: {fmt}")
            info["url"] = f"/api/jobs/{job_id}/exports/{info['filename']}"
            return info
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=500, detail=clean_error(exc)) from exc

    @app.get("/api/jobs/{job_id}/exports/{filename}")
    def serve_export(job_id: str, filename: str) -> FileResponse:
        path = job_store.path(job_id) / "exports" / Path(filename).name
        if not path.is_file():
            raise HTTPException(status_code=404, detail="export not found")
        return FileResponse(path, media_type=MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream"))

    # Web mode: serve the built UI from the same origin (Docker / LAN).
    web_dir = Path(os.environ.get("IMG23D_WEB_DIR", "")) if os.environ.get("IMG23D_WEB_DIR") else Path(__file__).resolve().parents[2] / "dist"
    if web_dir.is_dir():
        app.mount("/", StaticFiles(directory=str(web_dir), html=True), name="web")

    return app


def main() -> None:
    settings = parse_args()
    app = create_app(settings)
    uvicorn.run(
        app,
        host=settings.host,
        port=settings.studio_port,
        log_level="info",
        access_log=False,
    )


if __name__ == "__main__":
    main()
