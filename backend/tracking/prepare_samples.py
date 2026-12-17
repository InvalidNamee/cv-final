"""离线制备并校验实时人脸追踪真实实拍示例视频。"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

import cv2

from . import mot, registry

SAMPLE_DIR = Path(__file__).resolve().parents[1] / "samples" / "tracking"


@dataclass(frozen=True)
class SampleSpec:
    filename: str
    title: str
    description: str
    raw_filename: str
    source_url: str
    author: str
    license: str
    start_sec: float
    duration_sec: float
    min_frame0_yunet: int
    min_frame0_haar: int


SPECS: tuple[SampleSpec, ...] = (
    SampleSpec(
        filename="single_face_real.mp4",
        title="单人实拍转头",
        description="真实单人正面与左右转头实拍视频（检验 YuNet/Haar 偏转鲁棒性与 ID 维持）",
        raw_filename="head-pose-face-detection-female.mp4",
        source_url="https://github.com/intel-iot-devkit/sample-videos/raw/master/head-pose-face-detection-female.mp4",
        author="Intel IoT DevKit",
        license="CC-BY-4.0",
        start_sec=3.0,
        duration_sec=10.0,
        min_frame0_yunet=1,
        min_frame0_haar=1,
    ),
    SampleSpec(
        filename="multi_face_real.mp4",
        title="多人实拍互动",
        description="真实双人同框与转头实拍视频（检验多人脸多目标关联与短时遮挡延续）",
        raw_filename="head-pose-face-detection-female-and-male.mp4",
        source_url="https://github.com/intel-iot-devkit/sample-videos/raw/master/head-pose-face-detection-female-and-male.mp4",
        author="Intel IoT DevKit",
        license="CC-BY-4.0",
        start_sec=2.5,
        duration_sec=9.5,
        min_frame0_yunet=2,
        min_frame0_haar=1,
    ),
)

LEGACY_SYNTHETIC_FILES = ("single_face_pan.mp4", "dual_face_motion.mp4")


def _find_ffmpeg() -> str:
    ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
    if not Path(ffmpeg).exists():
        raise RuntimeError("未找到 ffmpeg，可先通过 brew install ffmpeg 安装后重试")
    return ffmpeg


def _ensure_raw_video(spec: SampleSpec, source_dir: Path, allow_download: bool) -> Path:
    source_dir.mkdir(parents=True, exist_ok=True)
    raw_path = source_dir / spec.raw_filename
    if raw_path.is_file() and raw_path.stat().st_size > 0:
        return raw_path
    if not allow_download:
        raise FileNotFoundError(
            f"缺少原始实拍视频：{raw_path}；请先下载 {spec.source_url} 到该目录，或传入 --download"
        )
    with NamedTemporaryFile(dir=source_dir, prefix=f".{spec.raw_filename}.", suffix=".tmp", delete=False) as tmp:
        staged = Path(tmp.name)
        try:
            with urlopen(spec.source_url, timeout=180) as response:
                shutil.copyfileobj(response, tmp)
            tmp.flush()
            staged.replace(raw_path)
        finally:
            staged.unlink(missing_ok=True)
    return raw_path


def _transcode_clip(ffmpeg: str, src: Path, dst: Path, start_sec: float, duration_sec: float) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg,
        "-y",
        "-ss",
        f"{start_sec:.2f}",
        "-t",
        f"{duration_sec:.2f}",
        "-i",
        str(src),
        "-vf",
        "scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2,fps=24",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "24",
        "-movflags",
        "+faststart",
        "-an",
        str(dst),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def verify_sample(spec: SampleSpec, video_path: Path) -> dict[str, float | int]:
    if not video_path.is_file():
        raise FileNotFoundError(f"缺少追踪样例视频：{video_path}")
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"OpenCV 无法打开视频：{video_path}")

    fps = float(cap.get(cv2.CAP_PROP_FPS) or 24.0)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    yunet_ready = registry.weight_ready(registry.DETECTORS["yunet"])

    frame0_yunet = 0
    frame0_haar = 0
    haar_hits = 0
    yunet_hits = 0
    sampled = 0

    idx = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if idx == 0 or idx % 12 == 0:
            sampled += 1
            haar_count = len(mot.detect_faces(frame, "haar", 0.5))
            haar_hits += int(haar_count >= 1)
            yunet_count = len(mot.detect_faces(frame, "yunet", 0.5)) if yunet_ready else 0
            yunet_hits += int(yunet_count >= spec.min_frame0_yunet)
            if idx == 0:
                frame0_haar = haar_count
                frame0_yunet = yunet_count
        idx += 1
    cap.release()

    if total_frames < 24 or width != 640 or height != 360:
        raise ValueError(f"{video_path.name} 尺寸或帧数异常：{width}x{height}, frames={total_frames}")
    if frame0_haar < spec.min_frame0_haar:
        raise ValueError(f"{video_path.name} 首帧 Haar 检出不足：{frame0_haar} < {spec.min_frame0_haar}")
    if yunet_ready and frame0_yunet < spec.min_frame0_yunet:
        raise ValueError(f"{video_path.name} 首帧 YuNet 检出不足：{frame0_yunet} < {spec.min_frame0_yunet}")
    if haar_hits == 0:
        raise ValueError(f"{video_path.name} 抽检帧未检出 Haar 人脸")

    duration = round(total_frames / max(fps, 1.0), 2)
    return {
        "durationSec": duration,
        "frames": total_frames,
        "sampled": sampled,
        "frame0Haar": frame0_haar,
        "frame0Yunet": frame0_yunet,
        "haarHitFrames": haar_hits,
        "yunetHitFrames": yunet_hits,
    }


def prepare_all(source_dir: Path, output_dir: Path, verify_only: bool, allow_download: bool) -> list[dict]:
    if not verify_only:
        ffmpeg = _find_ffmpeg()
        for legacy in LEGACY_SYNTHETIC_FILES:
            (output_dir / legacy).unlink(missing_ok=True)
        for spec in SPECS:
            raw_path = _ensure_raw_video(spec, source_dir, allow_download=allow_download)
            _transcode_clip(ffmpeg, raw_path, output_dir / spec.filename, spec.start_sec, spec.duration_sec)

    manifest = []
    for spec in SPECS:
        stats = verify_sample(spec, output_dir / spec.filename)
        print(
            f"[verify] {spec.filename}: {stats['durationSec']}s, frames={stats['frames']}, "
            f"frame0(yunet={stats['frame0Yunet']}, haar={stats['frame0Haar']}), "
            f"hits(yunet={stats['yunetHitFrames']}/{stats['sampled']}, haar={stats['haarHitFrames']}/{stats['sampled']})"
        )
        manifest.append(
            {
                "filename": spec.filename,
                "title": spec.title,
                "description": spec.description,
                "source": spec.source_url,
                "author": spec.author,
                "license": spec.license,
                "durationSec": stats["durationSec"],
            }
        )

    if not verify_only:
        (output_dir / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    return manifest


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="准备或校验实时人脸追踪真实实拍示例视频")
    parser.add_argument("--source-dir", type=Path, default=Path("/tmp/cv-samples-dl"), help="原始公开视频缓存目录")
    parser.add_argument("--output-dir", type=Path, default=SAMPLE_DIR, help="输出样例目录（默认 backend/samples/tracking）")
    parser.add_argument("--verify-only", action="store_true", help="仅离线校验已有视频和清单，不重新转码")
    parser.add_argument("--download", action="store_true", help="当本地缓存缺失时从官方公开仓库下载原始视频")
    args = parser.parse_args(argv)
    try:
        prepare_all(
            source_dir=args.source_dir.expanduser().resolve(),
            output_dir=args.output_dir.expanduser().resolve(),
            verify_only=args.verify_only,
            allow_download=args.download,
        )
    except Exception as error:
        print(f"追踪示例准备/校验失败：{error}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
