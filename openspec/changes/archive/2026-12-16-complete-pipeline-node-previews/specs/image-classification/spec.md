## MODIFIED Requirements

### Requirement: 返回分阶段中间特征图摘要
当 `includeFeatureMaps` 为 `true` 时，成功响应 SHALL 返回模型由浅入深 5 个关键空间阶段的激活特征图摘要（含阶段标识、说明、张量形状、激活统计、通道均值热力图 PNG、前 4 个强激活通道组成的 2×2 拼图 PNG 及其通道索引）以及全局池化或 CLS 特征向量摘要；`globalFeature` 摘要 SHALL 同时包含基于该全局向量真实数值计算的固定区间激活分桶分布 `activationBins` 与值域边界，以便流程图预览节点无需额外推算即可渲染真实分布图。当 `includeFeatureMaps` 为 `false` 时 SHALL 跳过该采集并返回 `null`。

#### Scenario: 开启特征图返回空间阶段热力图与通道拼图
- **WHEN** 调用方以 `includeFeatureMaps=true` 对 CNN 或 ViT 模型执行分类
- **THEN** 响应中的 `featureMaps.stages` 返回 5 个顺序阶段的真实尺寸与可解码的均值热力图、2×2 通道拼图 PNG，`globalFeature` 返回降维或池化向量的维度、范数统计以及非空的真实 `activationBins` 分布

#### Scenario: 关闭特征图开关跳过提取
- **WHEN** 调用方显式设置 `includeFeatureMaps=false`
- **THEN** 服务不返回阶段特征图明细，`featureMaps` 为 `null`，且单次推理总耗时不受特征图编码开销影响
