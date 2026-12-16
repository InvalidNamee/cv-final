import json
from hashlib import sha256
from pathlib import Path

import pytest

from classification import labels, registry
from processing import MAX_IMAGE_BYTES, MAX_IMAGE_SIDE, decode_image


MANIFEST = Path(__file__).resolve().parents[2] / "samples/classification/manifest.json"
# Official class order audited against Chinese-CLIP's index before importing the translations.
BILINGUAL_CLASS_ORDER = "777a5604d999b9d40d38a381463390dff028f904a111e80da3f42396766224a4"


def test_chinese_labels_are_complete():
    zh = labels.chinese_labels()
    assert len(zh) == 1000
    assert all(isinstance(label, str) and label.strip() for label in zh)
    assert (zh[0], zh[281], zh[504], zh[892], zh[999]) == (
        "丁鲷", "虎斑猫", "咖啡杯", "挂钟", "卫生纸",
    )


@pytest.mark.parametrize("algorithm", list(registry.MODELS))
def test_labels_match_official_category_indices(algorithm):
    pytest.importorskip("torch")
    models = pytest.importorskip("torchvision").models
    en = models.get_model_weights(algorithm).IMAGENET1K_V1.meta["categories"]
    pairs = list(zip(en, labels.chinese_labels(), strict=True))
    assert len(pairs) == 1000 and all(english and chinese for english, chinese in pairs)
    serialized = "\n".join(f"{english}\t{chinese}" for english, chinese in pairs)
    assert sha256(serialized.encode()).hexdigest() == BILINGUAL_CLASS_ORDER
    for sample in json.loads(MANIFEST.read_text(encoding="utf-8")):
        reference = sample["referenceClass"]
        assert pairs[reference["classIndex"]][0] == reference["label"]


@pytest.mark.parametrize("contents", [[], ["标签"] * 999 + [""], ["标签"] * 999 + [None]])
def test_rejects_invalid_label_assets(monkeypatch, tmp_path, contents):
    path = tmp_path / "invalid.json"
    path.write_text(json.dumps(contents), encoding="utf-8")
    monkeypatch.setattr(labels, "LABEL_PATH", path)
    labels.chinese_labels.cache_clear()
    with pytest.raises(ValueError, match="1000"):
        labels.chinese_labels()


def test_sample_manifest_and_images():
    entries = json.loads(MANIFEST.read_text(encoding="utf-8"))
    assert 3 <= len(entries) <= 5
    assert len({entry["filename"] for entry in entries}) == len(entries)
    for entry in entries:
        assert set(entry) == {"filename", "description", "source", "license", "author", "referenceClass"}
        assert all(entry[key] for key in ("filename", "description", "license", "author"))
        assert entry["source"].startswith("https://")
        reference = entry["referenceClass"]
        assert 0 <= reference["classIndex"] < 1000 and reference["label"]
        filename = entry["filename"]
        assert Path(filename).name == filename
        image = (MANIFEST.parent / filename).read_bytes()
        assert 0 < len(image) <= MAX_IMAGE_BYTES
        assert max(decode_image(image).shape[:2]) <= MAX_IMAGE_SIDE
