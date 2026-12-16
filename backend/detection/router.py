import json
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from processing import read_image_form

from .service import detect_upload, method_catalog

router = APIRouter(prefix="/api/detection")
SAMPLE_DIR = Path(__file__).resolve().parents[1] / "samples" / "detection"


def sample_manifest():
    return json.loads((SAMPLE_DIR / "manifest.json").read_text(encoding="utf-8"))


@router.get("/samples")
def detection_samples():
    return [{**sample, "url": "/api/detection/samples/" + sample["filename"]} for sample in sample_manifest()]


@router.get("/samples/{filename}")
def detection_sample(filename: str):
    if not any(sample["filename"] == filename for sample in sample_manifest()):
        raise HTTPException(404, "找不到目标检测样例")
    return FileResponse(SAMPLE_DIR / filename)


@router.get("/models")
def detection_models():
    return method_catalog()


@router.post("")
async def detect(request: Request):
    content_type, body = await read_image_form(request)
    return await run_in_threadpool(detect_upload, content_type, body)
