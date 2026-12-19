FROM ubuntu:26.04

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIXI_NO_TELEMETRY=1

WORKDIR /app

# The ~11 GB runtime layer comes first so system-package changes never invalidate it.
COPY backend/ ./backend/
COPY dist/ ./dist/
COPY runtime/ ./runtime/

# libgl1/libegl1/libx11/libusb: open3d; gcc/g++: nvdiffrast JIT compiles CUDA at first use.
RUN apt-get update && apt-get install -y --no-install-recommends \
      libgl1 libegl1 libgles2 libglib2.0-0 libgomp1 libx11-6 libxext6 libsm6 libxrender1 \
      libusb-1.0-0 fonts-dejavu-core gcc g++ ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

EXPOSE 7317

HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 \
  CMD curl -fsS http://127.0.0.1:7317/api/health || exit 1

CMD ["/app/runtime/env/bin/python", "backend/main.py", \
     "--host", "0.0.0.0", "--port", "7317", "--engine-port", "7318", \
     "--flito-dir", "/app/runtime/flito", "--data-dir", "/data"]
