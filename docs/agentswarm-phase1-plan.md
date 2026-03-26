# Phase 1 实现计划：agent-swarm 单机闭环

## Context

`agent-swarm` 是一个 AI 编程智能体编排框架，让开发者通过 Web 控制面板管理多个 Claude Code 实例。当前仓库是全新项目，仅包含 `tech_doc.md` 设计文档。Phase 1 目标：**一台机器，一个 server 容器，从 Dashboard 创建智能体、发送指令、查看输出。**

---

## 1. 项目结构

```
PaddleAgentSwarm/
├── package.json                    # Bun workspace 根配置
├── bunfig.toml
├── tsconfig.json                   # 根 TypeScript 配置
├── .gitignore
├── .env.example
├── Dockerfile                      # 多阶段构建
├── docker-compose.yml
├── tech_doc.md                     # (已有)
│
├── packages/
│   ├── server/                     # 控制平面 + 节点运行时 + 智能体包装器
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── main.ts             # 入口：解析 --server / --join / --agent-only
│   │       ├── control-plane/
│   │       │   ├── http-server.ts  # Bun.serve: REST API + 静态文件
│   │       │   ├── ws-hub.ts       # WebSocket 连接管理
│   │       │   ├── router.ts       # 智能体间消息路由
│   │       │   ├── db.ts           # SQLite schema + CRUD
│   │       │   └── api/
│   │       │       ├── nodes.ts
│   │       │       ├── agents.ts
│   │       │       └── messages.ts
│   │       ├── node-runtime/
│   │       │   ├── runtime.ts      # 编排：自动检测 docker/process 模式
│   │       │   ├── docker-manager.ts   # dockerode 容器管理
│   │       │   └── process-manager.ts  # 子进程模式（无 docker.sock 时）
│   │       ├── agent-wrapper/
│   │       │   ├── wrapper.ts      # --agent-only 入口
│   │       │   ├── claude-process.ts   # Claude Code 子进程管理
│   │       │   ├── output-parser.ts    # @mention 协议解析
│   │       │   └── claude-md.ts    # CLAUDE.md 生成器
│   │       └── shared/
│   │           ├── types.ts        # 所有接口/类型定义
│   │           ├── protocol.ts     # WebSocket 消息类型
│   │           └── constants.ts    # 端口、网络名、默认值
│   │
│   └── dashboard/                  # React SPA
│       ├── package.json
│       ├── vite.config.ts
│       ├── tailwind.config.ts
│       ├── index.html
│       └── src/
│           ├── main.tsx
│           ├── App.tsx             # Router + Layout
│           ├── hooks/
│           │   ├── useWebSocket.ts
│           │   └── useAgentOutput.ts
│           ├── pages/
│           │   ├── FleetOverview.tsx    # 节点 + 智能体列表
│           │   └── AgentDetail.tsx      # 终端 + 指令输入
│           ├── components/
│           │   ├── NodeCard.tsx
│           │   ├── AgentCard.tsx
│           │   ├── Terminal.tsx         # xterm.js 封装
│           │   ├── CommandInput.tsx
│           │   └── Layout.tsx
│           └── lib/
│               ├── api.ts              # REST 客户端
│               └── types.ts
│
├── scripts/
│   ├── dev.sh                      # 开发模式启动
│   └── build.sh                    # 构建 dashboard + 编译 server
│
└── test/
    └── e2e/
        └── basic-flow.test.ts
```

**设计决策：** server 包含三个角色（控制平面/节点运行时/智能体包装器）在同一 package 中，因为它们共享类型定义且由同一入口 dispatch。Dashboard 单独一个 package 因为构建工具链不同（Vite）。Phase 1 不引入 React Flow（Phase 2 团队设计器才需要）。

---

## 2. 实现步骤（按依赖顺序）

### Step 1: 环境准备 + 项目脚手架
- 安装 Bun：`curl -fsSL https://bun.sh/install | bash`
- 创建根 `package.json`（workspaces: `["packages/*"]`）、`bunfig.toml`、`tsconfig.json`、`.gitignore`
- 创建 `packages/server/package.json`（依赖：dockerode、bun-types）
- 创建 `packages/dashboard/package.json`（依赖：react 19、vite、tailwindcss、xterm.js）
- `bun install`

### Step 2: 共享类型定义
- **`shared/types.ts`**：Node、Agent、Message 接口，AgentStatus/NodeStatus/NodeMode 字面量联合类型
- **`shared/protocol.ts`**：WebSocket 消息的判别联合类型（ClientMessage、ServerMessage、AgentToServerMessage、ServerToAgentMessage）
- **`shared/constants.ts`**：DEFAULT_PORT=8080、DB_PATH、DASHBOARD_DIR、DOCKER_NETWORK 等

