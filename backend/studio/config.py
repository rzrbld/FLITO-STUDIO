"""img23d studio backend: configuration and paths."""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Settings:
    flito_dir: Path
    data_dir: Path
    engine_port: int = 7318
    studio_port: int = 7317
    host: str = "127.0.0.1"
    device: str | None = None
    rembg_model: str = "u2net"

    @property
    def demo_path(self) -> Path:
        return self.flito_dir / "demos" / "flito" / "fastapi_flito_demo.py"

    @property
    def checkpoints_dir(self) -> Path:
        return self.data_dir / "checkpoints"

    @property
    def jobs_dir(self) -> Path:
        return self.data_dir / "jobs"

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def engine_assets_dir(self) -> Path:
        return self.flito_dir / "results" / "viewer_assets"

    @property
    def engine_results_dir(self) -> Path:
        return self.flito_dir / "results" / "tempdir"

    @property
    def settings_file(self) -> Path:
        return self.data_dir / "settings.json"

    def ensure_dirs(self) -> None:
        for path in (self.data_dir, self.checkpoints_dir, self.jobs_dir, self.uploads_dir):
            path.mkdir(parents=True, exist_ok=True)

    def load_saved(self) -> dict:
        try:
            return json.loads(self.settings_file.read_text())
        except Exception:
            return {}

    def save_saved(self, data: dict) -> None:
        try:
            self.settings_file.write_text(json.dumps(data, indent=2))
        except Exception:
            pass


def parse_args(argv: list[str] | None = None) -> Settings:
    parser = argparse.ArgumentParser(description="img23d studio backend")
    parser.add_argument("--host", default="127.0.0.1", help="interface to bind (use 0.0.0.0 for LAN/Docker)")
    parser.add_argument("--port", type=int, default=7317, help="studio API port")
    parser.add_argument("--engine-port", type=int, default=7318, help="FLiTo engine port")
    parser.add_argument("--flito-dir", required=True, help="path to the ml-flito checkout")
    parser.add_argument("--data-dir", required=True, help="img23d data directory")
    parser.add_argument("--device", default=None, help="default engine device, e.g. cuda:0")
    parser.add_argument("--rembg-model", default="u2net", help="rembg model for background removal")
    args = parser.parse_args(argv)
    return Settings(
        flito_dir=Path(args.flito_dir).expanduser().resolve(),
        data_dir=Path(args.data_dir).expanduser().resolve(),
        engine_port=args.engine_port,
        host=args.host,
        studio_port=args.port,
        device=args.device,
        rembg_model=args.rembg_model,
    )
