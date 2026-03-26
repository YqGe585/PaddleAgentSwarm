# agent-swarm — 技术设计文档

> 版本：0.1.0 草案
> 最后更新：2026-03-24

---

## 1. 背景与动机

### 1.1 当前的问题

以 Claude Code 为代表的 AI 编程智能体（coding agent）已经证明了自身可以自主完成大量编程任务——实现功能、编写测试、修复 bug、审查代码。然而，当前的使用模式本质上是**单会话、单机器**的：一个开发者在一台机器的一个终端里运行一个 Claude Code 实例。

当任务规模扩大时，这会产生几个瓶颈：

- **并行度上限**：单个 Claude Code 会话一次只能处理一个任务。要同时处理多个任务，开发者必须手动打开多个终端、管理多个会话，并在大脑中跟踪每个会话的进度。
- **资源浪费**：一台强力的 GPU 服务器或云 VPS 在开发者使用笔记本工作时处于闲置状态。目前没有简单的方法把编程任务分派到远程机器上。
- **缺乏协作**：当多个 Claude Code 实例同时运行时，它们之间无法通信。如果 Agent A 完成了数据库 schema，Agent B 需要基于它构建 API，就必须由人手动传递信息。
- **没有统一视图**：智能体散落在不同机器和终端中，没有一个统一的地方来查看所有智能体的状态、待处理任务和整体进度。

### 1.2 愿景

`agent-swarm` 是一个编排框架，让单个开发者（或小团队）可以在多台机器上部署、管理和协调一支 AI 编程智能体队伍——全部通过一个 Web 控制面板操作。

核心体验：

1. 在一台机器上运行一条命令，它成为 **server** —— 承载 Web 控制面板和控制平面。
2. 在其他机器上运行同一条命令（换一个参数），它们作为工作节点 **加入** 集群。
3. 在控制面板上创建 **智能体**（每个都是一个独立的 Docker 容器，运行 Claude Code），将它们组织成具有明确角色分工的 **团队**，然后分派 **任务**。
4. 智能体自主工作、实时互相通信，并将所有输出流式传回控制面板。
5. 你可以随时介入——向任意智能体发送消息、重新分配任务、扩缩容。

### 1.3 设计原则

- **一个镜像，所有角色。** 单个 Docker 镜像包含一切：控制平面、节点运行时、智能体包装器和控制面板。启动参数决定它扮演哪个角色。
- **一切容器化。** 裸机上除了 Docker 本身，不运行任何东西。server、client、智能体全部是容器。
- **零外部依赖。** 不需要外部数据库、消息队列或云服务。SQLite 做存储，WebSocket 做通信，Docker socket 做容器管理。
- **即时通信。** 所有连接都是持久化 WebSocket。智能体间消息在毫秒级送达。
- **优雅的异构兼容。** 有 Docker socket 权限的节点可以创建多个智能体。没有权限的节点在内部运行单个智能体。两者在同一个集群中共存。

---

## 2. 架构概览

### 2.1 系统拓扑

```
┌─────────────────────────────────────────────────────────────┐
│                     开发者的浏览器                            │
│                    （Dashboard — React SPA）                  │
└──────────────────────────┬──────────────────────────────────┘
                           │ WebSocket
┌──────────────────────────▼──────────────────────────────────┐
│                机器 A（Server 节点）                           │
│  ┌────────────────────────────────────────────────────────┐ │
│  │  容器: agent-swarm --server                            │ │
│  │  ┌──────────────────┐  ┌────────────────────────────┐  │ │
│  │  │  控制平面         │  │     节点运行时              │  │ │
│  │  │  - API + WS      │  │  - 访问 docker.sock        │  │ │
│  │  │  - 消息路由       │  │  - 创建智能体容器           │  │ │
│  │  │  - 调度器         │  │  - 监控资源                │  │ │
│  │  │  - SQLite 数据库  │  │                            │  │ │
│  │  │  - Dashboard     │  │                            │  │ │
│  │  └──────────────────┘  └────────────────────────────┘  │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                              │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐                  │
│  │ 智能体 1  │  │ 智能体 2  │  │ 智能体 3  │  (...)          │
│  │ Claude   │  │ Claude   │  │ Claude   │                  │
│  │ Code     │  │ Code     │  │ Code     │                  │
│  └─────┬────┘  └─────┬────┘  └─────┬────┘                  │
│        └───── Docker 网络 (agent-swarm-net) ────────────────│
└─────────────────────────────────────────────────────────────┘
          ▲ WebSocket                    ▲ WebSocket
┌─────────┴──────────────┐    ┌─────────┴──────────────┐
│  机器 B（Client）       │    │  机器 C（Client）       │
│  agent-swarm --join    │    │  agent-swarm --join    │
│  + docker.sock         │    │  （无 docker.sock）      │
│  ┌───────┐ ┌───────┐  │    │  ┌───────────────────┐ │
│  │智能体4│ │智能体5│  │    │  │ 内部智能体         │ │
│  └───────┘ └───────┘  │    │  │ （进程模式）        │ │
└────────────────────────┘    └───────────────────────┘
```