### Step 3: 数据库层
- **`control-plane/db.ts`**：使用 `bun:sqlite`
- Phase 1 只建 3 张表：`nodes`、`agents`、`messages`（不含 teams/tasks/tokens）
- `agents` 表省略 `team_id`、`role`、`current_task_id`（Phase 2 加）
- 导出函数：`initDatabase()`、`insertNode/getNode/listNodes`、`insertAgent/getAgent/listAgents/updateAgentStatus/deleteAgent`、`insertMessage/listMessages`

### Step 4: HTTP + WebSocket 服务器
- **`control-plane/http-server.ts`**：`Bun.serve()` 统一处理 HTTP + WS
  - `/ws` → WebSocket 升级
  - `/api/v1/*` → REST 路由分发
  - 其它路径 → Dashboard 静态文件
  - 开发模式 CORS 支持
- **`control-plane/ws-hub.ts`**：WsHub 类
  - 连接 Map：`WebSocket → { type: "dashboard"|"agent"|"node", id }`
  - 反向索引：`agentId → WebSocket`
  - 订阅追踪：`WebSocket → Set<agentId>`
  - 方法：`registerAgent()`、`sendToAgent()`、`broadcastAgentOutput()`、`broadcastAgentStatus()`

### Step 5: REST API 端点
- **`api/nodes.ts`**：`GET /nodes`、`GET /nodes/:id`
- **`api/agents.ts`**：
  - `POST /agents` → 生成 UUID，调用 nodeRuntime.createAgent()，入库，返回
  - `GET /agents`、`GET /agents/:id`
  - `DELETE /agents/:id` → 调用 nodeRuntime.destroyAgent()，更新状态
  - `POST /agents/:id/message` → 入库，通过 WS 转发给智能体
- **`api/messages.ts`**：`GET /agents/:id/messages`

### Step 6: 入口文件
- **`main.ts`**：使用 `parseArgs` 解析 CLI 参数
  - `--server`：初始化 DB → WsHub → Router → NodeRuntime → 注册自身为节点 → 启动 HTTP 服务
  - `--agent-only`：调用 `startAgentWrapper()`
  - `--join`：Phase 1 打印"未实现"并退出

### Step 7: 节点运行时
- **`node-runtime/runtime.ts`**：NodeRuntime 类
  - `init()`：尝试连接 docker.sock，成功则 docker 模式，否则 process 模式
  - `createAgent(config)` / `destroyAgent(agentId)`：dispatch 到对应 manager
- **`docker-manager.ts`**：dockerode 创建/销毁兄弟容器，加入 agent-swarm-net 网络
- **`process-manager.ts`**：spawn Claude Code 子进程，管道 stdin/stdout

### Step 8: 智能体包装器
- **`agent-wrapper/output-parser.ts`**：`parseLine()` 纯函数
  - 正则匹配 `^@(\w[\w-]*):\s*(.+)$`
  - 返回 message/broadcast/task_done/output 类型
- **`agent-wrapper/claude-md.ts`**：`generateClaudeMd()` + `writeClaudeMd()`
  - Phase 1 模板：智能体身份 + 通信协议（无团队信息）
- **`agent-wrapper/claude-process.ts`**：ClaudeProcess 类（**持久会话模式**）
  - 启动 `claude` 交互式进程（非 `--print`），进程常驻
  - 通过 stdin 管道持续输入指令，通过 stdout 管道读取输出
  - 保留完整对话上下文，智能体可以理解之前的指令历史
  - 管理进程生命周期：启动、健康检查、意外退出重启
  - 输出通过 `--output-format stream-json` 获取结构化流式数据
  - 需处理"空闲"状态检测（Claude 完成回复后的信号），以判断何时可接受下一条指令
- **`agent-wrapper/wrapper.ts`**：
  - 从环境变量读取 AGENT_ID/SERVER_URL/AGENT_NAME
  - 写 CLAUDE.md → 连 WS → 注册 → 启动持久 Claude 进程
  - 收到 user_command 时写入 stdin → 输出经 parser 分类后发回 server
  - 维护指令队列：若 Claude 正在处理，新指令排队等待

### Step 9: 消息路由
- **`control-plane/router.ts`**：MessageRouter 类
  - 收到 agent 的 `route` 消息 → 存入 messages 表 → 通过 WsHub 转发到目标 agent → 广播到订阅的 Dashboard

