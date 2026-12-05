# 游浪游戏资源发布网站

基于 Vue 3、TypeScript、Element Plus、Cloudflare Workers、Hono 和 D1 的游戏资源发布平台。前端静态资源和 `/api` 由同一个 Worker 托管。

## 已实现能力

- D1 游戏、分类和标签查询，支持搜索、组合筛选与分页。
- 用户注册、登录、退出、会话恢复和密码修改。
- PBKDF2-SHA256 密码哈希、HttpOnly 会话 Cookie、登录失败限流和服务端权限校验。
- 免费/会员下载地址按身份授权，公开响应不包含真实 URL。
- 用户反馈、资源失效提醒、会员付款工单和进度查询。
- 管理后台的游戏/下载地址、分类/标签、用户会员、工单审核和反馈处理。
- 用户管理按角色分组，支持账号/会员筛选、抽屉编辑、批量禁用和批量设置会员；用户、工单和反馈均使用服务端分页。
- 超级管理员身份存于 `users.is_super`；普通管理员只能管理普通用户，任免管理员仅限超级管理员，受保护账号在前后端共同校验。
- R2 游戏封面和正文图片上传，兼容已有 Cloudinary 图片地址。
- Markdown 游戏介绍、实时预览、截图粘贴/拖拽上传、图片放大，以及旧纯文本介绍的转换预览。

## 本地开发

```bash
npm install
npm run db:migrate:local
npm run db:seed:local
```

种子命令只在空的本地数据库执行一次。分别启动 API 和前端：

```bash
npm run dev:api
npm run dev
```

前端运行于 `http://127.0.0.1:5173`，API 运行于 `http://127.0.0.1:8787`，Vite 将 `/api` 代理到 Wrangler。

## 管理员初始化

`0004_user_management.sql` 会一次性将现存、未删除的 `s0xu` 标记为超级管理员。后续鉴权只读取 `is_super`，修改用户名不会改变权限。如果迁移时该账号不存在，先注册账号，再通过 Wrangler 初始化超级管理员（用户名替换成实际值）：

```bash
npx wrangler d1 execute youlun-db --remote --command "UPDATE users SET role = 'admin', is_super = 1, status = 'active' WHERE username = 'your_username'"
```

退出并重新登录后，导航中会出现“管理后台”。普通管理员由超级管理员在用户抽屉中任命。数据库触发器保护超级管理员不被禁用、降级或删除；不要在迁移或仓库中保存默认管理员密码。

## 测试

首次测试前准备本地 D1：

```bash
npm run db:migrate:local
npm run db:seed:local
npm run build
npm run test:e2e
```

Playwright 会自动启动 Wrangler 和 Vite。核心类型检查：

```bash
npm run typecheck
npm run typecheck:api
```

## 生产部署

先执行远程迁移（包含 `0003` Markdown、`0004` 用户管理及 `0005_announcements_and_pinned_games.sql` 公告与游戏置顶迁移）：

```bash
npm run db:migrate:remote
npm run deploy
```

`main` 分支已连接 Cloudflare Workers Builds。每次推送后执行 `npm run build` 和 `npx wrangler deploy`。生产资源配置位于 `wrangler.toml`。

正式站点统一使用 `https://youlang.cc.cd`。所有页面与 API 先经过 Worker，生产环境的 HTTP 请求以 308 跳转至同一地址的 HTTPS，并保留路径与查询参数；HTTPS 响应设置 HSTS。前端入口也会在应用加载前将正式域名的 HTTP 地址转至 HTTPS。开发环境的 localhost、回环地址和本地 HTTP 服务保持可用。

## 图片与 Markdown

- `wrangler.toml` 中的 `MEDIA` 绑定存储桶 `youlang`，`MEDIA_PUBLIC_URL` 为 `https://cdn.youlang.cc.cd`。部署账号需有该桶的访问权限；Worker 通过绑定上传，无需配置 S3 访问密钥。
- `POST /api/admin/uploads/images` 使用登录 Cookie 和管理员权限，接收 `multipart/form-data` 的 `file` 与 `purpose`（`cover` / `content`），返回 `{ ok: true, data: { key, url } }`。
- 支持 JPG、PNG、WebP，每张最多 5 MB。服务端限制实际请求大小并检查文件签名和 MIME；浏览器会按需缩小 JPEG/PNG 大图。
- `wrangler dev` 默认使用本地 R2，上传返回 `/api/media/images/...`；线上返回图片自定义域名。公开图片读取支持 HEAD、ETag 和长期缓存，并跳过会话/D1 查询。
- 图片按随机文件名保存到 `images/cover/` 和 `images/content/`。删除游戏、公告和用户时清理专用 R2 图片，清理前检查其他游戏、公告（包括草稿和归档）及头像引用。失败任务每 5 分钟自动重试，后台显示待清理提示。上传后从未保存的图片仍保留。
- 正文保存在 D1 的 `description`，格式保存在 `description_format`。新建游戏默认 `markdown`，旧数据为 `plain`；旧客户端省略格式字段时，更新操作保留原格式。
- 后台支持编辑/预览、桌面双栏、全屏、上传失败重试；上传期间暂停正文编辑并禁用保存。关闭表单会取消上传，避免结果回填其他游戏。
- 旧介绍可继续直接编辑，或点击“转换为 Markdown”，预览后采用。转换及其他编辑仅在“保存游戏”后持久化。
- Markdown 最多 30000 字符，使用 `markdown-it`（关闭原始 HTML）与 DOMPurify。后台预览和详情共用渲染器、深色主题与手机样式。
- 游戏列表只返回卡片字段，完整介绍及最低配置通过详情接口获取。会员下载地址仍由鉴权接口提供。

