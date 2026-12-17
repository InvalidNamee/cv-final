## MODIFIED Requirements

### Requirement: 提供双图特征匹配与拼接样例及接口
后端 SHALL 提供内置双图样例清单接口 `GET /api/matching/samples` 与双图处理接口 `POST /api/matching/match`、`POST /api/matching/stitch`。内置双视角重叠样例 MUST 基于真实经典摄影与建筑图像（Public Domain / CC0）生成，不再使用合成几何图案，并在 `manifest.json` 注明来源与许可证。接口 SHALL 接收 `imageA`、`imageB` 两张 JPEG、PNG 或视频静态帧图像及合法参数配置，单张文件与解码宽高分别不超过 10 MiB 与 4096 像素。

#### Scenario: 查询内置双视角样例清单
- **WHEN** 调用方请求 `GET /api/matching/samples`
- **THEN** 服务返回 HTTP 200 及至少两组源自真实建筑与经典摄影图像的重叠视角样例（含标识、标题、说明与来源许可证）

#### Scenario: 提交双图与匹配拼接参数
- **WHEN** 调用方通过 multipart 提交内置真实经典双图或自定义 `imageA`、`imageB` 及有效 JSON 参数（支持 `sift` / `orb`、`ratioThreshold`、`ransacThreshold`、`maxMatches` 与 `blendMode`）
- **THEN** 服务按内容校验解码两张图像并返回 HTTP 200、有效匹配内点及融合结果，同时回显实际生效参数与各阶段耗时

#### Scenario: 双图请求或参数不合法
- **WHEN** 请求不是 multipart、缺少任一图像字段、参数超出允许范围、图像无法解码，或单图体积/尺寸超限
- **THEN** 服务分别返回 HTTP 415、400 或 413 与包含 `detail` 的明确错误提示
