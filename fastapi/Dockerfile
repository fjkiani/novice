# fastapi/Dockerfile — zero-torch production image.
# torch is BUILD-TIME-ONLY (offline ONNX export); the runtime installs
# onnxruntime + distro stockfish and bundles the exported FP32 maia2 artifact.
FROM python:3.12-slim

# distro stockfish lands at /usr/games/stockfish (matches STOCKFISH_PATH default)
RUN apt-get update \
 && apt-get install -y --no-install-recommends stockfish curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# app code + the pre-exported ONNX artifact (never torch, never training deps)
COPY app/ ./app/
COPY models/maia2_rapid_fp32.onnx ./models/maia2_rapid_fp32.onnx
# Phase 4A fit — maia2_worker overrides its pin fallback from this file
COPY models/boss_calibration.json ./models/boss_calibration.json

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD curl -sf http://localhost:8000/healthz || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
