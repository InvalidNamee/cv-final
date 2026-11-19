import base64
import json

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from python_multipart.exceptions import FormParserError
from python_multipart.multipart import create_form_parser

from algorithms import process_image


MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_IMAGE_SIDE = 4096
MAX_BODY_BYTES = MAX_IMAGE_BYTES + 64 * 1024

router = APIRouter()


def parse_upload(content_type: str, body: bytes):
    fields = {}
    image = None

    def save_field(field):
        if field.field_name not in (b"algorithm", b"params") or field.field_name in fields:
            raise ValueError("表单字段不受支持或重复")
        fields[field.field_name] = field.value

    def save_image(upload):
        nonlocal image
        if upload.field_name != b"image" or image is not None:
            raise ValueError("请仅上传一个 image 文件")
        if upload.size > MAX_IMAGE_BYTES:
            raise HTTPException(413, "图像文件不能超过 10 MiB")
        upload.file_object.seek(0)
        image = upload.file_object.read()

    try:
        parser = create_form_parser(
            {"Content-Type": content_type.encode("latin-1")},
            save_field,
            save_image,
            config={"MAX_MEMORY_FILE_SIZE": MAX_BODY_BYTES},
        )
        try:
            parser.write(body)
            parser.finalize()
        finally:
            parser.close()
    except FormParserError as error:
        raise HTTPException(400, "无法读取 multipart 表单") from error
    except ValueError as error:
        raise HTTPException(400, str(error)) from error

    if image is None or fields.keys() != {b"algorithm", b"params"}:
        raise HTTPException(400, "需要提供 image、algorithm 和 params")
    try:
        return image, fields[b"algorithm"].decode(), json.loads(fields[b"params"] or b"")
    except (ValueError, RecursionError) as error:
        raise HTTPException(400, "algorithm 必须是文本，params 必须是有效的 JSON") from error


def decode_image(data: bytes):
    if not data.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")):
        raise HTTPException(400, "请选择有效的 JPEG 或 PNG 图像")
    try:
        image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    except cv2.error as error:
        raise HTTPException(400, "无法解码图像") from error
    if image is None:
        raise HTTPException(400, "无法解码图像")
    if max(image.shape[:2]) > MAX_IMAGE_SIDE:
        raise HTTPException(413, "图像宽高均不能超过 4096 像素")
    return image


def process_upload(content_type: str, body: bytes):
    data, algorithm, params = parse_upload(content_type, body)
    image = decode_image(data)
    try:
        result, effective = process_image(image, algorithm, params)
        encoded, png = cv2.imencode(".png", result)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    except cv2.error as error:
        raise HTTPException(500, "图像处理失败，请重试") from error
    if not encoded:
        raise HTTPException(500, "图像处理失败，请重试")
    return {
        "imageBase64": base64.b64encode(png).decode("ascii"),
        "algorithm": algorithm,
        "params": effective,
        "backend": "cpu",
    }


@router.post("/api/process")
async def process(request: Request):
    content_type = request.headers.get("content-type", "")
    if content_type.split(";", 1)[0].strip().lower() != "multipart/form-data":
        raise HTTPException(415, "请使用 multipart/form-data 上传图像")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY_BYTES:
            raise HTTPException(413, "上传请求过大，图像文件不能超过 10 MiB")
        body.extend(chunk)
    return await run_in_threadpool(process_upload, content_type, bytes(body))
