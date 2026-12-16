import cv2
import numpy as np
import pytest

from classification import prepare_traditional, traditional


@pytest.fixture(scope="module")
def synthetic_dataset(tmp_path_factory):
    root = tmp_path_factory.mktemp("imagenette")
    for split, offset, count in [("train", 0, 4), ("val", 100, 2)]:
        for category, (wnid, _, _) in enumerate(traditional.CLASSES):
            directory = root / split / wnid
            directory.mkdir(parents=True)
            for index in range(count):
                rng = np.random.default_rng(offset + category * 10 + index)
                image = rng.integers(20, 180, (128, 128, 3), dtype=np.uint8)
                image = cv2.GaussianBlur(image, (3, 3), 0)
                cv2.circle(image, (30 + category * 7, 59), 19 + category, (10, 30 + category * 19, 230), 4)
                cv2.putText(image, str(category), (25, 101), cv2.FONT_HERSHEY_SIMPLEX, 2.3, (240, 45, 10), 4)
                assert cv2.imwrite(str(directory / f"{index}.png"), image)
    return root


@pytest.fixture(scope="module")
def traditional_assets(tmp_path_factory, synthetic_dataset):
    directory = tmp_path_factory.mktemp("traditional")
    manifest = prepare_traditional.build_models(synthetic_dataset, directory / "traditional")
    path = next((synthetic_dataset / "val" / traditional.CLASSES[0][0]).glob("*.png"))
    return directory, manifest, path
