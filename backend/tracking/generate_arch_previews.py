"""生成追踪四个网络与关联架构页的静态节点预览图（320x200 PNG）。"""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

from . import mot, registry

ROOT = Path(__file__).resolve().parents[2]
VIDEO_PATH = Path(__file__).resolve().parents[1] / "samples" / "tracking" / "multi_face_real.mp4"
OUT_ROOT = ROOT / "frontend" / "public" / "samples" / "tracking-previews"
W, H = 320, 200


def _read_frames() -> tuple[np.ndarray, np.ndarray]:
    cap = cv2.VideoCapture(str(VIDEO_PATH))
    if not cap.isOpened():
        raise RuntimeError(f"无法打开追踪样例视频：{VIDEO_PATH}")
    frames = []
    for _ in range(18):
        ok, frame = cap.read()
        if not ok:
            break
        frames.append(frame)
    cap.release()
    if len(frames) < 2:
        raise RuntimeError("追踪样例视频帧数不足")
    return cv2.resize(frames[0], (W, H), interpolation=cv2.INTER_AREA), cv2.resize(
        frames[min(14, len(frames) - 1)], (W, H), interpolation=cv2.INTER_AREA
    )


def _badge(img: np.ndarray, text: str, org: tuple[int, int], bg: tuple[int, int, int], fg=(255, 255, 255)) -> None:
    font = cv2.FONT_HERSHEY_SIMPLEX
    scale, thickness = 0.36, 1
    (tw, th), _ = cv2.getTextSize(text, font, scale, thickness)
    x, y = org
    x1 = max(2, min(W - tw - 8, x))
    y1 = max(th + 6, min(H - 4, y))
    cv2.rectangle(img, (x1 - 2, y1 - th - 4), (x1 + tw + 4, y1 + 3), bg, -1)
    cv2.putText(img, text, (x1 + 1, y1 - 1), font, scale, fg, thickness, cv2.LINE_AA)


def _dashed_rect(img: np.ndarray, pt1: tuple[int, int], pt2: tuple[int, int], color: tuple[int, int, int], thickness=1) -> None:
    x1, y1 = pt1
    x2, y2 = pt2
    for (ax, ay), (bx, by) in [((x1, y1), (x2, y1)), ((x2, y1), (x2, y2)), ((x2, y2), (x1, y2)), ((x1, y2), (x1, y1))]:
        length = max(1, int(np.hypot(bx - ax, by - ay)))
        step = 7
        for start in range(0, length, step * 2):
            t0 = start / length
            t1 = min(1.0, (start + step) / length)
            p0 = (int(ax + (bx - ax) * t0), int(ay + (by - ay) * t0))
            p1 = (int(ax + (bx - ax) * t1), int(ay + (by - ay) * t1))
            cv2.line(img, p0, p1, color, thickness, cv2.LINE_AA)


def _heatmap_overlay(base: np.ndarray, energy: np.ndarray, alpha=0.58) -> np.ndarray:
    norm = cv2.normalize(energy, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
    cm = cv2.applyColorMap(norm, cv2.COLORMAP_TURBO)
    return cv2.addWeighted(base, 1.0 - alpha, cm, alpha, 0)


def _grid_lines(img: np.ndarray, step: int, color=(225, 232, 240)) -> None:
    overlay = img.copy()
    for x in range(step, W, step):
        cv2.line(overlay, (x, 0), (x, H), color, 1)
    for y in range(step, H, step):
        cv2.line(overlay, (0, y), (W, y), color, 1)
    cv2.addWeighted(overlay, 0.32, img, 0.68, 0, img)


def _gaussian_blobs(centers: list[tuple[float, float, float, float]]) -> np.ndarray:
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    acc = np.zeros((H, W), dtype=np.float32)
    for cx, cy, sigma, amp in centers:
        acc += amp * np.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2.0 * sigma ** 2))
    return acc


def _save(arch: str, name: str, img: np.ndarray) -> None:
    dest = OUT_ROOT / arch / f"{name}.png"
    dest.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(dest), img, [cv2.IMWRITE_PNG_COMPRESSION, 9])


