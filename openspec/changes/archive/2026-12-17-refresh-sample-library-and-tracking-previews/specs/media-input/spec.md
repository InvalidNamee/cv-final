## MODIFIED Requirements

### Requirement: 提供内置样例
平台 SHALL 随项目提供版权清晰（Public Domain / CC0 / CC-BY-4.0）的经典计算机视觉图像与真实短视频 demo，随目录提供 `manifest.json` 记录来源与许可证，并明确适用 category。素材弹窗 SHALL 在用户素材区上方仅展示当前 category 绑定的经典样例与实景视频，保留既有样例稳定标识并新增古币样例，卡片标注「示例」、简洁名称、类型与用途，不自动混入用户素材区。

#### Scenario: 打开内置样例
- **WHEN** 用户打开当前分类的内置经典图像（人像、摄影师、低对比度月面、建筑纹理、古币等）或实景短视频
- **THEN** 可从真实可辨认的图像缩略图或视频封面选用示例进行实验或暂停取帧，视频示例不自动成为处理输入

#### Scenario: 切换 category
- **WHEN** 用户进入另一个 category 的素材弹窗
- **THEN** 上方 demo 列表按该分类绑定更新，仅展示对应经典样例与实景视频且名称用途简洁明了（不含开发注解），下方用户素材库仍为同一全局列表

#### Scenario: 兼容既有内置样例标识
- **WHEN** 用户从旧实验历史或本地保存记录恢复 `canny-shapes`、`basic-detail`、`shapes-low-contrast`、`feature-texture` 或 `moving-shapes`
- **THEN** 原有 `id` 与资源路径正常加载升级后的经典样例内容，不发生 404 或记录失效
