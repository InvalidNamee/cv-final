import base64

import cv2
import numpy as np
import pytest

from matching.router import SAMPLE_DIR
from processing import MAX_IMAGE_BYTES


def image_files():
    return {"imageA": ("left.jpg", (SAMPLE_DIR / "texture-a.jpg").read_bytes()),
            "imageB": ("right.png", (SAMPLE_DIR / "texture-b.png").read_bytes())}


def png(encoded):
    return cv2.imdecode(np.frombuffer(base64.b64decode(encoded, validate=True), np.uint8), cv2.IMREAD_COLOR)


def test_matching_catalog_and_sample_images(client):
    response = client.get("/api/matching/samples")
    assert response.status_code == 200
    entries = response.json()
    assert len(entries) >= 2
    for entry in entries:
        assert entry["id"] and entry["title"] and entry["description"]
        for key in ("imageAUrl", "imageBUrl"):
            image = client.get(entry[key])
            assert image.status_code == 200
            assert cv2.imdecode(np.frombuffer(image.content, np.uint8), cv2.IMREAD_COLOR) is not None
    assert client.get("/api/matching/samples/manifest.json").status_code == 404


@pytest.mark.parametrize("mode", ["match", "stitch"])
def test_matching_http_response(mode, client):
    response = client.post(f"/api/matching/{mode}", files=image_files(), data={"params": '{"detector":"orb"}'})
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["params"]["detector"] == "orb"
    assert result["backend"] == "cpu"
    assert result["inlierCount"] >= 4
    for key in ("rawMatchesImageBase64", "inliersImageBase64"):
        assert png(result[key]) is not None
    assert png(result["keypointsA"]["imageBase64"]) is not None
    assert png(result["keypointsB"]["imageBase64"]) is not None
    if mode == "stitch":
        image = png(result["stitchedImageBase64"])
        assert list(image.shape[:2]) == [result["stitchedSize"]["height"], result["stitchedSize"]["width"]]
        assert png(result["warpedBImageBase64"]).shape == image.shape
    else:
        assert "stitchedImageBase64" not in result


def test_matching_http_error_contract(client):
    url = "/api/matching/match"
    files = image_files()
    assert client.post(url, json={}).status_code == 415
    assert client.post(url, files=files, data={"params": '{"ratioThreshold": 0.1}'}).status_code == 400
    assert client.post(url, files={"imageA": files["imageA"]}, data={"params": '{}'}).status_code == 400
    files["imageB"] = ("too-large.png", bytes(MAX_IMAGE_BYTES + 1))
    assert client.post(url, files=files, data={"params": '{}'}).status_code == 413
    _, blank = cv2.imencode(".png", np.zeros((32, 32, 3), dtype=np.uint8))
    files["imageB"] = ("blank.png", blank.tobytes())
    error = client.post(url, files=files, data={"params": '{}'})
    assert error.status_code == 422
    assert "匹配点不足" in error.json()["detail"]


def test_single_image_sift_http_contract_and_errors(client):
    sample = ("texture-a.jpg", (SAMPLE_DIR / "texture-a.jpg").read_bytes())
    response = client.post(
        "/api/matching/sift",
        files={"image": sample},
        data={"params": '{"nfeatures": 80, "nOctaveLayers": 3, "contrastThreshold": 0.04, "edgeThreshold": 10, "sigma": 1.6}'},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["backend"] == "cpu"
    assert result["params"]["nfeatures"] == 80
    assert 0 < result["keypointCount"] <= 80
    assert result["descriptorShape"] == [result["keypointCount"], 128]
    for key in ("grayImageBase64", "gaussianPyramidImageBase64", "dogPyramidImageBase64", "keypointsRichImageBase64"):
        assert png(result[key]) is not None
    assert png(result["descriptorsPreview"]["heatmapImageBase64"]) is not None

    assert client.post("/api/matching/sift", json={}).status_code == 415
    assert client.post("/api/matching/sift", files={"image": sample}, data={"params": '{"sigma": 0.1}'}).status_code == 400
    assert client.post("/api/matching/sift", files={"image": ("big.png", bytes(MAX_IMAGE_BYTES + 1))}, data={"params": '{}'}).status_code == 413