def _detect_preview_faces(frame: np.ndarray):
    dets = mot.detect_faces(frame, "yunet", 0.5) if registry.weight_ready(registry.DETECTORS["yunet"]) else []
    if len(dets) >= 2:
        # Sort left to right
        return sorted(dets, key=lambda d: d["box"][0])[:2]
    # Fallback coordinates for 320x200 frame if YuNet weights aren't loaded
    return [
        {
            "box": [66, 48, 56, 72],
            "score": 0.92,
            "landmarks": [[82, 74], [104, 74], [93, 88], [84, 102], [102, 102]],
        },
        {
            "box": [190, 44, 58, 74],
            "score": 0.91,
            "landmarks": [[206, 70], [230, 70], [218, 84], [208, 98], [228, 98]],
        },
    ]


def _generate_yunet(frame: np.ndarray, faces: list[dict]) -> None:
    f_in = frame.copy()
    _badge(f_in, "RAW 24fps", (8, 20), (30, 41, 59))
    _save("yunet", "frame", f_in)

    f_bgr = frame.copy()
    cv2.rectangle(f_bgr, (2, 2), (W - 3, H - 3), (37, 99, 235), 2)
    _badge(f_bgr, "BGR 640x360", (8, 20), (29, 78, 216))
    _save("yunet", "image", f_bgr)

    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY).astype(np.float32)
    grad = np.hypot(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))

    c3 = _heatmap_overlay(frame, grad, 0.55)
    _grid_lines(c3, 16)
    _badge(c3, "C3 /8", (8, 20), (15, 118, 110))
    _save("yunet", "c3", c3)

    c4_energy = cv2.GaussianBlur(grad, (15, 15), 4.0)
    c4 = _heatmap_overlay(frame, c4_energy, 0.60)
    _grid_lines(c4, 32)
    _badge(c4, "C4 /16", (8, 20), (15, 118, 110))
    _save("yunet", "c4", c4)

    centers = [(d["box"][0] + d["box"][2] / 2, d["box"][1] + d["box"][3] / 2, 26.0, 1.0) for d in faces]
    c5 = _heatmap_overlay(frame, _gaussian_blobs(centers), 0.62)
    _grid_lines(c5, 48)
    _badge(c5, "C5 /32", (8, 20), (15, 118, 110))
    _save("yunet", "c5", c5)

    # Tiny FPN 3-scale fusion strip
    pyr = np.full((H, W, 3), 246, dtype=np.uint8)
    pw = (W - 24) // 3
    for idx, (src, label, col) in enumerate([(c3, "P3 /8", (15, 118, 110)), (c4, "P4 /16", (37, 99, 235)), (c5, "P5 /32", (124, 58, 237))]):
        x0 = 6 + idx * (pw + 6)
        thumb = cv2.resize(src, (pw, H - 34), interpolation=cv2.INTER_AREA)
        pyr[24 : H - 10, x0 : x0 + pw] = thumb
        cv2.rectangle(pyr, (x0, 24), (x0 + pw, H - 10), col, 2)
        _badge(pyr, label, (x0 + 4, 18), col)
    _save("yunet", "pyramid", pyr)

    cls_map = _heatmap_overlay((frame * 0.45).astype(np.uint8), _gaussian_blobs([(c[0], c[1], 14.0, 1.0) for c in centers]), 0.72)
    _badge(cls_map, "cls", (8, 20), (124, 58, 237))
    _save("yunet", "cls", cls_map)

    obj_blobs = _gaussian_blobs([(c[0], c[1], 22.0, 0.95) for c in centers])
    obj_map = _heatmap_overlay((frame * 0.45).astype(np.uint8), obj_blobs, 0.70)
    _badge(obj_map, "obj", (8, 20), (124, 58, 237))
    _save("yunet", "obj", obj_map)

    bbox_img = (frame * 0.8).astype(np.uint8)
    _grid_lines(bbox_img, 32)
    for d in faces:
        x, y, bw, bh = [int(round(v)) for v in d["box"]]
        cx, cy = x + bw // 2, y + bh // 2
        cv2.circle(bbox_img, (cx, cy), 4, (56, 189, 248), -1)
        _dashed_rect(bbox_img, (x - 4, y - 3), (x + bw + 4, y + bh + 3), (56, 189, 248), 1)
        cv2.rectangle(bbox_img, (x, y), (x + bw, y + bh), (14, 165, 233), 2)
        cv2.arrowedLine(bbox_img, (cx, cy), (x + bw, cy), (250, 204, 21), 2, tipLength=0.25)
        cv2.arrowedLine(bbox_img, (cx, cy), (cx, y), (250, 204, 21), 2, tipLength=0.25)
    _badge(bbox_img, "bbox", (8, 20), (3, 105, 161))
    _save("yunet", "bbox", bbox_img)

    kps_img = (frame * 0.75).astype(np.uint8)
    for d in faces:
        x, y, bw, bh = [int(round(v)) for v in d["box"]]
        cv2.rectangle(kps_img, (x, y), (x + bw, y + bh), (148, 163, 184), 1)
        for idx, (kx, ky) in enumerate(d.get("landmarks") or []):
            col = [(34, 197, 94), (34, 197, 94), (250, 204, 21), (244, 63, 94), (244, 63, 94)][idx % 5]
            cv2.circle(kps_img, (int(round(kx)), int(round(ky))), 4, (255, 255, 255), -1)
            cv2.circle(kps_img, (int(round(kx)), int(round(ky))), 3, col, -1)
    _badge(kps_img, "5-kps", (8, 20), (190, 24, 93))
    _save("yunet", "kps", kps_img)

    det_img = frame.copy()
    for d in faces:
        x, y, bw, bh = [int(round(v)) for v in d["box"]]
        cv2.rectangle(det_img, (x, y), (x + bw, y + bh), (34, 197, 94), 2)
        _badge(det_img, f"{d['score']:.2f}", (x, max(16, y - 4)), (22, 163, 74))
        for kx, ky in d.get("landmarks") or []:
            cv2.circle(det_img, (int(round(kx)), int(round(ky))), 2, (250, 204, 21), -1)
    _save("yunet", "detections", det_img)


