import base64

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

import processing
from main import app


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def image_bytes(extension=".png", width=32):
    image = np.full((32, width, 3), 80, dtype=np.uint8)
    success, encoded = cv2.imencode(extension, image)
    assert success
    return encoded.tobytes()


def submit(client, data, algorithm="gaussian", params="{}"):
    return client.post(
        "/api/process",
        files={"image": ("sample", data, "application/octet-stream")},
        data={"algorithm": algorithm, "params": params},
    )


@pytest.mark.parametrize("extension", [".png", ".jpg"])
def test_process_accepts_content_and_returns_real_png(client, extension):
    response = submit(client, image_bytes(extension), "contrast", '{"gain": 2}')
    assert response.status_code == 200
    result = response.json()
    assert result["algorithm"] == "contrast"
    assert result["params"] == {"gain": 2}
    assert result["backend"] == "cpu"
    data = base64.b64decode(result["imageBase64"], validate=True)
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    decoded = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert decoded.shape == (32, 32, 3)
    assert decoded[0, 0].tolist() == [160, 160, 160]


def test_convolution_returns_defaults_and_matrix(client):
    response = submit(client, image_bytes(), "convolution")
    assert response.status_code == 200
    assert response.json()["params"] == {
        "kernel": "sharpen",
        "matrix": [[0, -1, 0], [-1, 5, -1], [0, -1, 0]],
    }


@pytest.mark.parametrize("data", [b"invalid", b"\x89PNG\r\n\x1a\n", image_bytes(".bmp")])
def test_bad_or_unsupported_image(client, data):
    response = submit(client, data)
    assert response.status_code == 400
    assert isinstance(response.json()["detail"], str)


@pytest.mark.parametrize(
    ("algorithm", "params"),
    [
        ("unknown", "{}"),
        ("gaussian", "{"),
        ("gaussian", "[]"),
        ("gaussian", '{"kernelSize": 4}'),
        ("contrast", '{"gain": true}'),
        ("convolution", '{"kernel": []}'),
        ("harris", '{"qualityLevel": 0.3}'),
        ("canny", '{"low": 150, "high": 50}'),
        ("canny", '{"extra": 0}'),
    ],
)
def test_invalid_algorithm_or_parameters(client, algorithm, params):
    response = submit(client, image_bytes(), algorithm, params)
    assert response.status_code == 400
    assert isinstance(response.json()["detail"], str)


def test_image_byte_limit(client):
    response = submit(client, bytes(processing.MAX_IMAGE_BYTES + 1))
    assert response.status_code == 413
    assert "10 MiB" in response.json()["detail"]


def test_multipart_body_limit(client):
    response = submit(client, bytes(processing.MAX_BODY_BYTES + 1))
    assert response.status_code == 413
    assert isinstance(response.json()["detail"], str)


def test_image_dimension_limit(client):
    response = submit(client, image_bytes(width=4097))
    assert response.status_code == 413
    assert "4096" in response.json()["detail"]


def test_non_multipart_request(client):
    response = client.post("/api/process", json={})
    assert response.status_code == 415


def test_missing_form_fields(client):
    response = client.post("/api/process", files={"image": ("sample", image_bytes())})
    assert response.status_code == 400
    assert "params" in response.json()["detail"]


def test_processing_failure_is_readable(client, monkeypatch):
    def fail(*args):
        raise cv2.error("internal error")

    monkeypatch.setattr(processing, "process_image", fail)
    response = submit(client, image_bytes())
    assert response.status_code == 500
    assert response.json() == {"detail": "图像处理失败，请重试"}
