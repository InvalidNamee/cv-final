# Tasks

## 1. 依赖接入与张量元数据扩展

- [x] 1.1 在 `frontend/package.json` 中安装 `elkjs`、`three` 与 `@types/three`，并确认生产构建与 Vitest 运行正常解析依赖（验收：`npm run build` 无模块或类型解析错误）。
- [x] 1.2 在 [pipeline.ts](file:///Users/wangyafei/Projects/cv-final/frontend/src/core/schema/pipeline.ts) 的 `DataNode` 与 `OperationNode` 上增加可选 `visual`（`shape?: readonly [number, number, number]`、`role`）和 `visualRole` 类型，为 `alexnet.ts`、`vgg16.ts`、`googlenet.ts`、`resnet18.ts`、`mobilenetV3.ts`、`vit.ts` 与 `shared.ts` 补齐标称张量尺寸与汇聚节点语义角色（验收：`vue-tsc --noEmit` 通过且既有算法解析单测 `basic.test.ts`、`features.test.ts` 全部通过）。

## 2. ELK 图布局与张量尺寸映射引擎

- [x] 2.1 调整 `frontend/src/workspace/pipeline/tensorSizing.ts` 的图像薄板尺寸：沿流程方向保持较薄，在右侧可见大面按原图宽高比留足显示面积；保留深度学习 `(C, H, W)` 尺度/通道映射与语义配色（验收：`tests/workspace/tensorSizing.test.ts` 新增右侧大面宽高比、输入/输出图与热力图尺寸测试，原有尺寸单调性测试通过）。
- [x] 2.2 调整 `frontend/src/workspace/pipeline/elkLayout.ts`，使默认投影下从输入到主要输出的主干共享屏幕水平基线；缩小普通算子和汇聚符号的布局占位，将符号放在相连线段的锚点，同时保留多输入/多输出、折叠跨边界重连及严格正交避障（验收：`tests/workspace/elkLayout.test.ts` 验证单链路主干屏幕 y 对齐、算子前后无额外大空段、多路输入/输出共用符号中心、算子前无箭头尖且仅数据产物端有箭头尖、ResNet 残差与 GoogLeNet 四分支正确汇合、末段长度及无非端点穿插）。

- [x] 2.3 移除 `frontend/src/workspace/pipeline/elkLayout.ts` 中的 `elk.hierarchyHandling: 'INCLUDE_CHILDREN'`，保留单层扁平节点布局及由成员坐标反算 `stageBoxes` 的策略（验收：`tests/workspace/elkLayout.test.ts` 的水平主干、正交避障、多分支汇合及展开/折叠布局测试通过）。

## 3. Three.js 单场景 3D 渲染与工作台画布集成

- [x] 3.1 调整 `frontend/src/workspace/pipeline/threeScene.ts` 的固定正交相机、斜切层板与纹理面：默认/复位时主干只向屏幕右侧延伸，图片竖边平行屏幕 y、横边向右上倾斜，箭头线段平行屏幕 x 或 y；图像、热力图及折叠复合块单图/2×2 拼图只贴到右侧可见大面；普通算子与 `+` / `‖` 符号嵌入同色连线，保留按需渲染、视角调整、选中、减少动效、WebGL 降级与资源释放（验收：真实 WebGL 浏览器中图片方向与比例正确，主干无整体右下倾角，汇聚符号与多路输入/输出线相接，算子前无箭头尖且只有数据产物端有箭头尖，切换算法无纹理残留或控制台错误）。
- [x] 3.2 调整 `PipelineGraph.vue` 的同步 DOM/ARIA 叠加层和无 WebGL SVG 降级图，使紧凑算子符号、名称、状态与命中区域跟随连线锚点，默认视角和复位后的标签与三维体对齐；保留所有折叠、选择与侧栏联动（验收：`PipelineWorkspaceSession.vue` 对外交互不变，鼠标及键盘 Tab/Enter 可选中普通/多输入/多输出算子，`aria-pressed`、运行状态与滚动行为正确，降级视图同样水平且算子前无箭头尖）。
- [x] 3.3 补充 `tests/workspace/threeScene.test.ts`、`elkLayout.test.ts`、`PipelineGraph.test.ts` 与必要的折叠联动测试，覆盖右侧面纹理选择与恢复、默认/复位主干水平、图片横边斜向右上而竖边沿屏幕 y、屏幕正交连线、算子前无箭头尖与数据产物端有箭头尖、多分支同点汇合、WebGL 降级及无额外算子间隔（验收：新增测试与 `cd frontend && npm run build && npm test` 全部通过，未覆盖的视觉问题列入浏览器验收）。

- [x] 3.4 使有纹理的右侧可见大面位于内部透明切片最外层，移除纹理时恢复原本的透明层级（验收：`threeScene.test.ts` 覆盖贴图与移除贴图时的深度写入切换，前端构建和测试通过，浏览器检查现有图像方向与页面错误）。

- [x] 3.5 调整 `threeScene.ts` 中 `op-sphere` 的 `+` / `‖` 圆形贴片，使其沿 `DEFAULT_CAMERA_DIR` 位于球体外侧，且贴片法线朝向同一方向（验收：`threeScene.test.ts` 补充默认相机投影下贴片与球心对齐、法线朝向相机及贴片位于球面外侧的测试）。
- [x] 3.6 将普通算子、汇聚球及符号贴片的材质设为不透明并保留深度遮挡，核对 `PipelineGraph.vue` 的 SVG/DOM 降级标记同样使用不透明填充（验收：补充渲染与降级视图单测，确认标记不透出背景连线，选择、状态和多路连接行为正确）。

## 4. 全站联调、本地浏览器验收、GPU 路径核对与文档更新

- [x] 4.1 更新 [README.md](file:///Users/wangyafei/Projects/cv-final/README.md) 及相关架构说明，记录 `elkjs` + `three` 图层中右侧面贴图、默认水平主干、连线内算子符号、仅数据产物端绘制箭头尖与视角复位行为（验收：文档描述与实际页面一致，链接指向真实文件且无死链）。
- [x] 4.2 启动本地前后端服务并在真实浏览器中验收三大实验页：检查 Canny 原图与边缘图、Gabor/SIFT/双图匹配、ResNet-18 残差 `+`、GoogLeNet 四分支 `‖`、VGG-16 连续卷积、MobileNetV3 与 ViT 的主干水平方向、右侧面单图/拼图/热力图、连线内算子锚点、展开/折叠及默认/复位视角；同时核对下方三要素、主次产物堆叠与右侧参数联动（验收：默认视角主干不向右下整体倾斜，图片可辨认且不重复贴在其他面，同色连线在算子下贯通、输入端无箭头尖、多路输入/输出接同一符号、仅产物端有箭头尖，多分支无错连，控制台无应用错误且样式协调）。
- [x] 4.3 核对后端与 GPU 路径影响：本次变更纯属前端布局与 3D 图形渲染重构，不修改 PyTorch / torchvision / CUDA 执行与回退逻辑，无需重跑远程 CUDA 专项测试，仅确认前端状态栏与结果节点仍如实显示后端返回设备标识（`cpu` / `cuda`），不虚报 GPU 验收（验收：本地推理完成后状态区和分类产物设备标识显示准确）。

- [x] 4.4 完成上述符号朝向、不透明标记与扁平布局配置修正的回归验收（验收：前端 `npm test` 与 `npm run build` 通过；真实浏览器检查普通算子、ResNet 残差 `+` 和 GoogLeNet 拼接 `‖`，默认及复位视角符号居中正向、无透线或球面遮挡，布局与展开/折叠无回归，控制台无应用错误）。

## Workflow follow-up

- 待全部任务验收通过并完成浏览器视觉确认后，归档 `refactor-pipeline-graph-3d` 并将 delta spec 同步至 `openspec/specs/pipeline-workbench/spec.md`。
