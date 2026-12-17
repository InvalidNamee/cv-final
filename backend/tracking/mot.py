"""人脸检测器（YuNet / Viola-Jones Haar）与 Kalman + ByteTrack / SORT 多目标追踪实现。"""

from math import exp
from pathlib import Path
from threading import Lock

import cv2
import numpy as np
from scipy.optimize import linear_sum_assignment

from .registry import DETECTORS, detector_lock, require_weight_path

MAX_TRAIL_POINTS = 60
_yunet_cache: dict[Path, tuple[object, Lock]] = {}
_haar_cache: dict[Path, tuple[cv2.CascadeClassifier, Lock]] = {}


def _get_yunet(path: Path):
    lock = detector_lock()
    with lock:
        entry = _yunet_cache.get(path)
        if entry is None:
            model = cv2.FaceDetectorYN.create(str(path), "", (320, 320), 0.5, 0.3, 100)
            entry = (model, Lock())
            _yunet_cache[path] = entry
        return entry


def _get_haar(path: Path):
    lock = detector_lock()
    with lock:
        entry = _haar_cache.get(path)
        if entry is None:
            cascade = cv2.CascadeClassifier(str(path))
            if cascade.empty():
                raise RuntimeError(f"无法加载 Haar 级联文件：{path}")
            entry = (cascade, Lock())
            _haar_cache[path] = entry
        return entry


def detect_yunet(frame: np.ndarray, threshold: float) -> list[dict]:
    path = require_weight_path(DETECTORS["yunet"])
    detector, call_lock = _get_yunet(path)
    height, width = frame.shape[:2]
    with call_lock:
        detector.setInputSize((width, height))
        detector.setScoreThreshold(float(threshold))
        _, raw_faces = detector.detect(frame)
    if raw_faces is None or len(raw_faces) == 0:
        return []
    detections = []
    for row in raw_faces:
        x, y, w, h = (float(row[0]), float(row[1]), float(row[2]), float(row[3]))
        score = float(row[14])
        if w <= 1 or h <= 1:
            continue
        landmarks = [[round(float(row[4 + i * 2]), 1), round(float(row[5 + i * 2]), 1)] for i in range(5)]
        detections.append({
            "box": [round(x, 1), round(y, 1), round(w, 1), round(h, 1)],
            "score": round(score, 4),
            "landmarks": landmarks,
        })
    return detections


def detect_haar(frame: np.ndarray, threshold: float) -> list[dict]:
    path = require_weight_path(DETECTORS["haar"])
    cascade, call_lock = _get_haar(path)
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    gray = cv2.equalizeHist(gray)
    with call_lock:
        rects, _levels, weights = cascade.detectMultiScale3(
            gray,
            scaleFactor=1.1,
            minNeighbors=5,
            minSize=(28, 28),
            outputRejectLevels=True,
        )
    if len(rects) == 0:
        return []
    weight_list = np.asarray(weights, dtype=np.float32).ravel()
    detections = []
    for idx, (x, y, w, h) in enumerate(rects):
        raw_weight = float(weight_list[idx]) if idx < len(weight_list) else 2.0
        # 把 Haar 阶段权重映射到近似 [0.55, 0.98] 分数，用于与 threshold 联动筛选。
        score = min(0.98, 0.55 + 0.43 * (1.0 - exp(-max(0.0, raw_weight) / 6.0)))
        if score < threshold:
            continue
        detections.append({
            "box": [round(float(x), 1), round(float(y), 1), round(float(w), 1), round(float(h), 1)],
            "score": round(score, 4),
            "landmarks": None,
        })
    return detections


def detect_faces(frame: np.ndarray, detector_id: str, threshold: float) -> list[dict]:
    if detector_id == "yunet":
        return detect_yunet(frame, threshold)
    if detector_id == "haar":
        return detect_haar(frame, threshold)
    raise ValueError(f"不支持的人脸检测器：{detector_id}")


