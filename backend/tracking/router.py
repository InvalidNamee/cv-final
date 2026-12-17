"""实时人脸检测与多目标追踪 HTTP 路由。"""

import json
from pathlib import Path

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from processing import read_image_form

from .service import (
    create_session_payload,
    delete_session_payload,
    model_catalog,
    process_frame_upload,
    reset_session_payload,
)

router = APIRouter(prefix="/api/tracking")
SAMPLE_DIR = Path(__file__).resolve().parents[1] / "samples" / "tracking"


def sample_manifest():
    manifest_file = SAMPLE_DIR / "manifest.json"
    if not manifest_file.is_file():
        return []
    return json.loads(manifest_file.read_text(encoding="utf-8"))


@router.get("/models")
def tracking_models():
    return model_catalog()


@router.get("/samples")
def tracking_samples():
    return [{**sample, "url": "/api/tracking/samples/" + sample["filename"]} for sample in sample_manifest()]


@router.get("/samples/{filename}")
def tracking_sample(filename: str):
    if not any(sample["filename"] == filename for sample in sample_manifest()):
        raise HTTPException(404, "找不到实时人脸追踪样例视频")
    return FileResponse(SAMPLE_DIR / filename, media_type="video/mp4")


@router.post("/sessions")
def create_session(payload: dict | None = Body(default=None)):
    return create_session_payload(payload)


@router.post("/sessions/{session_id}/frame")
async def infer_frame(session_id: str, request: Request):
    content_type, body = await read_image_form(request)
    return await run_in_threadpool(process_frame_upload, session_id, content_type, body)


@router.post("/sessions/{session_id}/reset")
def reset_session(session_id: str):
    return reset_session_payload(session_id)


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str):
    return delete_session_payload(session_id)
