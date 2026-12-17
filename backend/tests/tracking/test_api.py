import json

import cv2
from fastapi.testclient import TestClient

from main import app
from tracking import registry, service

client = TestClient(app)


def _encode_jpeg(frame) -> bytes:
    ok, buf = cv2.imencode(".jpg", frame)
    assert ok
    return buf.tobytes()


def test_models_and_samples_endpoints():
    resp = client.get("/api/tracking/models")
    assert resp.status_code == 200
    body = resp.json()
    assert body["backend"] == "cpu"
    assert [d["id"] for d in body["detectors"]] == ["yunet", "haar"]
    assert [t["id"] for t in body["trackers"]] == ["bytetrack", "sort"]
    assert any(d["id"] == "haar" and d["weightReady"] for d in body["detectors"])

    samples = client.get("/api/tracking/samples")
    assert samples.status_code == 200
    rows = samples.json()
    assert len(rows) >= 2
    assert all(row.get("title") and row.get("license") and row.get("source") for row in rows)
    video_resp = client.get(rows[0]["url"])
    assert video_resp.status_code == 200
    assert video_resp.content[:4] != b""
    assert client.get("/api/tracking/samples/manifest.json").status_code == 404
    assert client.get("/api/tracking/samples/../manifest.json").status_code == 404


def test_session_lifecycle_frame_tracking_reset_and_errors():
    cap = cv2.VideoCapture("samples/tracking/single_face_real.mp4")
    frames = []
    for _ in range(3):
        ok, img = cap.read()
        assert ok
        frames.append(_encode_jpeg(img))
    cap.release()

    created = client.post("/api/tracking/sessions", json={"detector": "haar", "tracker": "bytetrack"})
    assert created.status_code == 200
    sid = created.json()["sessionId"]

    params = json.dumps({
        "detector": "haar",
        "tracker": "bytetrack",
        "scoreThreshold": 0.55,
        "lowScoreThreshold": 0.2,
        "iouThreshold": 0.3,
        "maxAge": 10,
        "detectInterval": 2,
    })

    res0 = client.post(
        f"/api/tracking/sessions/{sid}/frame",
        files={"image": ("frame.jpg", frames[0], "image/jpeg")},
        data={"params": params},
    )
    assert res0.status_code == 200
    payload0 = res0.json()
    assert payload0["frameIndex"] == 0
    assert payload0["predictedOnly"] is False
    assert payload0["activeTrackCount"] >= 1
    assert payload0["timingMs"]["totalMs"] > 0

    # detectInterval=2 -> frame 1 skips detector and uses Kalman prediction
    res1 = client.post(
        f"/api/tracking/sessions/{sid}/frame",
        files={"image": ("frame.jpg", frames[1], "image/jpeg")},
        data={"params": params},
    )
    assert res1.status_code == 200
    assert res1.json()["predictedOnly"] is True
    assert len(res1.json()["tracks"]) >= 1

    # Invalid image bytes rejected cleanly
    bad_img = client.post(
        f"/api/tracking/sessions/{sid}/frame",
        files={"image": ("bad.jpg", b"not-a-jpeg", "image/jpeg")},
        data={"params": params},
    )
    assert bad_img.status_code == 400

    # Reset clears frame index and IDs
    reset_resp = client.post(f"/api/tracking/sessions/{sid}/reset")
    assert reset_resp.status_code == 200 and reset_resp.json()["reset"] is True

    # Delete closes session cleanly and subsequent frame gets 404
    del_resp = client.delete(f"/api/tracking/sessions/{sid}")
    assert del_resp.status_code == 200 and del_resp.json()["closed"] is True
    after_del = client.post(
        f"/api/tracking/sessions/{sid}/frame",
        files={"image": ("frame.jpg", frames[0], "image/jpeg")},
        data={"params": params},
    )
    assert after_del.status_code == 404


def test_missing_yunet_weight_returns_503_with_hint(monkeypatch, tmp_path):
    monkeypatch.setenv("CV_MODEL_DIR", str(tmp_path))
    registry._verified_path.cache_clear()
    try:
        status = client.get("/api/tracking/models").json()
        yunet = next(d for d in status["detectors"] if d["id"] == "yunet")
        assert yunet["weightReady"] is False

        sid = client.post("/api/tracking/sessions", json={}).json()["sessionId"]
        cap = cv2.VideoCapture("samples/tracking/single_face_real.mp4")
        ok, img = cap.read()
        cap.release()
        assert ok
        resp = client.post(
            f"/api/tracking/sessions/{sid}/frame",
            files={"image": ("frame.jpg", _encode_jpeg(img), "image/jpeg")},
            data={"params": json.dumps({"detector": "yunet"})},
        )
        assert resp.status_code == 503
        assert "prepare_models" in resp.json()["detail"]
        service.sessions.delete(sid)
    finally:
        registry._verified_path.cache_clear()
