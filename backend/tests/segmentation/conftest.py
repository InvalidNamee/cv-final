import cv2
import numpy as np
import pytest

from segmentation import registry


@pytest.fixture
def sample_image():
    image = np.full((180, 240, 3), 32, dtype=np.uint8)
    cv2.circle(image, (70, 90), 45, (220, 60, 40), -1)
    cv2.rectangle(image, (140, 40), (220, 150), (40, 210, 120), -1)
    cv2.putText(image, "SEG", (12, 170), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (250, 250, 250), 2)
    return image


@pytest.fixture(autouse=True)
def cpu_only(monkeypatch):
    # 单测固定 CPU，避免 MPS 首次编译与算子回退影响用例耗时。
    monkeypatch.setenv("PYTORCH_ENABLE_MPS_FALLBACK", "1")


@pytest.fixture
def weight_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("CV_MODEL_DIR", str(tmp_path))
    return tmp_path


@pytest.fixture
def deep_weights_ready():
    if not all(registry.weight_ready(registry.METHODS[name]) for name in registry.DEEP_METHODS):
        pytest.skip("需要先运行 segmentation.prepare_models 准备本地权重")
