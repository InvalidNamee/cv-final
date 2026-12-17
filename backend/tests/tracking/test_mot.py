import pytest

from tracking import mot, registry


def test_iou_matrix_and_empty_bounds():
    ious = mot.compute_iou_matrix([[0, 0, 100, 100]], [[50, 50, 100, 100], [200, 200, 50, 50]])
    assert ious.shape == (1, 2)
    assert ious[0, 0] == pytest.approx(2500 / 17500, rel=1e-4)
    assert ious[0, 1] == 0.0
    assert mot.compute_iou_matrix([], [[0, 0, 10, 10]]).shape == (0, 1)


def test_bytetrack_keeps_id_on_low_score_occlusion_while_sort_loses_update():
    seq_det = lambda x, score: [{"box": [x, 40.0, 60.0, 60.0], "score": score, "landmarks": None}]

    bt = mot.MultiObjectTracker()
    sr = mot.MultiObjectTracker()

    for idx, x in enumerate([100.0, 110.0, 120.0, 130.0]):
        score = 0.25 if idx == 2 else 0.85
        bt_tracks = bt.update(seq_det(x, score), "bytetrack", 0.6, 0.2, 0.3, 10)
        sr_tracks = sr.update(seq_det(x, score), "sort", 0.6, 0.2, 0.3, 10)

        if idx == 2:
            assert bt_tracks[0]["state"] == "active" and bt_tracks[0]["trackId"] == 1
            assert sr_tracks[0]["state"] == "lost"

    # Frame 3 keeps Track ID 1 and increments hits differently (ByteTrack hit on low-score frame)
    assert bt_tracks[0]["hits"] == 4
    assert sr_tracks[0]["hits"] == 3


def test_tracker_skip_frame_prediction_and_reset():
    tracker = mot.MultiObjectTracker()
    first = tracker.update(
        [{"box": [100.0, 50.0, 80.0, 80.0], "score": 0.9, "landmarks": None}],
        "bytetrack", 0.6, 0.2, 0.3, 10,
    )
    assert first[0]["trackId"] == 1 and first[0]["state"] == "active"

    second = tracker.update(
        [{"box": [112.0, 50.0, 80.0, 80.0], "score": 0.9, "landmarks": None}],
        "bytetrack", 0.6, 0.2, 0.3, 10,
    )
    assert second[0]["trackId"] == 1

    # Simulated skipped detection frame (detections=None) moves predicted box rightwards
    skipped = tracker.update(None, "bytetrack", 0.6, 0.2, 0.3, 10)
    assert len(skipped) == 1 and skipped[0]["state"] == "lost"
    assert skipped[0]["box"][0] > second[0]["box"][0]

    tracker.reset()
    assert tracker.tracks == []
    assert tracker.total_assigned_ids == 0


def test_haar_and_yunet_detect_sample_video_frames():
    import cv2

    cap = cv2.VideoCapture("samples/tracking/multi_face_real.mp4")
    ok, frame = cap.read()
    cap.release()
    assert ok

    haar_dets = mot.detect_faces(frame, "haar", 0.5)
    assert len(haar_dets) >= 1
    assert all(d["landmarks"] is None and len(d["box"]) == 4 for d in haar_dets)

    if registry.weight_ready(registry.DETECTORS["yunet"]):
        yunet_dets = mot.detect_faces(frame, "yunet", 0.5)
        assert len(yunet_dets) >= 2
        assert all(d["landmarks"] is not None and len(d["landmarks"]) == 5 for d in yunet_dets)
