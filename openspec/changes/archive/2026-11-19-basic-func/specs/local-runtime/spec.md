# Spec Delta

## REMOVED Requirements

### Requirement: 本地离线启动
**Reason**: 不再将断网运行能力作为交付要求。
**Migration**: 改按「本地启动」验收，仍按 README 启动同一台电脑上的前端和后端。

## ADDED Requirements

### Requirement: 本地启动
项目 SHALL 提供环境准备、前后端启动命令和访问地址。

#### Scenario: 按文档本地启动
- **WHEN** 开发者完成 README 中的环境准备并按文档启动前后端
- **THEN** 开发者能通过文档中的本地地址打开页面
