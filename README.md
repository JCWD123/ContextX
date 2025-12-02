# Context7 Enhanced - 智能开发助手 MCP 服务器

![Cover](public/cover.png)

[![NPM Version](https://img.shields.io/npm/v/%40upstash%2Fcontext7-mcp?color=red)](https://www.npmjs.com/package/@upstash/context7-mcp) [![MIT licensed](https://img.shields.io/npm/l/%40upstash%2Fcontext7-mcp)](./LICENSE)

## 🌟 项目简介

**Context7 Enhanced** 是一个增强版的 Context7 MCP (Model Context Protocol) 服务器，专为智能开发助手设计。它不仅提供实时的、最新的库文档和 API 参考，还集成了强大的对话管理、经验沉淀和技术栈检测功能，帮助开发者更高效地完成编码任务。

### 核心特性

- 📚 **实时文档获取** - 获取最新的库文档、API 参考和代码示例
- 🔍 **智能库解析** - 自动解析和匹配库 ID，避免手动查找
- 💬 **对话记录与管理** - 完整记录开发过程中的所有对话，支持历史回溯
- 🧠 **经验管理系统** - 自动沉淀和复用开发经验，避免重复踩坑
- 🛠️ **技术栈检测** - 智能识别项目使用的框架、语言和版本
- 🔐 **数据加密** - 敏感数据加密存储，保护隐私安全
- 📊 **会话分析** - 自动分析 Bug 修复、功能开发等会话洞察
- 🗄️ **本地存储** - 基于 Prisma + SQLite，数据完全本地化

## 🚀 快速开始

### 安装要求

- Node.js >= v18.0.0
- 支持 MCP 协议的 AI 编辑器（Cursor、VS Code、Windsurf 等）
- Context7 API Key（可选，用于更高速率限制和私有仓库访问）

### 安装配置

#### 在 Cursor 中安装

```json
{
  "mcpServers": {
    "context7-enhanced": {
      "command": "npx",
      "args": ["-y", "@upstash/context7-mcp", "--api-key", "YOUR_API_KEY"]
    }
  }
}
```

#### 在 VS Code 中安装

```json
{
  "mcp": {
    "servers": {
      "context7-enhanced": {
        "type": "stdio",
        "command": "npx",
        "args": ["-y", "@upstash/context7-mcp", "--api-key", "YOUR_API_KEY"]
      }
    }
  }
}
```

#### 在 Windsurf 中安装

```json
{
  "mcpServers": {
    "context7-enhanced": {
      "command": "npx",
      "args": ["-y", "@upstash/context7-mcp", "--api-key", "YOUR_API_KEY"]
    }
  }
}
```

更多编辑器的安装方法，请参考 [Context7 官方文档](https://context7.com/docs/installation)。

## 🔧 可用工具

Context7 Enhanced 提供以下 MCP 工具：

### 文档获取工具

- **`resolve-library-id`** - 解析库名称为 Context7 兼容的库 ID
- **`get-library-docs`** - 获取库的最新文档和代码示例

### 对话管理工具

- **`record-conversation`** - 记录对话消息（用户和助手）
- **`get-conversation-history`** - 获取历史对话记录
- **`get-conversation-details`** - 获取特定会话的详细信息
- **`process-session-insights`** - 批量记录消息并存储会话洞察

### 经验管理工具

- **`search-experiences`** - 搜索相关的开发经验和解决方案
- **`get-experience-details`** - 获取特定经验的完整详情
- **`auto-generate-experience`** - 自动从成功的对话中生成可复用经验

### 项目工具

- **`detect-tech-stack`** - 自动检测项目的技术栈
- **`initialize-project-context`** - 初始化项目配置（创建 .cursorrules 文件）

## 💡 使用示例

### 1. 获取库文档

```
创建一个 Next.js 中间件来验证 JWT 令牌。使用 context7 获取 Next.js 文档。
```

### 2. 记录开发过程

助手会自动记录所有对话，无需手动操作。每条消息都会被保存到本地数据库中。

### 3. 搜索历史经验

```
我之前遇到过 React Hook 无限循环的问题，有没有相关的解决方案？
```

助手会自动调用 `search-experiences` 工具查找相关经验。

### 4. 检测技术栈

```
分析一下当前项目使用的技术栈。
```

助手会自动调用 `detect-tech-stack` 工具识别项目的框架、语言和依赖。

## 🏗️ 本地开发

### 克隆项目

```bash
git clone https://github.com/upstash/context7.git
cd context7
```

### 安装依赖

```bash
bun install
# 或
npm install
```

### 构建项目

```bash
bun run build
# 或
npm run build
```

### 运行服务器

```bash
# 使用 stdio 传输（本地集成）
bun run dist/index.js --transport stdio --api-key YOUR_API_KEY

# 使用 HTTP 传输（远程服务器）
bun run dist/index.js --transport http --port 3000
```

### CLI 参数

- `--transport <stdio|http>` - 传输类型（默认：stdio）
- `--port <number>` - HTTP 服务器端口（默认：3000）
- `--api-key <key>` - API Key（或使用环境变量 `CONTEXT7_API_KEY`）

## 📊 数据存储

Context7 Enhanced 使用 Prisma + SQLite 进行本地数据存储：

- **对话记录** - 存储所有用户和助手的对话消息
- **经验库** - 存储可复用的开发经验和解决方案
- **技术栈信息** - 记录检测到的项目技术栈
- **会话洞察** - 存储 Bug 修复、功能开发等结构化信息

数据库文件位于 `prisma/context7.db`，所有敏感数据都经过加密处理。

### 查看数据库

```bash
bun run db:studio
# 或
npm run db:studio
```

这将启动 Prisma Studio，您可以在浏览器中查看和管理数据。

## 🔐 安全性

- 所有敏感数据（如 API Key）都经过 AES-256-GCM 加密存储
- 数据完全本地化，不会上传到任何远程服务器（除了 Context7 API）
- 支持通过环境变量配置 API Key，避免硬编码

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feature/amazing-feature`)
3. 提交更改 (`git commit -m 'Add some amazing feature'`)
4. 推送到分支 (`git push origin feature/amazing-feature`)
5. 开启 Pull Request

## 📄 许可证

MIT License - 详见 [LICENSE](LICENSE) 文件

## 🌐 相关链接

- [Context7 官网](https://context7.com)
- [Context7 文档](https://context7.com/docs)
- [NPM 包](https://www.npmjs.com/package/@upstash/context7-mcp)
- [GitHub Issues](https://github.com/upstash/context7/issues)
- [Discord 社区](https://upstash.com/discord)

## ⭐ Star History

如果这个项目对你有帮助，请给我们一个 Star！

[![Star History Chart](https://api.star-history.com/svg?repos=upstash/context7&type=Date)](https://www.star-history.com/#upstash/context7&Date)

---

**Made with ❤️ by the Upstash Team**

