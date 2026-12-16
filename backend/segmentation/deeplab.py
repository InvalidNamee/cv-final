"""DeepLabV3（ResNet-50）语义分割与 ASPP 中间产物。"""

from threading import Lock
from time import perf_counter

import cv2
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
            model = segmentation.deeplabv3_resnet50(weights=None, weights_backbone=None, aux_loss=True)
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

    def record(name, output):
        captures[name] = output

    def hook(name):
        return lambda _module, _inputs, output: record(name, output)

    for name in ("layer1", "layer2", "layer3", "layer4"):
        handles.append(model.backbone.get_submodule(name).register_forward_hook(hook(name)))
    aspp = model.classifier[0]
    for index, branch in enumerate(aspp.convs):
        handles.append(branch.register_forward_hook(hook(f"aspp-{index}")))
    handles.append(aspp.project.register_forward_hook(hook("project")))
    handles.append(model.classifier[4].register_forward_hook(hook("logits")))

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
    backbone = explain.feature_set(torch, [
        (f"layer{index}", f"Layer{index} 残差阶段", f"backbone.layer{index}", captures.get(f"layer{index}"))
        for index in range(1, 5)
    ])
    branch_labels = (
        ("ASPP 1×1 卷积分支", "classifier.0.convs.0"),
        ("ASPP 膨胀率 12 分支", "classifier.0.convs.1"),
        ("ASPP 膨胀率 24 分支", "classifier.0.convs.2"),
        ("ASPP 膨胀率 36 分支", "classifier.0.convs.3"),
        ("ASPP 全局平均池化分支", "classifier.0.convs.4"),
    )
    branches = explain.feature_set(torch, [
        (f"aspp-{index}", label, layer, captures.get(f"aspp-{index}"))
        for index, (label, layer) in enumerate(branch_labels)
    ])
    projection = explain.feature_summary(
        torch, "project", "拼接后 1×1 投影", "classifier.0.project", captures["project"])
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
        "aspp": {"branches": branches, "atrousRates": [12, 24, 36]},
        "projection": projection,
        "logits": scores,
        "semantic": mask,
        "edge": {"edgesBase64": mask["edgesBase64"]},
    })
    return result
