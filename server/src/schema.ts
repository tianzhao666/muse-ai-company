// AI公司 — 数据模型。公司管人：部门/员工/任务/群聊/审批/账本/成果。
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

export const company = sqliteTable("company", {
  id: integer("id").primaryKey(),
  name: text("name").notNull().default("AI公司"),
  typeKey: text("type_key").notNull().default(""),
  typeLabel: text("type_label").notNull().default(""),
  description: text("description").notNull().default(""),
  bossTitle: text("boss_title").notNull().default("主人"),
  secretaryName: text("secretary_name").notNull().default("桃"),
  sop: text("sop").notNull().default(""),
  founded: integer("founded").notNull().default(0),
  // 托管授权：manual=亲批（默认） trusted=托管（秘书在上限内代批，底线四件仍须主人）
  delegationMode: text("delegation_mode", { enum: ["manual", "trusted"] }).notNull().default("manual"),
  delegationTaskLimit: real("delegation_task_limit"), // 单任务预计消耗上限（账本口径 ✦，null=未设）
  delegationDailyLimit: real("delegation_daily_limit"), // 单日代批预计消耗上限（✦，null=未设）
  delegationExpiresAt: ts("delegation_expires_at"), // 到期自动收回亲批，null=长期
  rosterSlimmed: integer("roster_slimmed").notNull().default(0), // 10岗→5岗一次性迁移标记
  currentMeetingId: integer("current_meeting_id"), // 会议室当前打开的会议
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
  updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
});

export const departments = sqliteTable("departments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  color: text("color").notNull().default("#8fa3bf"),
  sort: integer("sort").notNull().default(0),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
});

export const apiConfigs = sqliteTable("api_configs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category", { enum: ["text", "image", "video", "audio"] }).notNull().default("text"),
  baseUrl: text("base_url").notNull().default(""),
  apiKey: text("api_key").notNull().default(""),
  model: text("model").notNull().default(""),
  modelsJson: text("models_json").notNull().default("[]"),
  health: text("health", { enum: ["unknown", "ok", "fail"] }).notNull().default("unknown"),
  healthNote: text("health_note").notNull().default(""),
  checkedAt: ts("checked_at"),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
  updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
});

export const employees = sqliteTable("employees", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  departmentId: integer("department_id"),
  title: text("title").notNull().default(""),
  persona: text("persona").notNull().default(""),
  duties: text("duties").notNull().default(""),
  skills: text("skills").notNull().default(""),
  permissions: text("permissions").notNull().default(""),
  // muse=Muse原生 api=API员工 web=网页平台中转 tool=工具/画布
  channel: text("channel", { enum: ["muse", "api", "web", "tool"] }).notNull().default("muse"),
  category: text("category", { enum: ["text", "image", "video", "audio", "general"] }).notNull().default("general"),
  apiConfigId: integer("api_config_id"),
  platform: text("platform").notNull().default(""),
  color: text("color").notNull().default("#f28ba8"),
  fixed: integer("fixed").notNull().default(0), // 1=Boss 2=秘书 不可删
  roleKey: text("role_key").notNull().default(""), // canvas_admin=画布管理员（改名/改职位也不可切 API）
  suspended: integer("suspended").notNull().default(0),
  memoryNote: text("memory_note").notNull().default(""),
  skillCard: text("skill_card").notNull().default(""), // 专业技能卡（空=用内置默认卡，注入派活/API执行提示词）
  sort: integer("sort").notNull().default(0),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
  updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
});

// 会议会话：每场会议独立，消息/任务/派活归属会议；归档后只读，可恢复继续。
export const meetings = sqliteTable("meetings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull().default(""), // 空=未命名，界面显示日期时间；首条主人指令自动截取
  titleLocked: integer("title_locked").notNull().default(0), // 1=主人改过名/迁移标题，不再自动改
  status: text("status", { enum: ["active", "archived"] }).notNull().default("active"),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
  updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()), // 最后活动
  endedAt: ts("ended_at"),
});

export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  meetingId: integer("meeting_id"), // 来源会议（看板显示来自哪场会议）
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  employeeId: integer("employee_id"),
  status: text("status", { enum: ["preparing", "doing", "review", "done", "blocked"] })
    .notNull()
    .default("preparing"),
  dependsOn: text("depends_on").notNull().default(""), // 逗号分隔任务id
  estimate: text("estimate").notNull().default(""),
  actualCost: text("actual_cost").notNull().default(""),
  result: text("result").notNull().default(""),
  rejectReason: text("reject_reason").notNull().default(""),
  blockReason: text("block_reason").notNull().default(""),
  canvasProject: text("canvas_project").notNull().default(""),
  progressStage: text("progress_stage").notNull().default(""), // 当前生产阶段：三视图/首帧/第2段视频/合成/质检
  sourceMessageId: integer("source_message_id"),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
  updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  meetingId: integer("meeting_id"), // 归属会议，不串场
  senderKind: text("sender_kind", { enum: ["boss", "secretary", "employee", "system"] }).notNull(),
  employeeId: integer("employee_id"),
  senderName: text("sender_name").notNull().default(""),
  content: text("content").notNull(),
  taskId: integer("task_id"),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
});

