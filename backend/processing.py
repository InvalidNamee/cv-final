import json

import cv2
import numpy as np
from fastapi import HTTPException, Request
from python_multipart.exceptions import FormParserError
from python_multipart.multipart import create_form_parser


MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_IMAGE_SIDE = 4096
MAX_BODY_BYTES = MAX_IMAGE_BYTES + 64 * 1024
MAX_PAIR_BODY_BYTES = 2 * MAX_IMAGE_BYTES + 64 * 1024


def parse_form(content_type, body, image_names, field_names, size_limit):
    fields = {}
    images = {}

    def save_field(field):
        if field.field_name not in field_names or field.field_name in fields:
            raise ValueError("表单字段不受支持或重复")
        fields[field.field_name] = field.value

    def save_image(upload):
        try:
            name = upload.field_name
            if name not in image_names or name in images:
                raise ValueError("图像字段不受支持或重复")
            if upload.size > MAX_IMAGE_BYTES:
                raise HTTPException(413, "每张图像文件不得超过 10 MiB")
            upload.file_object.seek(0)
            images[name] = upload.file_object.read()
        finally:
            upload.close()

    try:
        parser = create_form_parser(
            {"Content-Type": content_type.encode("latin-1")},
            save_field, save_image, config={"MAX_MEMORY_FILE_SIZE": size_limit},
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

    if images.keys() != image_names or fields.keys() != field_names:
        required = ", ".join(name.decode() for name in sorted(image_names | field_names))
        raise HTTPException(400, f"缺少表单字段，需要提供 {required}")
    try:
        params = json.loads(fields[b"params"] or b"")
        algorithm = fields[b"algorithm"].decode() if b"algorithm" in fields else None
    except (ValueError, RecursionError) as error:
        raise HTTPException(400, "algorithm 必须为文本，params 必须为有效 JSON") from error
    return images, algorithm, params


def parse_upload(content_type, body):
    images, algorithm, params = parse_form(
        content_type, body, {b"image"}, {b"algorithm", b"params"}, MAX_BODY_BYTES,
    )
    return images[b"image"], algorithm, params


def parse_single_image_upload(content_type, body):
    images, _, params = parse_form(
        content_type, body, {b"image"}, {b"params"}, MAX_BODY_BYTES,
    )
    return images[b"image"], params


def parse_pair_upload(content_type, body):
    images, _, params = parse_form(
        content_type, body, {b"imageA", b"imageB"}, {b"params"}, MAX_PAIR_BODY_BYTES,
    )
    return images[b"imageA"], images[b"imageB"], params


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


async def read_form(request, limit):
    content_type = request.headers.get("content-type", "")
    if content_type.split(";", 1)[0].strip().lower() != "multipart/form-data":
        raise HTTPException(415, "请使用 multipart/form-data 上传图像")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            raise HTTPException(413, "上传请求过大，单张图像不得超过 10 MiB")
        body.extend(chunk)
    return content_type, bytes(body)


async def read_image_form(request: Request):
    return await read_form(request, MAX_BODY_BYTES)


async def read_pair_form(request: Request):
    return await read_form(request, MAX_PAIR_BODY_BYTES)
