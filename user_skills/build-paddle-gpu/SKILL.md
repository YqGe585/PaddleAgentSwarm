---
name: build-paddle-gpu
description: 
---

# Skill: 编译并安装 PaddlePaddle GPU 版本

## 触发关键词
用户说以下任意一种，均执行本 skill：
- "编译 PaddlePaddle"
- "安装 paddlepaddle-gpu"
- "build paddle"
- "从源码安装 Paddle"

---

## 执行步骤

当用户请求编译/安装 PaddlePaddle GPU 版本时，**直接运行以下命令**，无需询问确认：

### 1. 确认脚本存在
```bash
ls build.sh
```

### 2. 赋予执行权限
```bash
chmod +x build.sh
```

### 3. 执行编译安装（默认 Python 3.10）
```bash
bash build.sh 3.10
```

如果用户指定了其他 Python 版本（如 3.11），则替换参数：
```bash
bash build.sh 3.11
```

---

## 注意事项
- 编译耗时较长（通常 30–90 分钟），属正常现象
- 编译期间需要能访问 GitHub 下载依赖
- 若编译失败，查看报错后可重新运行脚本，已完成的步骤会被跳过（ninja 增量编译）

---

## 参数说明

| 参数 | 说明 | 默认值 |
|------|------|--------|
| `$1` | Python 版本 | `3.10` |

---

## 脚本位置
`./build.sh`（与 CLAUDE.md 同目录）