### 2.2 单镜像内的角色划分

`agent-swarm` Docker 镜像包含所有角色的全部代码。入口参数决定启动时激活哪些模块：

| 启动参数 | 角色 | 激活的模块 | 是否需要 docker.sock |
|---------|------|-----------|---------------------|
| `--server` | Server | 控制平面 + 节点运行时 | 推荐挂载 |
| `--join <ip>` | Client | 仅节点运行时 | 可选 |
| `--agent-only` | Agent | 仅智能体包装器 | 不需要 |

`--agent-only` 角色不会由用户直接调用。它是 server 或 client 通过 Docker API 创建新智能体容器时在内部使用的。

### 2.3 能力自动检测

节点运行时在启动时探测自身环境，并向控制平面上报能力：

```
检查 docker.sock 是否存在？
  ├── 是 → can_spawn_agents: true
  │        探测宿主机资源（CPU、内存、通过 nvidia-smi 检测 GPU）
  │        根据可用资源估算 max_agents
  │        以"docker"模式注册
  │
  └── 否 → can_spawn_agents: false
           max_agents: 1
           以"process"模式注册
           按需启动内部智能体进程
```

server 不需要关心节点是什么模式。它只需要请求节点"启动一个智能体"，节点要么创建兄弟容器（docker 模式），要么生成子进程（process 模式）。

---

## 3. 组件详细设计

### 3.1 控制平面（Control Plane）

控制平面仅在 server 模式下运行。它是整个集群的核心。

#### 3.1.1 职责

- **API 服务器**：提供 Dashboard 静态文件服务，并暴露 REST 端点用于节点、智能体、团队和任务的增删改查。
- **WebSocket 中心**：维护与所有节点、所有直连智能体容器以及所有 Dashboard 浏览器会话的持久 WebSocket 连接。实时广播事件。
- **消息路由器**：路由智能体间消息。当 Agent A 发消息给 Agent B 时，路由器查找到达 Agent B 的 WebSocket 连接并立即转发。
- **调度器**：当请求创建新智能体时，选择最佳节点（资源最充足、满足 GPU 等约束），并下发创建指令。
- **数据库**：将所有状态持久化到内嵌的 SQLite 数据库（单文件，零配置）。

#### 3.1.2 API 设计

**REST 端点**（统一前缀 `/api/v1`）：

```
节点
  GET    /nodes                    列出所有已注册节点
  GET    /nodes/:id                获取节点详情 + 资源使用情况
  DELETE /nodes/:id                注销节点

智能体
  POST   /agents                   创建智能体（指定节点或自动调度）
  GET    /agents                   列出所有智能体（可按节点、团队、状态过滤）
  GET    /agents/:id               获取智能体详情
  DELETE /agents/:id               销毁智能体（停止容器/进程）
  POST   /agents/:id/message       向智能体发送消息或指令

团队
  POST   /teams                    创建团队（含成员和拓扑）
  GET    /teams                    列出所有团队
  GET    /teams/:id                获取团队详情
  PUT    /teams/:id                更新团队（增减成员、修改拓扑）
  DELETE /teams/:id                解散团队
  POST   /teams/:id/broadcast      向所有团队成员广播消息

任务
  POST   /tasks                    创建并分配任务
  GET    /tasks                    列出任务（可按团队、智能体、状态过滤）
  GET    /tasks/:id                获取任务详情
  PUT    /tasks/:id                更新任务状态

认证
  POST   /auth/tokens              生成节点注册令牌
  GET    /auth/tokens              列出活跃令牌
  DELETE /auth/tokens/:id          吊销令牌
```

**WebSocket 事件**（双向通信，端点 `/ws`）：

```
客户端 → 服务端：
  subscribe         { agent_ids: string[] }        订阅智能体输出流
  send_command       { agent_id, prompt }           向智能体发送用户指令
  send_message       { from_agent_id, to, content } 路由智能体间消息

服务端 → 客户端：
  agent:output       { agent_id, chunk, ts }        智能体实时 stdout/stderr
  agent:status       { agent_id, status, ts }       智能体状态变更
  agent:chat         { from, to, content, ts }      智能体间消息（供 Dashboard 展示）
  node:status        { node_id, status, resources }  节点状态/心跳
  task:update        { task_id, status, ts }         任务状态变更
  error              { code, message }               错误通知
```

#### 3.1.3 调度器逻辑

