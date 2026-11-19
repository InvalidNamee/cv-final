# Proposal

## Why

仓库目前只有作业需求和 OpenSpec 配置，没有可启动的应用。先跑通本地前后端和测试入口，让后续视觉功能有可验证的接入基础。

## What Changes

- 初始化 Vue 3 + TypeScript + Vite 前端与 FastAPI 后端，后端使用 uv 管理 Python 环境和依赖。
- 提供最小本地页面，以真实 HTTP 健康检查验证前后端连通，并显示连接失败状态。
- 添加根目录 README、依赖清单及锁文件、前后端单元测试。
- 本次只满足作业的本地启动与前后端分离基础，不实现媒体导入、算法、推理、样例、GPU 路径或部署。

## Capabilities

### New Capabilities

- `local-runtime`：按文档本地启动应用，查看前后端连通状态。

### Modified Capabilities

## Impact

新增 `frontend/`、`backend/` 和根目录 `README.md`，提供本地健康检查接口；不修改现有作业要求或项目配置。
