# Verification Evidence — `overhaul-workbench-ui`

## 1. 自动化测试、构建与规范校验

- **Vitest 全量测试**：`npm --prefix frontend test -- --run`
  - 39/39 测试文件通过，250/250 测试用例通过（覆盖主题样式与字体规则、悬挂双侧内缘显式侧边栏图标折叠、Tree 分组箭头右置、工具条移除当前素材名冗余文本、标题区简介与彩色 I/O 标签、右栏纯控件与内联数值框、6 项边缘核离散按钮直出、全注册算法 32/32 的欧氏 $(y, z)$ 轴平行折线与零非端点包围盒穿越几何校验、无 `.comparison` 底部对照区、遮罩点击关闭与焦点恢复、首次进入分类自动加载默认样例与竞态保护、`highlight.js` 本地语法高亮、全部详情按钮与 `.wb-table` 数据表统一样式，以及核心增量执行、缓存清理与 OpenCV 算子回归）。
- **TypeScript 与 Vite 生产构建**：`npm --prefix frontend run build` (`vue-tsc --noEmit && vite build`)
  - 构建退出码 `0`（372 个模块，仅产出本地静态 JS/CSS/KaTeX/PrimeIcons/OpenCV WASM 产物，无远程字体或 CDN 依赖）。
- **OpenSpec 严格校验**：`openspec validate overhaul-workbench-ui --strict --json` -> `valid: true` (`0` failed)。

## 2. 本机 Chrome 浏览器实测验收（CPU / OpenCV WASM）

> **执行环境说明**：所有实验算子均在浏览器 CPU（OpenCV.js 4.12 WASM）路径下执行。当前项目不包含 GPU 执行路径，**GPU 验证不适用；浏览器 CPU 验收通过不记为 GPU 通过**。

### 2.1 桌面端 `1440 × 900` 实测（经典、基础、特征三类实验）

1. **首屏与工具条、标题区信息布局**
   - 首次进入 `/experiments/classic`（Canny）自动加载 `示例图像`、`/experiments/features`（Harris）自动加载 `纹理样例`，工具条右侧仅保留单处 `浏览器 CPU`，**不再在「选择素材」右侧重复显示当前素材名**（`.work-toolbar` 不含 `示例图像`/`纹理样例`，统一在 `.status-line` 与流程图首层展示）。
   - 中央 `<h1>` 下方展示算法简介与区分色 I/O 胶囊徽章（`输入` 青绿、`输出` 暖琥珀，无 `·` 分隔符）；右侧参数栏仅展示 `全局参数` 与分组内联滑块控件（`低阈值`、`高阈值` 均与输入框同排于滑动条上方），无简介与重复执行环境。
   - `/experiments/basic` 的「边缘与导数响应」将 6 个离散核（Roberts / Prewitt / Sobel / Laplacian / Kirsch / LoG）直接外显为单选按钮组（`toggleButtonCount: 6`，页面 `<select>` 数为 `0`）。

2. **左栏分组箭头右置、原位显式侧边栏图标与悬挂折叠**
   - 左侧栏 Tree 分组行（如 `角点与局部特征`：`rowBox = {x: 33, width: 189}`）的展开/收起按钮（`toggleBox = {x: 195, width: 20, right: 215}`）准确位于文字右侧（`labelBox.right = 191`）行末（距右缘 7 px）。
   - 左右两侧折叠/展开按钮保持在各自靠近画布的内侧原位，使用显式侧边栏 SVG 图标（`svg[data-sidebar-icon="left"]` 与 `svg[data-sidebar-icon="right"]`），并可独立在 `216px ↔ 44px` 与 `276px ↔ 44px` 间折叠与恢复；页面滚动时双侧栏保持粘性定位。
   - 「选择素材」与「缓存管理」弹窗支持点击空白遮罩关闭并保持当前输入与焦点回退。

3. **欧氏 $(x, y, z)$ 绕 $+z$ 轴逆时针透视堆叠网络图与 $(y, z)$ 轴平行零穿越箭头**
   - Harris（`14` 节点 / `9` 条连线）、Canny、Gabor 滤波器组（`21` 节点 / `23` 连线）、特征融合（`20` 节点 / `21` 连线）中，数据图像层板以 `108×108px` 大尺寸正面配合 `perspective: 540px`、`skewY(-12.4deg) rotateY(42deg)` 呈现绕 $+z$ 轴逆时针透视与左侧厚度边，整体按步骤沿正向向量 $(a, b, c)$ 堆叠紧凑展开；操作节点以紧凑语义图标与精简状态显示；无缩放、平移或复位控件，无最底部 `.comparison` 对照面板。
   - 所有 SVG 连线仅由 `M ... L ...` 构成的平行于投影 $y$ 轴与 $z$ 轴折线段组成（曲线数 `0`），实测 Harris、Gabor 滤波器组与特征融合**零非端点节点穿越**（`crossingsCount: 0`）且**零节点重叠**（`nodeOverlaps: []`）。

4. **详情区统一数据表、防拉伸按钮与代码高亮**
   - Harris `保留角点` 数据表（`100 行 × 2 列` X/Y 表）与 Canny `梯度幅值与方向` 卷积邻域 3 张明细表均渲染于 `.wb-table-wrap` 与 `.wb-table` 下（冷灰蓝 `#d6dee8` 网格、`#e9eef5` 表头、`tabular-nums` 右对齐、无 `#d9cfc0`/`#f4cfb5` 旧暖色残余）。
   - `定位首个保留点`（`.wb-btn`）保持紧凑盒模型 `107.69 × 28.03 px` 不被同行较高卡片拉伸；步骤讲解中的 KaTeX 公式与本地 `highlight.js` JavaScript 语法高亮（`.hljs-*` 词法着色）渲染清晰。

### 2.2 窄屏 `390 × 844` 与离线资源验证

- `390 × 844` 下 `html` / `body` / `header` / `main` / `footer` 宽度均为 `390 px`（横向滚动 `scrollWidth` 无溢出）；「算法」与「全局控件」按钮可正常打开抽屉并点击外部遮罩关闭。
- 实测网络请求全部来自本机 `http://127.0.0.1:4173`（或 `data:` / `blob:`），零外部 CDN/远程字体请求，零控制台或页面错误。

### 2.3 主机留档截图

- Canny 梯度幅值与方向详情与代码高亮：[final_step_57.png](file:///Users/wangyafei/.gemini/antigravity/brain/6c238c1f-2825-4210-ac97-8ade0ec02994/browser_evidence/a58e8306-d592-4872-8c13-0e844690d0c0/final_step_57.png)
- Harris 终版首屏验收（Lucide 侧边栏图标、严格平面正交轴向、全部 7 层 `原图` 至 `角点标记图` 无裁剪平铺、`NavBar` 上层隔离、无白边自适应图像层板与 `96×96 px` `保留角点` 散点预览）：[final_step_38.png](file:///Users/wangyafei/.gemini/antigravity/brain/6c238c1f-2825-4210-ac97-8ade0ec02994/browser_evidence/3e0daf42-0919-4308-a016-51ad833126f4/final_step_38.png)