export const dispatches = sqliteTable("dispatches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  meetingId: integer("meeting_id"), // 来源会议，秘书回写落回本场
  dedupeKey: text("dedupe_key").notNull().unique(),
  messageId: integer("message_id"),
  stage: text("stage").notNull().default("已收到指令"),
  status: text("status", { enum: ["running", "done", "failed", "waiting_approval"] })
    .notNull()
    .default("running"),
  note: text("note").notNull().default(""),
  startedAt: ts("started_at").notNull().$defaultFn(() => new Date()),
  updatedAt: ts("updated_at").$defaultFn(() => new Date()), // 派活心跳：reportWork 每次回写刷新，超时无心跳=可能卡住
  finishedAt: ts("finished_at"),
});

export const approvals = sqliteTable("approvals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["spend", "batch", "publish", "delete", "send", "other"] }).notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  estimate: text("estimate").notNull().default(""),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  decidedBy: text("decided_by", { enum: ["boss", "secretary"] }).notNull().default("boss"), // 代批日志：谁批的
  decisionBasis: text("decision_basis").notNull().default(""), // 代批依据（质检结论/上限核对）
  estimateAmount: real("estimate_amount"), // 从 estimate 解析的预计消耗数值（✦ 口径），无法解析为 null
  taskId: integer("task_id"),
  employeeId: integer("employee_id"),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
  decidedAt: ts("decided_at"),
});

export const ledger = sqliteTable("ledger", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channel: text("channel", { enum: ["muse", "api", "other"] }).notNull().default("muse"),
  label: text("label").notNull(),
  amount: real("amount"),
  note: text("note").notNull().default(""),
  taskId: integer("task_id"),
  employeeId: integer("employee_id"),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
});

export const artifacts = sqliteTable("artifacts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["text", "image", "video", "audio", "doc"] }).notNull().default("text"),
  // 成果库项目展厅：项目归属 + 角色（final成片/segment分段/image图片/process过程资料/history历史版本）
  projectName: text("project_name").notNull().default(""),
  role: text("role", { enum: ["final", "segment", "image", "process", "history"] }).notNull().default("process"),
  sortOrder: integer("sort_order").notNull().default(0), // 分段顺序：第1/2/3段
  duration: text("duration").notNull().default(""), // 时长文案，如 30秒
  title: text("title").notNull(),
  content: text("content").notNull().default(""),
  blobKey: text("blob_key").notNull().default(""),
  url: text("url").notNull().default(""),
  taskId: integer("task_id"),
  employeeId: integer("employee_id"),
  archived: integer("archived").notNull().default(0), // 1=已归档，默认展厅不显示
  archivedAt: ts("archived_at"),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
});

// 会议附件：主人上传的视频/图片/音频/文档/链接，归属会议与消息，历史会议可回看。
// 原件存 blobs（blob_key），附件信息（机器提取：抽帧看图/文本提取，原始素材非结论）存 analysis/extracted_text；
// analysis_status 如实标注 ready=附件信息已备 partial=部分提取 blocked=提取受阻；秘书分诊，需要分析叫探探深挖。
export const messageAttachments = sqliteTable("message_attachments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  meetingId: integer("meeting_id"),
  messageId: integer("message_id"),
  kind: text("kind", { enum: ["image", "video", "audio", "document", "link"] }).notNull(),
  fileName: text("file_name").notNull().default(""),
  mimeType: text("mime_type").notNull().default(""),
  sizeBytes: integer("size_bytes").notNull().default(0),
  blobKey: text("blob_key").notNull().default(""),
  url: text("url").notNull().default(""), // link 类型的外链
  extractedText: text("extracted_text").notNull().default(""), // txt/md/csv 等提取的文本（有界）
  analysis: text("analysis").notNull().default(""), // 附件信息（机器提取：视觉模型看图/抽帧、文本要点摘录）
  analysisStatus: text("analysis_status", { enum: ["ready", "partial", "blocked"] }).notNull().default("partial"),
  analysisNote: text("analysis_note").notNull().default(""), // 提取方式与限制说明，如实标注
  metaJson: text("meta_json").notNull().default("{}"), // durationSec/width/height/frameCount
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
});

// 员工技能绑定：共享技能库（skillLibrary.ts）按员工勾选启用/停用 + 主人自定义技能。
// 某员工无任何行 = 用默认推荐绑定；主人保存过后以行数据为准（enabled=0 即停用不注入）。
// 自定义技能 is_custom=1，name/core_rules 存主人填写内容，skill_key 形如 custom:<随机串>。
export const employeeSkills = sqliteTable("employee_skills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  employeeId: integer("employee_id").notNull(),
  skillKey: text("skill_key").notNull(),
  name: text("name").notNull().default(""), // 自定义技能名；库内技能留空，按 skill_key 查库
  coreRules: text("core_rules").notNull().default(""), // 自定义技能核心规则；库内技能留空
  enabled: integer("enabled").notNull().default(1),
  isCustom: integer("is_custom").notNull().default(0),
  sort: integer("sort").notNull().default(0),
  createdAt: ts("created_at").notNull().$defaultFn(() => new Date()),
  updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()),
});

// 项目级归档：整张项目卡收起（不改单件归档标记，恢复后原样回来）
export const archivedProjects = sqliteTable("archived_projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectName: text("project_name").notNull().unique(),
  archivedAt: ts("archived_at").notNull().$defaultFn(() => new Date()),
});
