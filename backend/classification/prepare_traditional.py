import argparse
import json
import shutil
import tarfile
from hashlib import file_digest
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

import cv2 as cv
import joblib
import numpy as np
from sklearn.cluster import MiniBatchKMeans
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.calibration import CalibratedClassifierCV
from sklearn.svm import LinearSVC, SVC
from sklearn.tree import DecisionTreeClassifier
from threadpoolctl import threadpool_limits

from . import traditional as features


URL = "https://s3.amazonaws.com/fast-ai-imageclas/imagenette2-320.tgz"
ARCHIVE_MD5 = "3df6f0d01a2c9592104656642f5e78a3"
DATASET = "imagenette2-320"
SEED = 42
MAX_VOCAB_DESCRIPTORS = 24000
DEFAULT_CACHE = Path(__file__).resolve().parents[1] / ".cache" / "datasets"


def md5_matches(path):
    with path.open("rb") as stream:
        return file_digest(stream, "md5").hexdigest() == ARCHIVE_MD5


def prepare_dataset(cache_dir):
    root = cache_dir / DATASET
    if (root / "train").is_dir() and (root / "val").is_dir():
        return root

    cache_dir.mkdir(parents=True, exist_ok=True)
    archive = cache_dir / (DATASET + ".tgz")
    with TemporaryDirectory(dir=cache_dir) as staging:
        temp = Path(staging)
        if not archive.exists() or not md5_matches(archive):
            incoming = temp / archive.name
            with urlopen(URL, timeout=120) as response, incoming.open("wb") as target:
                shutil.copyfileobj(response, target)
            if not md5_matches(incoming):
                raise ValueError("Imagenette-320 压缩包 MD5 不匹配")
            incoming.replace(archive)
        with tarfile.open(archive) as packed:
            packed.extractall(temp, filter="data")
        (temp / DATASET).rename(root)
    return root


def dataset_rows(directory, limit=None):
    for wnid, index, _ in features.CLASSES:
        files = sorted(path for path in (directory / wnid).glob("*") if path.suffix.lower() in {".jpg", ".jpeg", ".png"})
        if not files:
            raise ValueError(f"数据集缺少图像类别：{directory / wnid}")
        if limit is not None and len(files) > limit:
            sampled = np.random.default_rng(SEED + index).choice(len(files), limit, replace=False)
            files = [files[i] for i in sorted(sampled)]
        yielded = False
        for path in files:
            image = cv.imread(str(path))
            if image is not None:
                yielded = True
                yield features.resized(image), index
        if not yielded:
            raise ValueError(f"图像类别无法解码：{directory / wnid}")


def collect(directory, limit=None):
    descriptors, hog, texture, labels = [], [], [], []
    for image, label in dataset_rows(directory, limit):
        descriptors.append(features.sift_features(image)[1])
        hog.append(features.hog_features(image))
        texture.append(np.concatenate(features.lbp_features(image)[1]))
        labels.append(label)
    return descriptors, np.stack(hog), np.stack(texture), np.asarray(labels)


def fit_vocabulary(descriptors):
    pool = np.concatenate([descriptor for descriptor in descriptors if descriptor is not None])
    if len(pool) < features.VOCAB_SIZE:
        raise ValueError("SIFT 描述子少于 64 个，请增加训练样本")
    if len(pool) > MAX_VOCAB_DESCRIPTORS:
        pool = pool[np.random.default_rng(SEED).choice(len(pool), MAX_VOCAB_DESCRIPTORS, replace=False)]
    return MiniBatchKMeans(n_clusters=features.VOCAB_SIZE, n_init=3, random_state=SEED, batch_size=1024).fit(pool)


def build_models(dataset_dir, output, max_per_class=None):
    cv.setNumThreads(1)
    with threadpool_limits(limits=1):
        train_bow, train_hog, train_texture, y_train = collect(dataset_dir / "train", max_per_class)
        vocabulary = fit_vocabulary(train_bow)
        train_hist = np.stack([features.word_histogram(vocabulary, desc) for desc in train_bow])
        calibration_folds = min(5, int(np.unique(y_train, return_counts=True)[1].min()))
        hog_svm = CalibratedClassifierCV(
            make_pipeline(StandardScaler(), SVC(random_state=SEED)), cv=calibration_folds, ensemble=False,
        )
        classifiers = {
            "bow_svm": LinearSVC(random_state=SEED).fit(train_hist, y_train),
            "hog_svm": hog_svm.fit(train_hog, y_train),
            "lbp_color_tree": DecisionTreeClassifier(max_depth=6, random_state=SEED).fit(train_texture, y_train),
        }
        val_bow, val_hog, val_texture, y_val = collect(dataset_dir / "val")
        examples = {
            "bow_svm": np.stack([features.word_histogram(vocabulary, desc) for desc in val_bow]),
            "hog_svm": val_hog, "lbp_color_tree": val_texture,
        }
        output.mkdir(parents=True, exist_ok=True)
        manifest = {
            "format": features.ASSET_FORMAT, "dataset": DATASET, "seed": SEED,
            "trainCount": len(y_train), "valCount": len(y_val), "maxPerClass": max_per_class,
            "classes": features.class_catalog(), "models": {},
        }
        with TemporaryDirectory(dir=output) as staging:
            staged = Path(staging)
            for algorithm, classifier in classifiers.items():
                filename = algorithm + ".joblib"
                payload = {"classifier": classifier}
                if algorithm == "bow_svm":
                    payload["vocabulary"] = vocabulary
                joblib.dump(payload, staged / filename, compress=3)
                with (staged / filename).open("rb") as stream:
                    digest = file_digest(stream, "sha256").hexdigest()
                inputs = examples[algorithm]
                predicted = (classifier.classes_[classifier.predict_proba(inputs).argmax(axis=1)]
                             if algorithm == "hog_svm" else classifier.predict(inputs))
                accuracy = float((predicted == y_val).mean())
                manifest["models"][algorithm] = {"filename": filename, "sha256": digest, "valAccuracy": accuracy}
            (staged / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            for entry in manifest["models"].values():
                (staged / entry["filename"]).replace(output / entry["filename"])
            (staged / "manifest.json").replace(output / "manifest.json")
    return manifest


def main(argv=None):
    parser = argparse.ArgumentParser(description="用 Imagenette-320 准备传统分类模型")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--dataset-dir", type=Path)
    parser.add_argument("--max-per-class", type=int, help="限制每类训练样本数，验证仍使用完整验证拆分")
    args = parser.parse_args(argv)
    if args.max_per_class is not None and args.max_per_class < 2:
        parser.error("--max-per-class 至少为 2")
    try:
        dataset = args.dataset_dir if args.dataset_dir else prepare_dataset(args.cache_dir)
        manifest = build_models(dataset, features.asset_dir(), args.max_per_class)
    except (OSError, ValueError, tarfile.TarError) as error:
        print(f"无法准备传统分类模型：{error}")
        return 1
    for algorithm, entry in manifest["models"].items():
        print(f"{algorithm} 验证集准确率 {entry['valAccuracy']:.2%}")
    print(features.asset_dir() / "manifest.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
