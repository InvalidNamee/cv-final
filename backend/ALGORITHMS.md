# 经典图像处理

入口见 [algorithms.py](algorithms.py)：`process_image` 校验参数并分派。输入为 OpenCV 解码的 8 位 BGR 图像；输出尺寸与输入一致，Canny 输出单通道边缘图，其余输出 BGR 图像。本次只使用 CPU。

| 方法 | 关键步骤与代码入口 | 参数 |
| --- | --- | --- |
| 高斯平滑 | `gaussian` 调用 `GaussianBlur`；较大的方形核作用于更宽的邻域，标准差由库根据核大小计算。 | `kernelSize`：3、5、7、9，默认 5 |
| 对比度调整 | `contrast` 调用 `convertScaleAbs`，按正增益缩放像素并截断到 8 位范围；高亮区域可能饱和。 | `gain`：1.0–3.0，默认 1.5 |
| 预设核卷积 | `convolution` 用 `filter2D` 应用固定矩阵，输出保持 8 位；OpenCV 做的是相关，这两个对称核翻转后不变。 | `kernel`：`sharpen`（默认）或 `mean`；结果回显 `matrix` |
| Harris 角点 | `harris` 先转灰度，用 `goodFeaturesToTrack` 按 Harris 响应选点，再用 `circle` 将点标红；无角点时保持原图。 | `qualityLevel`：0.01–0.20，默认 0.01；最多 100 点、间距至少 8 像素、块大小 3、Harris 系数 0.04 |
| Canny 边缘 | `canny` 先转灰度，再用 `Canny` 生成边缘图；高阈值确定强边缘，低阈值用于保留与强边缘相连的弱边缘。 | 整数 `low`、`high`：0–255 且 `low < high`，默认 50、150 |
