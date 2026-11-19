# Design

## Context

当前没有应用目录、依赖配置或测试。动机见 `proposal.md`，本地启动与连通性行为见 `specs/local-runtime/spec.md`。

## Goals / Non-Goals

**Goals:** 独立启动两个服务，用一条 HTTP 请求验证连通性，并提供可复现的安装及测试命令。

**Non-Goals:** 不新增算法库、模型权重或 CPU/GPU 设备选择，不引入通用组件库、数据库或部署工具。

## Decisions

- **目录与依赖：** `frontend/` 使用 Vue 3、TypeScript、Vite 和 npm；`backend/` 使用 FastAPI、Uvicorn 和 uv，由 `pyproject.toml` 声明 Python 版本及依赖，提交 `uv.lock` 和 `package-lock.json`。独立管理两个环境，不引入工作区编排层。根目录忽略本地虚拟环境、前端依赖和构建产物。
- **本地 HTTP：** Vite 监听 `127.0.0.1:5173`，FastAPI 监听 `127.0.0.1:8000`。页面加载时请求相对路径 `GET /api/health`，由 Vite 转发到 FastAPI，成功返回 HTTP 200 和 `{"status":"ok"}`。相比浏览器跨端口直连，此方案无需额外配置 CORS。页面将网络错误、非成功响应或不符合契约的响应统一显示为连接失败。
- **启动与测试：** 首次准备使用 `npm ci` 和 `uv sync --locked`；离线启动使用 `npm run dev` 和 `uv run --no-sync uvicorn main:app --host 127.0.0.1 --port 8000`，分别在各自目录执行。后端使用 pytest 和 FastAPI TestClient 验证接口，前端用 Vitest 模拟请求验证成功与失败显示；另用真实浏览器验证代理链路，不为这次骨架引入浏览器自动化框架。

## Risks / Trade-offs

- 端口被占用可能导致页面与代理目标不一致 → Vite 启用严格端口模式，README 说明如何识别端口冲突。
- 首次装依赖可能需要网络 → README 分开写依赖准备和断网启动；验收时关闭服务后在断网状态重新启动两个进程。