def compute_iou_matrix(boxes_a: list[list[float]], boxes_b: list[list[float]]) -> np.ndarray:
    """计算两组 [x, y, w, h] 框的 [len(a), len(b)] IoU 矩阵。"""
    if not boxes_a or not boxes_b:
        return np.zeros((len(boxes_a), len(boxes_b)), dtype=np.float32)
    a = np.asarray(boxes_a, dtype=np.float32)
    b = np.asarray(boxes_b, dtype=np.float32)
    ax1, ay1, aw, ah = a[:, 0:1], a[:, 1:2], np.maximum(a[:, 2:3], 0.0), np.maximum(a[:, 3:4], 0.0)
    bx1, by1, bw, bh = b[:, 0:1].T, b[:, 1:2].T, np.maximum(b[:, 2:3].T, 0.0), np.maximum(b[:, 3:4].T, 0.0)
    ax2, ay2 = ax1 + aw, ay1 + ah
    bx2, by2 = bx1 + bw, by1 + bh

    inter_w = np.maximum(0.0, np.minimum(ax2, bx2) - np.maximum(ax1, bx1))
    inter_h = np.maximum(0.0, np.minimum(ay2, by2) - np.maximum(ay1, by1))
    inter = inter_w * inter_h
    union = aw * ah + bw * bh - inter
    return np.where(union > 1e-6, inter / np.maximum(union, 1e-6), 0.0)


def _xywh_to_cxcywh(box: list[float]) -> np.ndarray:
    x, y, w, h = box
    return np.array([x + w / 2.0, y + h / 2.0, max(4.0, w), max(4.0, h)], dtype=np.float32)


def _cxcywh_to_xywh(state: np.ndarray) -> list[float]:
    cx, cy, w, h = float(state[0]), float(state[1]), max(4.0, float(state[2])), max(4.0, float(state[3]))
    return [round(cx - w / 2.0, 1), round(cy - h / 2.0, 1), round(w, 1), round(h, 1)]


class KalmanBoxTracker:
    """使用 8 维匀速运动 Kalman 滤波器跟踪单个人脸框。"""

    def __init__(self, track_id: int, detection: dict):
        self.track_id = track_id
        self.kf = cv2.KalmanFilter(8, 4)
        self.kf.transitionMatrix = np.array([
            [1, 0, 0, 0, 1, 0, 0, 0],
            [0, 1, 0, 0, 0, 1, 0, 0],
            [0, 0, 1, 0, 0, 0, 1, 0],
            [0, 0, 0, 1, 0, 0, 0, 1],
            [0, 0, 0, 0, 1, 0, 0, 0],
            [0, 0, 0, 0, 0, 1, 0, 0],
            [0, 0, 0, 0, 0, 0, 1, 0],
            [0, 0, 0, 0, 0, 0, 0, 1],
        ], dtype=np.float32)
        self.kf.measurementMatrix = np.eye(4, 8, dtype=np.float32)
        self.kf.processNoiseCov = np.diag([0.05, 0.05, 0.05, 0.05, 0.01, 0.01, 0.005, 0.005]).astype(np.float32)
        self.kf.measurementNoiseCov = np.diag([0.5, 0.5, 0.5, 0.5]).astype(np.float32)
        self.kf.errorCovPost = np.eye(8, dtype=np.float32) * 10.0

        z = _xywh_to_cxcywh(detection["box"])
        self.kf.statePost = np.array([z[0], z[1], z[2], z[3], 0, 0, 0, 0], dtype=np.float32).reshape(8, 1)
        self.box = list(detection["box"])
        self.score = float(detection["score"])
        self.landmarks = detection.get("landmarks")
        self.hits = 1
        self.age = 1
        self.time_since_update = 0
        self.state = "active"
        self.trail: list[list[float]] = [[round(float(z[0]), 1), round(float(z[1]), 1)]]

    def predict(self) -> list[float]:
        predicted = self.kf.predict().ravel()
        self.box = _cxcywh_to_xywh(predicted)
        self.age += 1
        self.time_since_update += 1
        self.state = "lost"
        cx = round(self.box[0] + self.box[2] / 2.0, 1)
        cy = round(self.box[1] + self.box[3] / 2.0, 1)
        self.trail.append([cx, cy])
        if len(self.trail) > MAX_TRAIL_POINTS:
            self.trail = self.trail[-MAX_TRAIL_POINTS:]
        return self.box

    def update(self, detection: dict):
        z = _xywh_to_cxcywh(detection["box"]).reshape(4, 1)
        corrected = self.kf.correct(z).ravel()
        self.box = _cxcywh_to_xywh(corrected)
        self.score = float(detection["score"])
        self.landmarks = detection.get("landmarks")
        self.hits += 1
        self.time_since_update = 0
        self.state = "active"
        cx = round(self.box[0] + self.box[2] / 2.0, 1)
        cy = round(self.box[1] + self.box[3] / 2.0, 1)
        if self.trail:
            self.trail[-1] = [cx, cy]
        else:
            self.trail.append([cx, cy])

    def serialize(self) -> dict:
        cx = round(self.box[0] + self.box[2] / 2.0, 1)
        cy = round(self.box[1] + self.box[3] / 2.0, 1)
        return {
            "trackId": self.track_id,
            "box": self.box,
            "score": round(self.score, 4),
            "landmarks": self.landmarks,
            "state": self.state,
            "age": self.age,
            "hits": self.hits,
            "center": [cx, cy],
            "trail": list(self.trail),
        }