相关测试：`npx playwright test tests/e2e/markdown.spec.ts`，建议使用 Node 24（测试使用内置 `node:sqlite`）。测试使用隔离的内存数据库与图片存储替身，覆盖迁移、权限、文件校验、缓存、旧数据编辑和 Markdown 安全渲染。

## 后台永久删除

发布本次删除策略前执行 `npm run db:migrate:remote` 应用 `0006_physical_deletion.sql`，再部署 Worker。迁移会永久清理已有软删除记录及关联数据，移除用户、游戏、分类、标签的 `deleted_at` 字段，并为历史图片创建清理任务。

后台全部删除接口物理删除记录。游戏删除同时清理下载链接、标签关联和相关反馈，释放 slug。用户删除清理会话、工单、反馈及本人或由本人操作的会员变更记录；其他用户记录中的处理人、审核人引用置空。分类和标签需先解除游戏引用，名称及 slug 删除后可重新使用。

D1 触发器在删除事务内记录图片清理任务，R2 清理完成后删除任务。清理期间禁止新增对正在删除图片的引用。图片清理仅覆盖本站上传的 R2 图片；Cloudinary 等外部图片需在对应图床删除，已有 CDN 或浏览器缓存可能继续显示到过期。

## 管理后台编辑与筛选

- 游戏编辑按“基础信息 / 游戏介绍 / 配置要求 / 标签与下载”分为四个页签；切换保留输入和图片上传状态。缺失或无效内容所在页签显示红点，提交时自动定位首个问题。
- 封面提供 16:9 预览、拖拽上传和地址输入；标签以胶囊按钮选择。下载默认显示一行，空白行不保存，部分填写的行必须补全。
- 游戏资源支持搜索名称/Slug，并组合分类、免费/会员和发布状态筛选。接口参数为 `q`、`categoryId`、`resourceType`、`status`、`page`；每页固定 10 条，越界页码自动回退。
- 列表缓存仅在当前后台组件内存中存在，最多 6 页/60 条，30 秒过期；修改游戏、分类标签、删除、手动刷新都会清除相关缓存。离开后台取消请求并释放缓存。

## 公告与游戏置顶

- 新建/编辑游戏的基础信息可设置“置顶游戏”。数据库使用 `games.is_pinned`，公开接口返回 `isPinned`；置顶游戏在筛选结果内优先排序，卡片左上角展示置顶标志。旧客户端更新时省略该字段会保留原值。
- 后台侧栏第二项“公告管理”支持新增、点击标题编辑、删除，以及标题/正文搜索、发布状态和自动弹窗组合筛选；服务端每页 10 条。正文复用游戏 Markdown 编辑器、图片上传与安全渲染，最多 30000 字符。
- 公告状态为草稿、已发布、已归档；公开列表与详情只提供已发布公告。所有公告按 `created_at DESC, id DESC` 排序，修改旧公告不会改变创建时间。
- 进入前台时自动展示最新一条已发布且开启自动弹窗的公告；后台不自动弹出。顶部右侧铃铛可随时手动查看最新已发布公告，并通过“往期公告”分页列表进入详情和返回。
- “本次关闭”在当前页面访问期间生效，站内切页不会再次弹出；刷新或重新进入会重新检查。“本日关闭”按北京时间保存到本浏览器的 localStorage，当天停止自动弹出，铃铛仍可手动打开。浏览器禁止存储时在当前访问期间生效。
- 接口：公开 `/api/announcements`、`/latest`（`popup=1` 只查自动弹窗）及 `/:id`；管理员 `/api/admin/announcements` 和 `/:id` 提供查询与 CRUD，并沿用服务端管理员鉴权。
- 发布前先执行 `npm run db:migrate:remote`，再执行 `npm run deploy`。相关测试：`npx playwright test tests/e2e/announcements.spec.ts`。

## 前端游戏库筛选与分页

- “全部游戏”的筛选放在列表上方：发布年份、资源权限（免费/会员）、分类、标签（多选交集）。年份取游戏当前 `publish_at`，不是新增的游戏发行年份字段。
- `/api/game-filters` 返回可用筛选项；`/api/games` 支持 `q`、`year`、`resourceType`、`category`、`tags`、`page` 和 `pageSize`。每页桌面 20 条、手机 8 条，越界页码回退至最后有效页，切换设备宽度回第一页。
- 公开列表的内存缓存最多 6 页/120 条，30 秒过期；缓存键含全部筛选条件与每页数量，后台内容写入和手动刷新使缓存失效。未缓存私人下载地址和会员数据。
- 从列表进入详情后，返回游戏库恢复原筛选、页码与滚动位置；浏览器后退也等待页面内容就绪后恢复滚动。翻页滚动至结果区，筛选变化保持浏览位置。
- 搜索限制为 80 字符；卡片坏图显示占位，首页与详情加载有超时/取消，首页不自动聚焦搜索框。