```
function selectNode(request):
  candidates = allNodes.filter(status == "online")

  if request.target_node_id:
    return candidates.find(id == request.target_node_id)

  # 优先选择 docker 模式节点（可以创建容器）
  dockerNodes = candidates
    .filter(can_spawn_agents == true)
    .filter(current_agents < max_agents)
    .sort(by available_memory descending)

  if dockerNodes.length > 0:
    if request.requires_gpu:
      gpuNodes = dockerNodes.filter(has_gpu)
      return gpuNodes[0] or throw "没有可用的 GPU 节点"
    return dockerNodes[0]

  # 回退：没有智能体的 process 模式节点
  processNodes = candidates
    .filter(can_spawn_agents == false)
    .filter(current_agents == 0)

  if processNodes.length > 0:
    return processNodes[0]

  throw "没有可用节点。请启动更多 worker。"
```

### 3.2 节点运行时（Node Runtime）

节点运行时在 server 和 client 两种模式下都会运行。它负责管理本机上的智能体生命周期。

#### 3.2.1 职责

- 向控制平面注册（server 模式下连接自身）
- 定时发送心跳，附带资源快照
- 创建和销毁智能体（通过 Docker API 或进程生成）
- 在智能体与控制平面之间转发 I/O
- 监控智能体健康状态（可配置崩溃后自动重启）

#### 3.2.2 Docker 模式——智能体创建

当节点拥有 docker.sock 访问权限时，创建智能体意味着在宿主机上创建一个兄弟容器：

```typescript
async createAgent(config: AgentConfig): Promise<string> {
  // 确保共享网络存在
  await this.ensureNetwork("agent-swarm-net");

  const container = await this.docker.createContainer({
    Image: config.image || "ghcr.io/you/agent-swarm:latest",
    Cmd: ["--agent-only"],
    Env: [
      `SERVER_URL=ws://swarm-server:8080`,  // Docker DNS 解析
      `AGENT_ID=${config.agentId}`,
      `AGENT_NAME=${config.name}`,
      `ANTHROPIC_API_KEY=${config.apiKey}`,
      `TEAM_ID=${config.teamId || ""}`,
      `ROLE=${config.role || "worker"}`,
    ],
    HostConfig: {
      NetworkMode: "agent-swarm-net",
      Memory: config.memoryLimitBytes || 4 * 1024 ** 3,   // 默认 4GB
      NanoCpus: config.cpuLimit || 2 * 1e9,                // 默认 2 核
      // GPU 透传（如果请求且可用）
      ...(config.gpu ? { DeviceRequests: [{
        Count: 1,
        Capabilities: [["gpu"]],
      }] } : {}),
    },
    // 挂载工作区卷（如果指定）
    ...(config.workspaceVolume ? {
      HostConfig: {
        ...hostConfig,
        Binds: [`${config.workspaceVolume}:/workspace`],
      },
    } : {}),
  });

  await container.start();
  return container.id;
}
```

创建的容器运行 `--agent-only` 模式，通过 Docker 网络直接连接 server。节点运行时不需要为 docker 模式的智能体代理 I/O。

#### 3.2.3 进程模式——智能体创建

当 docker.sock 不可用时，节点将 Claude Code 作为子进程生成：

```typescript
async createAgent(config: AgentConfig): Promise<void> {
  if (this.agentProcess) throw new Error("进程模式仅支持 1 个智能体");

  this.agentProcess = spawn("claude", [
    "--print",
    "--output-format", "stream-json",
  ], {
    cwd: "/workspace",
    env: {
      ...process.env,
      ANTHROPIC_API_KEY: config.apiKey,
    },
  });

  // 将 stdout 通过节点的 WebSocket 管道传输到控制平面
  this.agentProcess.stdout.on("data", (chunk) => {
    this.ws.send(JSON.stringify({
      type: "agent_output",
      agent_id: config.agentId,
      chunk: chunk.toString(),
    }));
  });
}
```

在进程模式下，节点运行时充当子进程与 server 之间的 I/O 代理。

#### 3.2.4 心跳与资源监控

每 10 秒，节点发送一次心跳：

```json
{
  "type": "heartbeat",
  "node_id": "node-abc123",
  "resources": {
    "cpu_percent": 34.2,
    "memory_used_gb": 12.4,
    "memory_total_gb": 64.0,
    "gpu_utilization_percent": 78,
    "gpu_memory_used_gb": 18.2,
    "disk_used_gb": 120,
    "disk_total_gb": 500
  },
  "agents": [
    { "id": "agent-1", "status": "working", "cpu_percent": 12 },
    { "id": "agent-2", "status": "idle", "cpu_percent": 0.3 }
  ]
}
```

如果 server 连续 3 次未收到心跳（30 秒），该节点被标记为离线。其上的智能体被标记为不可达（不会被销毁——节点可能会恢复）。

### 3.3 智能体包装器（Agent Wrapper，`--agent-only` 模式）

智能体包装器是最轻量的角色。它运行在每个智能体容器内（docker 模式），或嵌入在节点运行时中（进程模式）。

#### 3.3.1 职责

- 通过 WebSocket 连接控制平面
- 通过 `CLAUDE.md` 向 Claude Code 注入团队上下文
- 启动并管理 Claude Code 进程
- 解析 Claude Code 输出，检测智能体间消息（`@mention` 协议）
- 将解析出的消息转发给控制平面进行路由
- 将常规输出转发给控制平面供 Dashboard 展示

#### 3.3.2 CLAUDE.md 注入

在启动 Claude Code 之前，包装器会在工作区写入一个 `CLAUDE.md` 文件。Claude Code 会自动读取此文件作为上下文的一部分。内容基于智能体的团队分配动态生成：

```markdown
# 智能体身份

