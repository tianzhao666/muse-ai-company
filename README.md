# AI公司（Muse AI Company）

一个运行在 [Muse](https://muse.ai) 里的 AI 公司 Space：你是 Boss，Muse 是秘书（桃），负责分诊、派活、催办与汇报；员工是分工明确的 AI 角色。公司管人、画布生产——可与 Muse画布配合，也可单独使用。全部生成默认走部署者自己的 Muse 账号额度，零配置；也可按员工接入第三方云端 API。

> 本仓库已开源，采用 MIT 许可证（见 LICENSE）。仓库不包含任何项目、聊天、媒体、账本、用量数据，也不包含任何 API Key 或账号信息；部署后从空公司开始，数据保存在部署者自己的 Space 里。

## 员工

- **桃（秘书）**：分诊需求、拆任务、派活、催办、汇总汇报。
- **阿编（编剧）**：剧本与 30 秒叙事节拍。
- **镜子（分镜）**：分镜、镜头配方、电影术语、图片写法。
- **布布（画布管理员）**：生成执行与顺序门（Muse 原生）。
- **严严（质检）**：抽帧质检、段内连贯与接缝检查。
- **探探（选题运营）**：选题、封面、附件深度分析简报。

## 功能

- **会议室**：历史与新会议、附件上传（最多 6 个、单文件 25MB、总计 40MB）；秘书先分诊，需深度分析时叫探探出简报，秘书再派活。
- **任务与派活**：任务拆分、指派、进度阶段、心跳催办、续跑。
- **托管审批**：单任务与单日额度上限内自动批准放行；超上限、对外发布、删除、切换 API、对外发送永不代批。
- **成果库**：项目展厅，归档/恢复/删除（删除二次确认，托管不代批）。
- **账本**：自动记录 Muse 消耗；第三方 API 花费手动添加。
- **办公室巡视**：2D 与 3D 办公室视图，看每个员工在做什么。
- **模型路由**：全员默认 Muse 原生零配置；接入 API 后可按员工切换，失败如实报错、不静默回退扣 Muse 额度。文本 API 流式收字与中文超时报错。

## 技能库（可添加 / 更换）

8 项技能库，员工详情里可勾选启用/停用、更换绑定、添加自定义技能并持久保存；派活时只注入该员工已启用、且与本轮任务相关的精简核心规则，停用的绝不注入。默认绑定：阿编[30秒叙事节拍+六段式]、镜子[镜头卡+电影术语+图片写法]、布布[生成执行+六段式]、严严[质检]、探探[封面选题+图片写法]、桃[六段式]。自定义技能与已有技能卡或 30 秒口径冲突时会提示，并以已有技能卡与 30 秒口径为准。

## 30 秒模型适配

适配 Muse 自家最新模型：视频单段约 30 秒一段直出，≤30 秒不拆段，>30 秒才按每段 ≤30 秒分段并尾帧接力；节拍 0–6/6–15/15–24/24–30 秒。图片按新模型分层写法：主体/构图/光线/风格/文字渲染/参考图分工。中文台词短句、画外音/侧脸/字幕承载，避正脸长对白。

## 架构

```
client/src/App.tsx        公司主界面（会议室/任务/成果库/账本/员工）
client/src/Office2D.tsx   2D 办公室巡视
client/src/Office3D.tsx   3D 办公室巡视（three）
server/src/actions.ts     服务端 actions（派活/托管/会议/成果/账本/API）
server/src/skillCards.ts  员工技能卡与模型规则
server/src/skillLibrary.ts 共享技能库（与 Muse画布同一套核心规则）
server/src/presets.ts     预设岗位与制度
drizzle/                  数据库迁移（0001–0013）
space.json                Space 元数据
```

数据模型为 SQLite（Drizzle 迁移建表），媒体存 Space 资产存储，数据库只存引用。

## 部署到 Muse Space

这不是独立网站，而是 Muse 的 TypeScript 全栈 Space，依赖 Muse 运行时提供的 `@hatch/space-sdk` 与生成/推理/Agent/资产存储能力。在自己的 Muse 里新建 TypeScript 全栈 Space，把本仓库文件按原目录放进去（`space.json` 的 slug 改为新 Space 的 slug），构建发布即可；首次打开是空公司。也可以把 PROMPT.md 整份发给自己的 Muse 按规格复刻。

注意：`package.json` 中 `@hatch/space-sdk` 的 `file:` 路径由 Muse 环境提供，脱离 Muse 无法直接安装；不要把数据库、媒体、构建产物提交进仓库（见 .gitignore）。

## 借鉴来源与许可证说明

技能规则为自写改写、未整段复制，来源：Vincentwei1021/video-shotcraft（Apache-2.0，只借镜头配方思路）；masonmosen/muse-video-prompt-skill（MIT，六段式骨架）；smixs/visual-skills（CC BY 4.0，作者 Serge Shima — github.com/smixs/visual-skills，图片/视频写法结构）；Rylaispirit/cinematic-video-prompt-skill（MIT，电影术语分类）；svenkatreddy/universal-video-skills（MIT，通用方法）。未引入别家模型专属语法与需额外账号的技能。运行时依赖遵循各自许可证（React、three、Drizzle ORM、Zod、Tailwind CSS、lucide-react 等多为 MIT）。