def _generate_haar(frame: np.ndarray, faces: list[dict]) -> None:
    f_in = frame.copy()
    _badge(f_in, "RAW 24fps", (8, 20), (30, 41, 59))
    _save("haar", "frame", f_in)

    f_bgr = frame.copy()
    cv2.rectangle(f_bgr, (2, 2), (W - 3, H - 3), (37, 99, 235), 2)
    _badge(f_bgr, "BGR 640x360", (8, 20), (29, 78, 216))
    _save("haar", "image", f_bgr)

    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    eq = cv2.equalizeHist(gray)
    eq_bgr = cv2.cvtColor(eq, cv2.COLOR_GRAY2BGR)
    luma = eq_bgr.copy()
    _badge(luma, "Y eqHist", (8, 20), (71, 85, 105))
    _save("haar", "luma", luma)

    integ = cv2.integral(eq)[1:, 1:]
    sums = cv2.addWeighted(eq_bgr, 0.50, cv2.applyColorMap(cv2.normalize(integ, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8), cv2.COLORMAP_OCEAN), 0.50, 0)
    # Draw Haar edge / line rectangle template on first face
    fx, fy, fw, fh = [int(round(v)) for v in faces[0]["box"]]
    rx, ry, rw, rh = fx + fw // 6, fy + fh // 4, max(24, int(fw * 0.68)), max(14, int(fh * 0.32))
    cv2.rectangle(sums, (rx, ry), (rx + rw, ry + rh // 2), (245, 245, 245), -1)
    cv2.rectangle(sums, (rx, ry + rh // 2), (rx + rw, ry + rh), (25, 25, 30), -1)
    cv2.rectangle(sums, (rx, ry), (rx + rw, ry + rh), (250, 204, 21), 2)
    _badge(sums, "I(x,y)", (8, 20), (14, 116, 144))
    _save("haar", "sums", sums)

    win = (eq_bgr * 0.85).astype(np.uint8)
    for gx in range(22, W - 40, 44):
        for gy in range(18, H - 36, 40):
            sz = 32 if (gx + gy) % 3 else 46
            cv2.rectangle(win, (gx, gy), (gx + sz, gy + sz), (56, 189, 248), 1)
    _badge(win, "1.1x scan", (8, 20), (2, 132, 199))
    _save("haar", "windows", win)

    acc = (eq_bgr * 0.85).astype(np.uint8)
    for d in faces:
        x, y, bw, bh = [int(round(v)) for v in d["box"]]
        for dx, dy, ds in [(-4, -3, 2), (3, 2, -2), (-2, 4, 0), (4, -2, 3)]:
            cv2.rectangle(acc, (x + dx, y + dy), (x + bw + dx + ds, y + bh + dy + ds), (249, 115, 22), 1)
    _badge(acc, "25 stages", (8, 20), (194, 65, 12))
    _save("haar", "accepted", acc)

    det = frame.copy()
    for d in faces:
        x, y, bw, bh = [int(round(v)) for v in d["box"]]
        cv2.rectangle(det, (x, y), (x + bw, y + bh), (16, 185, 129), 2)
        _badge(det, f"w->0.88", (x, max(16, y - 4)), (5, 150, 105))
    _save("haar", "detections", det)


def _draw_trail(img: np.ndarray, pts: list[tuple[int, int]], col: tuple[int, int, int]) -> None:
    for i in range(1, len(pts)):
        cv2.line(img, pts[i - 1], pts[i], col, 2, cv2.LINE_AA)
    for pt in pts[:-1]:
        cv2.circle(img, pt, 2, col, -1)


def _generate_tracker(arch: str, prev_frame: np.ndarray, curr_frame: np.ndarray, faces: list[dict]) -> None:
    # Two real faces: left=#1 (high score 0.94), right=#2 (low score 0.32 side-glance)
    f1 = [int(round(v)) for v in faces[0]["box"]]
    f2 = [int(round(v)) for v in faces[1]["box"]]
    f1_prev = [f1[0] - 8, f1[1] + 2, f1[2], f1[3]]
    f2_prev = [f2[0] + 6, f2[1] - 2, f2[2], f2[3]]
    f3_lost = [132, 118, 36, 44]

    c1 = (34, 197, 94)    # green #1
    c2 = (245, 158, 11)   # amber #2
    c_pred = (56, 189, 248)
    c_new = (168, 85, 247)

    # 1. detections
    det = curr_frame.copy()
    cv2.rectangle(det, (f1[0], f1[1]), (f1[0] + f1[2], f1[1] + f1[3]), c1, 2)
    _badge(det, "D1 0.94", (f1[0], max(16, f1[1] - 4)), (22, 163, 74))
    if arch == "bytetrack":
        _dashed_rect(det, (f2[0], f2[1]), (f2[0] + f2[2], f2[1] + f2[3]), c2, 2)
        _badge(det, "D2 0.32", (f2[0], max(16, f2[1] - 4)), (180, 83, 9))
    else:
        _dashed_rect(det, (f2[0], f2[1]), (f2[0] + f2[2], f2[1] + f2[3]), (148, 163, 184), 1)
        cv2.line(det, (f2[0] + 4, f2[1] + 4), (f2[0] + f2[2] - 4, f2[1] + f2[3] - 4), (220, 38, 38), 2)
        _badge(det, "D2<0.60", (f2[0], max(16, f2[1] - 4)), (100, 116, 139))
    _save(arch, "detections", det)

    # 2. history (t-1 tracks + trails on dimmed previous frame)
    hist = (prev_frame * 0.72).astype(np.uint8)
    t1_trail = [(f1_prev[0] + f1_prev[2] // 2 - dx, f1_prev[1] + f1_prev[3] // 2 + dy) for dx, dy in [(26, 6), (18, 4), (10, 2), (0, 0)]]
    t2_trail = [(f2_prev[0] + f2_prev[2] // 2 + dx, f2_prev[1] + f2_prev[3] // 2 + dy) for dx, dy in [(24, -4), (16, -3), (8, -1), (0, 0)]]
    _draw_trail(hist, t1_trail, c1)
    _draw_trail(hist, t2_trail, c2)
    cv2.rectangle(hist, (f1_prev[0], f1_prev[1]), (f1_prev[0] + f1_prev[2], f1_prev[1] + f1_prev[3]), c1, 2)
    cv2.rectangle(hist, (f2_prev[0], f2_prev[1]), (f2_prev[0] + f2_prev[2], f2_prev[1] + f2_prev[3]), c2, 2)
    _dashed_rect(hist, (f3_lost[0], f3_lost[1]), (f3_lost[0] + f3_lost[2], f3_lost[1] + f3_lost[3]), (148, 163, 184), 1)
    _badge(hist, "#1 t-1", (f1_prev[0], max(16, f1_prev[1] - 4)), (22, 163, 74))
    _badge(hist, "#2 t-1", (f2_prev[0], max(16, f2_prev[1] - 4)), (180, 83, 9))
    _badge(hist, "#3 lost", (f3_lost[0], max(16, f3_lost[1] - 4)), (71, 85, 105))
    _save(arch, "history", hist)

    # 3. predicted (Kalman prediction from t-1 to t^-)
    pred = (curr_frame * 0.78).astype(np.uint8)
    for fp, fn, tag in [(f1_prev, f1, "#1 pred"), (f2_prev, f2, "#2 pred")]:
        _dashed_rect(pred, (fp[0], fp[1]), (fp[0] + fp[2], fp[1] + fp[3]), (148, 163, 184), 1)
        cv2.rectangle(pred, (fn[0] - 2, fn[1] - 1), (fn[0] + fn[2] - 2, fn[1] + fn[3] - 1), c_pred, 2)
        p_c = (fp[0] + fp[2] // 2, fp[1] + fp[3] // 2)
        n_c = (fn[0] + fn[2] // 2 - 2, fn[1] + fn[3] // 2 - 1)
        cv2.arrowedLine(pred, p_c, n_c, (250, 204, 21), 2, tipLength=0.35)
        _badge(pred, tag, (fn[0], max(16, fn[1] - 4)), (2, 132, 199))
    _save(arch, "predicted", pred)

    # 4. first (ByteTrack only)
    if arch == "bytetrack":
        first = curr_frame.copy()
        cv2.rectangle(first, (f1[0], f1[1]), (f1[0] + f1[2], f1[1] + f1[3]), c1, 2)
        _badge(first, "#1=D1 OK", (f1[0], max(16, f1[1] - 4)), (22, 163, 74))
        _dashed_rect(first, (f2[0], f2[1]), (f2[0] + f2[2], f2[1] + f2[3]), c2, 2)
        _badge(first, "D2 low", (f2[0], max(16, f2[1] - 4)), (180, 83, 9))
        _save(arch, "first", first)

    # 5. matches
    matches = curr_frame.copy()
    cv2.rectangle(matches, (f1[0], f1[1]), (f1[0] + f1[2], f1[1] + f1[3]), c1, 2)
    _badge(matches, "#1 match", (f1[0], max(16, f1[1] - 4)), (22, 163, 74))
    if arch == "bytetrack":
        cv2.rectangle(matches, (f2[0], f2[1]), (f2[0] + f2[2], f2[1] + f2[3]), (20, 184, 166), 2)
        _badge(matches, "#2 rescue", (f2[0], max(16, f2[1] - 4)), (15, 118, 110))
    else:
        _dashed_rect(matches, (f2[0], f2[1]), (f2[0] + f2[2], f2[1] + f2[3]), (220, 38, 38), 2)
        _badge(matches, "#2 miss", (f2[0], max(16, f2[1] - 4)), (185, 28, 28))
    _save(arch, "matches", matches)

    # 6. retained
    ret = curr_frame.copy()
    _draw_trail(ret, [*t1_trail, (f1[0] + f1[2] // 2, f1[1] + f1[3] // 2)], c1)
    cv2.rectangle(ret, (f1[0], f1[1]), (f1[0] + f1[2], f1[1] + f1[3]), c1, 2)
    _badge(ret, "#1 active", (f1[0], max(16, f1[1] - 4)), (22, 163, 74))
    if arch == "bytetrack":
        _draw_trail(ret, [*t2_trail, (f2[0] + f2[2] // 2, f2[1] + f2[3] // 2)], (20, 184, 166))
        cv2.rectangle(ret, (f2[0], f2[1]), (f2[0] + f2[2], f2[1] + f2[3]), (20, 184, 166), 2)
        _badge(ret, "#2 active", (f2[0], max(16, f2[1] - 4)), (15, 118, 110))
    else:
        _dashed_rect(ret, (f2[0], f2[1]), (f2[0] + f2[2], f2[1] + f2[3]), c2, 2)
        _badge(ret, "#2 lost", (f2[0], max(16, f2[1] - 4)), (180, 83, 9))
    _save(arch, "retained", ret)


def main() -> int:
    prev_frame, curr_frame = _read_frames()
    faces = _detect_preview_faces(curr_frame)
    _generate_yunet(curr_frame, faces)
    _generate_haar(curr_frame, faces)
    _generate_tracker("bytetrack", prev_frame, curr_frame, faces)
    _generate_tracker("sort", prev_frame, curr_frame, faces)
    count = len(list(OUT_ROOT.glob("*/*.png")))
    print(f"已生成 {count} 张架构静态节点预览图 -> {OUT_ROOT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