你是"{agent_name}"，角色为"{role}"，属于团队"{team_name}"。
你的智能体 ID 是 {agent_id}。当前任务：{task_description}

## 你的队友

- coder-1（角色：worker）—— 负责后端功能实现
- coder-2（角色：worker）—— 负责前端功能实现
- reviewer（角色：reviewer）—— 负责代码审查和改进建议

## 通信协议

要向特定队友发送消息，在单独一行中这样写：
  @coder-1: 请根据我推送的 schema 实现 /users 端点

要向所有队友广播：
  @all: 数据库迁移已完成，你们可以开始基于此构建了

要报告当前任务已完成：
  @done: 已完成使用 JWT 的用户认证模块

这些 @-前缀的消息将被实时传递给目标。
其他所有输出都被视为正常工作输出。

## 共享工作区

所有队友共享 /workspace 下的同一个 git 仓库。
使用分支避免冲突：你的分支是 feat/{agent_name}。
频繁提交和推送，让队友能看到你的进展。
```

当团队成员发生变化时，`CLAUDE.md` 会被重新生成。

#### 3.3.3 输出解析协议

包装器逐行扫描 Claude Code 的 stdout：

```typescript
function parseLine(line: string): ParsedOutput {
  // @name: message → 定向消息
  const directed = line.match(/^@(\w[\w-]*):\s*(.+)$/);
  if (directed) {
    const [, target, content] = directed;
    if (target === "all")  return { type: "broadcast", content };
    if (target === "done") return { type: "task_done", content };
    return { type: "message", target, content };
  }

  // 其他所有内容 → 常规输出
  return { type: "output", content: line };
}
```

解析后的消息被发送到控制平面，由其路由到目标智能体的 WebSocket 连接。常规输出则流式推送到 Dashboard。

#### 3.3.4 接收消息处理

当包装器收到来自其他智能体的消息（通过控制平面的 WebSocket 推送），它会将其格式化后注入 Claude Code 的 stdin：

```
[来自 reviewer 的消息]: src/auth.ts 中的认证中间件在第 47 行
存在潜在的时序攻击漏洞。请使用常数时间比较进行令牌验证。
```

Claude Code 像处理普通输入一样处理这条消息，并自然地做出响应。

### 3.4 Dashboard（Web 控制面板）

Dashboard 是一个 React 单页应用，在编译时构建，并嵌入 Docker 镜像中。server 的 HTTP 处理器在根路径提供这些静态文件。无需单独部署。

#### 3.4.1 页面设计

**舰队总览**（首页）
- 节点卡片：每张卡片显示机器名称、模式（docker/process）、资源使用条形图（CPU、内存、GPU）、运行中的智能体数量、在线/离线状态。
- 智能体拓扑图：使用 React Flow 绘制的可视化图表，展示所有智能体，按团队分组，用连线表示通信通道。点击智能体可打开其详情视图。
- 全局统计栏：总智能体数、活跃任务数、消息频率（条/分钟）、集群资源利用率。

**智能体详情**
- 终端面板（xterm.js）：流式展示智能体的实时 Claude Code 输出。支持 ANSI 颜色和光标移动。
- 对话面板：展示该智能体与队友之间发送和接收的消息，附带时间戳。
- 指令输入：文本框，可直接向该智能体发送用户指令。
- 状态侧边栏：当前任务、角色、所属团队、资源占用、运行时长、容器 ID。
- 文件浏览器：在智能体容器内执行 `ls` / `cat` 来浏览其工作区。

**团队设计器**
- 画布（React Flow）：从智能体池中拖拽智能体到团队区域。
- 角色分配：点击智能体节点设置其角色（lead / worker / reviewer）。
- 拓扑选择器：flat（所有人互相对话）、hierarchical（worker 向 lead 汇报）、pipeline（A → B → C 顺序传递）。
- 通信策略：mesh（任意对任意）、lead_only（worker 只能和 lead 对话）、broadcast_only（仅广播）。
- 模板库：预置的团队配置（如 "代码审查团队"：1 lead + 2 coder + 1 reviewer）。

**任务看板**
- 看板列：待处理 → 已分配 → 执行中 → 已完成 / 失败。
- 任务卡片：展示 prompt 预览、分配的智能体、已用时间。
- 任务详情：完整 prompt、智能体输出日志、子任务树（如果有分解）。
- 创建任务：弹窗，编写 prompt 并分配给团队或特定智能体。

**设置**
- 注册令牌：生成、列出、吊销用于节点注册的令牌。
- API Key 管理：配置 Anthropic API Key（按智能体或共享）。
- 资源限制：设置新智能体容器的默认内存/CPU 限制。
- 智能体基础镜像：配置创建新智能体时使用的 Docker 镜像。

#### 3.4.2 实时更新

Dashboard 与 server 维护一条 WebSocket 连接。所有状态变更（智能体输出、状态变化、新消息、节点健康）都会立即推送。UI 采用乐观更新 + 服务端事件对账的方式，保证操作流畅。

---

## 4. 数据模型

所有数据存储在 server 容器内 `/data/agent-swarm.db` 的内嵌 SQLite 数据库中。

### 4.1 数据库 Schema

```sql
-- 已注册的集群节点
CREATE TABLE nodes (
  id               TEXT PRIMARY KEY,            -- uuid
  name             TEXT NOT NULL,               -- 人类可读名称，如 "gpu-server-01"
  mode             TEXT NOT NULL,               -- "docker" | "process"
  host             TEXT,                        -- IP 或主机名（用于展示）
  capabilities     TEXT NOT NULL,               -- JSON: { can_spawn_agents, max_agents, has_gpu }
  resources        TEXT,                        -- JSON: 最新资源快照
  status           TEXT NOT NULL DEFAULT 'online',  -- "online" | "offline" | "draining"
  registered_at    INTEGER NOT NULL,            -- unix 时间戳（毫秒）
  last_heartbeat   INTEGER NOT NULL             -- unix 时间戳（毫秒）
);

