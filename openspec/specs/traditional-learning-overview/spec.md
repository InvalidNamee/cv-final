# traditional-learning-overview Specification

## Purpose

说明传统学习与降维方法尚未实现，并让用户区分占位说明和可运行实验，避免把未实现内容当成平台当前能力。

## Requirements

### Requirement: 提供传统学习与降维占位说明
占位页 SHALL 列出 SVM、决策树、AdaBoost、Latent SVM、PCA/Eigenfaces、LDA/Fisherfaces、ICA 和 Fisher Vector，并明确标注这些方法在本期未实现。

#### Scenario: 打开占位页
- **WHEN** 用户从特征提取与表示页或关于页打开传统学习与降维占位页
- **THEN** 页面显示方法清单和「暂未实现」说明，不显示运行按钮、参数控件或结果图

### Requirement: 不把占位内容展示为可用实验
占位页及其方法 SHALL NOT 出现在首页「可用实验」卡片或关于页「可用方法」表中，也不得被描述为当前可运行能力。

#### Scenario: 查看首页和关于页
- **WHEN** 用户查看首页可用实验或关于页现有方法
- **THEN** 只列出已实现的实验；传统学习与降维只以带「占位/未实现」标识的链接出现或不出现在这些列表中

### Requirement: 说明后续实现条件
占位页 SHALL 说明这些方法需要后端算法执行和额外的机器学习依赖，本期不包含这些依赖和实现。

#### Scenario: 了解未实现原因
- **WHEN** 用户阅读占位页说明
- **THEN** 页面说明浏览器 OpenCV.js 缺少相应能力，后续需要后端执行器与机器学习依赖
