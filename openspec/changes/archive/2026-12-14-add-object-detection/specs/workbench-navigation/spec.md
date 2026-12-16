# Spec Delta

## ADDED Requirements

### Requirement: 从工作台进入目标检测
首页、主导航和关于页 SHALL 一致提供目标检测分区，保留其他可用实验和现有未知地址反馈。

#### Scenario: 进入分类和切换方法
- **WHEN** 用户从首页、窄屏导航或 /experiments/detection 进入
- **THEN** 默认进入 /experiments/detection/sliding_window_hog，高亮目标检测，侧栏按传统与深度方法分组，切换方法同步更新地址

#### Scenario: 直接访问与历史导航
- **WHEN** 用户打开 /experiments/detection/<algorithmId>、刷新或前进后退
- **THEN** 有效地址对应的实验、选中项与导航一致，未知算法显示未找到页面

#### Scenario: 查阅分区说明
- **WHEN** 用户查看关于页的现有实验
- **THEN** 列出已接入的目标检测方法、用途、关键调用和本地后端执行方式
