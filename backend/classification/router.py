import json
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from processing import read_image_form

from .service import classify_upload, model_status


router = APIRouter(prefix="/api/classify")
SAMPLE_DIR = Path(__file__).resolve().parents[1] / "samples" / "classification"


def sample_manifest():
    return json.loads((SAMPLE_DIR / "manifest.json").read_text(encoding="utf-8"))


@router.get("/samples")
def classify_samples():
    return [{**sample, "url": "/api/classify/samples/" + sample["filename"]} for sample in sample_manifest()]


@router.get("/samples/{filename}")
def classify_sample(filename: str):
    if not any(sample["filename"] == filename for sample in sample_manifest()):
        raise HTTPException(404, "找不到分类样例")
    return FileResponse(SAMPLE_DIR / filename)



@router.get("/models")
def classify_models():
    return model_status()


@router.post("")
async def classify(request: Request):
    content_type, body = await read_image_form(request)
    return await run_in_threadpool(classify_upload, content_type, body)
