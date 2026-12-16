import cv2
import httpx
import numpy as np
import pytest
from fastapi import HTTPException

from processing import MAX_IMAGE_BYTES, decode_image, parse_pair_upload, parse_upload


def image_bytes(extension=".png", width=32):
    image = np.full((32, width, 3), 80, dtype=np.uint8)
    success, encoded = cv2.imencode(extension, image)
    assert success
    return encoded.tobytes()


def pack(files, fields):
    request = httpx.Request("POST", "http://test.local", files=files, data=fields)
    return request.headers["content-type"], request.read()


def test_old_process_route_is_gone(client):
    response = client.post("/api/process", files={"image": ("sample.png", image_bytes())})
    assert response.status_code == 404
    assert client.get("/api/health").json() == {"status": "ok"}


@pytest.mark.parametrize("extension", [".png", ".jpg"])
def test_single_upload_and_decode(extension):
    data = image_bytes(extension)
    parsed, algorithm, params = parse_upload(*pack(
        {"image": ("image", data)}, {"algorithm": "resnet18", "params": '{"topK":3}'},
    ))
    assert (parsed, algorithm, params) == (data, "resnet18", {"topK": 3})
    assert decode_image(parsed).shape == (32, 32, 3)


@pytest.mark.parametrize(("data", "status"), [(b"invalid", 400), (b"\x89PNG\r\n\x1a\n", 400), (image_bytes(width=4097), 413)])
def test_decode_errors(data, status):
    with pytest.raises(HTTPException) as exc:
        decode_image(data)
    assert exc.value.status_code == status


def test_pair_upload_keeps_order_and_formats():
    left, right = image_bytes(), image_bytes(".jpg")
    assert parse_pair_upload(*pack(
        {"imageB": ("right", right), "imageA": ("left", left)}, {"params": '{"detector":"orb"}'},
    )) == (left, right, {"detector": "orb"})


@pytest.mark.parametrize("missing", ["imageB", "params"])
def test_pair_requires_all_three_fields(missing):
    files = {"imageA": ("a", image_bytes()), "imageB": ("b", image_bytes())}
    fields = {"params": "{}"}
    (files if missing in files else fields).pop(missing)
    with pytest.raises(HTTPException) as exc:
        parse_pair_upload(*pack(files, fields))
    assert exc.value.status_code == 400 and missing in exc.value.detail


def test_pair_enforces_limit_on_each_image():
    with pytest.raises(HTTPException) as exc:
        parse_pair_upload(*pack(
            {"imageA": ("a", image_bytes()), "imageB": ("b", bytes(MAX_IMAGE_BYTES + 1))}, {"params": "{}"},
        ))
    assert exc.value.status_code == 413
