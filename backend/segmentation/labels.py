"""Pascal VOC 21 类标签与配色。"""

VOC_LABELS = (
    "background", "aeroplane", "bicycle", "bird", "boat", "bottle", "bus", "car", "cat", "chair",
    "cow", "diningtable", "dog", "horse", "motorbike", "person", "pottedplant", "sheep", "sofa",
    "train", "tvmonitor",
)
VOC_LABELS_ZH = (
    "背景", "飞机", "自行车", "鸟", "船", "瓶子", "公交车", "汽车", "猫", "椅子", "牛", "餐桌", "狗",
    "马", "摩托车", "人", "盆栽", "羊", "沙发", "火车", "电视",
)
# Pascal VOC 官方色表按 RGB 存储，绘制时转换为 BGR。
VOC_PALETTE_RGB = (
    (0, 0, 0), (128, 0, 0), (0, 128, 0), (128, 128, 0), (0, 0, 128), (128, 0, 128),
    (0, 128, 128), (128, 128, 128), (64, 0, 0), (192, 0, 0), (64, 128, 0), (192, 128, 0),
    (64, 0, 128), (192, 0, 128), (64, 128, 128), (192, 128, 128), (0, 64, 0), (128, 64, 0),
    (0, 192, 0), (128, 192, 0), (0, 64, 128),
)
VOC_CLASS_COUNT = len(VOC_LABELS)
BACKGROUND_INDEX = 0


def voc_class(index: int):
    value = int(index)
    if not 0 <= value < VOC_CLASS_COUNT:
        raise ValueError(f"VOC 类别索引越界：{value}")
    return {
        "index": value,
        "label": VOC_LABELS[value],
        "labelZh": VOC_LABELS_ZH[value],
        "color": list(VOC_PALETTE_RGB[value]),
    }