class MultiObjectTracker:
    """支持 ByteTrack（高低分双阶段关联）与 SORT（单阶段高分关联）的多目标追踪器。"""

    def __init__(self):
        self._next_id = 1
        self.tracks: list[KalmanBoxTracker] = []

    def reset(self):
        self._next_id = 1
        self.tracks.clear()

    def _associate(
        self,
        track_indices: list[int],
        detections: list[dict],
        det_indices: list[int],
        iou_threshold: float,
    ) -> tuple[list[tuple[int, int]], list[int], list[int]]:
        if not track_indices or not det_indices:
            return [], list(track_indices), list(det_indices)
        track_boxes = [self.tracks[idx].box for idx in track_indices]
        det_boxes = [detections[idx]["box"] for idx in det_indices]
        ious = compute_iou_matrix(track_boxes, det_boxes)
        rows, cols = linear_sum_assignment(1.0 - ious)

        matched: list[tuple[int, int]] = []
        used_rows: set[int] = set()
        used_cols: set[int] = set()
        for r, c in zip(rows.tolist(), cols.tolist(), strict=True):
            if ious[r, c] >= iou_threshold:
                matched.append((track_indices[r], det_indices[c]))
                used_rows.add(r)
                used_cols.add(c)
        unmatched_tracks = [track_indices[r] for r in range(len(track_indices)) if r not in used_rows]
        unmatched_dets = [det_indices[c] for c in range(len(det_indices)) if c not in used_cols]
        return matched, unmatched_tracks, unmatched_dets

    def update(
        self,
        detections: list[dict] | None,
        mode: str,
        score_threshold: float,
        low_score_threshold: float,
        iou_threshold: float,
        max_age: int,
    ) -> list[dict]:
        for tracker in self.tracks:
            tracker.predict()

        if detections is None:
            # 跳帧预测：保留未过期的预测状态，但把刚才活跃的标记为当前预测展示。
            self.tracks = [t for t in self.tracks if t.time_since_update <= max_age]
            visible = [t.serialize() for t in self.tracks if t.hits >= 1]
            visible.sort(key=lambda item: (item["state"] != "active", item["trackId"]))
            return visible

        high_indices = [i for i, d in enumerate(detections) if d["score"] >= score_threshold]
        low_indices = (
            [i for i, d in enumerate(detections) if low_score_threshold <= d["score"] < score_threshold]
            if mode == "bytetrack"
            else []
        )

        all_track_indices = list(range(len(self.tracks)))
        matched_high, unmatched_tracks, unmatched_high_dets = self._associate(
            all_track_indices, detections, high_indices, iou_threshold,
        )
        for track_idx, det_idx in matched_high:
            self.tracks[track_idx].update(detections[det_idx])

        if mode == "bytetrack" and unmatched_tracks and low_indices:
            # 仅对上一帧仍活跃的轨迹（time_since_update == 1）用低分框二阶段关联，避免复活陈旧丢失轨迹误匹配。
            recently_active = [idx for idx in unmatched_tracks if self.tracks[idx].time_since_update == 1]
            matched_low, _, _ = self._associate(
                recently_active, detections, low_indices, iou_threshold,
            )
            for track_idx, det_idx in matched_low:
                self.tracks[track_idx].update(detections[det_idx])

        for det_idx in unmatched_high_dets:
            self.tracks.append(KalmanBoxTracker(self._next_id, detections[det_idx]))
            self._next_id += 1

        self.tracks = [t for t in self.tracks if t.time_since_update <= max_age]
        visible = [t.serialize() for t in self.tracks]
        visible.sort(key=lambda item: (item["state"] != "active", item["trackId"]))
        return visible

    @property
    def total_assigned_ids(self) -> int:
        return self._next_id - 1
