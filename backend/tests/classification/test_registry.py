from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from hashlib import sha256
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import HTTPException

from classification import registry


@pytest.fixture(autouse=True)
def fresh_cache(monkeypatch):
    monkeypatch.setattr(registry, "_loaded_models", {})


def test_registered_models_and_paths(tmp_path, monkeypatch):
    monkeypatch.delenv("CV_CLASSIFIER_WEIGHTS", raising=False)
    monkeypatch.delenv("CV_MODEL_DIR", raising=False)
    assert registry.model_dir() == registry.DEFAULT_MODEL_DIR
    monkeypatch.setenv("CV_MODEL_DIR", str(tmp_path))
    override = tmp_path / "override.pth"
    monkeypatch.setenv("CV_CLASSIFIER_WEIGHTS", str(override))
    assert registry.model_dir() == tmp_path
    assert list(registry.MODELS) == ["resnet18", "mobilenet_v3_large", "vit_b_16", "alexnet", "vgg16", "googlenet"]
    for name, definition in registry.MODELS.items():
        assert len(definition.stages) == 5
        assert len({stage.id for stage in definition.stages}) == 5
        assert definition.parameter_count > 0
        assert len(bytes.fromhex(definition.sha256)) == 32
        assert definition.url.endswith(f"-{definition.sha256[:8]}.pth")
        expected = override if name == "resnet18" else tmp_path / definition.filename
        assert registry.model_path(name, definition) == expected
        assert registry.model_path(name, definition, tmp_path) == tmp_path / definition.filename


def test_definitions_match_torchvision():
    pytest.importorskip("torch")
    models = pytest.importorskip("torchvision").models
    for name, definition in registry.MODELS.items():
        official = models.get_model_weights(name).IMAGENET1K_V1
        assert official.url == definition.url
        assert official.meta["num_params"] == definition.parameter_count


def test_missing_corrupt_and_invalid_weights_retry(tmp_path):
    fixture = b"verified test checkpoint"
    definition = replace(registry.MODELS["resnet18"], sha256=sha256(fixture).hexdigest())
    path = tmp_path / "weights.pth"
    model = Mock()
    model.eval.return_value = model
    model.requires_grad_.return_value = model
    model.to.return_value = model
    models = SimpleNamespace(get_model=Mock(return_value=model))

    def deserialize(stream, map_location, weights_only):
        assert stream.read() == fixture
        assert map_location == "cpu" and weights_only is True
        return {"state": 123}

    torch = SimpleNamespace(load=Mock(side_effect=deserialize))

    def load():
        return registry.model_on_device(torch, models, "resnet18", definition, path, "cpu")

    for contents in [None, b"corrupt checkpoint"]:
        if contents is not None:
            path.write_bytes(contents)
        assert not registry.weight_ready(path, definition)
        with pytest.raises(HTTPException) as error:
            load()
        assert error.value.status_code == 503
    torch.load.assert_not_called()

    path.write_bytes(fixture)
    assert registry.weight_ready(path, definition)
    model.load_state_dict.side_effect = RuntimeError("invalid checkpoint")
    with pytest.raises(HTTPException) as error:
        load()
    assert error.value.status_code == 503
    model.load_state_dict.side_effect = None
    assert load()[0] is model
    model.load_state_dict.assert_called_with({"state": 123}, strict=True)
    model.requires_grad_.assert_called_once_with(False)
    path.write_bytes(b"no longer valid")
    assert not registry.weight_ready(path, definition)
    with pytest.raises(HTTPException) as error:
        load()
    assert error.value.status_code == 503
    path.write_bytes(fixture)
    assert load()[0] is model


def test_concurrent_initialization_and_per_device_lock(monkeypatch, tmp_path):
    definition = registry.MODELS["resnet18"]
    build = Mock(side_effect=lambda *args: Mock())
    monkeypatch.setattr(registry, "load_model_on_cpu", build)

    path = tmp_path / definition.filename
    path.touch()

    def load(device):
        return registry.model_on_device(None, None, "resnet18", definition, path, device)

    with ThreadPoolExecutor(max_workers=6) as pool:
        entries = list(pool.map(load, ["cpu"] * 12))
    assert all(entry is entries[0] for entry in entries)
    assert load("mps")[1] is not entries[0][1]
    assert load("mps") is load("mps")
    assert build.call_count == 2


def test_weight_status_accepts_definitions_with_constructor_kwargs(tmp_path):
    original = registry.MODELS["googlenet"]
    data = b"local checkpoint"
    path = tmp_path / original.filename
    path.write_bytes(data)
    definition = replace(original, sha256=sha256(data).hexdigest())
    assert definition.model_kwargs and registry.weight_ready(path, definition)
