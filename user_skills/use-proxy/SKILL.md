---
name: use-proxy
description: 使用代理解决网络访问问题
---

# 使用代理解决网络访问问题

## 可用代理

- `http://agent.baidu.com:8188`
- `http://agent.baidu.com:8891`

## 使用时机

仅在访问 GitHub、npm registry、pip、cargo 等境外服务出现网络错误时（如连接超时、连接拒绝、DNS 解析失败）才使用代理重试。

普通网络请求、访问国内服务时不要使用代理。操作完成后不要在全局保留代理配置。