### Step 10: Dashboard 脚手架
- Vite + React 19 + Tailwind CSS 初始化
- `vite.config.ts` 配置 proxy：`/api` → `http://localhost:8080`，`/ws` → `ws://localhost:8080`
- `Layout.tsx`：固定 header + 主内容区
- `App.tsx`：React Router，`/` → FleetOverview，`/agents/:id` → AgentDetail

### Step 11: Dashboard 核心 hooks
- **`useWebSocket.ts`**：连接 `/ws`，自动重连（指数退避），提供 `send()` 和 `connectionStatus`
- **`useAgentOutput.ts`**：订阅指定 agent 的输出流，累积 chunks

### Step 12: Dashboard 页面
- **`FleetOverview.tsx`**：
  - 节点卡片（1 张）：名称、模式、资源使用率
  - 智能体网格：状态徽章、名称、"打开"链接、"销毁"按钮
  - "创建智能体"按钮：输入名称 → POST /api/v1/agents
  - 实时更新：监听 agent:status / node:status WS 事件
- **`AgentDetail.tsx`**：
  - **Terminal.tsx**：xterm.js + @xterm/addon-fit，输出 only
  - **CommandInput.tsx**：文本框 + 发送按钮 → POST /agents/:id/message
  - 状态侧边栏：当前状态、节点、创建时间、容器 ID

### Step 13: 静态文件服务
- `http-server.ts` 中添加 Dashboard 静态文件服务逻辑
- 生产模式从 `/usr/local/share/agent-swarm/dashboard/` 读取
- 开发模式从 `../dashboard/dist/` 读取

### Step 14: Dockerfile + docker-compose.yml
- 多阶段构建：dashboard-builder(node:20) → server-builder(oven/bun:1) → runtime(ubuntu:22.04)
- Runtime 镜像安装 Node.js + Claude Code
- docker-compose.yml：单 server 服务，挂载 docker.sock + data 卷

### Step 15: 测试
- 单元测试：output-parser、claude-md、db CRUD
- E2E 测试：启动 server → 创建 agent → 发送 prompt → 验证输出 → 销毁 agent
- 支持 `MOCK_CLAUDE=true` 环境变量，用 mock 脚本替代真实 Claude Code 进行测试

---

## 3. Phase 1 关键设计决策

| 决策 | 选择 | 理由 |
|------|------|------|
| Claude Code 交互模式 | 交互式 stdin 管道，进程常驻 | 保留对话上下文，智能体可理解历史指令，体验更自然 |
| 开发环境 | Docker 模式（用户挂载 docker.sock） | 可直接测试完整 Docker 容器创建流程 |
| 认证 | Phase 1 不做 | 单机单用户，全是 localhost 流量 |
| 团队/任务 | Phase 1 不做 | 严格限定范围：节点+智能体+消息 |
| 可视化库 | Phase 1 不用 React Flow | 舰队总览用简单卡片网格即可，拓扑图是 Phase 2 |

---

## 4. Phase 1 涉及的关键文件

| 文件 | 作用 |
|------|------|
| `packages/server/src/main.ts` | 入口，dispatch --server/--agent-only |
| `packages/server/src/control-plane/http-server.ts` | Bun.serve() 统一 HTTP+WS 服务 |
| `packages/server/src/control-plane/ws-hub.ts` | WebSocket 实时通信骨干 |
| `packages/server/src/control-plane/db.ts` | SQLite 持久化层 |
| `packages/server/src/node-runtime/runtime.ts` | 智能体生命周期编排 |
| `packages/server/src/agent-wrapper/wrapper.ts` | 智能体容器内运行的包装器 |
| `packages/dashboard/src/pages/FleetOverview.tsx` | 首页：节点+智能体管理 |
| `packages/dashboard/src/pages/AgentDetail.tsx` | 智能体详情：终端+指令 |

---

## 5. 验证方案

### 自动化测试
```bash
bun test                           # 单元测试
bun test test/e2e/                 # E2E 测试（需 MOCK_CLAUDE=true）
```

### 手动验证 E2E 流程
1. `bun packages/server/src/main.ts --server` 启动 server
2. `cd packages/dashboard && bun run dev` 启动 Dashboard
3. 浏览器打开 `http://localhost:5173`
4. 看到舰队总览，server 节点卡片在线
5. 点"创建智能体"，输入名称，创建
6. 看到智能体卡片出现，状态从 starting → idle
7. 点击进入智能体详情，xterm.js 终端就绪
8. 输入 prompt 发送，看到 Claude Code 输出流式显示
9. 返回总览，点"销毁"，状态变为 stopped

### Docker 部署验证
```bash
docker compose up -d
# 浏览器打开 http://localhost:8080
# 重复上述手动验证流程
```