import argparse
import shutil
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from .registry import MODELS, model_path, verify_weight


DEFAULT_MODELS = ("resnet18", "mobilenet_v3_large", "vit_b_16")


def prepare_weight(path, definition, verify_only):
    try:
        with path.open("rb") as stream:
            verify_weight(stream, definition.sha256)
    except (OSError, ValueError):
        if verify_only:
            raise
    else:
        return

    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp", delete=False) as temporary:
        staged = Path(temporary.name)
        try:
            with urlopen(definition.url, timeout=60) as response:
                shutil.copyfileobj(response, temporary)
            temporary.flush()
            temporary.seek(0)
            verify_weight(temporary, definition.sha256)
            temporary.close()
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="下载或校验 torchvision 官方分类权重")
    parser.add_argument("--models", nargs="+", choices=("default", "all", *MODELS), default=["default"])
    parser.add_argument("--dir", type=Path, help="覆盖权重目录")
    parser.add_argument("--verify-only", action="store_true", help="只校验本地文件")
    args = parser.parse_args(argv)
    directory = args.dir.expanduser().resolve() if args.dir is not None else None
    algorithms = MODELS if "all" in args.models else dict.fromkeys(
        name for group in args.models for name in (DEFAULT_MODELS if group == "default" else (group,))
    )
    status = 0
    for algorithm in algorithms:
        definition = MODELS[algorithm]
        path = model_path(algorithm, definition, directory)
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
