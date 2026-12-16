"""LRASPP（MobileNetV3-Large）语义分割与高低层融合中间产物。"""

from threading import Lock
from time import perf_counter

from fastapi import HTTPException

from . import explain, registry, semantic

_models = {}
_model_lock = registry.load_lock()


def load_model(segmentation, definition, path, device):
    import torch

    key = definition.id, path, device
    with _model_lock:
        try:
            revision = registry.weight_revision(path)
        except OSError as error:
            _models.pop(key, None)
            raise HTTPException(503, registry.WEIGHT_ERROR) from error
        cached = _models.get(key)
        if cached is not None and cached[0] == revision:
            return cached[1], cached[2]
        _models.pop(key, None)
        try:
            with path.open("rb") as source:
                registry.verify_weight(source, definition.weight_sha256)
                source.seek(0)
                state = torch.load(source, map_location="cpu", weights_only=True)
            model = segmentation.lraspp_mobilenet_v3_large(weights=None, weights_backbone=None)
            model.load_state_dict(state)
        except (OSError, EOFError, RuntimeError, ValueError, TypeError) as error:
            raise HTTPException(503, registry.WEIGHT_ERROR) from error
        cached = revision, model.eval().requires_grad_(False).to(device), Lock()
        _models[key] = cached
        return cached[1], cached[2]


def detect(image, definition, weights, model, device, started, decode_ms):
    import torch

    preprocess_started = perf_counter()
    tensor, preprocessing = semantic.preprocess(image, weights)
    preprocess_ms = (perf_counter() - preprocess_started) * 1000

    captures = {}
    handles = []
    classifier = model.classifier

    def hook(name):
        return lambda _module, _inputs, output: captures.__setitem__(name, output)

    handles.append(model.backbone.register_forward_hook(hook("features")))
    for name in ("cbr", "scale", "low_classifier", "high_classifier"):
        handles.append(getattr(classifier, name).register_forward_hook(hook(name)))
    handles.append(classifier.register_forward_hook(hook("fused")))

    try:
        semantic.synchronize(torch, device)
        inference_started = perf_counter()
        with torch.inference_mode():
            output = model(tensor.unsqueeze(0).to(device))
        logits = semantic.output_logits(output)
        if logits.device.type != device:
            raise RuntimeError("分割输出设备与请求设备不一致")
        semantic.synchronize(torch, device)
        inference_ms = (perf_counter() - inference_started) * 1000
    finally:
        for handle in handles:
            handle.remove()

    postprocess_started = perf_counter()
    features = captures["features"]
    backbone = explain.feature_set(torch, [
        ("low", "低层细节特征 (stride 8)", "backbone.low", features["low"]),
        ("high", "高层语义特征 (stride 16)", "backbone.high", features["high"]),
    ])
    gate = explain.feature_summary(
        torch, "gate", "全局池化门控 (Sigmoid)", "classifier.scale", captures["scale"])
    gate["values"] = [round(float(value), 4) for value in captures["scale"].detach().float().cpu().flatten().tolist()]
    high_scores = explain.feature_summary(
        torch, "high-scores", "高层 1×1 分类响应", "classifier.high_classifier", captures["high_classifier"])
    low_scores = explain.feature_summary(
        torch, "low-scores", "低层 1×1 分类响应", "classifier.low_classifier", captures["low_classifier"])
    fusion = explain.feature_summary(
        torch, "fused", "高低层相加融合", "classifier", captures["fused"])
    scores = semantic.class_scores(torch, logits, weights)
    mask = semantic.mask_payload(image, logits, weights)

    result = semantic.deep_result(definition, device, {}, image, {
        "decodeMs": decode_ms,
        "preprocessMs": preprocess_ms,
        "inferenceMs": inference_ms,
        "postprocessMs": (perf_counter() - postprocess_started) * 1000,
        "totalMs": (perf_counter() - started) * 1000,
    }, {
        "preprocess": preprocessing,
        "backbone": {"stages": backbone},
        "gate": gate,
        "highScores": high_scores,
        "lowScores": low_scores,
        "fusion": fusion,
        "logits": scores,
        "semantic": mask,
        "edge": {"edgesBase64": mask["edgesBase64"]},
    })
    return result