-- 智能体实例
CREATE TABLE agents (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  node_id          TEXT NOT NULL REFERENCES nodes(id),
  container_id     TEXT,                        -- Docker 容器 ID（进程模式下为 null）
  team_id          TEXT REFERENCES teams(id),
  role             TEXT DEFAULT 'worker',       -- "lead" | "worker" | "reviewer"
  status           TEXT NOT NULL DEFAULT 'starting',
                                                -- "starting" | "idle" | "working"
                                                -- | "error" | "stopped"
  current_task_id  TEXT REFERENCES tasks(id),
  config           TEXT,                        -- JSON: 内存限制、环境变量、工作区等
  created_at       INTEGER NOT NULL,
  stopped_at       INTEGER
);

-- 团队（智能体协作的组织单元）
CREATE TABLE teams (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  lead_agent_id    TEXT,                        -- 可选的指定 lead
  topology         TEXT NOT NULL DEFAULT 'flat',
                                                -- "flat" | "hierarchical" | "pipeline"
  comm_policy      TEXT NOT NULL DEFAULT 'mesh',
                                                -- "mesh" | "lead_only" | "broadcast_only"
  config           TEXT,                        -- JSON: 其他团队配置
  created_at       INTEGER NOT NULL
);

-- 分配给智能体的任务
CREATE TABLE tasks (
  id               TEXT PRIMARY KEY,
  team_id          TEXT REFERENCES teams(id),
  agent_id         TEXT REFERENCES agents(id),  -- 分配的智能体（待处理时为 null）
  prompt           TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending',
                                                -- "pending" | "assigned" | "running"
                                                -- | "completed" | "failed" | "cancelled"
  result           TEXT,                        -- 智能体对结果的总结
  parent_task_id   TEXT REFERENCES tasks(id),   -- 用于任务分解
  created_at       INTEGER NOT NULL,
  assigned_at      INTEGER,
  completed_at     INTEGER
);

-- 消息日志（智能体间 + 用户指令）
CREATE TABLE messages (
  id               TEXT PRIMARY KEY,
  from_type        TEXT NOT NULL,               -- "agent" | "user" | "system"
  from_id          TEXT,                        -- agent_id，用户/系统消息为 null
  to_type          TEXT NOT NULL,               -- "agent" | "team_broadcast" | "system"
  to_id            TEXT,                        -- agent_id 或 team_id
  content          TEXT NOT NULL,
  message_type     TEXT NOT NULL DEFAULT 'chat',
                                                -- "chat" | "command" | "task_result" | "status"
  created_at       INTEGER NOT NULL
);

