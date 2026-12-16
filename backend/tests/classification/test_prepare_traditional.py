import json
from hashlib import file_digest

import pytest
from fastapi import HTTPException

from classification import prepare_traditional, traditional


def test_pipeline_reproducible_offline_and_detects_tampering(tmp_path, synthetic_dataset, monkeypatch):
    monkeypatch.setattr(prepare_traditional, "urlopen", lambda url: pytest.fail(f"请求不应联网 {url}"))
    directories = [tmp_path / name for name in ("first", "second")]
    manifests = []
    for directory in directories:
        monkeypatch.setenv("CV_MODEL_DIR", str(directory))
        result = prepare_traditional.main(["--dataset-dir", str(synthetic_dataset), "--max-per-class", "3"])
        assert result == 0
        path = directory / "traditional/manifest.json"
        manifest = json.loads(path.read_text())
        assert manifest["trainCount"] == 30 and manifest["valCount"] == 20
        assert len(manifest["classes"]) == 10
        manifests.append(manifest)
        for algorithm, details in manifest["models"].items():
            with (path.parent / details["filename"]).open("rb") as stream:
                assert details["sha256"] == file_digest(stream, "sha256").hexdigest()
            assert 0 <= details["valAccuracy"] <= 1
            assert len(traditional.load_asset(algorithm)["classifier"].classes_) == 10
    assert manifests[0] == manifests[1]
    path = directories[1] / "traditional/bow_svm.joblib"
    path.write_bytes(b"tampered")
    assert traditional.traditional_model_status()[0]["weightReady"] is False
    with pytest.raises(HTTPException) as error:
        traditional.load_asset("bow_svm")
    assert error.value.status_code == 503
