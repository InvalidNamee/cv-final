# Spec Delta

## MODIFIED Requirements

### Requirement: 在同一工作台提供特征提取与表示实验
特征提取与匹配页 SHALL 在同一 `PipelineWorkspace` 统一工作台（共用工具条、可折叠左右栏、`PipelineGraph` 伪 3D 流程图、`StepDetailPanel`、`workbench.css` 与窄屏 `Drawer`）中按 4 个小类提供前 3 小类单图特征实验（含归属「角点与局部特征」的单图 `SIFT 局部特征` 后端拆步实验与其余 `opencv-wasm` 实验）与第 4 小类双图匹配拼接实验，不替换工具条或侧栏布局；FAST 直接归属本分类。

#### Scenario: 进入特征提取与表示页
- **WHEN** 用户从主导航打开特征提取与匹配页
- **THEN** 页面标题和导航显示「特征提取与匹配」，尚无已记住素材时自动加载首个兼容图像样例，默认展示角点实验紧凑工作台

#### Scenario: 查看二级小类
- **WHEN** 用户打开特征提取与匹配页
- **THEN** 悬挂左栏清晰列出全部四个小类及其实验，其中「角点与局部特征」包含 Harris、FAST、SIFT 与 ORB 共 4 项，所有小类默认展开并突出当前选中项

#### Scenario: 运行局部特征小类中的单图 SIFT 特征提取
- **WHEN** 用户在「角点与局部特征」选择「SIFT 局部特征」并点击「运行全部」或连续「单步运行」
- **THEN** 工作区保持单图兼容素材与统一三栏布局不跳变，在右侧控件中展示全部 SIFT 参数（`nfeatures`、`nOctaveLayers`、`contrastThreshold`、`edgeThreshold`、`sigma`）及其行内说明，依次点亮「灰度化 → 高斯与 DoG 尺度空间 → 极值筛选与主方向分配 → 128 维梯度方向描述子」4 步并在主输出堆叠展示 Rich Keypoints 与描述子矩阵统计

#### Scenario: 切换实验保留素材
- **WHEN** 用户在「角点与局部特征」「纹理与梯度」「汇聚与聚类」之间选择图像或静态视频帧后切换实验
- **THEN** 保留仍兼容的素材与选帧时间，显示新实验的紧凑网络图与右侧控件；用户素材来自全局库，demo 按 category 展示

#### Scenario: 共享经典 FAST 实验
- **WHEN** 用户在本页运行 FAST 角点检测并选择圆周候选点
- **THEN** 直接读取归属本分类的 FAST 流程定义与阈值参数，下方可核对 16 点圆周强度比较、抑制前后候选与空结果状态

#### Scenario: 切换到特征匹配与拼接小类
- **WHEN** 用户在左栏选择「特征点匹配」或「图像拼接」
- **THEN** 页面保持同一套 `WorkspaceToolbar`、可折叠 `InspectorSidebar`（「全局控件」）与 `PipelineGraph` + `StepDetailPanel` 结构不跳变，在无记忆时自动加载第一对内置双图样例，`PipelineGraph` 呈现多步匹配（3 步）或拼接（5 步、含可折叠匹配 Stage）流程图并支持「运行全部」与「单步运行」逐节点查看产物及后端执行标签

### Requirement: 未实现方法说明
特征提取与匹配页 SHALL 明确标注 denseSIFT、SURF、Haar-like 和 Fisher Vector 在本期未实现，且不得把这些方法显示为可运行实验；已在匹配拼接中接入的 SIFT 与已在图像分类中接入的 HOG、LBP、BoW+SVM SHALL 不再列为未实现方法。

#### Scenario: 查看未实现方法
- **WHEN** 用户在特征提取与匹配页或关于页查看尚未实现的特征方法说明
- **THEN** 说明仅列出 denseSIFT、SURF、Haar-like 和 Fisher Vector，不把已有 SIFT 匹配或传统分类特征标为未实现