-- 节点认证注册令牌
CREATE TABLE tokens (
  id               TEXT PRIMARY KEY,
  token            TEXT NOT NULL UNIQUE,
  label            TEXT,                        -- 人类可读描述
  created_at       INTEGER NOT NULL,
  expires_at       INTEGER,                     -- null = 永不过期
  revoked          INTEGER NOT NULL DEFAULT 0
);

-- 常用查询索引
CREATE INDEX idx_agents_node ON agents(node_id);
CREATE INDEX idx_agents_team ON agents(team_id);
CREATE INDEX idx_agents_status ON agents(status);
CREATE INDEX idx_tasks_team ON tasks(team_id);
CREATE INDEX idx_tasks_status ON tasks(status);
CREATE INDEX idx_messages_to ON messages(to_id, created_at);
CREATE INDEX idx_messages_from ON messages(from_id, created_at);
```

---

## 5. 通信设计

### 5.1 连接拓扑

所有通信使用基于 TCP 的 WebSocket。每条连接都是持久化的（长连接），因此消息投递是即时的（没有建连开销）。

```
第 1 层：Dashboard ↔ Server          （每个浏览器标签页 1 条 WS）
第 2 层：节点 ↔ Server                （每个 client 节点 1 条 WS；server 节点连接自身）
第 3 层：智能体 ↔ Server              （docker 模式智能体直连，每个 1 条 WS）
第 3'层：智能体 ↔ 节点 ↔ Server       （进程模式智能体通过其节点代理）
```

### 5.2 智能体间消息流转

**场景 1：双方都是 docker 模式（直连 server 的 WS）**

```
Agent A 的 stdout
  → 包装器解析出 "@agent-b: ..."
  → 包装器通过 WS 发送：{ type: "route", from: "A", to: "agent-b", content: "..." }
  → server 消息路由器查找 agent-b 的 WS 连接
  → server 通过 WS 转发：{ type: "agent_message", from: "agent-a", content: "..." }
  → Agent B 包装器收到
  → 包装器注入 Claude Code 的 stdin：[来自 agent-a 的消息]: ...
```

延迟：本机 Docker 网络内亚 10 毫秒，跨机器约 1 个 RTT。

**场景 2：智能体为进程模式（通过节点代理）**

```
智能体 stdout（子进程）
  → 节点运行时捕获
  → 节点运行时解析 @-mention
  → 节点通过其 WS 发送给 server：{ type: "route", ... }
  → （之后与上述场景相同）
```

**场景 3：用户向智能体发送指令**

```
Dashboard → WS → Server
  → Server 查找智能体的连接
  → 转发：{ type: "user_command", prompt: "..." }
  → 智能体包装器收到 → 注入 Claude Code 的 stdin
```

### 5.3 团队内通信策略

创建团队时，通信策略决定了哪些智能体可以和哪些通信：

- **mesh**：团队内任意智能体可以向其他任意智能体发消息。默认策略。
- **lead_only**：worker 只能向 lead 发送消息。lead 可以向任何人发消息。适用于由 lead 分解任务并收集结果的层级化协作。
- **broadcast_only**：消息始终广播给所有团队成员。不支持私聊。适用于需要完全信息透明的小团队。

消息路由器强制执行这些策略。如果在 `lead_only` 团队中，Agent A 尝试向 Agent B 发消息，且双方都不是 lead，该消息将被拒绝并返回错误。

---

## 6. Docker 基础设施

### 6.1 单 Docker 镜像

```dockerfile
FROM ubuntu:22.04 AS base

