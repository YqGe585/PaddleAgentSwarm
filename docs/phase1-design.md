# Phase 1 设计与实现文档

> Agent Swarm — AI 编程智能体编排框架
> Phase 1 目标：单机闭环，一个 Server 容器 + 多个 Agent 容器，通过 Dashboard 创建智能体、发送指令、查看输出。

---

## 目录

1. [整体架构](#1-整体架构)
2. [项目结构](#2-项目结构)
3. [技术选型](#3-技术选型)
4. [共享层 (shared)](#4-共享层-shared)
5. [数据库层 (db)](#5-数据库层-db)
6. [控制平面 (control-plane)](#6-控制平面-control-plane)
7. [REST API 设计](#7-rest-api-设计)
8. [WebSocket 协议](#8-websocket-协议)
9. [节点运行时 (node-runtime)](#9-节点运行时-node-runtime)
10. [智能体包装器 (agent-wrapper)](#10-智能体包装器-agent-wrapper)
11. [入口文件与启动流程](#11-入口文件与启动流程)
12. [Dashboard 前端](#12-dashboard-前端)
13. [容器化部署](#13-容器化部署)
14. [测试体系](#14-测试体系)
15. [关键设计决策](#15-关键设计决策)
16. [验证方案](#16-验证方案)

---

## 1. 整体架构

系统采用 **Hub-and-Spoke（星型）** 架构：

```
┌─────────────────────────────────────────────────────────────┐
│                     宿主机 (Host Network)                      │
│                                                               │
│  ┌──────────────────────────────────────────────────────┐    │
│  │              Server 容器 (--net=host)                  │    │
│  │                                                        │    │
│  │  ┌────────────┐  ┌────────────┐  ┌──────────────┐   │    │
│  │  │ HTTP Server │  │  WS Hub    │  │  SQLite DB   │   │    │
│  │  │ (Bun.serve) │  │ (连接管理)  │  │  (bun:sqlite) │   │    │
│  │  └──────┬─────┘  └─────┬──────┘  └──────────────┘   │    │
│  │         │               │                              │    │
│  │  ┌──────┴───────────────┴──────┐                      │    │
│  │  │        Message Router        │                      │    │
│  │  └──────────────┬───────────────┘                      │    │
│  │                 │                                       │    │
│  │  ┌──────────────┴───────────────┐                      │    │
│  │  │     Node Runtime (Docker)     │                      │    │
│  │  │     docker.sock → 兄弟容器     │                      │    │
│  │  └──────────────────────────────┘                      │    │
│  └──────────────────────────────────────────────────────┘    │
│                                                               │
│  ┌─── agent-swarm-net (Docker Bridge) ───────────────────┐   │
│  │                                                         │   │
│  │  ┌───────────────┐  ┌───────────────┐                 │   │
│  │  │  Agent 容器 A   │  │  Agent 容器 B   │   ...          │   │
│  │  │ ┌───────────┐ │  │ ┌───────────┐ │                 │   │
│  │  │ │  Wrapper   │ │  │ │  Wrapper   │ │                 │   │
│  │  │ │  ↕ WS     │ │  │ │  ↕ WS     │ │                 │   │
│  │  │ │ ┌───────┐ │ │  │ │ ┌───────┐ │ │                 │   │
│  │  │ │ │ Claude │ │ │  │ │ │ Claude │ │ │                 │   │
│  │  │ │ │ Code   │ │ │  │ │ │ Code   │ │ │                 │   │
│  │  │ │ └───────┘ │ │  │ │ └───────┘ │ │                 │   │
│  │  │ └───────────┘ │  │ └───────────┘ │                 │   │
│  │  └───────────────┘  └───────────────┘                 │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                               │
│  ┌─────────────────────────┐                                 │
│  │  Browser (Dashboard)     │                                 │
│  │  React + xterm.js        │                                 │
│  │  HTTP + WS → Server     │                                 │
│  └─────────────────────────┘                                 │
└─────────────────────────────────────────────────────────────┘
```

**三个参与者之间的通信关系**：

| 路径 | 协议 | 说明 |
|------|------|------|
| Dashboard ↔ Server | HTTP REST + WebSocket | 管理操作 + 实时推送 |
| Agent ↔ Server | WebSocket | 注册、输出流、状态上报、消息路由 |
| Agent ↔ Agent | 间接（通过 Server 路由） | @mention 协议 |

---

## 2. 项目结构

```
PaddleAgentSwarm/
├── package.json                    # Bun workspace 根配置
├── bunfig.toml                     # Bun 配置
├── tsconfig.json                   # TypeScript 项目引用根配置
├── .gitignore
├── .env.example                    # 环境变量模板
├── Dockerfile                      # 多阶段构建
├── docker-compose.yml              # 单 server 服务编排
├── tech_doc.md                     # 原始设计文档
│
├── packages/
│   ├── server/                     # 后端：控制平面 + 智能体包装器
│   │   ├── package.json            # 依赖：dockerode, bun-types
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── main.ts             # 入口：--server / --agent-only / --join
│   │       ├── control-plane/
│   │       │   ├── http-server.ts  # Bun.serve: REST + WS + 静态文件
│   │       │   ├── ws-hub.ts       # WebSocket 连接管理
│   │       │   ├── router.ts       # 智能体间消息路由
│   │       │   ├── db.ts           # SQLite schema + CRUD
│   │       │   └── api/
│   │       │       ├── nodes.ts    # 节点查询 API
│   │       │       ├── agents.ts   # 智能体生命周期 API
│   │       │       └── messages.ts # 消息查询 API（预留）
│   │       ├── node-runtime/
│   │       │   ├── runtime.ts      # 节点运行时：Docker 模式编排
│   │       │   └── docker-manager.ts   # dockerode 容器管理
│   │       ├── agent-wrapper/
│   │       │   ├── wrapper.ts      # --agent-only 入口
│   │       │   ├── claude-process.ts   # Claude Code 交互式进程管理
│   │       │   ├── output-parser.ts    # @mention 协议解析
│   │       │   └── claude-md.ts    # CLAUDE.md 生成器
│   │       └── shared/
│   │           ├── types.ts        # 领域模型类型定义
│   │           ├── protocol.ts     # WebSocket 消息协议
│   │           └── constants.ts    # 全局常量
│   │
│   └── dashboard/                  # 前端：React SPA
│       ├── package.json            # 依赖：react 19, vite 6, tailwind 3, xterm.js
│       ├── tsconfig.json
│       ├── vite.config.ts          # Vite 配置 + 开发代理
│       ├── tailwind.config.ts
│       ├── postcss.config.js
│       ├── index.html
│       └── src/
│           ├── main.tsx            # 入口
│           ├── App.tsx             # 路由配置
│           ├── index.css           # Tailwind 指令
│           ├── hooks/
│           │   ├── useWebSocket.ts     # WS 连接管理 Hook
│           │   └── useAgentOutput.ts   # Agent 输出订阅 Hook
│           ├── pages/
│           │   ├── FleetOverview.tsx    # 舰队总览页
│           │   └── AgentDetail.tsx      # 智能体详情页
│           ├── components/
│           │   ├── Layout.tsx          # 应用外壳
│           │   ├── NodeCard.tsx        # 节点卡片
│           │   ├── AgentCard.tsx       # 智能体卡片
│           │   ├── Terminal.tsx        # xterm.js 终端
│           │   └── CommandInput.tsx    # 命令输入框
│           └── lib/
│               ├── api.ts             # REST API 客户端
│               └── types.ts           # 前端类型定义
│
├── scripts/
│   ├── dev.sh                      # 开发模式启动脚本
│   └── build.sh                    # 构建脚本
│
├── docs/
│   └── phase1-design.md            # 本文档
│
└── test/
    ├── output-parser.test.ts       # 输出解析器单元测试（9 个用例）
    ├── claude-md.test.ts           # CLAUDE.md 生成器单元测试（3 个用例）
    ├── db.test.ts                  # 数据库 CRUD 单元测试（6 个用例）
    └── e2e/
        └── basic-flow.test.ts      # 端到端集成测试（2 个用例）
```

---

## 3. 技术选型

| 层级 | 技术 | 版本 | 选型理由 |
|------|------|------|----------|
| 运行时 | Bun | 1.x | 内置 SQLite、TypeScript 原生支持、高性能 HTTP/WS 服务器 |
| 包管理 | Bun workspaces | — | 单仓多包管理，与 Bun 运行时统一 |
| 数据库 | SQLite (bun:sqlite) | — | 零依赖、嵌入式、WAL 模式支持并发读 |
| 容器管理 | dockerode | 4.x | Node.js 生态最成熟的 Docker API 客户端 |
| 前端框架 | React | 19 | 最新版本，组件化开发 |
| 构建工具 | Vite | 6 | 快速 HMR、开发代理配置简单 |
| 样式 | Tailwind CSS | 3 | 实用优先 CSS、无需写自定义样式文件 |
| 终端渲染 | xterm.js | 5.5 | ANSI 转义序列原生支持、高性能虚拟终端 |
| 路由 | react-router-dom | 7 | SPA 客户端路由 |
| 测试 | bun:test | — | 零配置、与 Bun 原生集成 |
| 语言 | TypeScript | 5.7 | 全栈类型安全 |

---

## 4. 共享层 (shared)

共享层定义了整个系统的类型契约，被 Server 端所有模块引用。

### 4.1 类型定义 (`shared/types.ts`)

**领域模型**：

```typescript
// 智能体状态机：starting → idle ↔ working → stopped/error
type AgentStatus = "starting" | "idle" | "working" | "error" | "stopped";

// Phase 1 仅支持 Docker 模式
type NodeMode = "docker";

interface Node {
  id: string;          // UUID
  name: string;        // 节点名称（通常为 hostname）
  mode: NodeMode;
  host: string;
  port: number;
  status: "online" | "offline";
  created_at: string;  // ISO 8601
  updated_at: string;
}

interface Agent {
  id: string;          // UUID，创建时生成
  name: string;        // 用户指定的名称
  node_id: string;     // 所属节点 ID（外键）
  status: AgentStatus;
  container_id: string | null;  // Docker 容器 ID
  image: string;       // 使用的 Docker 镜像
  created_at: string;
  updated_at: string;
}

interface Message {
  id: string;
  agent_id: string;              // 关联的智能体
  direction: "inbound" | "outbound";
  content: string;
  msg_type: "user_command" | "agent_output" | "agent_message" | "status_change";
  from_agent_id: string | null;  // 来源智能体（agent_message 时有值）
  to_agent_id: string | null;    // 目标智能体
  created_at: string;
}
```

**API 请求/响应**：

```typescript
interface CreateAgentRequest {
  name: string;              // 必填
  image?: string;            // 可选，默认使用 PaddlePaddle 镜像
  gpu_count?: number;        // 可选，默认 1
  shm_size?: number;         // 可选，默认 128GB
  extra_volumes?: string[];  // 额外挂载卷
  extra_env?: string[];      // 额外环境变量
}

interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
}
```

### 4.2 WebSocket 协议 (`shared/protocol.ts`)

系统中有四种消息流向，每种由判别联合类型定义：

| 流向 | 类型名 | 消息类型 |
|------|--------|----------|
| Agent → Server | `AgentToServer` | `register`, `output`, `route`, `status_change` |
| Server → Agent | `ServerToAgent` | `user_command`, `agent_message` |
| Dashboard → Server | `DashboardToServer` | `subscribe`, `unsubscribe`, `send_command` |
| Server → Dashboard | `ServerToDashboard` | `agent:output`, `agent:status`, `node:status` |

**关键消息详解**：

```typescript
// Agent 注册（容器启动后第一条消息）
{ type: "register", agent_id: string, agent_name: string }

// Agent 终端输出流（原始 ANSI 文本块）
{ type: "output", agent_id: string, chunk: string }

// Agent 间消息路由请求
{ type: "route", agent_id: string, target_agent: string, content: string }

// 用户指令下发
{ type: "user_command", content: string, message_id: string }

// Agent 间消息投递
{ type: "agent_message", from_agent_id: string, from_agent_name: string,
  content: string, message_id: string }
```

提供两个运行时类型守卫函数：`isAgentToServer()` 和 `isDashboardToServer()`，用于 WebSocket 消息分发。

### 4.3 常量 (`shared/constants.ts`)

| 常量 | 值 | 说明 |
|------|----|------|
| `DEFAULT_PORT` | `8080` | HTTP 服务端口 |
| `DB_PATH` | `${DATA_DIR}/agent-swarm.db` | SQLite 数据库路径 |
| `DOCKER_NETWORK` | `"agent-swarm-net"` | Agent 容器桥接网络 |
| `DEFAULT_AGENT_IMAGE` | `ccr-2vdh3abv-pub.cnc.bj.baidubce.com/paddlepaddle/paddle:3.0.0-gpu-cuda12.6-cudnn9.5-trt10.5` | 默认 Agent 镜像 |
| `AGENT_REGISTER_TIMEOUT_MS` | `30000` | Agent 注册超时（30 秒） |
| `IDLE_TIMEOUT_MS` | `2000` | Claude 输出空闲检测（2 秒） |

---

## 5. 数据库层 (db)

**文件**：`packages/server/src/control-plane/db.ts`

使用 Bun 内置的 `bun:sqlite` 驱动，无需额外依赖。

### 5.1 Schema

```sql
-- 启用 WAL 模式和外键
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE nodes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'docker',
  host TEXT NOT NULL DEFAULT '',
  port INTEGER NOT NULL DEFAULT 8080,
  status TEXT NOT NULL DEFAULT 'online',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  node_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'starting',
  container_id TEXT,                    -- Docker 容器完整 ID
  image TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (node_id) REFERENCES nodes(id)
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  direction TEXT NOT NULL,              -- 'inbound' | 'outbound'
  content TEXT NOT NULL,
  msg_type TEXT NOT NULL,
  from_agent_id TEXT,
  to_agent_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (agent_id) REFERENCES agents(id)
);

-- 索引
CREATE INDEX idx_agents_node_id ON agents(node_id);
CREATE INDEX idx_agents_status ON agents(status);
CREATE INDEX idx_messages_agent_id ON messages(agent_id);
```

### 5.2 CRUD 函数

| 函数 | 说明 |
|------|------|
| `initDatabase(dbPath?)` | 初始化数据库，建表建索引 |
| `getDb()` | 获取单例数据库实例 |
| `closeDatabase()` | 关闭连接 |
| `createNode(node)` | 插入节点 |
| `getNode(id)` | 按 ID 查询节点 |
| `listNodes()` | 列出全部节点 |
| `updateNodeStatus(id, status)` | 更新节点状态 |
| `createAgent(agent)` | 插入智能体 |
| `getAgent(id)` | 按 ID 查询智能体 |
| `listAgents(filter?)` | 按状态/节点过滤列表 |
| `updateAgentStatus(id, status)` | 更新智能体状态 |
| `updateAgentContainerId(id, cid)` | 设置容器 ID |
| `createMessage(msg)` | 插入消息 |
| `listMessages(agentId, limit=100)` | 按智能体查询消息 |

---

## 6. 控制平面 (control-plane)

### 6.1 HTTP 服务器 (`http-server.ts`)

使用 `Bun.serve()` 统一处理 HTTP 请求和 WebSocket 连接。

**请求路由逻辑**：

```
客户端请求
  │
  ├─ /ws/agent?agent_id=xxx  → WebSocket upgrade（身份: agent）→ WsHub.handleAgentOpen
  │
  ├─ /ws/dashboard           → WebSocket upgrade（身份: dashboard）→ WsHub.handleDashboardOpen
  │
  ├─ /api/v1/nodes/*         → handleNodesRequest()
  │
  ├─ /api/v1/agents/*        → handleAgentsRequest()
  │
  ├─ OPTIONS (dev mode)      → CORS 预检响应
  │
  └─ 其他路径                 → Dashboard 静态文件
                                ├─ 文件存在 → 返回文件
                                └─ SPA fallback → index.html
```

WebSocket 采用**分路径设计**，Agent 和 Dashboard 使用不同的 upgrade 路径，连接身份在 HTTP upgrade 阶段即确定：
- `/ws/agent?agent_id=xxx`：Agent 容器连接，`agent_id` 通过 query 参数传递
- `/ws/dashboard`：Dashboard 浏览器连接，server 自动分配 dashboard_id

**静态文件查找路径**（优先级从高到低）：
1. `../../../dashboard/dist`（相对于 `control-plane/` 目录）
2. `/usr/local/share/agent-swarm/dashboard`（Docker 生产模式）

**CORS 配置**（开发模式下启用）：
- `Access-Control-Allow-Origin: *`
- `Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS`
- `Access-Control-Allow-Headers: Content-Type, Authorization`

### 6.2 WebSocket Hub (`ws-hub.ts`)

`WsHub` 类是系统的连接中枢，管理所有 WebSocket 连接的生命周期和消息分发。

**核心数据结构**：

```typescript
class WsHub {
  // 双向映射
  connections: Map<WebSocket, { type: "dashboard" | "agent", id: string }>;
  agentSockets: Map<string, WebSocket>;      // agentId → ws
  dashboardSockets: Map<string, WebSocket>;  // dashboardId → ws
  dashboardSubscriptions: Map<string, Set<string>>;  // dashboardId → Set<agentId>
}
```

**连接生命周期**（分路径设计）：

1. **Agent 连接**：`/ws/agent?agent_id=xxx` → `handleAgentOpen(ws)` → 直接注册为 Agent 连接，`agent_id` 在 upgrade 时已确定
2. **Dashboard 连接**：`/ws/dashboard` → `handleDashboardOpen(ws)` → 注册为 Dashboard 连接，分配 UUID，返回 `{ type: "connected", dashboard_id }`
3. **断开连接** (`handleClose`)：清理所有映射和订阅

身份在 HTTP upgrade 阶段即确定（通过 URL 路径），无需 in-band register 消息重分类。

**消息分发方法**：

| 方法 | 说明 |
|------|------|
| `sendToAgent(agentId, msg)` | 精确发送到某个 Agent |
| `broadcastToDashboards(event)` | 广播到所有 Dashboard |
| `broadcastAgentOutput(agentId, chunk)` | 仅推送给订阅了该 Agent 的 Dashboard |
| `subscribeDashboard(dashId, agentId)` | Dashboard 订阅某 Agent 的输出 |
| `unsubscribeDashboard(dashId, agentId)` | 取消订阅 |

### 6.3 消息路由器 (`router.ts`)

`MessageRouter` 负责 Agent 间的消息转发：

```
Agent A 输出 "@agent-b: 请检查测试结果"
  │
  ↓ output-parser 识别为 mention
  │
  ↓ wrapper 发送 route 消息到 server
  │
  ↓ MessageRouter.routeAgentMessage()
  │
  ├─ 1. 按名称或 ID 查找目标 Agent
  ├─ 2. 持久化消息到 messages 表
  ├─ 3. 通过 WsHub 转发 agent_message 给 Agent B
  └─ 4. 广播到 Dashboard（附中文标签 "[来自 X 的消息]"）
```

---

## 7. REST API 设计

所有 API 使用统一前缀 `/api/v1`，返回 `ApiResponse<T>` 格式。

### 7.1 节点端点 (`api/nodes.ts`)

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v1/nodes` | 列出所有节点 |
| GET | `/api/v1/nodes/:id` | 获取单个节点 |

### 7.2 智能体端点 (`api/agents.ts`)

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/v1/agents` | 创建智能体（异步返回） |
| GET | `/api/v1/agents` | 列出所有智能体 |
| GET | `/api/v1/agents/:id` | 获取单个智能体 |
| DELETE | `/api/v1/agents/:id` | 销毁智能体 |
| POST | `/api/v1/agents/:id/message` | 向智能体发送指令 |
| GET | `/api/v1/agents/:id/messages` | 查询智能体消息历史 |

#### 创建智能体流程（异步）

```
POST /api/v1/agents { name: "my-agent" }
  │
  ├─ 1. 生成 UUID
  ├─ 2. 入库 status="starting"
  ├─ 3. 广播 agent:status(starting) 到 Dashboard
  ├─ 4. 立即返回 { id, status: "starting" } (HTTP 201)
  │
  └─ 异步 (fire-and-forget)：
      ├─ 5. nodeRuntime.createAgent() → 创建 Docker 容器
      ├─ 6. 更新 container_id 到数据库
      └─ 7. 设置 30s 超时定时器
            ├─ 超时未注册 → status="error"，通知 Dashboard
            └─ 正常注册 → (由 WS register 处理) status="idle"
```

#### 销毁智能体流程

```
DELETE /api/v1/agents/:id
  │
  ├─ 1. nodeRuntime.destroyAgent() → stop + remove 容器
  ├─ 2. 更新 DB status="stopped"
  ├─ 3. 广播 agent:status(stopped)
  └─ 4. 返回 { id, status: "stopped" }
```

---

## 8. WebSocket 协议

### 8.1 智能体注册握手

```
┌──────────┐     HTTP 201 (status:starting)     ┌───────────┐
│ Dashboard │ ◄──────────────────────────────── │   Server   │
└──────────┘                                     └─────┬─────┘
                                                       │
                                   createContainer()   │
                                                       ↓
                                                 ┌───────────┐
                                                 │ Agent 容器  │
                                                 │  启动中...   │
                                                 └─────┬─────┘
                                                       │
                       WS connect /ws/agent?agent_id=xxx
                       + register 消息                   │
┌──────────┐     agent:status(idle)              ┌─────┴─────┐
│ Dashboard │ ◄────────────────────────────────  │   Server   │
└──────────┘                                     └───────────┘
```

### 8.2 指令下发与输出流

```
Dashboard                     Server                      Agent
   │                            │                            │
   │  send_command(agentId,     │                            │
   │  "修复这个bug")             │                            │
   │ ─────────────────────────► │                            │
   │                            │  user_command(content)     │
   │                            │ ──────────────────────────►│
   │                            │                            │
   │                            │  output(chunk)             │
   │  agent:output(chunk)       │ ◄──────────────────────── │
   │ ◄──────────────────────── │                            │
   │  agent:output(chunk)       │  output(chunk)             │
   │ ◄──────────────────────── │ ◄──────────────────────── │
   │                            │                            │
   │                            │  status_change(idle)       │
   │  agent:status(idle)        │ ◄──────────────────────── │
   │ ◄──────────────────────── │                            │
```

### 8.3 Agent 间消息路由

```
Agent A                        Server                      Agent B
   │                            │                            │
   │  route(target:"agent-b",  │                            │
   │  content:"请检查结果")      │                            │
   │ ──────────────────────────►│                            │
   │                            │  存入 messages 表           │
   │                            │                            │
   │                            │  agent_message(from:"A",   │
   │                            │  content:"请检查结果")       │
   │                            │ ──────────────────────────►│
   │                            │                            │
   │                            │  广播 agent:output 到       │
Dashboard ◄──────────────────── │  Dashboard                 │
"[来自 agent-a 的消息]: ..."     │                            │
```

---

## 9. 节点运行时 (node-runtime)

### 9.1 NodeRuntime (`runtime.ts`)

高层编排类，桥接控制平面与 Docker 管理器。

**核心职责**：
- 初始化 Docker 连接和宿主机 IP 检测
- 管理 `agentId → containerId` 内存映射
- 组装容器创建配置（合并默认值 + 用户参数 + 环境变量）
- 提供 `destroyAllAgents()` 进行全量清理（包含孤儿容器）

**容器环境变量注入**：

| 变量 | 来源 | 说明 |
|------|------|------|
| `SERVER_URL` | 自动计算 | `ws://{hostIP}:{port}/ws/agent` |
| `AGENT_ID` | 创建时生成 | UUID |
| `AGENT_NAME` | 用户指定 | 智能体名称 |
| `ANTHROPIC_API_KEY` | Server 环境变量 | Claude API 密钥 |

### 9.2 DockerManager (`docker-manager.ts`)

底层 Docker API 操作封装，使用 `dockerode` 库。

**容器创建配置**：

```typescript
{
  Image: config.image || DEFAULT_AGENT_IMAGE,
  Cmd: ["bun", "run", "/opt/agent-swarm/src/main.ts", "--agent-only"],
  Env: [SERVER_URL, AGENT_ID, AGENT_NAME, ANTHROPIC_API_KEY, ...extras],
  Labels: {
    "agent-swarm": "true",
    "agent-swarm.agent-id": agentId,
    "agent-swarm.agent-name": agentName,
  },
  HostConfig: {
    NetworkMode: networkMode,          // bridge 或 host（见下方回退策略）
    ShmSize: 128GB,                    // 可配置
    Runtime: "nvidia",                 // GPU 透传
    DeviceRequests: [{
      Count: 1,                        // 可配置
      Capabilities: [["gpu"]],
    }],
  },
}
```

**网络回退策略**：

DockerManager 在初始化时尝试创建 `agent-swarm-net` 桥接网络。如果创建失败（例如 IP 地址池耗尽），自动回退到 host 网络模式：

```typescript
class DockerManager {
  private networkAvailable = false;

  async init(): Promise<void> {
    await this.docker.ping();
    this.networkAvailable = await this.ensureNetwork();
    // ensureNetwork 返回 false 表示创建失败，不抛异常
  }

  async create(config): Promise<string> {
    const networkMode = this.networkAvailable ? DOCKER_NETWORK : "host";
    // ...
  }
}
```

- 桥接网络可用时：`NetworkMode: "agent-swarm-net"`
- 桥接网络不可用时：`NetworkMode: "host"`（Agent 直接使用宿主机网络）

**宿主机 IP 检测**（多策略，按优先级）：

1. `HOST_IP` 环境变量
2. `hostname -I` 命令
3. `ip route show default` 获取默认网关
4. Docker bridge 网络的 Gateway
5. 兜底值 `172.17.0.1`

**可配置参数**（通过环境变量）：

| 环境变量 | 默认值 | 说明 |
|----------|--------|------|
| `AGENT_IMAGE` | PaddlePaddle GPU 镜像 | 容器镜像 |
| `AGENT_GPU_COUNT` | `1` | 每个 Agent 分配的 GPU 数 |
| `AGENT_SHM_SIZE` | `128g` | 共享内存大小 |
| `AGENT_EXTRA_VOLUMES` | — | 额外挂载卷（逗号分隔） |
| `AGENT_EXTRA_ENV` | — | 额外环境变量（逗号分隔） |

---

## 10. 智能体包装器 (agent-wrapper)

每个 Agent 容器内运行的核心组件，负责桥接 Claude Code CLI 与 Server。

### 10.1 输出解析器 (`output-parser.ts`)

纯函数 `parseLine()`，将 Claude 的每行输出解析为四种类型：

```typescript
interface ParsedLine {
  type: "mention" | "broadcast" | "task_done" | "output";
  target?: string;    // mention 时有值
  content: string;
  raw: string;
}
```

**匹配规则**（按优先级）：

| 模式 | 正则 | 类型 | 示例 |
|------|------|------|------|
| 广播 | `/^@all:\s*(.+)$/` | `broadcast` | `@all: 任务完成` |
| 任务完成 | `/^@server:\s*task_done\b(.*)$/` | `task_done` | `@server: task_done 已修复` |
| 点名 | `/^@(\w[\w-]*):\s*(.+)$/` | `mention` | `@agent-2: 请检查` |
| 普通输出 | 其他 | `output` | `正在编译...` |

### 10.2 CLAUDE.md 生成器 (`claude-md.ts`)

在 Agent 容器启动时，将以下信息写入 `/workspace/CLAUDE.md`：

- **智能体身份**：名称和 ID
- **通信协议**：`@mention` 语法说明
- **接收消息格式**：`[来自 agent_name 的消息]: ...`
- **工作指引**：完成任务、通信协作、在 /workspace 工作
- **已知队友**（可选）：其他 Agent 的名称和描述

### 10.3 Claude 进程管理 (`claude-process.ts`)

`ClaudeProcess` 类管理一个常驻的 Claude Code CLI 子进程。

**关键设计**：

```
┌─────────────────────────────────────────┐
│            ClaudeProcess                 │
│                                          │
│  ┌──────────┐     stdin      ┌────────┐ │
│  │ Command  │ ──────────────►│ claude │ │
│  │ Queue    │                │ CLI    │ │
│  └──────────┘                │        │ │
│                   stdout     │        │ │
│  ┌──────────┐ ◄──────────── │        │ │
│  │ Stream   │                └────────┘ │
│  │ Reader   │                           │
│  └────┬─────┘                           │
│       │                                  │
│  ┌────┴─────┐  ┌─────────────┐          │
│  │ raw text │  │ parseLine() │          │
│  │ → onOutput │ │ → @mention  │          │
│  └──────────┘  │   routing   │          │
│                └─────────────┘          │
│                                          │
│  ┌───────────────────────┐              │
│  │ Idle Timer (2s)       │              │
│  │ 无输出 → status=idle   │              │
│  │        → 处理队列      │              │
│  └───────────────────────┘              │
└─────────────────────────────────────────┘
```

**状态机**：

```
idle ──(收到指令)──► working ──(2s无输出)──► idle
  ↑                    │                      │
  └────(队列非空)───────┘                      │
                                              │
  (新指令到达时)                                │
  idle → 直接写入 stdin                        │
  working → 入队等待                            │
```

**关键特性**：

- **交互式进程**：不使用 `--print` 或 `--output-format stream-json`，保留完整对话上下文
- **原始输出透传**：stdout/stderr 的原始 ANSI 文本直接推送到 Dashboard xterm.js
- **空闲检测**：2 秒无输出 → 认为回复完成，切换到 idle 状态
- **命令队列**：working 状态下新指令自动排队，idle 后依次发送
- **自动重启**：进程意外退出时，最多重启 3 次（1 秒间隔）
- **Mock 模式**：`MOCK_CLAUDE=true` 时启动 mock 脚本代替真实 Claude
- **ANSI 清理**：解析 @mention 前先剥离 ANSI 转义序列，避免正则匹配失败

### 10.4 包装器入口 (`wrapper.ts`)

`startAgentWrapper()` 是 `--agent-only` 模式的主函数，编排整个 Agent 生命周期：

```
1. 读取环境变量 (AGENT_ID, SERVER_URL, AGENT_NAME)
         │
2. writeClaudeMd() → /workspace/CLAUDE.md
         │
3. WebSocket 连接 Server `/ws/agent?agent_id=xxx`（指数退避重连，最多 10 次）
         │
4. 发送 register 消息（身份已通过 URL 参数传递，register 为确认握手）
         │
5. 创建 ClaudeProcess，绑定回调：
    ├─ onOutput  → WS 转发 output 消息
    ├─ onStatus  → WS 转发 status_change 消息
    ├─ onRoute   → WS 转发 route 消息
    └─ onTaskDone → 日志记录
         │
6. 启动 Claude 进程
         │
7. 进入事件循环：
    ├─ 收到 user_command → 写入 Claude stdin
    └─ 收到 agent_message → 格式化为 "[来自 X 的消息]: ..." → 写入 stdin
```

---

## 11. 入口文件与启动流程

**文件**：`packages/server/src/main.ts`

### 11.1 CLI 参数

| 参数 | 说明 |
|------|------|
| `--server` | 启动控制平面 Server |
| `--agent-only` | 启动 Agent 包装器（容器内） |
| `--join` | 加入集群（Phase 2，打印提示后退出） |
| `--port PORT` | 指定端口（默认 8080） |

### 11.2 Server 启动序列

```
1. initDatabase()          — 初始化 SQLite
2. new WsHub()             — 创建 WS 连接管理器
3. new MessageRouter(hub)  — 创建消息路由器
4. new NodeRuntime(port)   — 创建节点运行时
5. nodeRuntime.init()      — 连接 Docker daemon，检测宿主机 IP
6. createNode()            — 自注册为节点
7. initAgentsApi()         — 初始化 API 处理器引用
8. wsHub.set*Handler()     — 绑定 WS 消息处理回调
9. createHttpServer()      — 启动 Bun HTTP/WS 服务
10. 注册 SIGTERM/SIGINT    — 优雅关闭处理
```

### 11.3 优雅关闭

收到 `SIGTERM` 或 `SIGINT` 信号时：

1. 停止 HTTP 服务器（拒绝新连接）
2. 查询所有活跃 Agent（idle + working + starting）
3. 并行销毁所有 Agent 容器
4. 清理孤儿容器（按 `agent-swarm=true` 标签筛选）
5. 关闭 SQLite 数据库
6. `process.exit(0)`

---

## 12. Dashboard 前端

### 12.1 技术栈

- **React 19** + **react-router-dom 7**：组件化 SPA
- **Vite 6**：开发服务器 + 构建工具
- **Tailwind CSS 3**：实用优先样式
- **xterm.js 5.5**：终端渲染
- **@xterm/addon-fit**：终端自适应大小

### 12.2 页面结构

```
App.tsx (BrowserRouter)
  └─ Layout.tsx (固定 header + 主内容区)
      ├─ / → FleetOverview.tsx (舰队总览)
      └─ /agents/:id → AgentDetail.tsx (智能体详情)
```

### 12.3 FleetOverview 页面

**功能**：
- 显示所有节点（NodeCard 网格）
- 显示所有智能体（AgentCard 网格，响应式 1/2/3 列）
- "创建智能体"表单（输入名称 → `POST /api/v1/agents`）
- "销毁"按钮（确认弹窗 → `DELETE /api/v1/agents/:id`）
- 实时更新：通过 WS 监听 `agent:status` 和 `node:status` 事件

**状态指示**：

| 状态 | 颜色 | 动画 |
|------|------|------|
| starting | 黄色 | — |
| idle | 绿色 | — |
| working | 蓝色 | pulse 呼吸 |
| error | 红色 | — |
| stopped | 灰色 | — |

### 12.4 AgentDetail 页面

**布局**：3:1 分栏（终端 + 侧边栏）

- **左侧**：
  - `Terminal` 组件：xterm.js 渲染 Agent 实时输出
  - `CommandInput` 组件：文本框 + 发送按钮
- **右侧**（侧边栏）：
  - 状态（颜色编码）
  - Agent ID
  - Container ID（截断显示）
  - 所属节点
  - 创建时间

### 12.5 核心 Hooks

#### `useWebSocket()`

```typescript
function useWebSocket(): {
  status: "connecting" | "connected" | "disconnected";
  send: (data: object) => void;
  subscribe: (listener: (event: ServerEvent) => void) => () => void;
}
```

- 自动连接 `ws(s)://{host}/ws/dashboard`
- 指数退避重连（最大 30 秒）
- 发布-订阅模式：多个组件可独立订阅事件
- 使用 ref 避免不必要的重渲染

#### `useAgentOutput(agentId, subscribe, send)`

```typescript
function useAgentOutput(agentId, subscribe, send): {
  chunks: string[];      // 累积的输出块
  agentStatus: string;   // 实时状态
  clearOutput: () => void;
}
```

- 发送 `subscribe` 消息订阅特定 Agent
- 累积 `agent:output` 事件的 chunk
- 跟踪 `agent:status` 事件
- 清理时发送 `unsubscribe`

### 12.6 Terminal 组件

```typescript
function Terminal({ chunks }: { chunks: string[] })
```

- 使用 `@xterm/xterm` + `@xterm/addon-fit`
- 配置：JetBrains Mono 字体、暗色主题 (#0a0a0a)、10000 行回滚缓冲
- 增量写入：通过 `writtenRef` 跟踪已写入的 chunk 数，仅追加新内容
- `ResizeObserver` 监听容器大小变化，自动重新 fit
- `disableStdin: true`：终端仅用于输出展示
- `convertEol: true`：自动转换换行符

### 12.7 开发代理

`vite.config.ts` 配置代理规则，使前端开发服务器（:5173）请求转发到后端（:8080）：

| 路径 | 目标 |
|------|------|
| `/api/v1/*` | `http://localhost:8080`（REST API） |
| `/ws/` | `ws://localhost:8080`（WebSocket，匹配 `/ws/agent` 和 `/ws/dashboard`） |

---

## 13. 容器化部署

### 13.1 Dockerfile 多阶段构建

```
┌─────────────────────────────────────────┐
│ Stage 1: dashboard-builder (node:20)     │
│  npm install + vite build → dist/        │
├─────────────────────────────────────────┤
│ Stage 2: server-builder (oven/bun:1)     │
│  bun install --production                │
├─────────────────────────────────────────┤
│ Stage 3: runtime (ubuntu:22.04)          │
│  + Node.js 20 (for Claude Code)          │
│  + Bun (for server runtime)              │
│  + @anthropic-ai/claude-code             │
│  + server code → /opt/agent-swarm/       │
│  + dashboard → /usr/local/share/...      │
│                                           │
│  ENTRYPOINT: bun run main.ts             │
│  CMD: ["--server"]                        │
│  (Agent 容器使用 ["--agent-only"])         │
└─────────────────────────────────────────┘
```

**同一镜像双用途**：
- `--server` 模式：运行控制平面
- `--agent-only` 模式：运行智能体包装器

### 13.2 docker-compose.yml

```yaml
server:
  network_mode: host           # 使用宿主机网络
  volumes:
    - /var/run/docker.sock:/var/run/docker.sock  # Docker-in-Docker
    - agent-swarm-data:/data   # 数据持久化
  environment:
    - ANTHROPIC_API_KEY        # Claude API 密钥
    - AGENT_IMAGE              # Agent 镜像（可覆盖）
    - AGENT_GPU_COUNT          # GPU 数（可覆盖）
    - AGENT_SHM_SIZE           # SHM 大小（可覆盖）
```

### 13.3 网络拓扑

```
┌──────────────────────────────────────┐
│            Host Network               │
│                                       │
│  Server 容器 (--net=host)             │
│  监听 0.0.0.0:8080                    │
│  WS: /ws/agent?agent_id=xxx          │
│  WS: /ws/dashboard                   │
│                                       │
│  ┌── agent-swarm-net (bridge) ──┐    │
│  │   (如果可用；否则回退 host 网络)  │    │
│  │                               │    │
│  │  Agent-A ──┐                  │    │
│  │  Agent-B ──┼─ 通过宿主机 IP   │    │
│  │  Agent-C ──┘  连接 Server    │    │
│  │                               │    │
│  └───────────────────────────────┘    │
└──────────────────────────────────────┘
```

Agent 容器通过自动检测的宿主机 IP 连接到 Server（而非 Docker DNS），因为 Server 使用 host 网络模式。

**网络回退**：如果 Docker 桥接网络 `agent-swarm-net` 创建失败（例如 IP 地址池耗尽），Agent 容器自动回退为 host 网络模式（`--net=host`），仍然可以正常连接 Server。

---

## 14. 测试体系

### 14.1 单元测试

共 18 个测试用例，使用 `bun:test` 运行。

#### output-parser 测试（9 个）

| 用例 | 验证内容 |
|------|----------|
| @mention 解析 | `@agent-1: hello` → type=mention, target=agent-1 |
| @all 广播解析 | `@all: status` → type=broadcast |
| task_done 解析 | `@server: task_done summary` → type=task_done |
| task_done 无摘要 | `@server: task_done` → content="" |
| 普通输出 | 非协议文本 → type=output |
| 原始行保留 | raw 字段保持原文 |
| 空行处理 | "" → type=output |
| 空白行处理 | "   " → type=output |
| 特殊字符 Agent 名 | `@my_agent-2: msg` → 正确解析 |

#### claude-md 测试（3 个）

| 用例 | 验证内容 |
|------|----------|
| 基本生成 | 包含 Agent 名称、ID、协议文档 |
| 含队友 | 包含队友列表和描述 |
| 无队友 | 不含"Known Teammates"段落 |

#### db 测试（6 个）

| 用例 | 验证内容 |
|------|----------|
| Node 创建+查询 | 插入后按 ID 取回 |
| Node 列表 | 多条记录正确返回 |
| Agent 创建+查询 | 含外键关系正确插入 |
| Agent 状态更新 | updateAgentStatus 生效 |
| Agent 过滤列表 | 按 status 筛选正确 |
| Message 创建+列表 | 消息关联 Agent 正确 |

### 14.2 端到端测试

**前置条件**：需要运行中的 Server（可配合 `MOCK_CLAUDE=true`）

| 用例 | 超时 | 验证内容 |
|------|------|----------|
| 服务器健康检查 | 默认 | `GET /api/v1/nodes` 返回非空数组 |
| 完整生命周期 | 30s | 创建 Agent → 等待注册 → 发送消息 → 查询消息 → 销毁 Agent → 验证 stopped |

### 14.3 运行命令

```bash
# 单元测试
cd PaddleAgentSwarm && bun test ./test/output-parser.test.ts ./test/claude-md.test.ts ./test/db.test.ts

# E2E 测试（需先启动 Server）
MOCK_CLAUDE=true bun test ./test/e2e/
```

---

## 15. 关键设计决策

| # | 决策 | 选择 | 理由 |
|---|------|------|------|
| 1 | Claude Code 交互模式 | 交互式 stdin 管道，进程常驻 | 保留对话上下文；不用 `--print` / `stream-json` |
| 2 | 输出格式 | 原始终端输出透传到 xterm.js | 避免解析 Claude Code 内部格式，xterm.js 天然支持 ANSI |
| 3 | 空闲检测 | stdout 静默超时（2s） | 简单可靠；可扩展为 prompt 字符检测 |
| 4 | Server 网络模式 | `--net=host` | 已有开发环境约束；可直接访问 docker.sock 和 GPU |
| 5 | Agent→Server 连接 | Agent 用宿主机 IP 连接 | Server 在 host 网络，Agent 在 bridge 网络，不能用 Docker DNS |
| 6 | GPU 透传 | nvidia runtime + DeviceRequests | 开发环境有 nvidia-docker，Agent 需要 GPU 能力 |
| 7 | 容器镜像 | 默认 PaddlePaddle GPU 镜像，可配置 | 先复用现有镜像，后续可定制轻量镜像 |
| 8 | 创建 API 模式 | 异步返回 + WS 注册回调 + 30s 超时 | 避免 HTTP 长等待；Dashboard 通过 WS 感知状态变化 |
| 9 | 数据库 | SQLite (bun:sqlite) + WAL | 零依赖，嵌入式，Bun 原生支持，Phase 1 足够 |
| 10 | Agent 间通信 | 文本 @mention 协议（在 stdout 中） | 无需特殊工具；Claude 自然输出，wrapper 拦截路由 |
| 11 | Phase 1 范围 | 仅 Docker 模式，无认证/团队/任务 | 严格限定范围，减少开发面 |
| 12 | 前端样式 | Tailwind CSS v3（非 v4） | v4 的 oxide 原生二进制在某些环境不兼容 |
| 13 | WebSocket 路径 | 分路径设计：`/ws/agent?agent_id=xxx` + `/ws/dashboard` | 身份在 HTTP upgrade 阶段确定，无需 in-band register 重分类，更清晰安全 |
| 14 | Agent 网络回退 | 桥接网络优先，失败时回退 host 网络 | IP 池耗尽时仍可正常创建 Agent 容器 |

---

## 16. 验证方案

### 16.1 开发模式验证

```bash
# 先构建 Dashboard 静态文件
cd PaddleAgentSwarm/packages/dashboard && bun run build

# 启动 Server（会自动服务 Dashboard 静态文件）
cd PaddleAgentSwarm
bun packages/server/src/main.ts --server
```

1. 浏览器打开 `http://<宿主机IP>:8080`
2. 看到舰队总览，Server 节点卡片在线（绿色指示灯）
3. 点"+ Create Agent"，输入名称，点"Create"
4. 看到智能体卡片状态：starting（黄色）→ idle（绿色）
5. 点"Open"进入智能体详情，xterm.js 终端就绪
6. 输入 prompt 发送，看到 Claude Code 输出在终端流式显示
7. 返回总览，点"Destroy"，状态变为 stopped（灰色）
8. `Ctrl+C` 停止 Server → 验证所有 Agent 容器被自动清理

### 16.2 Docker 部署验证

```bash
docker compose up -d
# 浏览器打开 http://<宿主机IP>:8080
# 重复上述验证流程
```

### 16.3 自动化测试验证

```bash
# 单元测试（18 个用例，应全部通过）
bun test ./test/output-parser.test.ts ./test/claude-md.test.ts ./test/db.test.ts

# E2E 测试（需要运行中的 Server）
MOCK_CLAUDE=true bun test ./test/e2e/
```
