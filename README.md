# Nezha Pixel

基于 Astro、TypeScript 和原生 CSS 的哪吒监控前台。项目保持原 `web` 的只读 API、实时状态、分组筛选、服务器详情、TSDB 曲线、服务监控、周期流量、语言和主题功能，视觉重新设计为掌机运维台风格。

## 特性

- 🎮 复古像素风格界面
- 📡 通过 `WebSocket` 实时刷新服务器状态（`/api/v1/ws/server`）
- 📊 服务器列表、单机详情及实时和 TSDB 历史曲线（CPU / GPU / Mem / Disk / Net）
- 🎛️ 单卡与多卡 GPU 利用率、逐卡显存用量，按节点上报能力显示
- 🔌 服务监控（HTTP/TCP/ICMP）可用率与循环流量统计
- 🌗 像素风明/暗双主题，自动持久化
- 🔍 按分组和在线状态筛选，按 CPU、GPU、内存、磁盘或网速排序
- 🛠 与官方 nezha-dash 完全相同的 API 路径与字段，可直接挂到现有 nezha 后端使用
- 📱支持多端兼容，移动端/PC页面完美显示

## 指标说明

- **GPU**　首页列表和卡片都在标题栏右侧显示 GPU 徽标，CPU、内存和磁盘保持相同布局。多卡节点按本次采样中最高的利用率展示和排序。空闲显示 `0.0%`，在线但缺少读数显示 `—`，离线节点不显示上次的利用率。
- **查看显卡信息**　鼠标悬停在 GPU 徽标上，或按 Tab 聚焦节点，即可查看每张卡的型号和利用率，以及探针上报的显存、温度和功耗。点击节点可查看详情及曲线。
- **显存**　主题按设备序号读取 `state.gpus`，在上报了显存总量时展示已用量和总量。旧版 Agent 只提供 `state.gpu` 时仍可查看利用率。无 GPU 的节点沿用原有布局。
- **实时与历史**　浏览器为每台节点保留最近 120 个实时采样，刷新页面会清空。历史数据由面板的 TSDB 和访问权限决定。历史接口返回的内存、磁盘已用字节数按节点当前总容量换算成百分比，扩容前的使用率可能与当时不同。
- **GPU 历史**　只有 `metric=gpu` 返回有效样本时才显示曲线。[哪吒面板的写入逻辑](https://github.com/nezhahq/nezha/blob/master/service/rpc/nezha.go#L354-L379) 取 `state.gpu` 的最大值。该字段缺失时面板可能记录零值，前端无法从历史接口区分这种情况和真正的空闲。
- **查看采样**　悬停在曲线上可查看时间和读数。用 Tab 聚焦图表后，左右方向键逐点查看，Home 和 End 跳到首尾，Esc 关闭提示。

## 截图
| 场景 | 白日模式 | 黑夜模式 |
|:---:|:---:|:---:|
| 主页 | ![Light-full](screenshots/light-full.png) | ![Dark-full](screenshots/dark-full.png) |
| 简约 | ![Light-simple](screenshots/light-simple.png) | ![Dark-simple](screenshots/dark-simple.png) |
| 详情页 | ![Light-details](screenshots/light-details.png) | ![Dark-details](screenshots/dark-details.png) |
| 世界地图 | ![Light-map](screenshots/light-map.png) | ![Dark-map](screenshots/dark-map.png) |

## 后台自定义设置

主题会从官方 `GET /api/v1/setting` 接口读取站点名称、语言和“用户前端自定义代码”。官方主题变量中支持：`CustomLogo`、`CustomDesc`、`CustomBackgroundImage`、`CustomMobileBackgroundImage`、`CustomLinks`、`ForceTheme`、`ShowNetTransfer`、`ForceCardInline`、`ForceShowMap` 和 `ForceShowServices`。其中 `ForceTheme` 仅设置用户未主动选择主题时的默认显示。后台自定义代码中的样式与脚本也会按官方主题行为加载。

```html
<script>
    window.CustomLogo = 'https://example.com/xxx.png'
    window.CustomDesc = 'by Karl'
    window.ShowNetTransfer = true
    window.ForceShowMap= true
    window.ForceShowServices= true
    window.ForceTheme= 'light'
    window.ForceCardInline= false
    window.ForceCardInline = true
</script>
```

还可以在“用户前端自定义代码”中加入主题专属设置：

```html
<script>
window.NezhaPocketConfig = {
  accentColor: "#7767e8",
  showAdmin: true,
  showMap: true,
  showServices: true,
  footerText: "My Status Page"
};
</script>
```

未填写的配置均沿用主题默认值。

## Docker 部署

### 使用预构建镜像

下方示例使用上游镜像。部署自己的改动时，将镜像地址换成 `ghcr.io/<你的 GitHub 用户名>/nezha-pixel:<镜像标签>`。例如手动发布分支 `feat/gpu-telemetry-ci` 后，可使用标签 `feat-gpu-telemetry-ci`。

启动前端容器：

```bash
docker pull ghcr.io/karllao/nezha-pixel:latest
docker run -d \
  --name nezha-pixel \
  --restart unless-stopped \
  -p 127.0.0.1:8081:80 \
  ghcr.io/karllao/nezha-pixel:latest
```

也可以使用 Compose：

```yaml
services:
  nezha-pixel:
    image: ghcr.io/karllao/nezha-pixel:latest
    container_name: nezha-pocket-console
    restart: unless-stopped
    ports:
      - "127.0.0.1:8081:80"
```

```bash
docker compose up -d
```

### 配置反向代理

前端请求同源的 `/api/`，其中包含实时状态使用的 WebSocket。Docker 镜像只提供静态前端，必须在 Caddy、Nginx 等外层反向代理中，将 `/api/` 转发到哪吒监控后端，其余请求转发到前端容器。例如宿主机 Caddy：

```caddy
status.example.com {
    encode zstd gzip

    # 1) Agent ↔ Dashboard 的 gRPC (h2c) —— 与官方模板完全一致，必须保留
    @grpcProto path /proto.NezhaService/*
    handle @grpcProto {
        reverse_proxy {
            header_up Host {host}
            header_up nz-realip {http.CF-Connecting-IP}  # CDN 透传的真实 IP header，CloudFlare 默认是 CF-Connecting-IP
            # header_up nz-realip {remote_host}          # 如果 Caddy 直接对外（不走 CDN），注释上一行、启用本行
            transport http {
                versions h2c
                read_buffer 4096
            }
            to 127.0.0.1:8008
        }
    }

    # 2) 原版 nezha 后台 + REST API + WebSocket —— 复用官方模板的 header_up
    @nezha path /dashboard /dashboard/* /api/v1 /api/v1/*
    handle @nezha {
        reverse_proxy {
            header_up Host {host}
            header_up Origin https://{host}              # 防止 nezha WS 因 Origin 校验拒绝升级
            header_up nz-realip {http.CF-Connecting-IP}
            # header_up nz-realip {remote_host}
            transport http {
                read_buffer 16384
            }
            to 127.0.0.1:8008
        }
    }

    # 3) 其它请求 → 像素前台
    handle {
        reverse_proxy 127.0.0.1:8081
    }
}
```

上例假设哪吒后端监听宿主机 `127.0.0.1:8008`。配置 HTTPS 后，访问 `https://status.example.com` 即可。

## Aseprite 素材

安装 Aseprite 后运行：

```bash
aseprite --batch --script scripts/pixel-assets.lua
```

脚本会生成 `public/assets/nezha-console.aseprite` 可编辑源文件及对应 PNG。页面核心视觉由 CSS 像素图形实现，因此缺少 Aseprite CLI 时不会影响构建和运行。


## 开发

推荐使用 Node.js 22.12 或更高版本。首次安装时按锁文件还原依赖。

```bash
npm ci
npm run dev
```

默认代理到 `http://localhost:8008`。通过 `.env.local` 设置 `VITE_API_TARGET` 和可选的 `VITE_WS_TARGET` 可连接其他后端。修改环境变量后需要重启开发服务器。

```dotenv
VITE_API_TARGET=https://status.example.com
VITE_WS_TARGET=wss://status.example.com
# 自签名证书时启用：
# VITE_API_INSECURE=1
```

### 用模拟数据预览

在 Paseo 里启动 `mock` 服务，打开终端打印的地址即可查看模拟节点。也可在安装依赖后直接运行：

```bash
npm run build && npm run mock
```

预览使用构建好的前端、本地模拟 API 和 WebSocket，不需要连接哪吒面板。服务优先绑定 `tailscale0` 的 IPv4 地址，可从有权访问该设备的 Tailscale 客户端打开。Paseo 通过 `PASEO_PORT` 分配端口，服务同时监听 `127.0.0.1` 供健康检查。没有 Tailscale 网卡时仅监听本机。命令行未指定端口时默认使用 `17471`。

修改前端后重新构建并重启服务。模拟数据只用于预览，不包含在 `dist.zip` 中。

## 代码检查与浏览器回归

在本地运行与 GitHub Actions 一致的前端检查。发布构建已包含 `npm run typecheck`，浏览器测试使用构建后的 `dist/` 和模拟 API、WebSocket 数据，不需要连接真实面板。

```bash
npm run lint
npm run build:release
npx playwright install --only-shell chromium
npm run test:visual
```

浏览器测试会自动启动并关闭本地预览，截图保存在 `artifacts/screenshots/`。如需使用本机 Chrome，可在运行测试时设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 为浏览器可执行文件的绝对路径。

GitHub Actions 的 **CI** 工作流只用一台运行器完成代码检查、打包和浏览器回归。日常推送和拉取请求复用运行器预装的 Chrome。浏览器检查失败或手动运行时可下载截图，主分支、版本标签和手动运行还提供通过检查的 `dist.zip`。

推送到 `main` 或推送 `v*` 标签时，CI 通过后才会发布多架构镜像。版本标签还会把同一份 `dist.zip` 附加到 GitHub Release。手动运行 CI 时可勾选 `publish_image` 发布所选分支的镜像，默认关闭。CodeQL 每周独立运行，也可手动触发。

## 构建

```bash
npm run build
npm run build:user-dist
```

Astro 输出单页应用。部署服务器必须把 `/server/*` 等未知路径回退到 `index.html`，仓库中的 `nginx.conf` 已包含该规则。API 和 WebSocket 仍需由外层反向代理转发给哪吒后端。

### 打包内置主题发布文件

```bash
npm ci
npm run build:release
```

命令会在项目根目录生成 `dist.zip` 并校验包结构。哪吒 V1 的内置主题下载脚本要求发布附件必须名为 `dist.zip`，且 ZIP 根目录中必须保留 `dist/`：

```text
dist.zip
└── dist/
    ├── index.html
    ├── favicon.svg
    └── assets/
```

不要进入 `dist/` 后只压缩其内容，否则哪吒官方的自动拉取脚本无法找到顶层 `dist` 目录。
静态资源必须放在 `assets/` 等普通目录中；Go Embed 会忽略名称以 `_` 或 `.` 开头的目录，因此不能使用 Astro 默认的 `_astro/`。

## API

- `GET /api/v1/setting`
- `GET /api/v1/server-group`
- `GET /api/v1/service`
- `GET /api/v1/server/:id/service?period=1d`
- `GET /api/v1/server/:id/metrics?metric=...&period=...`
- `WS /api/v1/ws/server`
