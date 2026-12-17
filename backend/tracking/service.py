"""实时人脸检测与追踪会话服务及参数校验。"""

from dataclasses import dataclass, field
from threading import Lock
from time import monotonic, perf_counter
from uuid import uuid4

from fastapi import HTTPException

from processing import decode_image, parse_single_image_upload

from .mot import MultiObjectTracker, detect_faces
from .registry import DEFAULT_PARAMS, DETECTORS, SUPPORTED_PARAMS, TRACKERS, catalog_payload, require_weight_path

SESSION_TTL_SECONDS = 600.0
MAX_SESSIONS = 32


def validate_params(raw: dict | None) -> dict:
    if raw is None:
        return dict(DEFAULT_PARAMS)
    if not isinstance(raw, dict):
        raise HTTPException(400, "params 必须为 JSON 对象")
    unknown = raw.keys() - DEFAULT_PARAMS.keys()
    if unknown:
        raise HTTPException(400, f"存在不支持的参数：{', '.join(sorted(unknown))}")
    merged = DEFAULT_PARAMS | raw
    if merged["detector"] not in DETECTORS:
        raise HTTPException(400, f"不支持的检测器：{merged['detector']}")
    if merged["tracker"] not in TRACKERS:
        raise HTTPException(400, f"不支持的追踪器：{merged['tracker']}")

    for key in ("scoreThreshold", "lowScoreThreshold", "iouThreshold"):
        rule = SUPPORTED_PARAMS[key]
        val = merged[key]
        if isinstance(val, bool) or not isinstance(val, (int, float)) or not rule["min"] <= float(val) <= rule["max"]:
            raise HTTPException(400, f"{key} 必须为 {rule['min']} 到 {rule['max']} 之间的数值")
        merged[key] = float(val)
    if merged["lowScoreThreshold"] >= merged["scoreThreshold"]:
        merged["lowScoreThreshold"] = max(0.1, round(merged["scoreThreshold"] - 0.05, 2))

    for key in ("maxAge", "detectInterval"):
        rule = SUPPORTED_PARAMS[key]
        val = merged[key]
        if type(val) is not int or not rule["min"] <= val <= rule["max"]:
            raise HTTPException(400, f"{key} 必须为 {rule['min']} 到 {rule['max']} 的整数")
    return merged


@dataclass
class TrackingSession:
    session_id: str
    params: dict
    tracker: MultiObjectTracker = field(default_factory=MultiObjectTracker)
    frame_index: int = 0
    last_access: float = field(default_factory=monotonic)
    lock: Lock = field(default_factory=Lock)


class SessionStore:
    def __init__(self, ttl: float = SESSION_TTL_SECONDS, max_sessions: int = MAX_SESSIONS):
        self._ttl = ttl
        self._max_sessions = max_sessions
        self._lock = Lock()
        self._sessions: dict[str, TrackingSession] = {}

    def _prune_locked(self, now: float):
        expired = [sid for sid, item in self._sessions.items() if now - item.last_access > self._ttl]
        for sid in expired:
            del self._sessions[sid]

    def create(self, raw_params: dict | None = None) -> TrackingSession:
        params = validate_params(raw_params)
        now = monotonic()
        session = TrackingSession(session_id=uuid4().hex[:12], params=params, last_access=now)
        with self._lock:
            self._prune_locked(now)
            while len(self._sessions) >= self._max_sessions:
                oldest_id = min(self._sessions, key=lambda sid: self._sessions[sid].last_access)
                del self._sessions[oldest_id]
            self._sessions[session.session_id] = session
        return session

    def get(self, session_id: str) -> TrackingSession:
        now = monotonic()
        with self._lock:
            self._prune_locked(now)
            session = self._sessions.get(session_id)
            if session is None:
                raise HTTPException(404, "追踪会话不存在或已过期，请重新开始追踪")
            session.last_access = now
            return session

    def delete(self, session_id: str) -> bool:
        with self._lock:
            return self._sessions.pop(session_id, None) is not None


sessions = SessionStore()


def model_catalog() -> dict:
    return catalog_payload()


def create_session_payload(raw_params: dict | None = None) -> dict:
    session = sessions.create(raw_params)
    return {"sessionId": session.session_id, "params": session.params, "backend": "cpu"}


def reset_session_payload(session_id: str) -> dict:
    session = sessions.get(session_id)
    with session.lock:
        session.tracker.reset()
        session.frame_index = 0
    return {"sessionId": session_id, "reset": True}


def delete_session_payload(session_id: str) -> dict:
    sessions.delete(session_id)
    return {"sessionId": session_id, "closed": True}


def process_frame_upload(session_id: str, content_type: str, body: bytes) -> dict:
    session = sessions.get(session_id)
    started = perf_counter()
    image_bytes, raw_params = parse_single_image_upload(content_type, body)
    params = validate_params(raw_params)
    frame = decode_image(image_bytes)
    decode_ms = (perf_counter() - started) * 1000

    height, width = frame.shape[:2]
    detector_id = params["detector"]
    tracker_id = params["tracker"]
    require_weight_path(DETECTORS[detector_id])

    with session.lock:
        session.params = params
        frame_idx = session.frame_index
        session.frame_index += 1
        interval = params["detectInterval"]
        predicted_only = interval > 1 and (frame_idx % interval != 0) and bool(session.tracker.tracks)

        detect_started = perf_counter()
        if predicted_only:
            detections = None
            detect_ms = 0.0
        else:
            det_thresh = (
                min(params["scoreThreshold"], params["lowScoreThreshold"])
                if tracker_id == "bytetrack"
                else params["scoreThreshold"]
            )
            detections = detect_faces(frame, detector_id, det_thresh)
            detect_ms = (perf_counter() - detect_started) * 1000

        track_started = perf_counter()
        tracks = session.tracker.update(
            detections=detections,
            mode=tracker_id,
            score_threshold=params["scoreThreshold"],
            low_score_threshold=params["lowScoreThreshold"],
            iou_threshold=params["iouThreshold"],
            max_age=params["maxAge"],
        )
        track_ms = (perf_counter() - track_started) * 1000
        total_ids = session.tracker.total_assigned_ids

    active_count = sum(1 for item in tracks if item["state"] == "active")
    return {
        "sessionId": session_id,
        "frameIndex": frame_idx,
        "imageSize": {"width": width, "height": height},
        "detector": detector_id,
        "tracker": tracker_id,
        "backend": "cpu",
        "predictedOnly": predicted_only,
        "detectionCount": len(detections) if detections is not None else 0,
        "activeTrackCount": active_count,
        "totalIds": total_ids,
        "tracks": tracks,
        "timingMs": {
            "decodeMs": round(decode_ms, 2),
            "detectMs": round(detect_ms, 2),
            "trackMs": round(track_ms, 2),
            "totalMs": round((perf_counter() - started) * 1000, 2),
        },
    }
