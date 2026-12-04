# Proposal

## Why

平台目前只有经典实验一个 Demo，[算法分类文档](../../../docs/algorithm-taxonomy.md) 中「基础图像处理」与「特征提取与表示」的内容还没有可运行入口。新增两个独立页面并复用现有 Pipeline 工作台，可以让这些课程方法在同一张素材上实际运行、逐步查看真实产物；经典实验继续作为 Demo 保留，不改变现有素材、历史和验收方式。

传统学习与降维在当前浏览器 OpenCV.js 中全部不可用，因此只提供占位说明，不把未实现内容伪装成可用功能。

## What Changes

- 新增「基础图像处理」页面（页面级分类即 sidebar `basic-image-processing`），按「表示与归一化」「平滑与增强」「滤波与边缘」「尺度与统计」四个小类提供颜色空间转换、灰度归一化、几何归一化、高斯平滑、中值滤波、对比度调整、直方图均衡化、预设核卷积、边缘与导数响应、Gabor 增强、Canny、LoG/DoG、积分图和连通域分析。
- 新增「特征提取与表示」页面（页面级分类即 sidebar `feature-extraction`），按「角点与局部特征」「纹理与梯度」「汇聚与聚类」三个小类提供 Harris 角点、FAST、ORB 特征、Gabor 滤波器组、视觉词袋（BoW）、K-Means 聚类和特征融合。
- 经典五实验共享现有算法定义并按页面注册：基础页使用高斯平滑、直方图均衡化、预设核卷积和 Canny，特征页使用 FAST；经典页保留在 `edge-detection` sidebar 的「经典图像处理」小类中。
- 工作台数据结构从「分类 → 算法」扩展为「sidebar（页面级分类）→ 二级小类 → 算法叶子」；页面传入一个 sidebar 时，左侧算法栏显示该 sidebar 的全部二级小类并默认展开，算法作为叶子。`categoryId` 仍作为素材和历史的作用域标识，经典 `edge-detection` 不变，旧记录可继续恢复。
- 新增「传统学习与降维」占位页，只列出 SVM、决策树、AdaBoost、Latent SVM、PCA/Eigenfaces、LDA/Fisherfaces、ICA 和 Fisher Vector 及未实现说明，不提供运行控件，也不作为首页「可用实验」或关于页「可用方法」展示。
- 为上述实验新增浏览器 OpenCV.js 算子与执行实现、参数控件、渲染器与局部证据视图、内置素材，以及导航、首页、关于页和文档更新。
- **不包含**：LBP、HOG、SIFT、denseSIFT、SURF、Haar-like 和 Fisher Vector 的实际实现；SVM、决策树、AdaBoost、Latent SVM、PCA/LDA/ICA 等传统学习与降维的实际实现；后端执行器、Python 新依赖、前端新 npm 包。
- 课程作业的基础功能要求（滤波、增强、卷积、特征、边缘）由现有经典页与新的基础图像处理页共同覆盖；特征提取与表示页属于课程内容的项目扩展，传统学习占位页不参与作业验收。

## Capabilities

### New Capabilities

- `basic-image-processing-lab`: 基础图像处理页面的实验入口、真实中间产物、步骤讲解、参数、视图联动和未实现方法标注。
- `feature-extraction-lab`: 特征提取与表示页面的实验入口、真实关键点/描述子/纹理/词袋结果、步骤讲解、参数和视图联动。
- `traditional-learning-overview`: 传统学习与降维占位页的方法清单、未实现说明和不可运行标识。

### Modified Capabilities

- `workbench-navigation`: 主导航、首页和关于页需要列出两个新实验分区，并明确传统学习占位页不是可运行实验。
- `pipeline-workbench`: 工作台从「分类 → 算法」改为「sidebar → 二级小类 → 算法叶子」，传入 sidebar 时全部分组默认展开。
- `pipeline-definition`: 已注册算法需要能查询所属 sidebar 与二级小类。
- `pipeline-experiment-history`: 素材记忆和运行历史的作用域改称 sidebar，存储标识保持 `categoryId` 兼容。

## Impact

- 前端：路由与导航、首页、关于页、两个新工作台页面、传统学习占位页、`Category` 数据结构与 `groups`、`pipelineRegistry`、工作台算法栏、素材/历史作用域、算法与算子定义、OpenCV.js 执行实现、参数控件、渲染器与证据视图、内置样例、测试和 README。
- 无后端 API、Python 依赖或前端 npm 依赖变更。
- 受 OpenCV.js 4.12 能力限制，LBP、HOG、SIFT 等方法本期不实现，页面和文档中明确标注；Gabor 核在浏览器内按公式生成，滤波仍调用 `cv.filter2D`，这是对 `cv.getGaborKernel` 缺失的最小补充。
