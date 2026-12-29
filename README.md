# 用户管理插件

用户管理工具插件，提供用户增删改查、批量创建用户、历史邀请管理等功能。作为插件系统的参考实现，本插件沉淀了后续插件模板和接入规范中的通用模式。

## 功能

- **用户管理**：查看用户列表、创建/编辑/删除用户、修改角色
- **批量创建**：通过模板（如 `student_{001}`）批量生成用户，支持编号补零
- **历史邀请管理** 支持查看原有邀请、注册记录和撤销邀请。
- **小程序注册** 旧书签 `/register` 清除邀请码并展示扫码指引。已配对的开发站可进入主站 `/site/register`，由主站检查小程序注册开关。

## 架构

纯前端插件，无独立后端。nginx 将 `/api/` 请求反向代理到主后端，将 `/api-auth/` 请求反向代理到 identity-service，前端直接调用同源代理后的 API。

```
浏览器 → nginx (port 80)
  ├── /api/*  → 主后端 API（APP_API_N_URL）
  ├── /api-auth/* → Identity API（APP_AUTH_N_URL）
  └── /*      → SPA 静态文件
```

## 认证方式

插件不提供独立登录，通过主系统的 Plugin Auth API 进行身份验证和权限控制：

1. 主系统加载 iframe 后，插件发送 `PLUGIN_READY`
2. 主系统收到后发送 `INIT`（携带 JWT Token 和配置）
3. 插件存储 token，后续 API 请求通过 `Authorization: Bearer {token}` 传递

## 技术栈

- 前端：Vue 3 + TypeScript + Element Plus + Vite
- 运行时：nginx（反向代理 + SPA 静态服务）
- 共享主系统的 MySQL 和 Redis（通过主后端 API 访问）

## 端口

| 服务 | 端口 |
|------|------|
| 前端（Docker） | http://localhost:3003 |
| 前端（开发） | http://localhost:3003 |

## 开发启动

```bash
npm install
npm run dev
```

开发环境代理配置（`vite.config.ts`）：`/api` → `http://localhost:8081`

## Docker 部署

```bash
# 确保主系统已运行（提供 Plugin Auth API）
cd driver && docker-compose up -d

# 构建并启动插件
cd plugins/user-management
docker build -t user-management .
docker run -p 3003:80 \
  -e APP_API_1_URL=http://xrugc-api:80 \
  -e APP_AUTH_1_URL=http://identity-adapter:8086 \
  user-management
```

或通过 `driver/docker-compose.yml` 统一编排：

```yaml
xrugc-user-management:
  image: hkccr.ccs.tencentyun.com/plugins/user-manager:latest
  ports:
    - "3003:80"
  environment:
    - APP_API_1_URL=http://xrugc-api:80
    - APP_AUTH_1_URL=http://identity-adapter:8086
  networks:
    - xrugc-network
```

## 环境变量

| 变量 | 说明 | 示例 |
|------|------|------|
| `APP_API_1_URL` / `APP_API_N_URL` | 主后端 API 上游地址，支持按序号配置多个后端 | `http://xrugc-api:80`（Docker 内部）或 `https://api.xrugc.com`（生产） |
| `APP_AUTH_1_URL` / `APP_AUTH_N_URL` | Identity API 上游地址，支持按序号配置多个后端 | `http://identity-adapter:8086`（Docker 内部）或 `https://identity.xrteeth.com`（生产） |

## API

插件前端现在通过 `/api/` 与 `/api-auth/` 两条同源代理协作。插件内部会用主后端 `GET /api/v1/plugin/verify-token` 拉取当前用户角色，并在前端本地做访问判断；用户列表/详情等只读查询优先走 Identity 兼容接口，Identity 不可用时回退主后端旧接口。Stage 9.8 起，用户管理写操作会先尝试 Identity legacy-proxy 写接口；仅当 Identity 写接口明确未启用或旧镜像不存在该路由时，才回退主后端旧接口，避免 5xx/超时后重复写入。

| 方法 | 路径 | 说明 | 权限 |
|------|------|------|------|
| GET | /api/v1/plugin/verify-token | 当前用户身份与角色 | 需认证 |
| GET | /api-auth/v1/plugin-user/users | 用户列表（分页+搜索，只读优先；失败回退 `/api/v1/plugin-user/users`） | list-users |
| GET | /api-auth/v1/plugin-user/users?id=:id | 用户详情（只读优先；失败回退 `/api/v1/plugin-user/users?id=:id`） | view-user |
| POST | /api-auth/v1/plugin-user/create-user | 创建用户（Identity legacy-proxy 优先，未启用时回退 `/api/v1/plugin-user/create-user`） | create-user |
| POST | /api-auth/v1/plugin-user/update-user | 更新用户（Identity legacy-proxy 优先，未启用时回退 `/api/v1/plugin-user/update-user`） | update-user |
| POST | /api-auth/v1/plugin-user/delete-user | 删除用户（Identity legacy-proxy 优先，未启用时回退 `/api/v1/plugin-user/delete-user`） | delete-user |
| POST | /api-auth/v1/plugin-user/change-role | 修改角色（Identity legacy-proxy 优先，未启用时回退 `/api/v1/plugin-user/change-role`） | change-role |
| POST | /api-auth/v1/plugin-user/batch-create-users | 批量创建用户（Identity legacy-proxy 优先，未启用时回退 `/api/v1/plugin-user/batch-create-users`） | create-user |
| GET | /api-auth/v1/plugin-user/invitations | 邀请列表 | manage-invitations |
| GET | /api-auth/v1/plugin-user/invitation-records | 历史注册记录 | manage-invitations |
| POST | /api/v1/plugin-user/delete-invitation | 撤销邀请 | manage-invitations |
| GET | /api-auth/health | Identity 健康检查 | 无 |

## 前端访问逻辑

前端不再依赖 `system-admin` 的 `allowed-actions` / `api-config`。

- `root`：本地视为可访问 `user-management`
- 其他已登录角色（含 `admin`）：前端显示无权限态
- 具体业务接口仍由主后端 RBAC 最终校验

| role_or_permission | plugin_name | action |
|---|---|---|
| root | user-management | * |

只读角色（仅查看）：

| role_or_permission | plugin_name | action |
|---|---|---|
| teacher | user-management | list-users,view-user |

## 作为参考实现

本插件是插件系统的原始参考实现。后续插件模板和接入规范中的通用模式（如 `usePluginMessageBridge`、`useTheme`、`usePermissions`、`token.ts` 等）都可以回溯到这里。
