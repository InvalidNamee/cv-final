import cv2
import numpy as np
import pytest

from detection import registry


@pytest.fixture
def sample_image():
    image = np.full((240, 320, 3), 210, dtype=np.uint8)
    cv2.rectangle(image, (60, 40), (180, 220), (30, 60, 200), -1)
    cv2.circle(image, (240, 120), 45, (20, 180, 90), -1)
    cv2.putText(image, "DET", (70, 130), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (255, 255, 255), 3)
    return image


@pytest.fixture(autouse=True)
def cpu_only(monkeypatch):
    # 单测固定在 CPU 上执行，避免 MPS 首次编译与算子回退拖慢用例。
    monkeypatch.setenv("PYTORCH_ENABLE_MPS_FALLBACK", "1")


@pytest.fixture
def weight_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("CV_MODEL_DIR", str(tmp_path))
    return tmp_path


@pytest.fixture
def deep_weights_ready():
    if not all(registry.weight_ready(registry.METHODS[name]) for name in registry.DEEP_METHODS):
        pytest.skip("需要先运行 detection.prepare_models 准备本地权重")