## 搜索引擎收录

- 继续使用现有 Vue SPA。Worker 只改写初始 HTML 的标题、简介、canonical 和 robots；游戏正文仍由 Vue 与 API 加载，并未改成 SSR。
- 游戏详情标题自动使用“游戏名称｜游浪”。简介从介绍中提取纯文本，Markdown 标题、链接格式和图片被清理，空介绍使用站点简介；超出 160 个 Unicode 字符时截断并加省略号。无需在后台额外填写。
- 前端成功切页时同步更新 SEO 信息；公开详情加载中保持 index，第一次加载保留服务端已返回的完整 SEO。网络阻断、超时或 5xx 不会改成 noindex，仅详情 API 确认 404 时排除收录；已离开页面的迟到响应不会修改新页面信息。
- `/robots.txt` 标注正式站点的 `/sitemap.xml`。不超过 1000 个游戏时，该文件直接列出首页、游戏库及所有已发布且未删除游戏的网址。超过 1000 个游戏时自动切换为索引，静态公开页在根目录 `/sitemap-pages.xml`，每 1000 个游戏生成一份根目录 `/sitemap-games-N.xml`；子地图与页面具有正确的目录范围。旧 `/sitemaps/` 地址以 308 跳转到对应根目录地址。不包含草稿、下架游戏、个人页面或下载链接。
- sitemap 根据 D1 当前数据动态生成，响应缓存最多 60 秒；游戏的 `lastmod` 使用真实 `updated_at`，不是抓取时间。HTML 使用 `no-store`，避免不同页面共用旧标题。
- 首页、无筛选游戏库、有效分页和已发布详情允许收录；搜索/筛选组合、登录、个人中心、反馈、后台与无效页面设置 `noindex`。这些 HTML 页面不在 robots 中禁止抓取，以便搜索引擎读取 `noindex`。robots 允许 `/api/games`、`/api/game-filters`、`/api/categories`、`/api/tags`，以便 Google 渲染 Vue 正文，其余 API 和下载接口仍禁止抓取。业务 API 自身保持 `X-Robots-Tag: noindex, nofollow`，不会作为网页编入索引。
- canonical 统一到 `https://youlang.cc.cd`，不包含详情追踪参数。公开路由的尾部斜杠以 308 归一化并保留查询参数。缺失/下架/删除的详情和未知页面返回 HTTP 404，前端也显示对应提示。
- Google 和 Bing 的所有权验证文件位于 `public/googled4ad848484c407b4.html`、`public/BingSiteAuth.xml`，Worker 原样提供，不能删改。静态资源配置 `html_handling = "none"` 保留 Google 的 `.html` 文件名，避免 Cloudflare 将验证网址重定向到无后缀地址。

部署后完成以下平台操作（需要登录文件对应的平台账号）：

1. 访问 `https://youlang.cc.cd/googled4ad848484c407b4.html` 和 `https://youlang.cc.cd/BingSiteAuth.xml`，确认可公开访问。
2. 在 [Google Search Console](https://search.google.com/search-console) 选择 `https://youlang.cc.cd/` 的“网址前缀”资源，使用“HTML 文件”方式点击验证。HTML 文件不适用于需要 DNS 验证的“网域”资源。
3. 在 [Bing Webmaster Tools](https://www.bing.com/webmasters/) 为 `https://youlang.cc.cd/` 选择“HTML 元标记 / HTML Meta Tag”验证并点击验证。首页 `<head>` 已添加 `msvalidate.01`，使用桌面 XML 文件中的同一验证码。XML 文件仍可使用且设置 `no-store`，但如果平台提示无法访问 XML，优先改用 HTML 元标记方式。
4. 在两处平台的“站点地图 / Sitemaps”提交 `https://youlang.cc.cd/sitemap.xml`，并检查首页与游戏详情的抓取结果；Google 可使用“网址检查”请求编入索引。

按用户要求不办理百度提交。验证文件部署成功不代表平台验证或收录已经完成；必须在平台账号中执行验证与 sitemap 提交。搜索引擎可能自行改写标题和摘要，基础 SEO 也不保证收录或排名。

相关检查：`npm run build` 与 `npx playwright test tests/e2e/seo.spec.ts`。SEO 测试使用隔离的内存数据库，覆盖动态 sitemap、未发布内容排除、HTML 转义、验证文件、切页和迟到响应。

## 安全说明

- 不要提交 `.env`、`.dev.vars`、Cloudflare 凭据或 R2 S3 访问密钥。
- 下载地址只允许通过鉴权 API 返回，不得加入公开详情或前端源码。
- 新上传统一经过管理员接口；历史 Cloudinary 图片可继续显示，移除旧上传 preset 前应确认没有旧客户端使用。
- 月度会员到期、用户禁用和管理员权限均由 Worker 校验，前端状态不作为授权依据。