# 系统依赖
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl git ca-certificates \
    nodejs npm \
    python3 python3-pip python3-venv \
    build-essential \
    ripgrep fd-find jq \
    && rm -rf /var/lib/apt/lists/*

# Claude Code
RUN npm install -g @anthropic-ai/claude-code

# agent-swarm 二进制（从 TypeScript 通过 Bun 编译）
COPY dist/agent-swarm /usr/local/bin/agent-swarm
RUN chmod +x /usr/local/bin/agent-swarm

# Dashboard 静态文件（预构建的 React 应用）
COPY dist/dashboard/ /usr/local/share/agent-swarm/dashboard/

# 默认工作区
RUN mkdir -p /workspace /data
WORKDIR /workspace

EXPOSE 8080

ENTRYPOINT ["agent-swarm"]
```

### 6.2 Docker 网络

server 在启动时创建一个专用的 Docker 桥接网络：

```typescript
const NETWORK_NAME = "agent-swarm-net";

async ensureNetwork() {
  const networks = await this.docker.listNetworks();
  const exists = networks.some(n => n.Name === NETWORK_NAME);
  if (!exists) {
    await this.docker.createNetwork({
      Name: NETWORK_NAME,
      Driver: "bridge",
    });
  }
}
```

server 容器和所有智能体容器都加入该网络。这为它们提供了基于 DNS 的服务发现：智能体容器通过 `ws://swarm-server:8080` 访问 server（其中 `swarm-server` 是 server 容器的主机名）。

### 6.3 docker.sock 挂载与安全

将 `/var/run/docker.sock` 挂载到容器中，等于赋予该容器对宿主机 Docker 守护进程的完全控制权。这是业界标准做法，被 Portainer、Jenkins、GitLab Runner、Traefik 等工具广泛使用。

**安全措施：**

1. **最小权限原则**：只有 server 和受信任的 client 节点挂载 socket。独立的 worker 容器（进程模式）永远不需要 socket 访问。

2. **Docker socket 代理**（可选，生产环境推荐）：部署 [docker-socket-proxy](https://github.com/Tecnativa/docker-socket-proxy)，只暴露安全的 API 端点：
   ```yaml
   services:
     docker-proxy:
       image: tecnativa/docker-socket-proxy
       volumes:
         - /var/run/docker.sock:/var/run/docker.sock
       environment:
         CONTAINERS: 1     # 允许 create/start/stop/list
         IMAGES: 1         # 允许 pull/list
         NETWORKS: 1       # 允许网络操作
         POST: 1           # 允许 POST 请求
         EXEC: 0           # 禁止 exec（阻止对其他容器的 shell 访问）
         VOLUMES: 0        # 禁止卷创建
         SERVICES: 0       # 禁止 swarm 服务操作
   ```

3. **资源限制**：所有智能体容器在创建时强制设定内存和 CPU 限制，防止单个智能体耗尽宿主机资源。

4. **只读根文件系统**（可选）：可以使用 `ReadonlyRootfs: true` 创建智能体容器，仅将 `/workspace` 和 `/tmp` 以可写方式挂载。

---

## 7. 技术栈

| 组件 | 技术选型 | 选型理由 |
|------|---------|---------|
| **语言** | TypeScript | 横跨 server、节点运行时和智能体包装器的统一语言。消息协议的强类型保障。 |
| **运行时** | Bun | 原生 WebSocket 服务器，内嵌 SQLite（`bun:sqlite`），启动快，`bun build --compile` 可输出单个二进制文件，无需在宿主机上安装运行时。 |
| **数据库** | SQLite（bun:sqlite） | 零配置，单文件，内嵌。不需要外部数据库服务。对于预期规模（数十个节点，数百个智能体）完全足够。 |
| **HTTP 框架** | Bun.serve（内置） | 原生 HTTP + WebSocket 合一。此规模不需要额外框架。 |
| **Docker API 客户端** | dockerode | 成熟、维护良好的 Node.js Docker 客户端。兼容 Bun。 |
| **Dashboard 框架** | React 19 + Vite | 交互式 SPA 的标准选择。Vite 构建速度快。 |
| **Dashboard 样式** | Tailwind CSS | 原子化 CSS，快速迭代 Dashboard UI。 |
| **拓扑可视化** | React Flow | 专为节点-边图设计的库。用于团队设计器和舰队总览。 |
| **终端模拟** | xterm.js | 标准 Web 终端组件。完整支持 ANSI 渲染智能体输出。 |
| **二进制打包** | `bun build --compile` | 输出单个自包含可执行文件。目标机器上不需要安装 Bun/Node 运行时——只需要 Docker。 |
| **CI/CD** | GitHub Actions | 构建镜像、运行测试、推送到 GitHub Container Registry。 |

---

## 8. 启动与部署

### 8.1 启动 server（机器 A）

```bash
# 最简方式：一条命令
docker run -d \
  --name swarm-server \
  --hostname swarm-server \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v $(pwd)/data:/data \
  -p 8080:8080 \
  -e ANTHROPIC_API_KEY=sk-ant-xxx \
  ghcr.io/you/agent-swarm:latest \
  --server

# 浏览器打开 http://<机器A的IP>:8080
```

或使用 Docker Compose 实现持久化和自动重启：

```yaml
# docker-compose.yml
services:
  swarm-server:
    image: ghcr.io/you/agent-swarm:latest
    container_name: swarm-server
    hostname: swarm-server
    command: ["--server", "--port", "8080"]
    ports:
      - "8080:8080"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ./data:/data
    environment:
      - ANTHROPIC_API_KEY=sk-ant-xxx
    restart: unless-stopped
    networks:
      - agent-swarm-net

networks:
  agent-swarm-net:
    name: agent-swarm-net
```

### 8.2 加入 client 节点（机器 B）

```bash
# 有 Docker socket（可以在此机器上创建智能体容器）
docker run -d \
  --name swarm-client \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e ANTHROPIC_API_KEY=sk-ant-xxx \
  ghcr.io/you/agent-swarm:latest \
  --join 192.168.1.1:8080 \
  --token <从Dashboard获取的令牌> \
  --name "gpu-server-02"

# 无 Docker socket（单智能体，进程模式）
docker run -d \
  --name swarm-worker \
  -e ANTHROPIC_API_KEY=sk-ant-xxx \
  ghcr.io/you/agent-swarm:latest \
  --join 192.168.1.1:8080 \
  --token <令牌> \
  --name "worker-01"
```

### 8.3 快速扩容

```bash
# 在任意机器上启动 10 个一次性 worker
for i in $(seq 1 10); do
  docker run -d \
    --name "worker-$i" \
    -e ANTHROPIC_API_KEY=sk-ant-xxx \
    ghcr.io/you/agent-swarm:latest \
    --join 10.0.0.1:8080 --token xxx --name "worker-$i"
done

# 完成后全部销毁
docker ps --filter "name=worker-" -q | xargs docker rm -f
```

---

## 9. 开发路线图

### Phase 1 — 单机闭环（2 周）

目标：一台机器，一个 server 容器，从 Dashboard 创建智能体、发送指令、查看输出。

- [ ] 项目脚手架（Bun + TypeScript + monorepo 结构）
- [ ] 入口文件：`main.ts`，解析 `--server` / `--join` / `--agent-only` 参数
- [ ] 控制平面：HTTP 服务器提供 Dashboard 静态文件
- [ ] 控制平面：WebSocket 中心，管理连接
- [ ] 控制平面：SQLite schema + 节点、智能体、消息的 CRUD
- [ ] 节点运行时：通过 dockerode 集成 docker.sock
- [ ] 节点运行时：`createAgent()` —— 创建 `--agent-only` 兄弟容器
- [ ] 节点运行时：`destroyAgent()` —— 停止并删除容器
- [ ] 智能体包装器：`--agent-only` 模式，通过 WS 连接 server
- [ ] 智能体包装器：启动 Claude Code 子进程，管道化 stdin/stdout
- [ ] 智能体包装器：生成带有智能体身份的 `CLAUDE.md`
- [ ] 智能体包装器：`@mention` 协议输出解析器
- [ ] 控制平面：消息路由器（智能体 → server → 智能体）
- [ ] Dashboard：舰队总览（节点列表、智能体列表）
- [ ] Dashboard：智能体详情页 + xterm.js 终端
- [ ] Dashboard：发送指令输入框
- [ ] Dockerfile + docker-compose.yml
- [ ] 端到端测试：Dashboard → 创建智能体 → 发送 prompt → 看到输出

### Phase 2 — 多机 + 团队（2 周）

目标：多台机器，基于团队的协作，智能体间通信。

- [ ] Client 模式：`--join` 参数，WS 连接到远程 server
- [ ] 进程模式：自动检测无 docker.sock，生成本地进程
- [ ] 认证：基于令牌的节点注册
- [ ] 调度器：自动选择最佳节点创建智能体
- [ ] 心跳：资源监控 + 离线检测
- [ ] 团队 CRUD API + 数据库模型
- [ ] 团队设计器页面（React Flow 拖拽编辑器）
- [ ] 通信策略（mesh / lead_only / broadcast_only）
- [ ] CLAUDE.md 在团队变更时动态重新生成
- [ ] Dashboard：团队视图、智能体对话日志面板

### Phase 3 — 任务管理 + 打磨（2 周）

目标：完整任务生命周期，生产就绪。

- [ ] 任务 CRUD API + 分配逻辑
- [ ] 任务看板页面（kanban 视图）
- [ ] 任务分解（父任务 → 子任务树）
- [ ] `@done` 协议：从智能体输出自动完成任务
- [ ] 智能体崩溃自动重启
- [ ] Dashboard：设置页面（令牌、API Key、资源限制）
- [ ] Docker socket proxy 集成指南
- [ ] GitHub Actions CI：构建、测试、推送镜像到 GHCR
- [ ] README + 快速入门指南
- [ ] 工作区卷管理（共享 git 仓库）

### Phase 4 — 高级功能（未来）

- [ ] 智能体模板（带自定义 system prompt 的预配置角色）
- [ ] Git 集成（自动为每个智能体创建分支、合并队列）
- [ ] 成本追踪（估算每个智能体/团队/任务的 token 消耗）
- [ ] Webhook 通知（Slack、Discord、Telegram）
- [ ] 多用户支持 + RBAC 权限控制
- [ ] 水平扩展（多 server 实例共享数据库）
- [ ] 插件系统：支持自定义智能体类型（不限于 Claude Code）