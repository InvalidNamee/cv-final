import argparse
import shutil
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from .registry import DEEP_METHODS, model_path, verify_weight, weight_ready


def prepare_weight(path, definition, verify_only):
    if weight_ready(definition, path.parent):
        return
    if verify_only:
        raise ValueError("本地权重缺失或校验失败")
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp", delete=False) as temporary:
        staged = Path(temporary.name)
        try:
            with urlopen(definition.weight_url, timeout=300) as response:
                shutil.copyfileobj(response, temporary)
            temporary.flush()
            temporary.seek(0)
            verify_weight(temporary, definition.weight_sha256)
            temporary.close()
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="下载或校验图像分割离线权重")
    parser.add_argument("--models", nargs="+", choices=("all", *DEEP_METHODS), default=["all"])
    parser.add_argument("--dir", type=Path, help="覆盖权重目录")
    parser.add_argument("--verify-only", action="store_true", help="只校验本地文件")
    args = parser.parse_args(argv)
    directory = args.dir.expanduser().resolve() if args.dir is not None else None
    algorithms = DEEP_METHODS if "all" in args.models else args.models
    status = 0
    for algorithm in algorithms:
        definition = DEEP_METHODS[algorithm]
        path = model_path(definition, directory)
        try:
            prepare_weight(path, definition, args.verify_only)
        except (OSError, ValueError) as error:
            print(f"{algorithm} 校验或下载失败：{path}（{error}）")
            status = 1
        else:
            print(f"{algorithm} 校验通过：{path}")
    return status


if __name__ == "__main__":
    raise SystemExit(main())
