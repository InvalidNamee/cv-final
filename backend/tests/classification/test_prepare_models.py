from dataclasses import replace
from hashlib import sha256
from io import BytesIO
from unittest.mock import Mock

from classification import prepare_models, registry


def test_verify_only_success_and_nonzero_failure(tmp_path, monkeypatch):
    data = b"verified checkpoint"
    definition = replace(registry.MODELS["resnet18"], sha256=sha256(data).hexdigest())
    monkeypatch.setattr(prepare_models, "MODELS", {"resnet18": definition})
    download = Mock()
    monkeypatch.setattr(prepare_models, "urlopen", download)
    path = tmp_path / definition.filename
    argv = ["--models", "all", "--dir", str(tmp_path), "--verify-only"]
    assert prepare_models.main(argv) == 1
    path.write_bytes(b"invalid")
    assert prepare_models.main(argv) == 1
    path.write_bytes(data)
    assert prepare_models.main(argv) == 0
    download.assert_not_called()


def test_download_verifies_before_replacing_existing_file(tmp_path, monkeypatch):
    valid = b"verified checkpoint"
    definition = replace(registry.MODELS["resnet18"], sha256=sha256(valid).hexdigest())
    monkeypatch.setattr(prepare_models, "MODELS", {"resnet18": definition})
    path = tmp_path / definition.filename
    path.write_bytes(b"original file")
    download = Mock(side_effect=[BytesIO(b"corrupt"), BytesIO(valid)])
    monkeypatch.setattr(prepare_models, "urlopen", download)
    argv = ["--models", "resnet18", "--dir", str(tmp_path)]

    assert prepare_models.main(argv) == 1
    assert path.read_bytes() == b"original file"
    assert list(tmp_path.iterdir()) == [path]
    assert prepare_models.main(argv) == 0
    assert path.read_bytes() == valid
    assert list(tmp_path.iterdir()) == [path]
    assert prepare_models.main(argv) == 0
    assert download.call_count == 2
