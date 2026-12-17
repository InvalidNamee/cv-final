"""下载或校验实时人脸检测离线权重。"""

import argparse
import shutil
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from .registry import DETECTORS, verify_weight, weight_path, weight_ready


def prepare_weight(path: Path, definition, verify_only: bool):
    if weight_ready(definition, path.parent):
        return
    if verify_only:
        raise ValueError("本地权重缺失或校验失败")
    if not definition.weight_url or not definition.weight_sha256:
        raise ValueError("该检测器无需下载外置权重")
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp", delete=False) as temporary:
        staged = Path(temporary.name)
        try:
            with urlopen(definition.weight_url, timeout=120) as response:
                shutil.copyfileobj(response, temporary)
            temporary.flush()
            temporary.seek(0)
            verify_weight(temporary, definition.weight_sha256)
            temporary.close()
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="下载或校验实时人脸检测（YuNet）离线权重")
    parser.add_argument("--dir", type=Path, help="覆盖权重目录（默认为 backend/models/）")
    parser.add_argument("--verify-only", action="store_true", help="只校验本地文件")
    args = parser.parse_args(argv)
    directory = args.dir.expanduser().resolve() if args.dir is not None else None
    definition = DETECTORS["yunet"]
    path = weight_path(definition, directory)
    assert path is not None
    try:
        prepare_weight(path, definition, args.verify_only)
    except (OSError, ValueError) as error:
        print(f"yunet 校验或下载失败：{path}（{error}）")
        return 1
    print(f"yunet 校验通过：{path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
