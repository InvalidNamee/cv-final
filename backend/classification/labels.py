import json
from functools import cache
from pathlib import Path

from .registry import CLASS_COUNT


LABEL_PATH = Path(__file__).parent / "assets" / "imagenet1k_labels_zh.json"


@cache
def chinese_labels():
    with LABEL_PATH.open(encoding="utf-8") as file:
        labels = json.load(file)
    if not isinstance(labels, list) or len(labels) != CLASS_COUNT or any(
        not isinstance(label, str) or not label.strip() for label in labels
    ):
        raise ValueError("ImageNet 中文标签表必须按类别索引提供 1000 个非空标签")
    return tuple(labels)
