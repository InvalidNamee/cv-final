import json
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from processing import read_image_form, read_pair_form

from .service import run_sift_upload, run_upload


router = APIRouter(prefix="/api/matching")
SAMPLE_DIR = Path(__file__).resolve().parents[1] / "samples" / "matching"


def sample_manifest():
    return json.loads((SAMPLE_DIR / "manifest.json").read_text(encoding="utf-8"))


@router.get("/samples")
def samples():
    return [
        {**entry, "imageAUrl": "/api/matching/samples/" + entry["imageA"],
         "imageBUrl": "/api/matching/samples/" + entry["imageB"]}
        for entry in sample_manifest()
    ]


@router.get("/samples/{filename}")
def sample_image(filename: str):
    if not any(filename in (entry["imageA"], entry["imageB"]) for entry in sample_manifest()):
        raise HTTPException(404, "找不到双图样例")
    return FileResponse(SAMPLE_DIR / filename)


async def run(request, stitch):
    content_type, body = await read_pair_form(request)
    return await run_in_threadpool(run_upload, content_type, body, stitch)


@router.post("/match")
async def match(request: Request):
    return await run(request, False)


@router.post("/stitch")
async def stitch(request: Request):
    return await run(request, True)


@router.post("/sift")
async def sift(request: Request):
    content_type, body = await read_image_form(request)
    return await run_in_threadpool(run_sift_upload, content_type, body)
