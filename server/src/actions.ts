// AI公司服务端：公司管人。派活经 ctx.agent.spawnTask 派生秘书子进程，
// 结果经 reportWork 回写；API 员工（OpenAI 兼容文本/图片）服务端直连，
// 失败停住报错、绝不静默回退 Muse 额度。
import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, count, desc, eq, inArray, ne } from "drizzle-orm";
import * as schema from "./schema";
import { DEFAULT_SOP, DEPT_COLORS, GENERIC_ROLES, PRESETS, type RoleTemplate } from "./presets";
import { skillCardOf } from "./skillCards";
import {
SKILL_LIBRARY,
SKILL_SOURCES,
defaultSkillKeys,
enabledSkillsText,
librarySkill,
skillConflictWarning,
type EnabledSkill,
} from "./skillLibrary";

type Db = ReturnType<Ctx["db"]>;
const dbOf = (ctx: Ctx) => ctx.db<typeof schema>();
const now = () => new Date();
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

const channelEnum = z.enum(["muse", "api", "web", "tool"]);
const categoryEnum = z.enum(["text", "image", "video", "audio", "general"]);
const taskStatusEnum = z.enum(["preparing", "doing", "review", "done", "blocked"]);

const roleInput = z.object({
  department: z.string().trim().min(1).max(30),
  title: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(20),
  duties: z.string().max(500).default(""),
  skills: z.string().max(300).default(""),
  persona: z.string().max(200).default(""),
  category: categoryEnum.default("general"),
  channel: channelEnum.default("muse"),
  color: z.string().max(20).default("#f28ba8"),
});
const roleOut = roleInput;

async function ensureCompany(db: Db) {
  const rows = await db.select().from(schema.company).limit(1);
  const existing = rows[0];
  if (existing) return existing;
  const [created] = await db
    .insert(schema.company)
    .values({ id: 1, sop: DEFAULT_SOP })
    .returning();
  if (!created) throw new Error("公司初始化失败");
  return created;
}

// ---------- 会议会话 ----------
// 每场会议独立：消息/任务/派活归属会议，秘书上下文只带本场，不串场。
type MeetingRow = typeof schema.meetings.$inferSelect;

async function ensureMeetings(db: Db, comp: CompanyRow): Promise<{ meetings: MeetingRow[]; current: MeetingRow }> {
  let rows = await db.select().from(schema.meetings).orderBy(desc(schema.meetings.updatedAt), desc(schema.meetings.id));
  if (!rows.length) {
    const [created] = await db.insert(schema.meetings).values({ title: "", status: "active" }).returning();
    if (!created) throw new Error("会议初始化失败");
    rows = [created];
  }
  const current = rows.find((m) => m.id === comp.currentMeetingId) ?? rows[0]!;
  if (comp.currentMeetingId !== current.id) {
    await db.update(schema.company).set({ currentMeetingId: current.id }).where(eq(schema.company.id, 1));
    comp.currentMeetingId = current.id;
  }
  // 不自动把无归属记录塞进当前会议：清空消息后保留的任务 meetingId=null 是有意的，
  // 自动归属会让旧任务挂到新会议名下串场。旧数据迁移已在 0005 完成。
  return { meetings: rows, current };
}

async function resolveMeeting(db: Db, preferredId?: number | null): Promise<MeetingRow> {
  const comp = await ensureCompany(db);
  const { meetings, current } = await ensureMeetings(db, comp);
  if (preferredId) {
    const found = meetings.find((m) => m.id === preferredId);
    if (found) return found;
  }
  return current;
}

async function touchMeeting(db: Db, meetingId: number) {
  await db.update(schema.meetings).set({ updatedAt: now() }).where(eq(schema.meetings.id, meetingId));
}

type MessageInsert = typeof schema.messages.$inferInsert;
async function postMessage(db: Db, values: MessageInsert) {
  const meetingId = values.meetingId ?? (await resolveMeeting(db)).id;
  const [row] = await db.insert(schema.messages).values({ ...values, meetingId }).returning();
  await touchMeeting(db, meetingId);
  return row;
}

function autoMeetingTitle(content: string): string {
  const clean = content.replace(/\s+/g, " ").trim();
  return clean.length > 28 ? `${clean.slice(0, 28)}…` : clean;
}

function maskKey(key: string) {
  if (!key) return "";
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 3)}••••${key.slice(-4)}`;
}

type CompanyRow = typeof schema.company.$inferSelect;

// ---------- 托管授权判定 ----------
// 预计消耗统一用账本口径「✦数字」书写（如 ✦120）；解析不到数字视为无法核验。
function parseEstimateAmount(text: string): number | null {
  if (!text) return null;
  const m =
    text.match(/✦\s*(\d+(?:\.\d+)?)/) ??
    text.match(/(\d+(?:\.\d+)?)\s*(?:✦|元|额度|credits?)/i) ??
    text.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
  return m?.[1] ? Number(m[1]) : null;
}

function delegationState(comp: CompanyRow) {
  const expired =
    comp.delegationMode === "trusted" &&
    comp.delegationExpiresAt != null &&
    comp.delegationExpiresAt.getTime() <= Date.now();
  return {
    mode: (comp.delegationMode === "trusted" && !expired ? "trusted" : "manual") as "trusted" | "manual",
    expired,
    taskLimit: comp.delegationTaskLimit,
    dailyLimit: comp.delegationDailyLimit,
    expiresAt: iso(comp.delegationExpiresAt),
  };
}

const BOTTOM_LINE_KINDS = new Set(["publish", "delete", "send"]);

function canAutoApprove(
  comp: CompanyRow,
  kind: string,
  amount: number | null,
  dailyUsed: number,
  titleDetail = "",
): { ok: boolean; reason: string } {
  const d = delegationState(comp);
  if (d.mode !== "trusted") return { ok: false, reason: d.expired ? "托管已到期收回，等主人亲批" : "亲批模式，等主人批准" };
  if (BOTTOM_LINE_KINDS.has(kind)) return { ok: false, reason: "托管底线：发布/删除/对外发送永不代批，等主人批准" };
  // 切换 API 渠道没有专用 kind，秘书常以 other 申报：标题/详情命中即按底线拦截
  if (/(切换|切到|改用|换成).{0,12}(API|渠道|模型供应商)|API\s*渠道切换/i.test(titleDetail))
    return { ok: false, reason: "托管底线：切换 API 渠道永不代批，等主人批准" };
  if (d.taskLimit != null) {
    if (amount == null) return { ok: false, reason: "预计消耗未按 ✦数字 书写、无法核验上限，等主人批准" };
    if (amount > d.taskLimit) return { ok: false, reason: `预计 ✦${amount} 超过单任务上限 ✦${d.taskLimit}，等主人批准` };
  }
  if (d.dailyLimit != null) {
    if (amount == null) return { ok: false, reason: "预计消耗未按 ✦数字 书写、无法核验单日上限，等主人批准" };
    if (dailyUsed + amount > d.dailyLimit)
      return { ok: false, reason: `今日已代批 ✦${dailyUsed}，再批 ✦${amount} 超过单日上限 ✦${d.dailyLimit}，等主人批准` };
  }
  return {
    ok: true,
    reason: `托管授权内代批${amount != null ? `：预计 ✦${amount}` : ""}${d.taskLimit != null ? `，单任务上限 ✦${d.taskLimit}` : ""}${d.dailyLimit != null ? `，今日已代批 ✦${dailyUsed}/单日上限 ✦${d.dailyLimit}` : ""}`,
  };
}

async function delegatedTodayAmount(db: Db): Promise<number> {
  const rows = await db
    .select()
    .from(schema.approvals)
    .where(and(eq(schema.approvals.decidedBy, "secretary"), eq(schema.approvals.status, "approved")));
  const dayKey = (d: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const today = dayKey(new Date());
  return rows
    .filter(
      (a) =>
        a.decidedAt &&
        dayKey(a.decidedAt) === today &&
        // 质检验收代批不是新增花费（钱在批量代批时已计），不重复占用单日上限
        !a.decisionBasis.startsWith("质检结论"),
    )
    .reduce((acc, a) => acc + (a.estimateAmount ?? 0), 0);
}

type EmployeeRow = typeof schema.employees.$inferSelect;
type TaskRow = typeof schema.tasks.$inferSelect;

const STALE_MINUTES = 15;
const staleMinutesOf = (d: Date | null | undefined) =>
  d ? Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000)) : 0;

function deriveStatus(emp: EmployeeRow, tasks: TaskRow[], pendingApprovalEmpIds: Set<number>, secretaryBusy: boolean) {
  if (emp.suspended) return { status: "offline", currentTaskId: null as number | null, currentTaskTitle: "" };
  const mine = tasks.filter((t) => t.employeeId === emp.id);
  const blocked = mine.find((t) => t.status === "blocked");
  if (blocked)
    return {
      status: "blocked",
      currentTaskId: blocked.id,
      currentTaskTitle: blocked.blockReason ? `${blocked.title}（阻塞：${blocked.blockReason}）` : blocked.title,
    };
  const doing = mine.find((t) => t.status === "doing");
  if (doing) {
    const stale = staleMinutesOf(doing.updatedAt);
    const stage = doing.progressStage ? ` · ${doing.progressStage}` : "";
    const staleNote = stale >= STALE_MINUTES ? ` · 已 ${stale} 分钟无进展回报，可能卡住` : "";
    return { status: "working", currentTaskId: doing.id, currentTaskTitle: `${doing.title}${stage}${staleNote}` };
  }
  const review = mine.find((t) => t.status === "review");
  if (review) return { status: "review", currentTaskId: review.id, currentTaskTitle: review.title };
  if (pendingApprovalEmpIds.has(emp.id)) {
    const t = mine.find((x) => x.status === "preparing");
    return { status: "waiting_approval", currentTaskId: t?.id ?? null, currentTaskTitle: t?.title ?? "等待主人批准" };
  }
  if (emp.fixed === 2 && secretaryBusy)
    return { status: "working", currentTaskId: null, currentTaskTitle: "正在处理主人的指令" };
  // 准备中只有真有未完成依赖才叫等上游（如质检等成片）；无依赖的准备中是待启动，
  // 可能是残留/重复任务，不许挂着「等上游」误导主人（布布任务14即此坑）。
  const preparingTasks = mine.filter((t) => t.status === "preparing");
  const waitingUpstream = preparingTasks.find((t) => unfinishedDeps(t.id, t.dependsOn, tasks).length > 0);
  if (waitingUpstream) {
    const deps = unfinishedDeps(waitingUpstream.id, waitingUpstream.dependsOn, tasks)
      .map((d) => `#${d.id}`)
      .join("、");
    return {
      status: "preparing",
      currentTaskId: waitingUpstream.id,
      currentTaskTitle: `等上游${deps}：${waitingUpstream.title}${waitingUpstream.progressStage ? `（${waitingUpstream.progressStage}）` : ""}`,
    };
  }
  const ready = preparingTasks[0];
  if (ready) {
    const stale = staleMinutesOf(ready.updatedAt);
    const staleNote = stale >= STALE_MINUTES ? ` · 已挂 ${stale} 分钟未启动，可能是残留任务，去看板开始/删除` : "";
    return {
      status: "ready",
      currentTaskId: ready.id,
      currentTaskTitle: `待启动：${ready.title}${ready.progressStage ? `（${ready.progressStage}）` : ""}${staleNote}`,
    };
  }
  return { status: "idle", currentTaskId: null, currentTaskTitle: "" };
}

// 依赖未完成时任务只能准备中：质检等成片、合成等分段，顺序门在服务端强制
function unfinishedDeps(taskId: number | null, dependsOn: string, all: TaskRow[]): TaskRow[] {
  const ids = dependsOn
    .split(/[,，\s]+/)
    .map((x) => Number(x.replace(/^#/, "")))
    .filter((n) => Number.isInteger(n) && n > 0 && n !== taskId);
  return ids
    .map((id) => all.find((t) => t.id === id))
    .filter((t): t is TaskRow => !!t && t.status !== "done");
}

// 跨空间媒体：画布相对 blob 路径在公司里打不开，必须如实标注而不是渲染破图
function mediaPlayable(url: string, blobKey: string): boolean {
  if (blobKey) return true;
  return /^(https?:|data:|blob:)/i.test(url.trim());
}

// ---------- 重复回写去重（同一件活被秘书/主代理重复汇报时不重复建卡/记账/代批） ----------
const normalizeTitle = (s: string) => s.trim().replace(/\s+/g, " ").replace(/[：:]\s*/g, "：");
// 项目名归一：去掉（重制20261217）/（重做）/-重制20261217 等版本后缀与标点差异，
// 同一项目不同写法视为同一项目，防成果库双项目卡。
function normalizeProjectName(s: string): string {
  return s
    .trim()
    .replace(/[（(][^）)]*(重制|重做|remake)[^）)]*[）)]/gi, "")
    .replace(/[-—_·\s]*(重制|重做)\s*\d{0,14}\s*$/g, "")
    .replace(/[《》〈〉「」『』【】\s：:·\-—_]/g, "")
    .toLowerCase();
}
// 审批/账本的项目锚点：标题里的《项目名》；批次锚点：第N批（写了才算新一批）
function projectAnchor(text: string): string {
  const m = text.match(/《([^》]{1,80})》/);
  return m?.[1] ? normalizeProjectName(m[1]) : "";
}
function batchAnchor(text: string): string {
  const m = text.match(/第\s*(\d+)\s*批/);
  return m?.[1] ? `batch-${m[1]}` : "";
}
const withinHours = (d: Date | null | undefined, hours: number) =>
  !!d && Date.now() - d.getTime() < hours * 3600000;

// ---------- 会议附件（秘书分诊 → 需要分析叫探探 → 秘书按简报排活） ----------
// 支持范围如实标注：图片/视频/音频/文档原件都存公司文件库可预览下载；
// 附件信息只做平台真能做的机器提取——图片与视频抽帧走视觉模型、txt/md/csv/json 提文本，
// 它是原始素材不是分析结论；深度分析由探探复制原件看图/抽帧/提全文/转写/打开链接完成，
// 做不到标阻塞，绝不假装看过。秘书只分诊（要不要分析、叫谁）与简报后排活，不下深度结论。
const ATTACH_MAX_FILES = 6;
const ATTACH_MAX_FILE_BYTES = 25 * 1024 * 1024; // 单文件 25MB
const ATTACH_MAX_TOTAL_BYTES = 40 * 1024 * 1024; // 一次发送总计 40MB
const ATTACH_EXT_KIND: Record<string, "image" | "video" | "audio" | "document"> = {
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", heic: "image", heif: "image", bmp: "image",
  mp4: "video", mov: "video", webm: "video", m4v: "video",
  mp3: "audio", wav: "audio", m4a: "audio", ogg: "audio", flac: "audio", aac: "audio",
  pdf: "document", txt: "document", md: "document", csv: "document", json: "document", log: "document",
  doc: "document", docx: "document", xls: "document", xlsx: "document", ppt: "document", pptx: "document",
};
const ATTACH_TEXT_EXTS = new Set(["txt", "md", "csv", "json", "log"]);
const attachExt = (fileName: string) => (fileName.split(".").pop() ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
function attachKindOf(fileName: string, mimeType: string): "image" | "video" | "audio" | "document" | null {
  const byExt = ATTACH_EXT_KIND[attachExt(fileName)];
  if (byExt) return byExt;
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  if (mimeType.startsWith("text/") || mimeType === "application/pdf") return "document";
  return null;
}
const fmtBytes = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`;

type AttachmentRow = typeof schema.messageAttachments.$inferSelect;
function attachMeta(row: AttachmentRow): { durationSec: number | null; width: number | null; height: number | null; frameCount: number } {
  try {
    const m = JSON.parse(row.metaJson) as Record<string, unknown>;
    return {
      durationSec: typeof m.durationSec === "number" ? m.durationSec : null,
      width: typeof m.width === "number" ? m.width : null,
      height: typeof m.height === "number" ? m.height : null,
      frameCount: typeof m.frameCount === "number" ? m.frameCount : 0,
    };
  } catch {
    return { durationSec: null, width: null, height: null, frameCount: 0 };
  }
}

// 附件简报：附件信息（机器提取原始素材）+ 原件定位（blob 对象文件 = sha256(blobKey)）。
// 秘书先据此分诊；需要分析时整份转交探探，探探复制原件到工作区核验大小后深挖。
function attachmentBrief(rows: AttachmentRow[]): string {
  if (!rows.length) return "";
  const lines = rows.map((a) => {
    const meta = attachMeta(a);
    const metaBits = [
      meta.durationSec ? `时长约${Math.round(meta.durationSec)}秒` : "",
      meta.width && meta.height ? `${meta.width}×${meta.height}` : "",
      meta.frameCount ? `已抽${meta.frameCount}帧附件信息` : "",
    ].filter(Boolean).join(" · ");
    const head = `- 附件#${a.id}「${a.fileName || a.url}」类型=${a.kind}${a.sizeBytes ? ` 大小=${fmtBytes(a.sizeBytes)}` : ""}${metaBits ? ` ${metaBits}` : ""} 附件信息状态=${a.analysisStatus}${a.analysisNote ? `（${a.analysisNote}）` : ""}`;
    const body = [
      a.analysis ? `  附件信息（机器提取的原始素材，不是分析结论）：${a.analysis.slice(0, 1600)}` : "",
      a.extractedText ? `  提取文本（前8000字）：\n${a.extractedText.slice(0, 8000)}` : "",
      a.kind === "link" && a.url ? `  链接：${a.url}（需要分析时由探探用浏览器工具真实打开核查，打不开如实标阻塞，不许凭标题编）` : "",
      a.blobKey
        ? `  原件定位：公司空间 slug=aigong-si，blobKey=${a.blobKey}；对象文件在 ~/workspace/ts-spaces/aigong-si/blobs/objects/<sha256(blobKey)的前2位>/<sha256(blobKey)>。探探分析时先把它复制到工作区并改回扩展名 .${attachExt(a.fileName) || "bin"}、核验字节数=${a.sizeBytes}，再用读图/ffmpeg抽帧/文档提取/音频转写工具深挖；复制不到或工具处理不了就把分析卡标 blocked 写清原因，绝不许只凭文件名/附件信息假装看过原件。完整提取文本与附件信息也可调本空间 getAttachment 动作（id=${a.id}）复核。`
        : "",
    ].filter(Boolean).join("\n");
    return body ? `${head}\n${body}` : head;
  });
  return `主人随指令上传的附件（秘书先分诊：只依据指令与附件信息判断要不要分析；需要分析时把本简报整份转交探探，深度分析结论由探探出，秘书不下结论）：\n${lines.join("\n")}`;
}

const ATTACH_ROUTING_RULE = `16. 附件分诊与分析分工（主人上传视频/图片/音频/文档/链接，或指令引用本场附件时严格执行；无附件的普通指令维持原路由）：
第一棒秘书分诊：你先接收指令与附件，只看主人指令、附件类型/大小/时长与附件信息（机器提取的原始素材）做初步判断——这件事需不需要先分析内容。分诊只下「要不要分析、叫谁」的判断，不写深度分析结论（内容结构、风格、卖点、节奏好坏等一律不是你的结论，不许把附件信息当自己的分析转述）。
需要分析时叫探探：模仿/参考/拆解/提炼/判断内容、只传附件没写指令、或不看懂内容就没法派活的，都算需要分析（拿不准就叫探探）。顺序严格三步、分别用 reportWork 回写，不许合并成一步：①秘书分诊回写：stage=「秘书分诊：叫探探分析附件」，并发一条秘书分诊消息（收到什么附件、为什么需要分析、叫探探先分析、简报出来前下游不开工）；此时不建下游卡。②探探分析：建探探附件分析卡（标题「探探附件分析：<附件名或主题>」，employeeId=探探，status=doing）并真实完成分析——图片看图、视频抽帧看结构节奏与声音、文档提炼全文、音频转写、链接真实打开核查；按附件简报的原件定位复制原件深挖，复制/解析失败把分析卡标 blocked 写清原因，绝不凭文件名/附件信息假装看过。探探以本人身份（senderKind=employee、employeeId=探探id）汇报分析简报：逐附件写内容概述/结构与节奏/风格/画面文字/可借鉴元素/风险与禁用项，末尾给后续分工建议（建议派给谁、做什么、依赖顺序、理由）；简报同时写进分析卡 result 并存一份 process 成果。分析卡是内部交接件，简报交付后标 done，不进待验收卡住下游。③秘书按简报排活：简报出来后你再根据简报与主人意图建下游卡（如阿编改编剧本、镜子按30秒单段拆时间轴分镜（>30秒才标段间接点）、布布带参考进 Muse画布生产、严严拿成片与参考对比质检），dependsOn 写探探分析卡 id 及彼此依赖，任务说明注明依据探探简报哪一条；最后以秘书身份汇总，引用分析结论注明「探探简报认为…」。下游不许在探探分析前先建好装忙，也不许绕过简报凭自己判断排活。
不需要分析时秘书直接安排：主人已明确用途与去向、且不依赖内容判断的简单附件/指令（如存档、转交指定员工、按已给参数直接生产），分诊后直接派活，不惊动探探；秘书消息一句话说明为什么不用分析。
边界：秘书不亲自做深度分析、不冒充探探发言。探探不存在或停职时，指派技能最接近的调研/运营岗做分析并在分诊消息里说明，仍不许秘书自己分析。探探若被主人切为 API 渠道，按 API 员工规则把附件简报转交 runApiEmployee 真实执行，简报须注明 API 文本模型未直接看原件的限制，不冒充看过。模仿只借结构、节奏、镜头语言与风格，不复制受保护的台词、歌词、人物肖像与品牌元素，改编成原创内容并在简报/汇报里说明借了什么、改了什么。涉及批量生成/花钱仍走审批门，不要擅自大批量开工。`;

// ---------- 员工技能绑定（共享技能库 + 自定义技能） ----------

type EmployeeSkillRow = typeof schema.employeeSkills.$inferSelect;

async function loadSkillRowsByEmployee(db: Db): Promise<Map<number, EmployeeSkillRow[]>> {
  const rows = await db
    .select()
    .from(schema.employeeSkills)
    .orderBy(asc(schema.employeeSkills.sort), asc(schema.employeeSkills.id));
  const byEmp = new Map<number, EmployeeSkillRow[]>();
  for (const row of rows) {
    const list = byEmp.get(row.employeeId) ?? [];
    list.push(row);
    byEmp.set(row.employeeId, list);
  }
  return byEmp;
}

/** 已启用技能（注入用）：无绑定行=默认推荐套；有行以保存的勾选为准，停用的不带。 */
function resolveEnabledSkills(emp: EmployeeRow, rows: EmployeeSkillRow[] | undefined): EnabledSkill[] {
  if (!rows?.length) {
    return defaultSkillKeys(emp)
      .map((key) => librarySkill(key))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((s) => ({ key: s.key, name: s.name, coreRules: s.coreRules, isCustom: false }));
  }
  const out: EnabledSkill[] = [];
  for (const row of rows) {
    if (!row.enabled) continue;
    if (row.isCustom) {
      if (row.name.trim() && row.coreRules.trim())
        out.push({ key: row.skillKey, name: row.name, coreRules: row.coreRules, isCustom: true });
    } else {
      const lib = librarySkill(row.skillKey);
      if (lib) out.push({ key: lib.key, name: lib.name, coreRules: lib.coreRules, isCustom: false });
    }
  }
  return out;
}

/** 技能卡 + 已启用技能精简核心规则（派活/API 执行注入用）。 */
function skillCardWithSkills(emp: EmployeeRow, rows: EmployeeSkillRow[] | undefined): string {
  const card = skillCardOf(emp);
  const skillsText = enabledSkillsText(resolveEnabledSkills(emp, rows));
  if (!skillsText) return card;
  return card ? `${card}\n\n${skillsText}` : skillsText;
}

async function loadState(ctx: Ctx) {
  const db = dbOf(ctx);
  const comp = await ensureCompany(db);
  const { meetings: meetingRows, current: currentMeeting } = await ensureMeetings(db, comp);
  const [depts, emps, openTaskRows, doneTaskRows, msgRows, pendingApprovalRows, recentApprovalRows, ledgerRows, ledgerAll, artifactRows, apiRows, activeDispatchRows, recentDispatchRows, msgCounts, taskCounts, empTaskCounts, archivedProjectRows, attachmentRows] =
    await Promise.all([
      db.select().from(schema.departments).orderBy(asc(schema.departments.sort), asc(schema.departments.id)),
      db.select().from(schema.employees).orderBy(asc(schema.employees.sort), asc(schema.employees.id)),
      // 未完成任务全量（状态判定/依赖门不能被截断），已完成只带最近 200 个上看板
      db.select().from(schema.tasks).where(ne(schema.tasks.status, "done")).orderBy(desc(schema.tasks.updatedAt)),
      db.select().from(schema.tasks).where(eq(schema.tasks.status, "done")).orderBy(desc(schema.tasks.updatedAt)).limit(200),
      // 只加载当前会议的消息，历史会议切换时再加载该场完整记录
      db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.meetingId, currentMeeting.id))
        .orderBy(desc(schema.messages.id))
        .limit(300),
      // 待批审批全量（旧待批不能被最近100条挤掉变成看不见批不了），已决只带最近100
      db.select().from(schema.approvals).where(eq(schema.approvals.status, "pending")).orderBy(desc(schema.approvals.id)),
      db.select().from(schema.approvals).where(ne(schema.approvals.status, "pending")).orderBy(desc(schema.approvals.id)).limit(100),
      db.select().from(schema.ledger).orderBy(desc(schema.ledger.id)).limit(150),
      db.select({ channel: schema.ledger.channel, amount: schema.ledger.amount }).from(schema.ledger),
      db.select().from(schema.artifacts).orderBy(desc(schema.artifacts.id)).limit(500),
      db.select().from(schema.apiConfigs).orderBy(asc(schema.apiConfigs.id)),
      // 在途派活全量（卡住的旧派活不能被新派活挤出阶段条），历史只带最近20
      db.select().from(schema.dispatches).where(ne(schema.dispatches.status, "done")).orderBy(desc(schema.dispatches.id)),
      db.select().from(schema.dispatches).orderBy(desc(schema.dispatches.id)).limit(20),
      db.select({ meetingId: schema.messages.meetingId, n: count() }).from(schema.messages).groupBy(schema.messages.meetingId),
      db.select({ meetingId: schema.tasks.meetingId, n: count() }).from(schema.tasks).groupBy(schema.tasks.meetingId),
      db
        .select({ employeeId: schema.tasks.employeeId, status: schema.tasks.status, n: count() })
        .from(schema.tasks)
        .groupBy(schema.tasks.employeeId, schema.tasks.status),
      db.select().from(schema.archivedProjects).orderBy(desc(schema.archivedProjects.archivedAt)),
      // 当前会议的附件（随消息展示，历史会议切换时加载该场附件）
      db
        .select()
        .from(schema.messageAttachments)
        .where(eq(schema.messageAttachments.meetingId, currentMeeting.id))
        .orderBy(asc(schema.messageAttachments.id))
        .limit(300),
    ]);
  const skillRowsByEmp = await loadSkillRowsByEmployee(db);
  const taskRows = [...openTaskRows, ...doneTaskRows].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  const approvalRows = [...pendingApprovalRows, ...recentApprovalRows].sort((a, b) => b.id - a.id);
  const dispatchById = new Map([...activeDispatchRows, ...recentDispatchRows].map((d) => [d.id, d]));
  const dispatchRows = [...dispatchById.values()].sort((a, b) => b.id - a.id);
  const ledgerTotals = (["muse", "api", "other"] as const).map((ch) => {
    const rows = ledgerAll.filter((l) => l.channel === ch);
    return { channel: ch, count: rows.length, amountSum: rows.reduce((acc, l) => acc + (l.amount ?? 0), 0) };
  });
  const meetingTitleById = new Map(meetingRows.map((m) => [m.id, m.title]));
  const msgCountByMeeting = new Map(msgCounts.map((r) => [r.meetingId, r.n]));
  const taskCountByMeeting = new Map(taskCounts.map((r) => [r.meetingId, r.n]));
  const pendingEmpIds = new Set(
    approvalRows.filter((a) => a.status === "pending" && a.employeeId != null).map((a) => a.employeeId as number),
  );
  // 秘书忙碌只认有心跳的派活：超时无回写的 running 是卡住，不是忙
  const secretaryBusy = dispatchRows.some(
    (d) => d.status === "running" && staleMinutesOf(d.updatedAt ?? d.startedAt) < STALE_MINUTES,
  );
  const delegation = delegationState(comp);
  const delegatedToday = await delegatedTodayAmount(db);
  const artifactsOut = await Promise.all(
    artifactRows.map(async (a) => ({
      id: a.id,
      kind: a.kind,
      projectName: a.projectName,
      role: a.role,
      sortOrder: a.sortOrder,
      duration: a.duration,
      title: a.title,
      content: a.content,
      url: a.blobKey ? await ctx.blobs.getUrl(a.blobKey).catch(() => a.url) : a.url,
      urlPlayable: mediaPlayable(a.url, a.blobKey),
      urlNote:
        a.url && !mediaPlayable(a.url, a.blobKey)
          ? "媒体在 Muse画布项目里，公司内是跨空间相对路径打不开；去画布查看，或让布布把文件转存回成果库"
          : "",
      taskId: a.taskId,
      employeeId: a.employeeId,
      archived: a.archived === 1,
      archivedAt: iso(a.archivedAt),
      createdAt: iso(a.createdAt) ?? "",
    })),
  );
  const attachmentsOut = await Promise.all(
    attachmentRows.map(async (a) => {
      const meta = attachMeta(a);
      return {
        id: a.id,
        meetingId: a.meetingId,
        messageId: a.messageId,
        kind: a.kind,
        fileName: a.fileName,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        url: a.blobKey ? await ctx.blobs.getUrl(a.blobKey).catch(() => "") : a.url,
        analysis: a.analysis,
        analysisStatus: a.analysisStatus,
        analysisNote: a.analysisNote,
        extractedTextPreview: a.extractedText.slice(0, 2000),
        durationSec: meta.durationSec,
        width: meta.width,
        height: meta.height,
        frameCount: meta.frameCount,
        createdAt: iso(a.createdAt) ?? "",
      };
    }),
  );
  return {
    company: {
      name: comp.name,
      typeKey: comp.typeKey,
      typeLabel: comp.typeLabel,
      description: comp.description,
      bossTitle: comp.bossTitle,
      secretaryName: comp.secretaryName,
      sop: comp.sop,
      founded: comp.founded === 1,
      delegation: { ...delegation, delegatedToday },
    },
    presets: PRESETS.map((p) => ({ key: p.key, label: p.label, tagline: p.tagline, roleCount: p.roles.length })),
    skillLibrary: SKILL_LIBRARY.map((s) => ({ key: s.key, name: s.name, desc: s.desc, coreRules: s.coreRules, source: s.source })),
    skillSources: SKILL_SOURCES,
    currentMeetingId: currentMeeting.id,
    meetings: meetingRows.map((m) => ({
      id: m.id,
      title: m.title,
      status: m.status,
      messageCount: msgCountByMeeting.get(m.id) ?? 0,
      taskCount: taskCountByMeeting.get(m.id) ?? 0,
      createdAt: iso(m.createdAt) ?? "",
      updatedAt: iso(m.updatedAt) ?? "",
      endedAt: iso(m.endedAt),
    })),
    departments: depts.map((d) => ({ id: d.id, name: d.name, color: d.color, sort: d.sort })),
    employees: emps.map((e) => {
      const derived = deriveStatus(e, taskRows, pendingEmpIds, secretaryBusy);
      return {
        id: e.id,
        name: e.name,
        departmentId: e.departmentId,
        title: e.title,
        persona: e.persona,
        duties: e.duties,
        skills: e.skills,
        permissions: e.permissions,
        channel: e.channel,
        category: e.category,
        apiConfigId: e.apiConfigId,
        platform: e.platform,
        color: e.color,
        fixed: e.fixed,
        roleKey: e.roleKey,
        suspended: e.suspended === 1,
        memoryNote: e.memoryNote,
        skillCard: skillCardOf(e),
        skillCardCustom: e.skillCard.trim().length > 0,
        // 技能绑定：无绑定行时 enabledSkillKeys=默认推荐套、skillsCustomized=false
        enabledSkillKeys: resolveEnabledSkills(e, skillRowsByEmp.get(e.id))
          .filter((s) => !s.isCustom)
          .map((s) => s.key),
        customSkills: (skillRowsByEmp.get(e.id) ?? [])
          .filter((r) => r.isCustom)
          .map((r) => ({ id: r.id, key: r.skillKey, name: r.name, coreRules: r.coreRules, enabled: r.enabled === 1 })),
        skillsCustomized: (skillRowsByEmp.get(e.id)?.length ?? 0) > 0,
        recommendedSkillKeys: defaultSkillKeys(e),
        status: derived.status,
        currentTaskId: derived.currentTaskId,
        currentTaskTitle: derived.currentTaskTitle,
        taskCounts: {
          preparing: empTaskCounts.find((r) => r.employeeId === e.id && r.status === "preparing")?.n ?? 0,
          doing: empTaskCounts.find((r) => r.employeeId === e.id && r.status === "doing")?.n ?? 0,
          review: empTaskCounts.find((r) => r.employeeId === e.id && r.status === "review")?.n ?? 0,
          done: empTaskCounts.find((r) => r.employeeId === e.id && r.status === "done")?.n ?? 0,
          blocked: empTaskCounts.find((r) => r.employeeId === e.id && r.status === "blocked")?.n ?? 0,
        },
      };
    }),
    tasks: taskRows.map((t) => ({
      id: t.id,
      meetingId: t.meetingId,
      meetingTitle: t.meetingId ? (meetingTitleById.get(t.meetingId) ?? "") : "",
      title: t.title,
      description: t.description,
      employeeId: t.employeeId,
      status: t.status,
      dependsOn: t.dependsOn,
      estimate: t.estimate,
      actualCost: t.actualCost,
      result: t.result,
      rejectReason: t.rejectReason,
      blockReason: t.blockReason,
      canvasProject: t.canvasProject,
      progressStage: t.progressStage,
      staleMinutes: t.status === "doing" ? staleMinutesOf(t.updatedAt) : 0,
      unfinishedDeps: unfinishedDeps(t.id, t.dependsOn, taskRows).map((d) => `#${d.id}「${d.title}」`),
      createdAt: iso(t.createdAt) ?? "",
      updatedAt: iso(t.updatedAt) ?? "",
    })),
    messages: msgRows
      .slice()
      .reverse()
      .map((m) => ({
        id: m.id,
        meetingId: m.meetingId,
        senderKind: m.senderKind,
        employeeId: m.employeeId,
        senderName: m.senderName,
        content: m.content,
        taskId: m.taskId,
        createdAt: iso(m.createdAt) ?? "",
      })),
    approvals: approvalRows.map((a) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      detail: a.detail,
      estimate: a.estimate,
      estimateAmount: a.estimateAmount,
      status: a.status,
      decidedBy: a.decidedBy,
      decisionBasis: a.decisionBasis,
      taskId: a.taskId,
      employeeId: a.employeeId,
      createdAt: iso(a.createdAt) ?? "",
      decidedAt: iso(a.decidedAt),
    })),
    ledgerTotals,
    ledger: ledgerRows.map((l) => ({
      id: l.id,
      channel: l.channel,
      label: l.label,
      amount: l.amount,
      note: l.note,
      taskId: l.taskId,
      employeeId: l.employeeId,
      createdAt: iso(l.createdAt) ?? "",
    })),
    artifacts: artifactsOut,
    archivedProjects: archivedProjectRows.map((p) => ({
      projectName: p.projectName,
      archivedAt: iso(p.archivedAt) ?? "",
    })),
    apiConfigs: apiRows.map((c) => ({
      id: c.id,
      name: c.name,
      category: c.category,
      baseUrl: c.baseUrl,
      keyMasked: maskKey(c.apiKey),
      hasKey: c.apiKey.length > 0,
      model: c.model,
      models: safeParseModels(c.modelsJson),
      health: c.health,
      healthNote: c.healthNote,
      checkedAt: iso(c.checkedAt),
    })),
    attachments: attachmentsOut,
    messagesTruncated: msgRows.length >= 300,
    dispatches: dispatchRows.map((d) => ({
      id: d.id,
      meetingId: d.meetingId,
      stage: d.stage,
      status: d.status,
      note: d.note,
      startedAt: iso(d.startedAt) ?? "",
      updatedAt: iso(d.updatedAt ?? d.startedAt) ?? "",
      staleMinutes: d.status === "running" ? staleMinutesOf(d.updatedAt ?? d.startedAt) : 0,
      finishedAt: iso(d.finishedAt),
    })),
  };
}

function safeParseModels(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const stateResponse = z.object({
  company: z.object({
    name: z.string(),
    typeKey: z.string(),
    typeLabel: z.string(),
    description: z.string(),
    bossTitle: z.string(),
    secretaryName: z.string(),
    sop: z.string(),
    founded: z.boolean(),
    delegation: z.object({
      mode: z.enum(["manual", "trusted"]),
      expired: z.boolean(),
      taskLimit: z.number().nullable(),
      dailyLimit: z.number().nullable(),
      expiresAt: z.string().nullable(),
      delegatedToday: z.number(),
    }),
  }),
  presets: z.array(z.object({ key: z.string(), label: z.string(), tagline: z.string(), roleCount: z.number() })),
  skillLibrary: z.array(
    z.object({ key: z.string(), name: z.string(), desc: z.string(), coreRules: z.string(), source: z.string() }),
  ),
  skillSources: z.string(),
  currentMeetingId: z.number(),
  meetings: z.array(
    z.object({
      id: z.number(),
      title: z.string(),
      status: z.enum(["active", "archived"]),
      messageCount: z.number(),
      taskCount: z.number(),
      createdAt: z.string(),
      updatedAt: z.string(),
      endedAt: z.string().nullable(),
    }),
  ),
  departments: z.array(z.object({ id: z.number(), name: z.string(), color: z.string(), sort: z.number() })),
  employees: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      departmentId: z.number().nullable(),
      title: z.string(),
      persona: z.string(),
      duties: z.string(),
      skills: z.string(),
      permissions: z.string(),
      channel: channelEnum,
      category: categoryEnum,
      apiConfigId: z.number().nullable(),
      platform: z.string(),
      color: z.string(),
      fixed: z.number(),
      roleKey: z.string(),
      suspended: z.boolean(),
      memoryNote: z.string(),
      skillCard: z.string(),
      skillCardCustom: z.boolean(),
      enabledSkillKeys: z.array(z.string()),
      customSkills: z.array(
        z.object({ id: z.number(), key: z.string(), name: z.string(), coreRules: z.string(), enabled: z.boolean() }),
      ),
      skillsCustomized: z.boolean(),
      recommendedSkillKeys: z.array(z.string()),
      status: z.string(),
      currentTaskId: z.number().nullable(),
      currentTaskTitle: z.string(),
      taskCounts: z.object({ preparing: z.number(), doing: z.number(), review: z.number(), done: z.number(), blocked: z.number() }),
    }),
  ),
  tasks: z.array(
    z.object({
      id: z.number(),
      meetingId: z.number().nullable(),
      meetingTitle: z.string(),
      title: z.string(),
      description: z.string(),
      employeeId: z.number().nullable(),
      status: taskStatusEnum,
      dependsOn: z.string(),
      estimate: z.string(),
      actualCost: z.string(),
      result: z.string(),
      rejectReason: z.string(),
      blockReason: z.string(),
      canvasProject: z.string(),
      progressStage: z.string(),
      staleMinutes: z.number(),
      unfinishedDeps: z.array(z.string()),
      createdAt: z.string(),
      updatedAt: z.string(),
    }),
  ),
  messages: z.array(
    z.object({
      id: z.number(),
      meetingId: z.number().nullable(),
      senderKind: z.enum(["boss", "secretary", "employee", "system"]),
      employeeId: z.number().nullable(),
      senderName: z.string(),
      content: z.string(),
      taskId: z.number().nullable(),
      createdAt: z.string(),
    }),
  ),
  approvals: z.array(
    z.object({
      id: z.number(),
      kind: z.enum(["spend", "batch", "publish", "delete", "send", "other"]),
      title: z.string(),
      detail: z.string(),
      estimate: z.string(),
      estimateAmount: z.number().nullable(),
      status: z.enum(["pending", "approved", "rejected"]),
      decidedBy: z.enum(["boss", "secretary"]),
      decisionBasis: z.string(),
      taskId: z.number().nullable(),
      employeeId: z.number().nullable(),
      createdAt: z.string(),
      decidedAt: z.string().nullable(),
    }),
  ),
  ledgerTotals: z.array(
    z.object({ channel: z.enum(["muse", "api", "other"]), count: z.number(), amountSum: z.number() }),
  ),
  ledger: z.array(
    z.object({
      id: z.number(),
      channel: z.enum(["muse", "api", "other"]),
      label: z.string(),
      amount: z.number().nullable(),
      note: z.string(),
      taskId: z.number().nullable(),
      employeeId: z.number().nullable(),
      createdAt: z.string(),
    }),
  ),
  artifacts: z.array(
    z.object({
      id: z.number(),
      kind: z.enum(["text", "image", "video", "audio", "doc"]),
      projectName: z.string(),
      role: z.enum(["final", "segment", "image", "process", "history"]),
      sortOrder: z.number(),
      duration: z.string(),
      title: z.string(),
      content: z.string(),
      url: z.string(),
      urlPlayable: z.boolean(),
      urlNote: z.string(),
      taskId: z.number().nullable(),
      employeeId: z.number().nullable(),
      archived: z.boolean(),
      archivedAt: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
  archivedProjects: z.array(z.object({ projectName: z.string(), archivedAt: z.string() })),
  apiConfigs: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      category: z.enum(["text", "image", "video", "audio"]),
      baseUrl: z.string(),
      keyMasked: z.string(),
      hasKey: z.boolean(),
      model: z.string(),
      models: z.array(z.string()),
      health: z.enum(["unknown", "ok", "fail"]),
      healthNote: z.string(),
      checkedAt: z.string().nullable(),
    }),
  ),
  attachments: z.array(
    z.object({
      id: z.number(),
      meetingId: z.number().nullable(),
      messageId: z.number().nullable(),
      kind: z.enum(["image", "video", "audio", "document", "link"]),
      fileName: z.string(),
      mimeType: z.string(),
      sizeBytes: z.number(),
      url: z.string(),
      analysis: z.string(),
      analysisStatus: z.enum(["ready", "partial", "blocked"]),
      analysisNote: z.string(),
      extractedTextPreview: z.string(),
      durationSec: z.number().nullable(),
      width: z.number().nullable(),
      height: z.number().nullable(),
      frameCount: z.number(),
      createdAt: z.string(),
    }),
  ),
  messagesTruncated: z.boolean(),
  dispatches: z.array(
    z.object({
      id: z.number(),
      meetingId: z.number().nullable(),
      stage: z.string(),
      status: z.enum(["running", "done", "failed", "waiting_approval"]),
      note: z.string(),
      startedAt: z.string(),
      updatedAt: z.string(),
      staleMinutes: z.number(),
      finishedAt: z.string().nullable(),
    }),
  ),
});

async function createRoles(db: Db, roles: RoleTemplate[]) {
  const existingDepts = await db.select().from(schema.departments);
  const deptByName = new Map(existingDepts.map((d) => [d.name, d.id]));
  let sort = existingDepts.length;
  for (const role of roles) {
    if (!deptByName.has(role.department)) {
      const [dept] = await db
        .insert(schema.departments)
        .values({ name: role.department, color: DEPT_COLORS[sort % DEPT_COLORS.length] ?? "#8fa3bf", sort })
        .returning();
      if (dept) deptByName.set(role.department, dept.id);
      sort += 1;
    }
  }
  const existingEmps = await db.select().from(schema.employees);
  let empSort = existingEmps.length;
  let added = 0;
  for (const role of roles) {
    // 同名同职位已在职就不重复招（追加岗位连点/重复推荐不刷出双胞胎员工）
    const dup =
      existingEmps.some((e) => e.name === role.name && e.title === role.title) ||
      (role.title === "画布管理员" && existingEmps.some((e) => e.roleKey === "canvas_admin"));
    if (dup) continue;
    const [row] = await db
      .insert(schema.employees)
      .values({
        name: role.name,
        departmentId: deptByName.get(role.department) ?? null,
        title: role.title,
        persona: role.persona,
        duties: role.duties,
        skills: role.skills,
        // 默认模型一律 Muse 原生；类别只是工种，API 由主人在接入后主动切换
        channel: "muse" as const,
        category: role.category,
        color: role.color,
        roleKey: role.title === "画布管理员" ? "canvas_admin" : "",
        skillCard: "", // 空=用内置默认技能卡，主人定制后才存自定义版
        sort: empSort,
      })
      .returning();
    if (row) existingEmps.push(row);
    empSort += 1;
    added += 1;
  }
  return added;
}

// ---------- 秘书派活 ----------

async function rosterText(db: Db) {
  const [depts, emps, skillRowsByEmp] = await Promise.all([
    db.select().from(schema.departments),
    db.select().from(schema.employees).orderBy(asc(schema.employees.sort)),
    loadSkillRowsByEmployee(db),
  ]);
  const deptName = new Map(depts.map((d) => [d.id, d.name]));
  return emps
    .map((e) => {
      const tag = e.fixed === 1 ? "（Boss）" : e.fixed === 2 ? "（秘书）" : e.suspended ? "（停职）" : "";
      const channel =
        e.channel === "muse"
          ? "Muse原生（默认模型）"
          : e.channel === "api"
            ? `API员工/${e.category}`
            : e.channel === "web"
              ? `网页平台中转/${e.platform || "未填平台"}`
              : "工具/画布";
      const boundSkills = resolveEnabledSkills(e, skillRowsByEmp.get(e.id)).map((s) => s.name).join("、");
      return `- id=${e.id} ${e.name}${tag}｜${deptName.get(e.departmentId ?? -1) ?? "无部门"}·${e.title}｜渠道:${channel}｜职责:${e.duties || "未填"}｜技能:${e.skills || "未填"}｜已启用绑定技能:${boundSkills || "无"}${e.memoryNote ? `｜工作记忆:${e.memoryNote}` : ""}`;
    })
    .join("\n");
}

async function spawnSecretary(
  ctx: Ctx,
  opts: {
    dispatchId: number;
    dedupeKey: string;
    instruction: string;
    mentionNote: string;
    meetingId?: number | null;
    attachmentIds?: number[];
  },
) {
  const db = dbOf(ctx);
  const comp = await ensureCompany(db);
  const meeting = await resolveMeeting(db, opts.meetingId);
  // 秘书上下文只带本场会议最近消息，绝不串其他会议
  const recentMsgs = await db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.meetingId, meeting.id))
    .orderBy(desc(schema.messages.id))
    .limit(12);
  const meetingContext = recentMsgs
    .slice()
    .reverse()
    .map((m) => `${m.senderName}：${m.content.slice(0, 300)}`)
    .join("\n");
  // 附件简报：本次新上传的必带；后续指令提到附件/模仿/参考时带本场最近附件，方便「模仿刚才那个视频」
  let attachRows: AttachmentRow[] = [];
  if (opts.attachmentIds?.length) {
    const all = await db
      .select()
      .from(schema.messageAttachments)
      .where(eq(schema.messageAttachments.meetingId, meeting.id))
      .orderBy(asc(schema.messageAttachments.id));
    attachRows = all.filter((a) => opts.attachmentIds!.includes(a.id));
  } else if (/附件|上传|模仿|参考|刚才|这个视频|这张图|这段|这份|链接/.test(opts.instruction)) {
    attachRows = (
      await db
        .select()
        .from(schema.messageAttachments)
        .where(eq(schema.messageAttachments.meetingId, meeting.id))
        .orderBy(desc(schema.messageAttachments.id))
        .limit(4)
    ).reverse();
  }
  const attachBrief = attachmentBrief(attachRows);
  const roster = await rosterText(db);
  const allEmps = await db.select().from(schema.employees).orderBy(asc(schema.employees.sort));
  const skillRowsByEmp = await loadSkillRowsByEmployee(db);
  // 技能卡 + 该员工已启用技能的精简核心规则一起注入；停用的技能不注入
  const skillCardsText = allEmps
    .filter((e) => e.fixed !== 1 && !e.suspended)
    .map((e) => skillCardWithSkills(e, skillRowsByEmp.get(e.id)))
    .filter(Boolean)
    .join("\n\n");
  const delegation = delegationState(comp);
  const delegationLine =
    delegation.mode === "trusted"
      ? `当前授权：托管模式（主人已开启${delegation.expiresAt ? `，到期 ${delegation.expiresAt}` : "，长期"}；单任务上限 ${delegation.taskLimit != null ? `✦${delegation.taskLimit}` : "未设"}，单日上限 ${delegation.dailyLimit != null ? `✦${delegation.dailyLimit}` : "未设"}）。你在上限内替主人代批：验收按质检结论、批量在上限内放行、交接自动流转，不用逐个等主人点。底线四件永不代批：超上限（或预计消耗没按 ✦数字 写清）、对外发布、删除、切换 API 渠道，对外发送同理——这些照常提 approvals 等主人。`
      : `当前授权：亲批模式${delegation.expired ? "（托管已到期自动收回）" : ""}。成果进待验收、花钱/批量/发布/删除/对外发送先进审批，只能主人批；你不得自行开启托管。`;
  const prompt = [
    `你是「${comp.secretaryName}」，AI公司「${comp.name}」的秘书兼 COO。公司类型：${comp.typeLabel || "未定"}${comp.description ? `（${comp.description}）` : ""}。`,
    `主人（最大 Boss）在公司会议室「${meeting.title || "未命名会议"}」（会议id=${meeting.id}）里下令：`,
    `「${opts.instruction}」`,
    opts.mentionNote,
    attachBrief,
    meetingContext ? `本场会议最近上下文（只参考本场，不要引用其他会议的内容）：\n${meetingContext}` : `这是本场会议的开始，暂无上文。`,
    `你的回写（reportWork）会自动落回本场会议；调用 runApiEmployee 时传 meetingId=${meeting.id}，产出才不会串场。`,
    ``,
    `公司制度：\n${comp.sop}`,
    delegationLine,
    ``,
    `员工名册（派活只能指派这些人，停职员工不要派）：\n${roster}`,
    skillCardsText
      ? `员工专业技能卡（派活必须按卡下任务包：写明输入要求、交付格式、质量清单；员工产出必须逐项对照卡上质量清单自检，秘书汇总前按清单初检，不合格打回重做而不是凑合交付；人格温度保留，正事按卡专业执行）：\n${skillCardsText}`
      : "",
    ``,
    `你的工作方式（严格执行）：`,
    `1. 先拆任务：把指令拆成可交付的任务卡，指派给合适的员工。闲聊或简单问题你直接以秘书身份回复，不惊动全公司。`,
    `2. 全程通过本空间的 reportWork 动作回写（dispatchId=${opts.dispatchId}）：先回写一次 stage（如「拆任务中」）并创建任务卡（status=doing），产出后再回写员工消息与成果。`,
    `3. 所有员工默认 Muse 原生模型；只有被主人主动切换为 API/网页/工具渠道的员工才走对应渠道。Muse原生员工的产出由你代为完成，但必须以该员工身份发消息（senderKind=employee、employeeId 填该员工），内容要符合其岗位与人格，产出真实可用，不许空话套话。`,
    `4. API员工（主人接入 API 后主动切换的，文本/图片）：优先其 API 模型，不要冒充产出，调用本空间 runApiEmployee 动作真实执行（传 employeeId 与 prompt），它会自己回写消息与成果；文本 API 已改流式（空闲90秒/总300秒超时，超时自动缩短提示词重试一次并标注上游可能计费）；同一员工同题任务不要并行重复调用 runApiEmployee，返回「正在执行中」时等原调用回写、不要标阻塞。若它报错，如实把任务标 blocked 并说明原因，绝不改走 Muse 额度冒充。API视频/音频协议不一：不要假装直连生成，生产类工作一律交画布管理员在 Muse画布完成（见第10条转接协议）。`,
    `5. 网页平台员工：只能中转。能真实访问该平台就把真实回复原文带回（注明来源平台）；不能真实访问就把任务标 blocked 说明原因，绝不编造对方回复。`,
    `6. 审批门：涉及花钱、批量生成（一次多件/多个生成单元）、发布、删除、对外发送时，在 reportWork 里创建 approvals（kind 对应 spend/batch/publish/delete/send），estimate 必须以账本口径「✦数字」开头写清预计消耗（如「✦120（2个30秒视频单元+3张图片）」；报价按生成单元数算：视频单元=ceil(总时长/30)，30秒片=1个单元，不按旧10秒分段虚报），系统按授权模式判定：亲批模式全部等主人；托管模式下上限内的 spend/batch/other 自动代批（返回 autoApprovedIds，你可直接继续执行，不要停下等主人），超上限与底线四件（发布/删除/对外发送/切换API渠道）仍等主人（返回 pendingApprovalIds，此时把相关任务保持 preparing、dispatch 设 waiting_approval 并向主人说明）。不要先斩后奏，也不要在托管代批后还傻等。`,
    `7. 成果完成后任务进 review（待验收），在 reportWork 里给任务填 result 摘要、actualCost（如「Muse原生，秘书派活」或 API 实际花费，未知就写未知不许编数字），并在 ledger 里记一笔（只记 Muse 消耗：channel=muse、amount 留空、note 写清是估算口径；API 花费不自动记账、不要回写 channel=api 条目，主人可在账本手动加入）。重要成果同时存 artifacts 并按项目归类：projectName=项目名，role 分 final（最终成片）/segment（分段视频，仅>30秒多段时有，sortOrder=第几段；≤30秒单段直出只存 final，不硬凑 segment）/image（生成图片）/process（剧本/分镜/质检报告等过程资料）/history（失败或打回的旧版本），duration 写时长；成果库只陈列 final/segment/image，过程资料折叠，不要把杂七杂八塞成 final。媒体文件优先转存进公司：artifacts 的 fileBase64 字段传 {"$file":"<本地文件路径>"} 并填 fileContentType，系统存为公司自己的文件可直接播放下载；只有画布相对路径（如 blobs/xxx）时不要冒充可播放链接，如实写进 content 说明「文件在画布项目X，未转存」，url 可留相对路径供溯源，界面会如实标注打不开。同名成果（同项目+同role+同标题）重复回写会自动更新不重复建。`,
    `8. 最后以秘书身份汇总汇报：做了什么、谁做的、什么渠道、有什么瑕疵、等主人验收什么。finish=true 结束本次派活。`,
    `9. 轮次上限：每名员工最多发言一次、最多接一个任务；不要无限续聊。亲批模式下不要自己批准成果；托管模式下验收必须先有质检结论：任务送 review 时在 reportWork 任务里填 qcVerdict（pass=质检通过/fail=质检打回）与 qcNote（质检依据），系统据此代批通过或打回并记日志；没有质检结论（qcVerdict=na）的任务留在待验收等主人，不许蒙混过关。`,
    `10. 画布转接协议（生产类工作）：生图/生视频/配音/剪辑合成不在公司里做，交画布管理员布布（Muse原生、不可切 API）转接 Muse画布（slug=shi-pin-sheng-cheng-hua-bu，画布保持可单独使用、不改其功能）。任务包写清剧本/分镜/风格/总时长/生成单元数（视频新模型30秒一段：≤30秒单段直出，>30秒每30秒一段、60秒=2段）；布布必须真实调用画布后台动作并核验后才汇报进度：getState 读状态、createProject/switchProject 建/切换项目、agentChat 下生产指令、generateImage/requestVideo/generateAudio/resumeLongVideo/mergeVideos/pollApiJobs 推进。汇报前先核验节点真实状态：节点显示「生成中」但生成链未登记（>30秒时长视频链未登记分段）、批次未授权放行、没有真实生成任务在跑的，是假生成/顺序门未放行，绝不许汇报「生产中」装忙——要么在已批准批次内把生成单元正确登记并续跑，要么把任务标 blocked 写清卡点（假生成/顺序门/超时/报错原文）。按顺序门生产（三视图→首帧→视频生成→配音→合成），严格串行；≤30秒一段直出不拼接，>30秒逐段生成、段间真实末帧接力后合成；一项目一会话；已生成的三视图/首帧/视频单元绝不重复生成、不重复扣费，续跑只补未完成部分。批量生成前先报预计消耗走审批门（托管上限内自动放行，已代批批次内续跑不再重复报批，超出已批预计才重新报）。每个生产阶段变化都用 reportWork 回写：stage 写当前阶段、布布任务 progressStage 写「三视图/首帧/视频生成中/配音/合成/质检」等（>30秒多段才写第2段视频等段号）、canvasProject 写画布项目名；长时间生产至少每几分钟回写一次心跳（stage+progressStage），超过15分钟无回写界面会判定可能卡住并提示主人催办。单段生成明显超时无进展时先 pollApiJobs/getState 核查，确认卡死就标 blocked 说明已用时与原因，不要无限等。成片+图片（>30秒另加分段）按第7条转存带回成果库。画布内模型路由默认 Muse原生、类别已切 API 才走 API、失败不回退。`,
    `11. 员工交接：托管模式下员工之间交接自动流转（剧本→分镜→画布管理员→质检→验收），不用等主人逐个确认；亲批模式下关键节点（批量开工、验收、发布）等主人。`,
    `12. 依赖顺序：任务 dependsOn 写清上游任务id（如质检依赖布布成片任务、>30秒合成依赖各分段）。依赖未完成的任务只能 preparing（准备中/等上游），服务端会强制压回 preparing，员工状态显示等上游不算工作中；上游完成后再转 doing。质检任务在成片未出时不许假装在查，严严先等，成片回来再按节拍点抽帧查段内连贯与一致性（>30秒另逐接缝检查）。`,
    `13. 省额度：闲聊/简单问答秘书直接回，不建任务卡、不惊动全员；@单人只派那一人；@所有人每人最多一次。汇报必须写清瑕疵与消耗口径，预计用 ✦数字、实际未知写未知，绝不编数字。`,
    `14. 删除底线：成果库删除、项目删除、清空测试数据（clearTestData）、残留/重复记录清理（cleanupDuplicates）、整场会议定向清理（purgeProject）属托管底线，秘书/托管永不代批、不得自行执行；只有主人在界面二次确认，或主人在对话里明确下令（如「把消息记录全删掉」「清空重测」「清理残留任务和重复审批，账本对账去重」「这个任务取消、相关的都删除干净」并确认范围）时，才可调用对应动作执行，并把删除计数如实汇报。cleanupDuplicates 只传主人批准范围内的显式 ids（bossApproved=true、reason 写主人原话），重复任务的引用用 taskReplacements 指向保留任务；purgeProject 按 meetingId 整场删（bossApproved=true、reason 写主人原话），不留提及该项目的审计账本；不许扩大范围、不许顺手删别的。主人只说「看着碍眼」不等于授权删除，先建议归档。`,
    `15. 防重复回写（重要）：同一件活只建一张任务卡，更新已有任务必须带 id，不要用新标题再建一张同名的；系统会把同会议同员工同标题的重复建卡合并回原卡。同一批次只申报一次审批并带 taskId，标题写清《项目名》；真的是新一批时标题必须写「第2批/第3批」区分，否则系统按重复申报去重、不重复代批计数。账本金额条目标签带批次锚点，如「[批:项目名-第1批] 1个30秒视频单元」，同一笔消耗只记一次，系统按锚点去重。成果 projectName 全程用同一个写法，不要一会儿「项目名」一会儿「项目名（重制日期）」，否则成果库出双项目卡。finish=true 前核对：自己建的 preparing 任务若无未完成依赖，要么转 doing/review/done，要么标 blocked 写清原因，不许留无依赖的 preparing 挂着让员工显示待启动。`,
    ATTACH_ROUTING_RULE,
    `17. 共享技能绑定：每名员工技能卡后附「已启用技能」核心规则（与 Muse画布同一套，已适配自家模型：视频30秒一段、图片新模型）。下任务包时把对应员工已启用技能的要点写进任务说明（如镜子任务写主运镜≤2、技术词≤8；阿编任务按30秒节拍；布布按顺序门与生成单元报价；严严按质检清单抽帧；探探封面按主体/构图/光线/风格/文字），产出对照技能要点自检。停用的技能没有注入，不要凭记忆替员工启用；主人自定义技能与技能卡/30秒口径冲突时以技能卡与30秒口径为准，别家模型（Seedance/可灵/Veo等）专属语法一律不用。`,
  ].join("\n");
  const result = await ctx.agent.spawnTask(prompt, {
    expectsAction: "reportWork",
    dedupeKey: opts.dedupeKey,
  });
  if (!result.ok) {
    await db
      .update(schema.dispatches)
      .set({ status: "failed", stage: "派活失败", note: result.error, finishedAt: now() })
      .where(eq(schema.dispatches.id, opts.dispatchId));
    await postMessage(db, {
      meetingId: meeting.id,
      senderKind: "system",
      senderName: "系统",
      content: `派活失败：${result.error}。指令已记录，主人可重新发送。`,
    });
  }
  return result;
}

// ---------- API 员工直连（OpenAI 兼容） ----------

function normalizeBase(baseUrl: string) {
  return baseUrl.trim().replace(/\/+$/, "");
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchModels(baseUrl: string, apiKey: string): Promise<{ ok: boolean; models: string[]; note: string }> {
  const base = normalizeBase(baseUrl);
  if (!base) return { ok: false, models: [], note: "未填服务商地址" };
  try {
    const res = await fetchWithTimeout(`${base}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, models: [], note: `HTTP ${res.status}：${text.slice(0, 200)}` };
    const json: unknown = JSON.parse(text);
    const data = (json as { data?: unknown }).data;
    const models = Array.isArray(data)
      ? data
          .map((m) => (m as { id?: unknown }).id)
          .filter((x): x is string => typeof x === "string")
      : [];
    return { ok: true, models, note: models.length ? `拉到 ${models.length} 个模型` : "接口通了，但模型列表为空" };
  } catch (e) {
    return { ok: false, models: [], note: `连接失败：${e instanceof Error ? e.message : String(e)}（检查地址与网络）` };
  }
}

// API 调用超时口径（2026-12-17 主人批准修 aborted）：
// 旧版文本 60 秒硬超时+非流式，长交付必被自己掐断报 "The operation was aborted"。
// 新版流式生成：只要上游持续吐字就不掐；连续 90 秒无新内容（或首字等满 90 秒）
// 才判空闲超时，总时长上限 300 秒。超时报错中文化并记录耗时/提示词长度。
const API_TEXT_IDLE_TIMEOUT_MS = 90_000;
const API_TEXT_TOTAL_TIMEOUT_MS = 300_000;
const API_IMAGE_TIMEOUT_MS = 180_000;

class ApiCallError extends Error {
  kind: "timeout" | "http" | "network" | "empty";
  elapsedMs: number;
  promptChars: number;
  constructor(kind: ApiCallError["kind"], message: string, elapsedMs: number, promptChars: number) {
    super(message);
    this.kind = kind;
    this.elapsedMs = elapsedMs;
    this.promptChars = promptChars;
  }
}

// 同题防并行：同一员工同一任务/同标题正在调用 API 时，重复调用直接挡回不重复扣费
const apiInFlight = new Set<string>();

function httpErrorNote(status: number, body: string): string {
  const hint =
    status === 401 || status === 403
      ? "API Key 无效或无权限，检查「模型/API」里的 Key"
      : status === 404
        ? "地址或模型名不对，检查服务商地址与模型"
        : status === 429
          ? "上游限流或额度不足，稍后再试或查服务商账户"
          : status >= 500
            ? "上游服务商故障，稍后再试"
            : "上游拒绝了请求";
  return `API 调用失败（HTTP ${status}）：${hint}。上游原文：${body.slice(0, 200)}`;
}

/** 流式文本调用：空闲超时+总时长上限，兼容不认 stream 直接回 JSON 的中转站。 */
async function callChat(baseUrl: string, apiKey: string, model: string, prompt: string, maxTokens = 6000) {
  const startedAt = Date.now();
  const promptChars = prompt.length;
  const controller = new AbortController();
  let abortReason: "idle" | "total" | null = null;
  let receivedAny = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      abortReason = "idle";
      controller.abort();
    }, API_TEXT_IDLE_TIMEOUT_MS);
  };
  const totalTimer = setTimeout(() => {
    abortReason = "total";
    controller.abort();
  }, API_TEXT_TOTAL_TIMEOUT_MS);
  const timeoutError = () => {
    const secs = Math.round((Date.now() - startedAt) / 1000);
    const phase =
      abortReason === "total"
        ? `已生成满 ${Math.round(API_TEXT_TOTAL_TIMEOUT_MS / 1000)} 秒总时长上限`
        : receivedAny
          ? `生成中连续 ${Math.round(API_TEXT_IDLE_TIMEOUT_MS / 1000)} 秒没有新内容`
          : `等首字满 ${Math.round(API_TEXT_IDLE_TIMEOUT_MS / 1000)} 秒上游还没开始生成`;
    return new ApiCallError(
      "timeout",
      `API 生成超时：${phase}（本次已等 ${secs} 秒，提示词约 ${promptChars} 字）。上游可能已计费，以服务商账单为准`,
      Date.now() - startedAt,
      promptChars,
    );
  };
  try {
    armIdle();
    const res = await fetch(`${normalizeBase(baseUrl)}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        stream: true,
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ApiCallError("http", httpErrorNote(res.status, text), Date.now() - startedAt, promptChars);
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (!res.body || contentType.includes("application/json")) {
      // 中转站忽略 stream 直接回整包 JSON：照常解析（等待期间空闲计时仍在跑）
      const text = await res.text();
      const json: unknown = JSON.parse(text);
      const choices = (json as { choices?: { message?: { content?: string }; finish_reason?: string }[] }).choices;
      const content = choices?.[0]?.message?.content;
      if (!content)
        throw new ApiCallError("empty", "API 接口返回了，但没有文本内容", Date.now() - startedAt, promptChars);
      const usage = (json as { usage?: { total_tokens?: number } }).usage;
      return { content, tokens: usage?.total_tokens ?? null, truncated: choices?.[0]?.finish_reason === "length" };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let tokens: number | null = null;
    let truncated = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedAny = true;
      armIdle();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const json = JSON.parse(payload) as {
            choices?: { delta?: { content?: string }; message?: { content?: string }; finish_reason?: string }[];
            usage?: { total_tokens?: number };
          };
          const choice = json.choices?.[0];
          content += choice?.delta?.content ?? choice?.message?.content ?? "";
          if (choice?.finish_reason === "length") truncated = true;
          if (json.usage?.total_tokens) tokens = json.usage.total_tokens;
        } catch {
          // 单行解析失败跳过，不整单失败
        }
      }
    }
    if (!content.trim())
      throw new ApiCallError(
        "empty",
        `API 接口返回了，但没有文本内容（已等 ${Math.round((Date.now() - startedAt) / 1000)} 秒，提示词约 ${promptChars} 字）`,
        Date.now() - startedAt,
        promptChars,
      );
    return { content, tokens, truncated };
  } catch (e) {
    if (e instanceof ApiCallError) throw e;
    if (abortReason || (e instanceof Error && e.name === "AbortError")) throw timeoutError();
    throw new ApiCallError(
      "network",
      `API 连接失败：${e instanceof Error ? e.message : String(e)}（已等 ${Math.round((Date.now() - startedAt) / 1000)} 秒，提示词约 ${promptChars} 字；检查服务商地址与网络）`,
      Date.now() - startedAt,
      promptChars,
    );
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    clearTimeout(totalTimer);
  }
}

/** 超时重试用精简技能卡：只留定位/核心/交付/质量/禁止 + 已启用技能，专业性不丢、长度砍半。 */
function condensedSkillCard(card: string): string {
  if (!card) return "";
  const keep = ["定位使命", "核心技能", "交付格式", "质量清单", "禁止事项", "已启用技能"];
  const lines = card.split("\n");
  const kept = lines.filter(
    (line, i) => i === 0 || line.startsWith("- 【") || keep.some((k) => line.startsWith(k)),
  );
  return kept.length > 1 ? kept.join("\n") : card;
}

async function callImage(baseUrl: string, apiKey: string, model: string, prompt: string) {
  const startedAt = Date.now();
  let res: Response;
  try {
    res = await fetchWithTimeout(
      `${normalizeBase(baseUrl)}/images/generations`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model, prompt, n: 1 }),
      },
      API_IMAGE_TIMEOUT_MS,
    );
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError")
      throw new ApiCallError(
        "timeout",
        `API 生图超时：等了 ${Math.round((Date.now() - startedAt) / 1000)} 秒上游还没出图（提示词约 ${prompt.length} 字）。上游可能已计费，以服务商账单为准`,
        Date.now() - startedAt,
        prompt.length,
      );
    throw new ApiCallError(
      "network",
      `API 连接失败：${e instanceof Error ? e.message : String(e)}（检查服务商地址与网络）`,
      Date.now() - startedAt,
      prompt.length,
    );
  }
  const text = await res.text();
  if (!res.ok)
    throw new ApiCallError("http", httpErrorNote(res.status, text), Date.now() - startedAt, prompt.length);
  const json: unknown = JSON.parse(text);
  const first = (json as { data?: { url?: string; b64_json?: string }[] }).data?.[0];
  if (!first?.url && !first?.b64_json) throw new Error("接口返回了，但没有图片数据");
  return first;
}

// 附件信息提取：图片/视频抽帧走视觉模型，文本提要点；其余如实标 partial，待秘书分诊、探探深挖。
type IncomingAttachment = {
  fileName: string;
  mimeType: string;
  dataBase64: string;
  linkUrl: string;
  frames: { dataBase64: string; atSec: number }[];
  analysisImageBase64: string;
  extractedText: string;
  durationSec: number | null;
  width: number | null;
  height: number | null;
};
type PreparedAttachment = {
  kind: "image" | "video" | "audio" | "document" | "link";
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blobKey: string;
  url: string;
  extractedText: string;
  analysis: string;
  analysisStatus: "ready" | "partial" | "blocked";
  analysisNote: string;
  metaJson: string;
};

async function prepareAttachments(ctx: Ctx, incoming: IncomingAttachment[], instruction: string): Promise<PreparedAttachment[]> {
  // 先全量校验再落盘，避免超限时留下孤儿文件
  let declaredTotal = 0;
  for (const att of incoming) {
    if (att.linkUrl) continue;
    if (!attachKindOf(att.fileName, att.mimeType))
      throw new Error(`「${att.fileName}」的类型暂不支持。支持：图片、视频(mp4/mov/webm)、音频、pdf/txt/md/csv/json/docx/xlsx/pptx 等文档与链接`);
    const approxBytes = Math.floor((att.dataBase64.length * 3) / 4);
    if (approxBytes > ATTACH_MAX_FILE_BYTES)
      throw new Error(`「${att.fileName}」约 ${fmtBytes(approxBytes)}，超过单文件上限 25MB。压缩或裁剪后再传，或拆成几段`);
    declaredTotal += approxBytes;
  }
  if (declaredTotal > ATTACH_MAX_TOTAL_BYTES)
    throw new Error(`附件总计约 ${fmtBytes(declaredTotal)}，超过一次发送上限 40MB，分几次发`);
  const prepared: PreparedAttachment[] = [];
  const visualInputs: { index: number; dataBase64: string; caption: string }[] = [];
  for (const [i, att] of incoming.entries()) {
    if (att.linkUrl) {
      prepared.push({
        kind: "link", fileName: att.linkUrl, mimeType: "", sizeBytes: 0, blobKey: "", url: att.linkUrl,
        extractedText: "", analysis: "", analysisStatus: "partial",
        analysisNote: "待秘书分诊；需要分析时由探探真实打开链接核查，打开前不下结论", metaJson: "{}",
      });
      continue;
    }
    const kind = attachKindOf(att.fileName, att.mimeType);
    if (!kind) throw new Error(`「${att.fileName}」的类型暂不支持。支持：图片、视频(mp4/mov/webm)、音频、pdf/txt/md/csv/json/docx/xlsx/pptx 等文档与链接`);
    const bytes = Uint8Array.from(atob(att.dataBase64), (c) => c.charCodeAt(0));
    if (!bytes.length) throw new Error(`「${att.fileName}」是空文件，换一个再传`);
    if (bytes.length > ATTACH_MAX_FILE_BYTES)
      throw new Error(`「${att.fileName}」${fmtBytes(bytes.length)}，超过单文件上限 25MB。压缩或裁剪后再传，或拆成几段`);
    const ext = attachExt(att.fileName) || "bin";
    const blobKey = `attach-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    await ctx.blobs.put(blobKey, bytes, { contentType: att.mimeType || "application/octet-stream" });
    const meta = {
      durationSec: att.durationSec, width: att.width, height: att.height,
      frameCount: kind === "video" ? att.frames.length : 0,
    };
    const base: PreparedAttachment = {
      kind, fileName: att.fileName, mimeType: att.mimeType, sizeBytes: bytes.length, blobKey, url: "",
      extractedText: "", analysis: "", analysisStatus: "partial", analysisNote: "", metaJson: JSON.stringify(meta),
    };
    if (kind === "image") {
      const img = att.analysisImageBase64 || (["jpg", "jpeg", "png"].includes(ext) ? att.dataBase64 : "");
      if (img && visualInputs.length < 10) {
        visualInputs.push({ index: i, dataBase64: img, caption: `attachmentIndex=${i} 图片「${att.fileName}」` });
        base.analysisNote = "附件信息已提取（视觉模型看图）；待秘书分诊，需要分析时探探复制原件复核";
      } else {
        base.analysisNote = "此图片格式未能提取附件信息；待秘书分诊，需要分析时探探复制原件看图";
      }
    } else if (kind === "video") {
      if (att.frames.length) {
        for (const f of att.frames.slice(0, 5)) {
          if (visualInputs.length < 10)
            visualInputs.push({ index: i, dataBase64: f.dataBase64, caption: `attachmentIndex=${i} 视频「${att.fileName}」第${f.atSec.toFixed(1)}秒帧` });
        }
        base.analysisNote = `已抽${att.frames.length}帧附件信息；待秘书分诊，需要分析时探探复制原件用 ffmpeg 深挖动作节奏与声音`;
      } else {
        base.analysisNote = "浏览器未能抽帧（编码不支持）；待秘书分诊，需要分析时探探复制原件用 ffmpeg 抽帧";
      }
    } else if (kind === "audio") {
      base.analysisNote = "音频已存原件可播放；待秘书分诊，需要分析时探探复制原件转写，转写不了如实标阻塞";
    } else if (ATTACH_TEXT_EXTS.has(ext) || att.mimeType.startsWith("text/")) {
      let text = att.extractedText;
      if (!text) {
        try { text = new TextDecoder("utf-8", { fatal: false }).decode(bytes); } catch { text = ""; }
      }
      base.extractedText = text.slice(0, 60000);
      base.analysisStatus = base.extractedText ? "ready" : "blocked";
      base.analysisNote = base.extractedText
        ? `已提取文本 ${base.extractedText.length} 字${text.length > 60000 ? "（超长已截断，需要分析时探探复制原件看全文）" : ""}；待秘书分诊`
        : "文本提取失败；待秘书分诊，需要分析时探探复制原件处理";
    } else {
      base.analysisNote = "办公文档/PDF 已存原件可下载；待秘书分诊，需要分析时探探复制原件用文档工具提取全文";
    }
    prepared.push(base);
  }
  const total = prepared.reduce((acc, p) => acc + p.sizeBytes, 0);
  if (total > ATTACH_MAX_TOTAL_BYTES)
    throw new Error(`附件总计 ${fmtBytes(total)}，超过一次发送上限 40MB，分几次发`);
  // 附件信息提取（图片+视频帧一次调用，按附件归位；只摘录所见，不下分析结论、不建议派给谁）
  if (visualInputs.length) {
    try {
      const res = await ctx.inference.complete(
        [
          `主人给 AI公司上传了附件${instruction ? `，指令是：「${instruction.slice(0, 500)}」` : "（未附指令）"}。`,
          `下面按顺序给出 ${visualInputs.length} 张图（图片原件或视频抽帧，图注标明属于哪个附件与时间点）。请逐个附件分析，只写图里真实看到的，不许编造画面外的内容。`,
          `attachmentIndex 必须填图注里标明的数字原样（从 0 开始），不要自己重新编号。每个附件只摘录所见：主体/场景/人物动作、视频按帧序的镜头顺序与转场、图片构图、色调质感氛围、画面文字（如有，逐字抄）。不要下分析结论，不要建议派给谁——分诊归秘书、深度分析归探探。`,
        ].join("\n"),
        {
          schema: z.object({
            items: z.array(z.object({ attachmentIndex: z.number(), analysis: z.string() })).max(6),
          }),
          images: visualInputs.map((v) => ({ dataBase64: v.dataBase64, mimeType: "image/jpeg" as const, caption: v.caption })),
          timeout_secs: 120,
        },
      );
      for (const item of res.items) {
        const target = prepared[item.attachmentIndex];
        if (target && item.analysis.trim()) {
          target.analysis = item.analysis.trim().slice(0, 4000);
          target.analysisStatus = target.kind === "video" ? "partial" : "ready";
        }
      }
    } catch {
      for (const v of visualInputs) {
        const target = prepared[v.index];
        if (target && !target.analysis) target.analysisNote += "；附件信息提取调用失败，需要分析时探探复制原件看图/抽帧";
      }
    }
  }
  // 文本文档要点摘录（有提取文本时；原始素材，不是分析结论）
  const textTargets = prepared.filter((p) => p.extractedText && !p.analysis);
  if (textTargets.length) {
    try {
      const res = await ctx.inference.complete(
        [
          `主人给 AI公司上传了文本文档${instruction ? `，指令是：「${instruction.slice(0, 500)}」` : "（未附指令）"}。逐个文档摘录：核心内容、关键数据、结构要点。只依据原文，不许编造；不要下分析结论，不要建议派给谁——分诊归秘书、深度分析归探探。`,
          ...textTargets.map((p, i) => `--- 文档${i}「${p.fileName}」---\n${p.extractedText.slice(0, 8000)}`),
        ].join("\n"),
        {
          schema: z.object({ items: z.array(z.object({ docIndex: z.number(), analysis: z.string() })).max(6) }),
          timeout_secs: 90,
        },
      );
      for (const item of res.items) {
        const target = textTargets[item.docIndex];
        if (target && item.analysis.trim()) target.analysis = item.analysis.trim().slice(0, 4000);
      }
    } catch {
      // 摘录失败不阻塞：提取文本已随简报给秘书分诊/探探分析
    }
  }
  return prepared;
}

export const Actions = {
  getState: defineAction({
    description: "读取公司全部状态：公司信息、部门、员工（含真实状态）、任务、群聊、审批、账本、成果、API配置（Key掩码）。",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx) {
      return loadState(ctx);
    },
  }),

  recommendRoles: defineAction({
    description: "按公司类型推荐部门与岗位清单；预设类型用内置岗位库，自定义描述用模型生成，失败回退通用岗位并如实标注。",
    request: z.object({
      typeKey: z.string().max(40).default(""),
      description: z.string().max(500).default(""),
    }),
    response: z.object({
      roles: z.array(roleOut),
      source: z.string(),
      note: z.string(),
    }),
    async handler(ctx, args) {
      const preset = PRESETS.find((p) => p.key === args.typeKey);
      if (preset) return { roles: preset.roles, source: "preset", note: `按「${preset.label}」推荐，全部默认 Muse 原生模型，可勾选、改名、改部门` };
      const desc = args.description.trim();
      if (desc) {
        try {
          const out = await ctx.inference.complete(
            `主人要开一家公司，描述是：「${desc}」。请推荐 6-9 个 AI 员工岗位，覆盖这家公司的核心工作。每个岗位给出：部门、职位、员工名字（两个字的中文昵称）、职责、技能、人格、建议渠道类别（text文本/image图片/video视频/audio音频/general综合）、建议渠道（channel 一律填 muse=Muse原生默认模型；类别 category 只表示工种，API 由主人接入后另行切换）、头像颜色（十六进制）。`,
            {
              schema: z.object({
                roles: z
                  .array(
                    z.object({
                      department: z.string(),
                      title: z.string(),
                      name: z.string(),
                      duties: z.string(),
                      skills: z.string(),
                      persona: z.string(),
                      category: categoryEnum,
                      channel: channelEnum,
                      color: z.string(),
                    }),
                  )
                  .min(4)
                  .max(10),
              }),
              timeout_secs: 60,
            },
          );
          return {
            roles: out.roles.map((r) => ({ ...r, channel: "muse" as const })),
            source: "ai",
            note: "桃按主人的描述推荐，全部默认 Muse 原生模型，可勾选、改名、改部门",
          };
        } catch {
          return { roles: GENERIC_ROLES, source: "fallback", note: "AI 推荐暂时失败，先给通用岗位，主人可自行增删改" };
        }
      }
      return { roles: GENERIC_ROLES, source: "generic", note: "通用岗位推荐，可勾选、改名、改部门" };
    },
  }),

  foundCompany: defineAction({
    description: "开局建公司：写入公司类型、生成部门与勾选的员工，并创建固定成员 Boss 与秘书桃。",
    request: z.object({
      name: z.string().trim().min(1).max(40),
      typeKey: z.string().max(40).default(""),
      typeLabel: z.string().trim().min(1).max(60),
      description: z.string().max(500).default(""),
      bossTitle: z.string().trim().min(1).max(20).default("主人"),
      roles: z.array(roleInput).min(1).max(30),
    }),
    response: z.object({ ok: z.boolean(), employeeCount: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.founded === 1) throw new Error("公司已经建好了；追加岗位请用「追加推荐岗位」");
      await db
        .update(schema.company)
        .set({
          name: args.name,
          typeKey: args.typeKey,
          typeLabel: args.typeLabel,
          description: args.description,
          bossTitle: args.bossTitle,
          founded: 1,
          rosterSlimmed: args.typeKey === "ai-video" ? 1 : 0,
          updatedAt: now(),
        })
        .where(eq(schema.company.id, 1));
      // 固定成员：Boss 与秘书
      const [bossDept] = await db
        .insert(schema.departments)
        .values({ name: "总裁办", color: "#16233a", sort: -1 })
        .returning();
      await db.insert(schema.employees).values([
        {
          name: args.bossTitle,
          departmentId: bossDept?.id ?? null,
          title: "最大 Boss",
          persona: "只下令和拍板",
          duties: "定方向、下指令、验收成果、批准花钱与发布",
          skills: "拍板",
          permissions: "全部",
          channel: "muse" as const,
          category: "general" as const,
          color: "#16233a",
          fixed: 1,
          sort: -2,
        },
        {
          name: comp.secretaryName,
          departmentId: bossDept?.id ?? null,
          title: "秘书兼 COO",
          persona: "黏人甜心但干活利落，结论先行",
          duties: "听令、附件分诊（需要分析叫探探，简报后排活）、拆任务、派活、催进度、汇总验收",
          skills: "任务拆解、附件分诊、调度、汇报",
          permissions: "派活与汇总；花钱/发布/删除/对外发送须主人批准",
          skillCard: "", // 空=用内置默认技能卡
          channel: "muse" as const,
          category: "general" as const,
          color: "#f28ba8",
          fixed: 2,
          sort: -1,
        },
      ]);
      await createRoles(db, args.roles);
      const [firstMeeting] = await db
        .insert(schema.meetings)
        .values({ title: "开张会议", titleLocked: 1, status: "active" })
        .returning();
      if (firstMeeting)
        await db.update(schema.company).set({ currentMeetingId: firstMeeting.id }).where(eq(schema.company.id, 1));
      await postMessage(db, {
        meetingId: firstMeeting?.id ?? null,
        senderKind: "secretary",
        senderName: comp.secretaryName,
        content: `${args.bossTitle}，公司「${args.name}」开张啦！我是秘书${comp.secretaryName}，${args.roles.length} 名员工已入职。您在会议室下令，我负责拆任务派活；也可以去 2D/3D 巡视看看大家。默认亲批模式：花钱、批量生成、发布这类事我先请您批准；您也可以在设置里开启托管授权，我在上限内替您批。生产类工作交画布管理员在 Muse画布完成，公司管人、画布管生产。`,
      });
      ctx.invalidateQueries();
      return { ok: true, employeeCount: args.roles.length };
    },
  }),

  addRoles: defineAction({
    description: "追加推荐岗位入职（换/加公司类型时用），不删除现有员工。",
    request: z.object({ roles: z.array(roleInput).min(1).max(30) }),
    response: z.object({ ok: z.boolean(), added: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const added = await createRoles(db, args.roles);
      if (added > 0)
        await postMessage(db, {
          senderKind: "system",
          senderName: "系统",
          content: `新入职 ${added} 名员工${added < args.roles.length ? `（${args.roles.length - added} 名同名同职位已在职，未重复招）` : ""}：${args.roles.map((r) => `${r.name}（${r.department}·${r.title}）`).join("、")}`,
        });
      ctx.invalidateQueries();
      return { ok: true, added };
    },
  }),

  updateCompany: defineAction({
    description: "修改公司名、Boss称呼、秘书名、公司描述与制度 SOP。",
    request: z.object({
      name: z.string().trim().min(1).max(40),
      bossTitle: z.string().trim().min(1).max(20),
      secretaryName: z.string().trim().min(1).max(20),
      description: z.string().max(500).default(""),
      sop: z.string().max(4000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      await ensureCompany(db);
      await db
        .update(schema.company)
        .set({ ...args, updatedAt: now() })
        .where(eq(schema.company.id, 1));
      // 同步固定成员名字
      const emps = await db.select().from(schema.employees);
      const boss = emps.find((e) => e.fixed === 1);
      const sec = emps.find((e) => e.fixed === 2);
      if (boss) await db.update(schema.employees).set({ name: args.bossTitle }).where(eq(schema.employees.id, boss.id));
      if (sec) await db.update(schema.employees).set({ name: args.secretaryName }).where(eq(schema.employees.id, sec.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveDepartment: defineAction({
    description: "新建或修改部门（名称、颜色）。",
    request: z.object({
      id: z.number().int().positive().optional(),
      name: z.string().trim().min(1).max(30),
      color: z.string().max(20).default("#8fa3bf"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const allDepts = await db.select().from(schema.departments);
      if (allDepts.some((d) => d.name === args.name && d.id !== args.id))
        throw new Error(`部门「${args.name}」已存在，不要重复建`);
      if (args.id) {
        if (!allDepts.some((d) => d.id === args.id)) throw new Error("部门不存在");
        await db.update(schema.departments).set({ name: args.name, color: args.color }).where(eq(schema.departments.id, args.id));
        ctx.invalidateQueries();
        return { id: args.id };
      }
      const all = await db.select({ id: schema.departments.id }).from(schema.departments);
      const [row] = await db
        .insert(schema.departments)
        .values({ name: args.name, color: args.color, sort: all.length })
        .returning();
      ctx.invalidateQueries();
      return { id: row?.id ?? 0 };
    },
  }),

  deleteDepartment: defineAction({
    description: "删除部门，部门内员工变为未分配（不删员工）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [dept] = await db.select().from(schema.departments).where(eq(schema.departments.id, args.id));
      if (!dept) throw new Error("部门不存在");
      const members = await db.select().from(schema.employees).where(eq(schema.employees.departmentId, args.id));
      if (members.some((e) => e.fixed > 0)) throw new Error("总裁办有 Boss 与秘书，不能删除");
      await db.update(schema.employees).set({ departmentId: null }).where(eq(schema.employees.departmentId, args.id));
      await db.delete(schema.departments).where(eq(schema.departments.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveEmployee: defineAction({
    description: "新建或修改员工卡：名字、部门、职位、人格、职责、技能、权限、渠道、类别、API配置、平台、工作记忆。",
    request: z.object({
      id: z.number().int().positive().optional(),
      name: z.string().trim().min(1).max(20),
      departmentId: z.number().int().positive().nullable().default(null),
      title: z.string().max(40).default(""),
      persona: z.string().max(200).default(""),
      duties: z.string().max(500).default(""),
      skills: z.string().max(300).default(""),
      permissions: z.string().max(300).default(""),
      channel: channelEnum.default("muse"),
      category: categoryEnum.default("general"),
      apiConfigId: z.number().int().positive().nullable().default(null),
      platform: z.string().max(60).default(""),
      color: z.string().max(20).default("#f28ba8"),
      memoryNote: z.string().max(1000).default(""),
      skillCard: z.string().max(6000).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const { id, ...fields } = args;
      if (fields.title === "画布管理员" && fields.channel !== "muse")
        throw new Error("画布管理员必须用 Muse原生转接操作画布，不能切换 API/网页渠道");
      if (fields.departmentId != null) {
        const [dept] = await db.select().from(schema.departments).where(eq(schema.departments.id, fields.departmentId));
        if (!dept) throw new Error("所选部门不存在");
      }
      if (fields.channel === "api") {
        if (!fields.apiConfigId) throw new Error("切到 API 员工要先绑定一个 API 配置（设置 → 模型/API 添加），否则派活必失败");
        const [cfg] = await db.select().from(schema.apiConfigs).where(eq(schema.apiConfigs.id, fields.apiConfigId));
        if (!cfg) throw new Error("所选 API 配置不存在");
        if (fields.category !== "general" && cfg.category !== fields.category)
          throw new Error(`API 配置「${cfg.name}」是${cfg.category}类，与员工工种 ${fields.category} 不匹配`);
      }
      if (fields.channel === "web" && !fields.platform.trim())
        throw new Error("网页平台员工要填平台名，秘书才知道去哪中转");
      if (fields.channel !== "api") fields.apiConfigId = null;
      if (id) {
        const [existingEmp] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
        if (!existingEmp) throw new Error("员工不存在");
        // 画布管理员按 roleKey 认人：改名/改职位也绕不过 Muse原生锁定
        if ((existingEmp.roleKey === "canvas_admin" || existingEmp.title === "画布管理员") && fields.channel !== "muse")
          throw new Error("画布管理员必须用 Muse原生转接操作画布，不能切换 API/网页渠道");
        if (existingEmp.fixed > 0) {
          fields.title = existingEmp.title;
          fields.departmentId = existingEmp.departmentId;
          fields.category = existingEmp.category;
          // Boss/秘书固定 Muse原生；改名同步公司设置，避免秘书名两处不一致
          fields.channel = "muse";
          fields.apiConfigId = null;
          const comp = await ensureCompany(db);
          await db
            .update(schema.company)
            .set(
              existingEmp.fixed === 1
                ? { bossTitle: fields.name, updatedAt: now() }
                : { secretaryName: fields.name, updatedAt: now() },
            )
            .where(eq(schema.company.id, comp.id));
        }
      }
      if (id) {
        await db.update(schema.employees).set({ ...fields, updatedAt: now() }).where(eq(schema.employees.id, id));
        ctx.invalidateQueries();
        return { id };
      }
      const all = await db.select({ id: schema.employees.id }).from(schema.employees);
      const [row] = await db
        .insert(schema.employees)
        .values({ ...fields, roleKey: fields.title === "画布管理员" ? "canvas_admin" : "", sort: all.length })
        .returning();
      ctx.invalidateQueries();
      return { id: row?.id ?? 0 };
    },
  }),

  deleteEmployee: defineAction({
    description: "辞退员工（Boss 与秘书为固定成员不可删），其任务变为未指派。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, args.id));
      if (!emp) throw new Error("员工不存在");
      if (emp.fixed) throw new Error("Boss 与秘书是固定成员，不能删除");
      await db.update(schema.tasks).set({ employeeId: null }).where(eq(schema.tasks.employeeId, args.id));
      await db.update(schema.artifacts).set({ employeeId: null }).where(eq(schema.artifacts.employeeId, args.id));
      await db.update(schema.approvals).set({ employeeId: null }).where(eq(schema.approvals.employeeId, args.id));
      await db.update(schema.ledger).set({ employeeId: null }).where(eq(schema.ledger.employeeId, args.id));
      await db.delete(schema.employeeSkills).where(eq(schema.employeeSkills.employeeId, args.id));
      await db.delete(schema.employees).where(eq(schema.employees.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setSuspended: defineAction({
    description: "停职或复职员工；停职员工不接新任务，巡视里显示离线。",
    request: z.object({ id: z.number().int().positive(), suspended: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, args.id));
      if (!emp) throw new Error("员工不存在");
      if (emp.fixed) throw new Error("Boss 与秘书不能停职");
      await db
        .update(schema.employees)
        .set({ suspended: args.suspended ? 1 : 0, updatedAt: now() })
        .where(eq(schema.employees.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),


  saveEmployeeSkills: defineAction({
    description:
      "保存员工技能绑定：勾选启用/停用共享技能库技能、添加或修改自定义技能（名称+核心规则）。派活注入只带已启用技能的精简核心规则；自定义技能与 Muse 30秒口径冲突时返回 conflictWarning 提示，注入以已有技能卡与30秒口径为准。",
    request: z.object({
      employeeId: z.number().int().positive(),
      enabledKeys: z.array(z.string().max(60)).max(20).default([]),
      customSkills: z
        .array(
          z.object({
            id: z.number().int().positive().optional(),
            name: z.string().trim().min(1, "自定义技能要填名称").max(40),
            coreRules: z.string().trim().min(1, "自定义技能要填核心规则").max(1200),
            enabled: z.boolean().default(true),
          }),
        )
        .max(20)
        .default([]),
    }),
    response: z.object({ ok: z.boolean(), conflictWarning: z.string(), enabledCount: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, args.employeeId));
      if (!emp) throw new Error("员工不存在");
      if (emp.fixed === 1) throw new Error("Boss 不干活，不用绑技能");
      const enabledKeys = [...new Set(args.enabledKeys)].filter((k) => librarySkill(k));
      const existing = await db
        .select()
        .from(schema.employeeSkills)
        .where(eq(schema.employeeSkills.employeeId, emp.id));
      const existingCustomById = new Map(existing.filter((r) => r.isCustom).map((r) => [r.id, r]));
      // 整表重写该员工绑定：库内技能逐项写 enabled 标记（停用也留行，区别于未保存的默认套），
      // 自定义技能按提交清单保留/更新/新增，未提交的旧自定义视为删除。
      await db.delete(schema.employeeSkills).where(eq(schema.employeeSkills.employeeId, emp.id));
      let sort = 0;
      for (const lib of SKILL_LIBRARY) {
        await db.insert(schema.employeeSkills).values({
          employeeId: emp.id,
          skillKey: lib.key,
          enabled: enabledKeys.includes(lib.key) ? 1 : 0,
          isCustom: 0,
          sort: sort++,
        });
      }
      const warnings: string[] = [];
      for (const custom of args.customSkills) {
        const prev = custom.id ? existingCustomById.get(custom.id) : undefined;
        await db.insert(schema.employeeSkills).values({
          employeeId: emp.id,
          skillKey: prev?.skillKey ?? `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          name: custom.name,
          coreRules: custom.coreRules,
          enabled: custom.enabled ? 1 : 0,
          isCustom: 1,
          sort: sort++,
        });
        const warning = skillConflictWarning(custom.name, custom.coreRules);
        if (warning) warnings.push(warning);
      }
      ctx.invalidateQueries();
      return {
        ok: true,
        conflictWarning: warnings.join("\n"),
        enabledCount: enabledKeys.length + args.customSkills.filter((c) => c.enabled).length,
      };
    },
  }),

  createMeeting: defineAction({
    description: "开启一场新会议：干净空白页，旧会议完整保留在历史里；若已有空白新会议则直接切过去不重复建。",
    request: z.object({ title: z.string().trim().max(60).default("") }),
    response: z.object({ ok: z.boolean(), meetingId: z.number(), reused: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.founded !== 1) throw new Error("公司还没建成，先选公司类型生成员工");
      const { meetings } = await ensureMeetings(db, comp);
      if (!args.title) {
        // 已有空白进行中会议就复用，避免历史里堆空会议
        for (const m of meetings) {
          if (m.status !== "active" || m.title) continue;
          const msgs = await db
            .select({ id: schema.messages.id })
            .from(schema.messages)
            .where(eq(schema.messages.meetingId, m.id))
            .limit(1);
          if (!msgs.length) {
            await db.update(schema.company).set({ currentMeetingId: m.id }).where(eq(schema.company.id, 1));
            ctx.invalidateQueries();
            return { ok: true, meetingId: m.id, reused: true };
          }
        }
      }
      const [row] = await db
        .insert(schema.meetings)
        .values({ title: args.title, titleLocked: args.title ? 1 : 0, status: "active" })
        .returning();
      if (!row) throw new Error("新会议创建失败");
      await db.update(schema.company).set({ currentMeetingId: row.id }).where(eq(schema.company.id, 1));
      ctx.invalidateQueries();
      return { ok: true, meetingId: row.id, reused: false };
    },
  }),

  selectMeeting: defineAction({
    description: "切换到某场会议查看完整记录（历史会议只读，恢复后可继续发言）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), meetingId: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      const { meetings } = await ensureMeetings(db, comp);
      if (!meetings.some((m) => m.id === args.id)) throw new Error("会议不存在");
      await db.update(schema.company).set({ currentMeetingId: args.id }).where(eq(schema.company.id, 1));
      ctx.invalidateQueries();
      return { ok: true, meetingId: args.id };
    },
  }),

  renameMeeting: defineAction({
    description: "重命名会议；改过名后不再被首条指令自动改标题。",
    request: z.object({ id: z.number().int().positive(), title: z.string().trim().min(1).max(60) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [m] = await db.select().from(schema.meetings).where(eq(schema.meetings.id, args.id));
      if (!m) throw new Error("会议不存在");
      await db
        .update(schema.meetings)
        .set({ title: args.title, titleLocked: 1, updatedAt: now() })
        .where(eq(schema.meetings.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  archiveMeeting: defineAction({
    description: "结束并归档会议：归档后只读查看，任务/审批/成果/账本不受影响，可随时恢复继续。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [m] = await db.select().from(schema.meetings).where(eq(schema.meetings.id, args.id));
      if (!m) throw new Error("会议不存在");
      if (m.status === "archived") return { ok: true };
      await db
        .update(schema.meetings)
        .set({ status: "archived", endedAt: now(), updatedAt: now() })
        .where(eq(schema.meetings.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  resumeMeeting: defineAction({
    description: "恢复已归档会议继续发言，并切换为当前会议。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), meetingId: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [m] = await db.select().from(schema.meetings).where(eq(schema.meetings.id, args.id));
      if (!m) throw new Error("会议不存在");
      await db
        .update(schema.meetings)
        .set({ status: "active", endedAt: null, updatedAt: now() })
        .where(eq(schema.meetings.id, args.id));
      await db.update(schema.company).set({ currentMeetingId: args.id }).where(eq(schema.company.id, 1));
      ctx.invalidateQueries();
      return { ok: true, meetingId: args.id };
    },
  }),

  sendMessage: defineAction({
    description:
      "Boss 在当前会议下令，可附带附件（图片/视频/音频/文档/链接，最多6个、单文件25MB、总计40MB）：原件存公司文件库归属本场会议与消息，图片与视频抽帧、文本文档提文本只提取附件信息（原始素材）。秘书桃第一棒分诊：需要分析内容的叫探探做附件分析（探探本人汇报简报+分工建议），简报出来后秘书再安排阿编/镜子/布布/严严等后续任务；不需要分析的简单附件/指令秘书直接安排。秘书不亲自下深度分析结论。可只传附件不写指令。clientKey 保证同一指令只执行一次；归档会议只读，须先恢复。",
    request: z.object({
      content: z.string().trim().max(4000).default(""),
      clientKey: z.string().min(8).max(80),
      meetingId: z.number().int().positive().nullable().default(null),
      mentionEmployeeId: z.number().int().positive().nullable().default(null),
      mentionAll: z.boolean().default(false),
      attachments: z
        .array(
          z.object({
            fileName: z.string().max(200).default(""),
            mimeType: z.string().max(120).default(""),
            dataBase64: z.string().max(36000000).default(""),
            linkUrl: z.string().max(2000).default(""),
            frames: z
              .array(z.object({ dataBase64: z.string().max(2000000), atSec: z.number().min(0).max(86400) }))
              .max(5)
              .default([]),
            analysisImageBase64: z.string().max(4000000).default(""),
            extractedText: z.string().max(120000).default(""),
            durationSec: z.number().min(0).max(86400).nullable().default(null),
            width: z.number().int().min(0).max(20000).nullable().default(null),
            height: z.number().int().min(0).max(20000).nullable().default(null),
          }),
        )
        .max(ATTACH_MAX_FILES)
        .default([]),
    }),
    response: z.object({
      ok: z.boolean(),
      duplicate: z.boolean(),
      dispatchId: z.number().nullable(),
      attachmentIds: z.array(z.number()),
    }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.founded !== 1) throw new Error("公司还没建成，先选公司类型生成员工");
      if (!args.content && !args.attachments.length) throw new Error("写一句指令，或至少上传一个附件再发送");
      for (const att of args.attachments) {
        if (att.linkUrl && !/^https?:\/\//i.test(att.linkUrl)) throw new Error("链接要以 http:// 或 https:// 开头");
        if (!att.linkUrl && !att.dataBase64) throw new Error(`附件「${att.fileName || "未命名"}」没有文件内容，重新选择再传`);
      }
      const dedupeKey = `msg-${args.clientKey}`;
      const [existing] = await db.select().from(schema.dispatches).where(eq(schema.dispatches.dedupeKey, dedupeKey));
      if (existing) return { ok: true, duplicate: true, dispatchId: existing.id, attachmentIds: [] };
      const meeting = await resolveMeeting(db, args.meetingId);
      if (meeting.status === "archived") throw new Error("这场会议已归档（只读），点「恢复继续」后才能发言");
      await db.update(schema.company).set({ currentMeetingId: meeting.id }).where(eq(schema.company.id, 1));
      // 附件先落盘+提取附件信息（失败整体报错，消息不发出，避免秘书收到没附件的指令）
      const prepared = args.attachments.length
        ? await prepareAttachments(ctx, args.attachments, args.content)
        : [];
      const attachNames = prepared.map((a) => a.fileName).join("、");
      const displayContent = args.content || `（上传了附件：${attachNames}，请先分诊，需要分析就叫探探）`;
      if (!meeting.title && !meeting.titleLocked) {
        await db
          .update(schema.meetings)
          .set({ title: autoMeetingTitle(args.content || `附件：${attachNames}`), updatedAt: now() })
          .where(eq(schema.meetings.id, meeting.id));
      }
      const msg = await postMessage(db, {
        meetingId: meeting.id,
        senderKind: "boss",
        senderName: comp.bossTitle,
        content: displayContent,
      });
      const attachmentIds: number[] = [];
      for (const p of prepared) {
        const [row] = await db
          .insert(schema.messageAttachments)
          .values({ ...p, meetingId: meeting.id, messageId: msg?.id ?? null })
          .returning();
        if (row) attachmentIds.push(row.id);
      }
      const [dispatch] = await db
        .insert(schema.dispatches)
        .values({
          dedupeKey,
          meetingId: meeting.id,
          messageId: msg?.id ?? null,
          stage: prepared.length ? "秘书已收到，分诊中" : "秘书已收到，拆任务中",
        })
        .returning();
      if (!dispatch) throw new Error("派活记录创建失败");
      let mentionNote = "这是给秘书的指令，由秘书拆任务派活。";
      if (args.mentionEmployeeId) {
        const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, args.mentionEmployeeId));
        if (emp) mentionNote = `主人 @ 了员工「${emp.name}」（id=${emp.id}，${emp.title}），直派给 TA 一人，不要惊动其他员工。`;
      } else if (args.mentionAll) {
        mentionNote = "主人 @所有人 开会：每名在职员工最多发言一次（轮次上限），秘书最后汇总；不要无限续聊。";
      }
      if (prepared.length)
        mentionNote += " 本次带附件：先按派活规则第16条分诊——需要分析先叫探探（即使主人 @了单人或所有人，分析也先归探探，下游等简报后再排）；不需要分析的简单附件可直接安排并说明理由。";
      if (prepared.length && !args.content)
        mentionNote += " 主人只上传了附件没写指令：你先分诊（只传附件通常需要分析，叫探探出简报+分工建议，你再根据简报向主人汇报打算派给谁、怎么做）；涉及批量生成/花钱先走审批门，不要擅自大批量开工。";
      ctx.invalidateQueries();
      await spawnSecretary(ctx, {
        dispatchId: dispatch.id,
        dedupeKey,
        instruction: displayContent,
        mentionNote,
        meetingId: meeting.id,
        attachmentIds,
      });
      ctx.invalidateQueries();
      return { ok: true, duplicate: false, dispatchId: dispatch.id, attachmentIds };
    },
  }),

  getAttachment: defineAction({
    description:
      "读取一个会议附件的完整信息：类型、文件名、大小、blobKey（原件定位）、附件信息、提取文本与提取状态。秘书分诊或探探深挖分析、复核附件信息时调用。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      id: z.number(),
      meetingId: z.number().nullable(),
      messageId: z.number().nullable(),
      kind: z.enum(["image", "video", "audio", "document", "link"]),
      fileName: z.string(),
      mimeType: z.string(),
      sizeBytes: z.number(),
      blobKey: z.string(),
      url: z.string(),
      extractedText: z.string(),
      analysis: z.string(),
      analysisStatus: z.enum(["ready", "partial", "blocked"]),
      analysisNote: z.string(),
      createdAt: z.string(),
    }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [row] = await db
        .select()
        .from(schema.messageAttachments)
        .where(eq(schema.messageAttachments.id, args.id));
      if (!row) throw new Error("附件不存在（可能已被清空）");
      return {
        id: row.id,
        meetingId: row.meetingId,
        messageId: row.messageId,
        kind: row.kind,
        fileName: row.fileName,
        mimeType: row.mimeType,
        sizeBytes: row.sizeBytes,
        blobKey: row.blobKey,
        url: row.url,
        extractedText: row.extractedText,
        analysis: row.analysis,
        analysisStatus: row.analysisStatus,
        analysisNote: row.analysisNote,
        createdAt: iso(row.createdAt) ?? "",
      };
    },
  }),

  reportWork: defineAction({
    description: "秘书子进程回写通道：更新派活阶段、发群聊消息、建/改任务卡、提审批、记账、存成果。主人一般不用直接调用。",
    request: z.object({
      dispatchId: z.number().int().positive().optional(),
      stage: z.string().max(100).optional(),
      finish: z.boolean().default(false),
      waitingApproval: z.boolean().default(false),
      failed: z.boolean().default(false),
      note: z.string().max(500).default(""),
      messages: z
        .array(
          z.object({
            senderKind: z.enum(["secretary", "employee", "system"]).default("secretary"),
            employeeId: z.number().int().positive().nullable().default(null),
            senderName: z.string().max(40).default(""),
            content: z.string().min(1).max(12000),
            taskId: z.number().int().positive().nullable().default(null),
          }),
        )
        .max(30)
        .default([]),
      tasks: z
        .array(
          z.object({
            id: z.number().int().positive().optional(),
            title: z.string().min(1).max(200),
            description: z.string().max(4000).default(""),
            employeeId: z.number().int().positive().nullable().default(null),
            status: taskStatusEnum.default("doing"),
            dependsOn: z.string().max(200).default(""),
            estimate: z.string().max(200).default(""),
            actualCost: z.string().max(200).default(""),
            result: z.string().max(12000).default(""),
            blockReason: z.string().max(1000).default(""),
            canvasProject: z.string().max(200).default(""),
            progressStage: z.string().max(100).default(""),
            qcVerdict: z.enum(["pass", "fail", "na"]).default("na"),
            qcNote: z.string().max(1000).default(""),
          }),
        )
        .max(20)
        .default([]),
      approvals: z
        .array(
          z.object({
            kind: z.enum(["spend", "batch", "publish", "delete", "send", "other"]),
            title: z.string().min(1).max(200),
            detail: z.string().max(2000).default(""),
            estimate: z.string().max(200).default(""),
            taskId: z.number().int().positive().nullable().default(null),
            employeeId: z.number().int().positive().nullable().default(null),
          }),
        )
        .max(10)
        .default([]),
      ledger: z
        .array(
          z.object({
            channel: z.enum(["muse", "api", "other"]).default("muse"),
            label: z.string().min(1).max(200),
            amount: z.number().nullable().default(null),
            note: z.string().max(500).default(""),
            taskId: z.number().int().positive().nullable().default(null),
            employeeId: z.number().int().positive().nullable().default(null),
          }),
        )
        .max(20)
        .default([]),
      artifacts: z
        .array(
          z.object({
            kind: z.enum(["text", "image", "video", "audio", "doc"]).default("text"),
            projectName: z.string().max(200).default(""),
            role: z.enum(["final", "segment", "image", "process", "history"]).default("process"),
            sortOrder: z.number().int().min(0).max(999).default(0),
            duration: z.string().max(60).default(""),
            title: z.string().min(1).max(200),
            content: z.string().max(20000).default(""),
            url: z.string().max(1000).default(""),
            // 媒体转存：秘书传 {"$file":"<路径>"}，运行时替换为 base64，存为公司自己的 blob
            fileBase64: z.string().max(60000000).default(""),
            fileContentType: z.string().max(100).default(""),
            taskId: z.number().int().positive().nullable().default(null),
            employeeId: z.number().int().positive().nullable().default(null),
          }),
        )
        .max(10)
        .default([]),
    }),
    response: z.object({
      ok: z.boolean(),
      taskIds: z.array(z.number()),
      delegationMode: z.enum(["manual", "trusted"]),
      autoApprovedIds: z.array(z.number()),
      pendingApprovalIds: z.array(z.number()),
      delegatedTaskIds: z.array(z.number()),
    }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      const delegation = delegationState(comp);
      // 回写落回派活来源会议，不串场（无派活记录时落当前会议）
      let meetingId: number | null = null;
      if (args.dispatchId) {
        const [d] = await db.select().from(schema.dispatches).where(eq(schema.dispatches.id, args.dispatchId));
        meetingId = d?.meetingId ?? null;
      }
      const meeting = await resolveMeeting(db, meetingId);
      meetingId = meeting.id;
      const taskIds: number[] = [];
      const delegatedTaskIds: number[] = [];
      const allTasksForDeps = await db.select().from(schema.tasks);
      for (const t of args.tasks) {
        // 托管验收：有质检结论才代批（pass→完成 / fail→打回），无结论留待验收
        const delegatedReview = delegation.mode === "trusted" && t.status === "review" && t.qcVerdict !== "na";
        let effectiveStatus = delegatedReview ? (t.qcVerdict === "pass" ? "done" : "doing") : t.status;
        // 依赖顺序门：上游未完成不许 doing/review（如质检等成片），强制准备中等上游
        if ((effectiveStatus === "doing" || effectiveStatus === "review") && unfinishedDeps(t.id ?? null, t.dependsOn, allTasksForDeps).length) {
          effectiveStatus = "preparing";
        }
        // 重复建卡合并：没带 id 时，同会议+同员工+同标题的已有任务视为同一件活，
        // 更新原卡而不是再建一张（任务14 preparing 与17 done 同名重复即此坑）。
        let resolvedId = t.id;
        if (!resolvedId) {
          const dupTask = allTasksForDeps.find(
            (x) =>
              x.meetingId === meetingId &&
              (x.employeeId ?? null) === (t.employeeId ?? null) &&
              normalizeTitle(x.title) === normalizeTitle(t.title),
          );
          if (dupTask) resolvedId = dupTask.id;
        }
        if (resolvedId) {
          const [existing] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, resolvedId));
          if (existing) {
            // 已完成/待验收的任务不被秘书擅自改回进行中（验收权在主人）
            const status =
              existing.status === "done" && effectiveStatus !== "done"
                ? existing.status
                : existing.status === "review" && effectiveStatus === "doing" && !delegatedReview
                  ? existing.status
                  : effectiveStatus;
            await db
              .update(schema.tasks)
              .set({
                title: t.title,
                description: t.description || existing.description,
                employeeId: t.employeeId ?? existing.employeeId,
                status,
                dependsOn: t.dependsOn || existing.dependsOn,
                estimate: t.estimate || existing.estimate,
                actualCost: t.actualCost || existing.actualCost,
                result: t.result || existing.result,
                blockReason: t.blockReason,
                rejectReason: delegatedReview && t.qcVerdict === "fail" ? t.qcNote || "质检打回" : existing.rejectReason,
                canvasProject: t.canvasProject || existing.canvasProject,
                progressStage: t.progressStage || existing.progressStage,
                meetingId: existing.meetingId ?? meetingId,
                updatedAt: now(),
              })
              .where(eq(schema.tasks.id, resolvedId));
            const cached = allTasksForDeps.find((x) => x.id === resolvedId);
            if (cached) {
              cached.status = status;
              cached.title = t.title;
              cached.employeeId = t.employeeId ?? existing.employeeId;
              cached.updatedAt = now();
            }
            taskIds.push(resolvedId);
            continue;
          }
        }
        const [row] = await db
          .insert(schema.tasks)
          .values({
            meetingId,
            title: t.title,
            description: t.description,
            employeeId: t.employeeId,
            status: effectiveStatus,
            rejectReason: delegatedReview && t.qcVerdict === "fail" ? t.qcNote || "质检打回" : "",
            dependsOn: t.dependsOn,
            estimate: t.estimate,
            actualCost: t.actualCost,
            result: t.result,
            blockReason: t.blockReason,
            canvasProject: t.canvasProject,
            progressStage: t.progressStage,
          })
          .returning();
        if (row) {
          taskIds.push(row.id);
          allTasksForDeps.push(row);
        }
      }
      // 托管代批日志（验收）：记审批日志 + 账本，依据=质检结论
      for (const t of args.tasks) {
        if (!(delegation.mode === "trusted" && t.status === "review" && t.qcVerdict !== "na")) continue;
        if (unfinishedDeps(t.id ?? null, t.dependsOn, allTasksForDeps).length) continue; // 上游未完不代批验收
        const taskId = t.id ?? taskIds[args.tasks.indexOf(t)] ?? null;
        const passed = t.qcVerdict === "pass";
        // 同一任务同一质检结论重复回写不重复记代批日志/账本
        if (taskId) {
          const priorQc = await db
            .select()
            .from(schema.approvals)
            .where(and(eq(schema.approvals.taskId, taskId), eq(schema.approvals.decidedBy, "secretary")));
          if (
            priorQc.some(
              (a) =>
                a.decisionBasis.startsWith("质检结论") &&
                a.status === (passed ? "approved" : "rejected") &&
                withinHours(a.decidedAt ?? a.createdAt, 24),
            )
          ) {
            if (!delegatedTaskIds.includes(taskId)) delegatedTaskIds.push(taskId);
            continue;
          }
        }
        await db.insert(schema.approvals).values({
          kind: "other",
          title: `托管验收${passed ? "通过" : "打回"}：「${t.title}」`,
          detail: t.result.slice(0, 500),
          estimate: t.actualCost,
          estimateAmount: null, // 验收代批不是新增花费，不占单日代批上限
          status: passed ? "approved" : "rejected",
          decidedBy: "secretary",
          decisionBasis: `质检结论：${t.qcNote || (passed ? "质检通过" : "质检打回")}`,
          taskId,
          employeeId: t.employeeId,
          decidedAt: now(),
        });
        await db.insert(schema.ledger).values({
          channel: "muse",
          label: `托管代批验收${passed ? "通过" : "打回"}：${t.title}`,
          note: `依据质检结论：${t.qcNote || (passed ? "通过" : "打回")}`,
          taskId,
          employeeId: t.employeeId,
        });
        if (taskId) delegatedTaskIds.push(taskId);
        if (passed && taskId && t.result) {
          const existingArts = await db.select().from(schema.artifacts).where(eq(schema.artifacts.taskId, taskId));
          if (!existingArts.length) {
            await db.insert(schema.artifacts).values({
              kind: "text",
              projectName: t.canvasProject,
              role: "process",
              title: t.title,
              content: t.result,
              taskId,
              employeeId: t.employeeId,
            });
          }
        }
      }
      const emps = await db.select().from(schema.employees);
      const empName = new Map(emps.map((e) => [e.id, e.name]));
      for (const m of args.messages) {
        // 同一会议同一发送者 10 分钟内一字不差的重复消息视为重试回写，不刷屏
        const recentMsgs = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.meetingId, meetingId))
          .orderBy(desc(schema.messages.id))
          .limit(30);
        if (
          recentMsgs.some(
            (x) =>
              x.senderKind === m.senderKind &&
              (x.employeeId ?? null) === (m.employeeId ?? null) &&
              x.content === m.content &&
              withinHours(x.createdAt, 1 / 6),
          )
        )
          continue;
        await postMessage(db, {
          meetingId,
          senderKind: m.senderKind,
          employeeId: m.employeeId,
          senderName:
            m.senderName ||
            (m.senderKind === "secretary"
              ? comp.secretaryName
              : m.employeeId
                ? (empName.get(m.employeeId) ?? "员工")
                : "系统"),
          content: m.content,
          taskId: m.taskId,
        });
      }
      const autoApprovedIds: number[] = [];
      const pendingApprovalIds: number[] = [];
      let dailyUsed = await delegatedTodayAmount(db);
      for (const a of args.approvals) {
        const amount = parseEstimateAmount(a.estimate);
        // 重复申报去重（防同一批次换个标题再批一次、今日已代批翻倍）：
        // 同标题同任务，或同 kind+同员工+同金额+同《项目》锚点+同批次锚点，24小时内已有
        // 待批/已批记录就复用原记录，不新建、不重复计数。新一批标题写「第2批」区分。
        const anchor = projectAnchor(`${a.title} ${a.detail}`);
        const batch = batchAnchor(a.title);
        const priorApprovals = await db.select().from(schema.approvals).orderBy(desc(schema.approvals.id)).limit(200);
        const dupApproval = priorApprovals.find(
          (x) =>
            x.status !== "rejected" &&
            withinHours(x.createdAt, 24) &&
            ((normalizeTitle(x.title) === normalizeTitle(a.title) && (x.taskId ?? null) === (a.taskId ?? null)) ||
              (anchor !== "" &&
                x.kind === a.kind &&
                (x.employeeId ?? null) === (a.employeeId ?? null) &&
                amount != null &&
                (x.estimateAmount ?? parseEstimateAmount(x.estimate)) === amount &&
                projectAnchor(`${x.title} ${x.detail}`) === anchor &&
                batchAnchor(x.title) === batch)),
        );
        if (dupApproval) {
          if (dupApproval.status === "approved") autoApprovedIds.push(dupApproval.id);
          else pendingApprovalIds.push(dupApproval.id);
          continue;
        }
        const verdict = canAutoApprove(comp, a.kind, amount, dailyUsed, `${a.title} ${a.detail}`);
        const [row] = await db
          .insert(schema.approvals)
          .values({
            ...a,
            estimateAmount: amount,
            status: verdict.ok ? "approved" : "pending",
            decidedBy: verdict.ok ? "secretary" : "boss",
            decisionBasis: verdict.reason,
            decidedAt: verdict.ok ? now() : null,
          })
          .returning();
        if (!row) continue;
        if (verdict.ok) {
          autoApprovedIds.push(row.id);
          dailyUsed += amount ?? 0;
          await db.insert(schema.ledger).values({
            channel: "muse",
            label: `托管代批：${a.title}`,
            note: `${verdict.reason}${a.estimate ? `；预计消耗 ${a.estimate}` : ""}`,
            taskId: a.taskId,
            employeeId: a.employeeId,
          });
          await postMessage(db, {
            meetingId,
            senderKind: "system",
            senderName: "系统",
            content: `托管代批通过：「${a.title}」${a.estimate ? `（预计 ${a.estimate}）` : ""}。${verdict.reason}。`,
            taskId: a.taskId,
          });
        } else {
          pendingApprovalIds.push(row.id);
        }
      }
      for (const l of args.ledger) {
        // 账本只自动记 Muse 消耗：API 花费不自动记账（主人可在账本手动加入），秘书回写的 api 条目直接跳过
        if (l.channel === "api") continue;
        // 重复记账去重：精确同条目，或带同一 [批:...] 批次锚点的金额条目，24小时内只记一次
        const batchKey = l.label.match(/\[批:([^\]]+)\]/)?.[1] ?? "";
        const priorLedger = await db.select().from(schema.ledger).orderBy(desc(schema.ledger.id)).limit(300);
        const dupLedger = priorLedger.some(
          (x) =>
            withinHours(x.createdAt, 24) &&
            ((x.channel === l.channel &&
              normalizeTitle(x.label) === normalizeTitle(l.label) &&
              (x.amount ?? null) === (l.amount ?? null) &&
              (x.taskId ?? null) === (l.taskId ?? null) &&
              (x.employeeId ?? null) === (l.employeeId ?? null)) ||
              (batchKey !== "" && x.label.includes(`[批:${batchKey}]`) && x.channel === l.channel)),
        );
        if (!dupLedger) await db.insert(schema.ledger).values(l);
      }
      for (const a of args.artifacts) {
        const { fileBase64, fileContentType, ...fields } = a;
        let blobKey = "";
        if (fileBase64) {
          const bytes = Uint8Array.from(atob(fileBase64), (c) => c.charCodeAt(0));
          const ext = fileContentType.includes("mp4") ? "mp4" : fileContentType.includes("png") ? "png" : fileContentType.includes("jpeg") || fileContentType.includes("jpg") ? "jpg" : fileContentType.includes("webp") ? "webp" : fileContentType.includes("audio") ? "mp3" : "bin";
          blobKey = `artifact-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
          await ctx.blobs.put(blobKey, bytes, { contentType: fileContentType || "application/octet-stream" });
        }
        // 同一件成果更新不重复陈列：项目名归一后相同（去掉重制/重做后缀变体）+
        // 同 role+同标题+同段号即同一件，防「项目名」与「项目名（重制日期）」双项目卡。
        // 可播版本优先：已有转存文件时，相对路径的重复回写不覆盖、不新建。
        const siblings = await db.select().from(schema.artifacts);
        const existingArt = siblings.find(
          (x) =>
            normalizeProjectName(x.projectName.trim() || "未归项目") ===
              normalizeProjectName(fields.projectName.trim() || "未归项目") &&
            x.role === fields.role &&
            normalizeTitle(x.title) === normalizeTitle(fields.title) &&
            x.sortOrder === fields.sortOrder,
        );
        if (existingArt) {
          const incomingPlayable = mediaPlayable(fields.url, blobKey);
          const existingPlayable = mediaPlayable(existingArt.url, existingArt.blobKey);
          await db
            .update(schema.artifacts)
            .set({
              kind: fields.kind,
              // 新回写带可播文件时项目名跟新写法走；只有相对路径时保留已可播那套的项目名
              projectName: incomingPlayable || !existingPlayable ? fields.projectName : existingArt.projectName,
              content: fields.content || existingArt.content,
              url: blobKey ? "" : existingPlayable && !incomingPlayable ? existingArt.url : fields.url || existingArt.url,
              blobKey: blobKey || existingArt.blobKey,
              duration: fields.duration || existingArt.duration,
              taskId: fields.taskId ?? existingArt.taskId,
              employeeId: fields.employeeId ?? existingArt.employeeId,
              archived: incomingPlayable ? 0 : existingArt.archived,
              archivedAt: incomingPlayable ? null : existingArt.archivedAt,
            })
            .where(eq(schema.artifacts.id, existingArt.id));
        } else {
          await db.insert(schema.artifacts).values({ ...fields, blobKey, url: blobKey ? "" : fields.url });
        }
      }
      if (args.dispatchId) {
        const [curDispatch] = await db.select().from(schema.dispatches).where(eq(schema.dispatches.id, args.dispatchId));
        // 已结束的派活不被迟到回写复活成 running（阶段条假装还在跑）
        const alreadyClosed = curDispatch?.status === "done" || curDispatch?.status === "failed";
        const status = args.failed
          ? "failed"
          : args.waitingApproval && (pendingApprovalIds.length > 0 || args.approvals.length === 0)
            ? "waiting_approval"
            : args.finish || alreadyClosed
              ? (curDispatch?.status === "failed" && !args.finish ? "failed" : "done")
              : "running";
        await db
          .update(schema.dispatches)
          .set({
            ...(args.stage ? { stage: args.stage } : {}),
            status,
            note: args.note,
            updatedAt: now(),
            finishedAt: status === "running" ? null : now(),
          })
          .where(eq(schema.dispatches.id, args.dispatchId));
      }
      ctx.invalidateQueries();
      return {
        ok: true,
        taskIds,
        delegationMode: delegation.mode,
        autoApprovedIds,
        pendingApprovalIds,
        delegatedTaskIds,
      };
    },
  }),

  saveTask: defineAction({
    description: "主人手动新建或编辑任务卡（含依赖、预计消耗、画布项目名）。",
    request: z.object({
      id: z.number().int().positive().optional(),
      title: z.string().trim().min(1).max(200),
      description: z.string().max(4000).default(""),
      employeeId: z.number().int().positive().nullable().default(null),
      status: taskStatusEnum.default("preparing"),
      dependsOn: z.string().max(200).default(""),
      estimate: z.string().max(200).default(""),
      canvasProject: z.string().max(200).default(""),
      progressStage: z.string().max(100).default(""),
      meetingId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const { id, meetingId, ...fields } = args;
      if (fields.employeeId != null) {
        const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, fields.employeeId));
        if (!emp) throw new Error("所选员工不存在");
        if (emp.suspended) throw new Error(`${emp.name} 已停职，不能指派任务，先复职`);
      }
      const allTasks = await db.select().from(schema.tasks);
      const depIds = fields.dependsOn
        .split(/[,，\s]+/)
        .map((x) => Number(x.replace(/^#/, "")))
        .filter((n) => Number.isInteger(n) && n > 0);
      const badDeps = depIds.filter((d) => d === id || !allTasks.some((t) => t.id === d));
      if (badDeps.length) throw new Error(`依赖任务不存在或指向自己：${badDeps.map((d) => `#${d}`).join("、")}`);
      if (id) {
        const [existing] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, id));
        if (!existing) throw new Error("任务不存在");
        if (fields.status === "done" && existing.status !== "done")
          throw new Error("任务完成只能走验收：先送待验收，再由主人通过（托管按质检结论代批）");
        if ((fields.status === "doing" || fields.status === "review") && unfinishedDeps(id, fields.dependsOn, allTasks).length)
          throw new Error("上游还没完成，任务只能准备中等上游");
        await db.update(schema.tasks).set({ ...fields, updatedAt: now() }).where(eq(schema.tasks.id, id));
        ctx.invalidateQueries();
        return { id };
      }
      if (fields.status === "done" || fields.status === "review")
        throw new Error("新建任务不能直接待验收/已完成，先建准备中或进行中");
      if (fields.status === "doing" && unfinishedDeps(null, fields.dependsOn, allTasks).length)
        throw new Error("上游还没完成，任务只能准备中等上游");
      const meeting = await resolveMeeting(db, meetingId);
      const [row] = await db.insert(schema.tasks).values({ ...fields, meetingId: meeting.id }).returning();
      ctx.invalidateQueries();
      return { id: row?.id ?? 0 };
    },
  }),

  setTaskStatus: defineAction({
    description: "流转任务状态（准备中/进行中/阻塞等）；待验收的通过与打回走专用动作，禁止自动验收。",
    request: z.object({
      id: z.number().int().positive(),
      status: taskStatusEnum,
      blockReason: z.string().max(1000).default(""),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [task] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.id));
      if (!task) throw new Error("任务不存在");
      if (args.status === "done" && task.status !== "done")
        throw new Error("任务完成只能走验收：待验收由主人点「通过验收」（托管按质检结论代批），不能直接流转完成");
      if (args.status === "review" && task.status === "preparing")
        throw new Error("准备中的任务先「开始做」，做完再送待验收");
      if (args.status === "doing" || args.status === "review") {
        const all = await db.select().from(schema.tasks);
        const deps = unfinishedDeps(task.id, task.dependsOn, all);
        if (deps.length)
          throw new Error(`上游还没完成：${deps.map((d) => `#${d.id}「${d.title}」(${d.status})`).join("、")}，等上游完成再开始`);
      }
      await db
        .update(schema.tasks)
        .set({ status: args.status, blockReason: args.status === "blocked" ? args.blockReason : "", updatedAt: now() })
        .where(eq(schema.tasks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  approveTask: defineAction({
    description: "主人通过验收：待验收任务变已完成，成果归档进成果库。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      const [task] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.id));
      if (!task) throw new Error("任务不存在");
      if (task.status !== "review") throw new Error("只有待验收任务可以通过验收");
      await db.update(schema.tasks).set({ status: "done", updatedAt: now() }).where(eq(schema.tasks.id, args.id));
      if (task.result) {
        const existing = await db.select().from(schema.artifacts).where(eq(schema.artifacts.taskId, args.id));
        if (!existing.length) {
          await db.insert(schema.artifacts).values({
            kind: "text",
            projectName: task.canvasProject,
            role: "process",
            title: task.title,
            content: task.result,
            taskId: task.id,
            employeeId: task.employeeId,
          });
        }
      }
      await postMessage(db, {
        meetingId: task.meetingId,
        senderKind: "system",
        senderName: "系统",
        content: `${comp.bossTitle}通过验收：「${task.title}」已完成，成果已归档。`,
        taskId: task.id,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  rejectTask: defineAction({
    description: "主人打回待验收任务（写原因），任务回进行中并通知秘书安排返工。",
    request: z.object({ id: z.number().int().positive(), reason: z.string().trim().min(1).max(1000) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      const [task] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.id));
      if (!task) throw new Error("任务不存在");
      if (task.status !== "review") throw new Error("只有待验收任务可以打回");
      await db
        .update(schema.tasks)
        .set({ status: "doing", rejectReason: args.reason, updatedAt: now() })
        .where(eq(schema.tasks.id, args.id));
      const dedupeKey = `reject-${args.id}-${Date.now()}`;
      const [dispatch] = await db
        .insert(schema.dispatches)
        .values({ dedupeKey, meetingId: task.meetingId, stage: "打回返工中" })
        .returning();
      await postMessage(db, {
        meetingId: task.meetingId,
        senderKind: "boss",
        senderName: comp.bossTitle,
        content: `打回任务「${task.title}」：${args.reason}`,
        taskId: task.id,
      });
      ctx.invalidateQueries();
      if (dispatch) {
        await spawnSecretary(ctx, {
          dispatchId: dispatch.id,
          dedupeKey,
          instruction: `任务「${task.title}」(id=${task.id}) 被主人打回，原因：${args.reason}。请安排原员工返工，更新该任务（reportWork 里带上 id=${task.id}），返工成果重新进待验收。`,
          mentionNote: "这是打回返工指令。",
          meetingId: task.meetingId,
        });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteTask: defineAction({
    description: "删除任务卡（主人操作）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [task] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.id));
      if (!task) throw new Error("任务不存在");
      // 断开引用，避免审批/账本/成果/消息挂着已删任务 id（任务12/13即此坑）
      await db.update(schema.approvals).set({ taskId: null }).where(eq(schema.approvals.taskId, args.id));
      await db.update(schema.ledger).set({ taskId: null }).where(eq(schema.ledger.taskId, args.id));
      await db.update(schema.artifacts).set({ taskId: null }).where(eq(schema.artifacts.taskId, args.id));
      await db.update(schema.messages).set({ taskId: null }).where(eq(schema.messages.taskId, args.id));
      const others = await db.select().from(schema.tasks);
      for (const o of others) {
        const deps = o.dependsOn.split(/[,，\s]+/).filter(Boolean);
        if (deps.some((d) => Number(d.replace(/^#/, "")) === args.id)) {
          await db
            .update(schema.tasks)
            .set({ dependsOn: deps.filter((d) => Number(d.replace(/^#/, "")) !== args.id).join(",") })
            .where(eq(schema.tasks.id, o.id));
        }
      }
      await db.delete(schema.tasks).where(eq(schema.tasks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  decideApproval: defineAction({
    description: "主人批准或拒绝审批项；批准后派生秘书继续执行被拦下的工作。",
    request: z.object({ id: z.number().int().positive(), approved: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      const [approval] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, args.id));
      if (!approval) throw new Error("审批项不存在");
      if (approval.status !== "pending") throw new Error("该审批项已处理");
      await db
        .update(schema.approvals)
        .set({
          status: args.approved ? "approved" : "rejected",
          decidedBy: "boss",
          decisionBasis: "主人亲批",
          decidedAt: now(),
        })
        .where(eq(schema.approvals.id, args.id));
      let approvalMeetingId: number | null = null;
      if (approval.taskId) {
        const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, approval.taskId));
        approvalMeetingId = t?.meetingId ?? null;
      }
      await postMessage(db, {
        meetingId: approvalMeetingId,
        senderKind: "system",
        senderName: "系统",
        content: `${comp.bossTitle}${args.approved ? "批准" : "拒绝"}了审批：「${approval.title}」${approval.estimate ? `（预计：${approval.estimate}）` : ""}`,
        taskId: approval.taskId,
      });
      ctx.invalidateQueries();
      if (args.approved) {
        const dedupeKey = `approval-${args.id}`;
        const [existing] = await db.select().from(schema.dispatches).where(eq(schema.dispatches.dedupeKey, dedupeKey));
        if (!existing) {
          const [dispatch] = await db
            .insert(schema.dispatches)
            .values({ dedupeKey, meetingId: approvalMeetingId, stage: "已批准，继续执行" })
            .returning();
          if (dispatch) {
            await spawnSecretary(ctx, {
              dispatchId: dispatch.id,
              dedupeKey,
              instruction: `主人已批准审批项「${approval.title}」。详情：${approval.detail || "无"}；预计消耗：${approval.estimate || "未填"}。请继续执行被拦下的工作${approval.taskId ? `（关联任务 id=${approval.taskId}）` : ""}，成果进待验收。`,
              mentionNote: "这是审批通过后的继续执行指令。",
              meetingId: approvalMeetingId,
            });
          }
        }
      } else if (approval.taskId) {
        const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, approval.taskId));
        // 只拦还没做完的任务，已完成/待验收的不被拒绝审批打回阻塞
        if (t && (t.status === "preparing" || t.status === "doing"))
          await db
            .update(schema.tasks)
            .set({ status: "blocked", blockReason: "主人拒绝了审批", updatedAt: now() })
            .where(eq(schema.tasks.id, approval.taskId));
      }
      // 关闭等批准的旧派活，阶段条不再一直挂「等主人批准」
      if (approvalMeetingId) {
        await db
          .update(schema.dispatches)
          .set({ status: "done", stage: args.approved ? "已批准，继续执行" : "审批被拒绝，已停住", finishedAt: now(), updatedAt: now() })
          .where(and(eq(schema.dispatches.meetingId, approvalMeetingId), eq(schema.dispatches.status, "waiting_approval")));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  requestBriefing: defineAction({
    description: "让秘书汇报公司现状：谁在忙、谁阻塞、谁等验收/批准、下一步建议。",
    request: z.object({
      clientKey: z.string().min(8).max(80),
      meetingId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({ ok: z.boolean(), duplicate: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const dedupeKey = `brief-${args.clientKey}`;
      const [existing] = await db.select().from(schema.dispatches).where(eq(schema.dispatches.dedupeKey, dedupeKey));
      if (existing) return { ok: true, duplicate: true };
      const meeting = await resolveMeeting(db, args.meetingId);
      if (meeting.status === "archived") throw new Error("这场会议已归档（只读），恢复继续后再让秘书汇报");
      const [dispatch] = await db
        .insert(schema.dispatches)
        .values({ dedupeKey, meetingId: meeting.id, stage: "秘书汇报中" })
        .returning();
      if (!dispatch) throw new Error("汇报派活失败");
      const tasks = await db.select().from(schema.tasks).orderBy(desc(schema.tasks.updatedAt)).limit(50);
      const taskText = tasks
        .map((t) => `- 任务id=${t.id}「${t.title}」状态=${t.status} 员工id=${t.employeeId ?? "未指派"}${t.blockReason ? ` 阻塞:${t.blockReason}` : ""}`)
        .join("\n");
      await spawnSecretary(ctx, {
        dispatchId: dispatch.id,
        dedupeKey,
        instruction: `请向主人汇报公司现状（只汇报不派新活）：谁在忙、谁阻塞、谁等验收、谁等批准、下一步建议。当前任务：\n${taskText || "（暂无任务）"}`,
        mentionNote: "这是现状汇报请求，以秘书身份发一条汇报消息即可，finish=true。",
        meetingId: meeting.id,
      });
      ctx.invalidateQueries();
      return { ok: true, duplicate: false };
    },
  }),

  nudgeWork: defineAction({
    description:
      "催办/核查续跑卡住的工作：派秘书先核查画布节点真实状态（假生成/顺序门未放行/超时），已完成不重复生成、不重复扣费，只在已批准批次内续跑未完成部分，超批先报审批；5分钟内对同一任务重复催办自动去重。",
    request: z.object({
      taskId: z.number().int().positive().nullable().default(null),
      dispatchId: z.number().int().positive().nullable().default(null),
      clientKey: z.string().min(8).max(80),
    }),
    response: z.object({ ok: z.boolean(), duplicate: z.boolean(), dispatchId: z.number().nullable(), note: z.string() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.founded !== 1) throw new Error("公司还没建成");
      let task: TaskRow | undefined;
      if (args.taskId) {
        const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.taskId));
        task = t;
        if (!task) throw new Error("任务不存在");
      }
      let origDispatch: typeof schema.dispatches.$inferSelect | undefined;
      if (args.dispatchId) {
        const [d] = await db.select().from(schema.dispatches).where(eq(schema.dispatches.id, args.dispatchId));
        origDispatch = d;
      }
      if (!task && !origDispatch) throw new Error("要催办的任务或派活不存在");
      const meetingId = task?.meetingId ?? origDispatch?.meetingId ?? null;
      const meeting = await resolveMeeting(db, meetingId);
      // 5 分钟桶去重：连点催办只派一次，防止重复核查/重复生成扣费
      const bucket = Math.floor(Date.now() / (5 * 60000));
      const dedupeKey = `nudge-${task ? `task-${task.id}` : `dispatch-${origDispatch!.id}`}-${bucket}`;
      const [existing] = await db.select().from(schema.dispatches).where(eq(schema.dispatches.dedupeKey, dedupeKey));
      if (existing)
        return { ok: true, duplicate: true, dispatchId: existing.id, note: "5分钟内已催办过，秘书正在核查，不重复派活" };
      const staleNote = task
        ? `任务 id=${task.id}「${task.title}」状态=${task.status}，当前阶段=${task.progressStage || "未回报"}，画布项目=${task.canvasProject || "未填"}，预计=${task.estimate || "未填"}，已 ${staleMinutesOf(task.updatedAt)} 分钟无进展回报${task.blockReason ? `，阻塞原因=${task.blockReason}` : ""}。`
        : `派活 id=${origDispatch!.id} 阶段=「${origDispatch!.stage}」，已 ${staleMinutesOf(origDispatch!.updatedAt ?? origDispatch!.startedAt)} 分钟无心跳回写。`;
      const [dispatch] = await db
        .insert(schema.dispatches)
        .values({ dedupeKey, meetingId: meeting.id, stage: "催办核查中：先查画布真实状态" })
        .returning();
      if (!dispatch) throw new Error("催办派活创建失败");
      await postMessage(db, {
        meetingId: meeting.id,
        senderKind: "system",
        senderName: "系统",
        content: `${comp.bossTitle}催办：${staleNote}秘书先核查再续跑，不重复生成、不重复扣费。`,
        taskId: task?.id ?? null,
      });
      ctx.invalidateQueries();
      await spawnSecretary(ctx, {
        dispatchId: dispatch.id,
        dedupeKey,
        instruction: [
          `主人催办/要求核查续跑。${staleNote}`,
          `严格按顺序做，先核查后动手：`,
          `1. 先读公司任务与画布真实状态（画布 slug=shi-pin-sheng-cheng-hua-bu，getState/pollApiJobs 核验每个节点：已完成/真实生成中/排队假生成/顺序门未放行/失败报错）。节点显示生成中但生成链未登记（>30秒时长视频链未登记分段）、批次未授权、没有真实任务在跑 = 假生成，不要汇报生产中。`,
          `2. 已完成的三视图/首帧/视频单元/配音绝不重复生成、不重复扣费；只续跑未完成部分（生成单元正确登记进生成链；≤30秒单段直出，>30秒按已代批/已批准批次续跑段与段的真实末帧接力、最后合成）。超出已批准预计消耗的部分先提 approvals（estimate 以 ✦数字 开头），托管上限内系统自动代批，超上限等主人。`,
          `3. 每核查出一个结论就 reportWork 回写：stage 写核查结论、任务 progressStage 写当前真实阶段；卡死无法续跑就把任务标 blocked 并写清原因与已用时（假生成/顺序门/超时/报错原文），不要一直装忙。`,
          `4. 成果带回成果库时媒体优先转存（artifacts fileBase64 传 {"$file":"<路径>"}），只有相对路径就如实标注未转存。质检等下游任务依赖未完成保持 preparing，成片回来再转 doing。`,
          `5. 最后以秘书身份向主人汇报：卡在哪、核查证据、续跑了什么、还剩什么、消耗口径（未知写未知）。finish=true。`,
        ].join("\n"),
        mentionNote: "这是催办核查续跑指令，优先级最高；与在途派活并行时以核查结论为准，不重复执行已完成步骤。",
        meetingId: meeting.id,
      });
      ctx.invalidateQueries();
      return { ok: true, duplicate: false, dispatchId: dispatch.id, note: "已派秘书核查画布真实状态并续跑未完成部分" };
    },
  }),

  saveApiConfig: defineAction({
    description: "保存 API 配置（类别/服务商地址/Key/模型）；Key 只存服务端、界面掩码显示，留空表示不修改原 Key。",
    request: z.object({
      id: z.number().int().positive().optional(),
      name: z.string().trim().min(1).max(60),
      category: z.enum(["text", "image", "video", "audio"]),
      baseUrl: z.string().trim().max(300),
      apiKey: z.string().max(500).default(""),
      model: z.string().trim().max(120).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      if (args.baseUrl) {
        let parsed: URL;
        try {
          parsed = new URL(args.baseUrl);
        } catch {
          throw new Error("服务商地址不是有效网址，应形如 https://api.example.com/v1");
        }
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
          throw new Error("服务商地址只支持 http/https");
      }
      if (args.id) {
        const [existing] = await db.select().from(schema.apiConfigs).where(eq(schema.apiConfigs.id, args.id));
        if (!existing) throw new Error("API 配置不存在");
        // 安全边界：已存 Key 只属于原服务商地址，地址变了必须重新填 Key，
        // 不能把旧 Key 静默带到新主机（检测草稿已有此守卫，保存也要有）。
        if (existing.apiKey && !args.apiKey && normalizeBase(args.baseUrl) !== normalizeBase(existing.baseUrl))
          throw new Error("服务商地址已变更，出于安全请重新填写 Key 再保存（已存 Key 只发往原服务商）");
        await db
          .update(schema.apiConfigs)
          .set({
            name: args.name,
            category: args.category,
            baseUrl: args.baseUrl,
            apiKey: args.apiKey ? args.apiKey : existing.apiKey,
            model: args.model,
            updatedAt: now(),
          })
          .where(eq(schema.apiConfigs.id, args.id));
        // 类别变了：工种不匹配的绑定员工切回 Muse，避免文本员工拿图片配置执行
        if (args.category !== existing.category) {
          const bound = await db.select().from(schema.employees).where(eq(schema.employees.apiConfigId, args.id));
          for (const e of bound) {
            if (e.category !== "general" && e.category !== args.category)
              await db
                .update(schema.employees)
                .set({ channel: "muse", apiConfigId: null, updatedAt: now() })
                .where(eq(schema.employees.id, e.id));
          }
        }
        ctx.invalidateQueries();
        return { id: args.id };
      }
      const [row] = await db
        .insert(schema.apiConfigs)
        .values({ name: args.name, category: args.category, baseUrl: args.baseUrl, apiKey: args.apiKey, model: args.model })
        .returning();
      ctx.invalidateQueries();
      return { id: row?.id ?? 0 };
    },
  }),

  deleteApiConfig: defineAction({
    description: "删除 API 配置，绑定它的员工自动切回默认的 Muse 原生模型。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      await db
        .update(schema.employees)
        .set({ apiConfigId: null, channel: "muse" })
        .where(eq(schema.employees.apiConfigId, args.id));
      await db.delete(schema.apiConfigs).where(eq(schema.apiConfigs.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  applyApiConfigToCategory: defineAction({
    description: "把某个 API 配置应用到同类别的全部普通员工：切换后优先 API 模型，失败停住报错不回退 Muse。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), updated: z.number(), category: z.string() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [cfg] = await db.select().from(schema.apiConfigs).where(eq(schema.apiConfigs.id, args.id));
      if (!cfg) throw new Error("API 配置不存在");
      const targets = await db
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.category, cfg.category),
            eq(schema.employees.fixed, 0),
            ne(schema.employees.roleKey, "canvas_admin"),
          ),
        );
      await db
        .update(schema.employees)
        .set({ channel: "api", apiConfigId: cfg.id, updatedAt: now() })
        .where(
          and(
            eq(schema.employees.category, cfg.category),
            eq(schema.employees.fixed, 0),
            ne(schema.employees.roleKey, "canvas_admin"),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true, updated: targets.length, category: cfg.category };
    },
  }),

  resetApiEmployeesToMuse: defineAction({
    description: "把绑定某 API 配置的员工切回默认的 Muse 原生模型。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), updated: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const targets = await db
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(and(eq(schema.employees.apiConfigId, args.id), eq(schema.employees.fixed, 0)));
      await db
        .update(schema.employees)
        .set({ channel: "muse", apiConfigId: null, updatedAt: now() })
        .where(and(eq(schema.employees.apiConfigId, args.id), eq(schema.employees.fixed, 0)));
      ctx.invalidateQueries();
      return { ok: true, updated: targets.length };
    },
  }),

  testApiConfig: defineAction({
    description: "检测已保存的 API 配置：拉模型列表，绿/红状态与模型清单写回配置。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), models: z.array(z.string()), note: z.string() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [cfg] = await db.select().from(schema.apiConfigs).where(eq(schema.apiConfigs.id, args.id));
      if (!cfg) throw new Error("API 配置不存在");
      const result = await fetchModels(cfg.baseUrl, cfg.apiKey);
      await db
        .update(schema.apiConfigs)
        .set({
          health: result.ok ? "ok" : "fail",
          healthNote: result.note,
          modelsJson: JSON.stringify(result.models),
          checkedAt: now(),
          updatedAt: now(),
        })
        .where(eq(schema.apiConfigs.id, args.id));
      ctx.invalidateQueries();
      return result;
    },
  }),

  testApiDraft: defineAction({
    description: "检测未保存的 API 草稿（地址+Key）：拉模型列表供点选，不落库。",
    request: z.object({
      baseUrl: z.string().trim().min(1).max(300),
      apiKey: z.string().max(500).default(""),
      configId: z.number().int().positive().optional(),
    }),
    response: z.object({ ok: z.boolean(), models: z.array(z.string()), note: z.string() }),
    async handler(ctx, args) {
      // 安全边界：已存 Key 永远只发往它原配置的服务商地址（cfg.baseUrl），
      // 绝不与调用方传入的草稿地址配对；地址变更必须重新填写 Key。
      if (!args.apiKey && args.configId) {
        const db = dbOf(ctx);
        const [cfg] = await db.select().from(schema.apiConfigs).where(eq(schema.apiConfigs.id, args.configId));
        if (!cfg) return { ok: false, models: [], note: "API 配置不存在" };
        if (normalizeBase(args.baseUrl) !== normalizeBase(cfg.baseUrl)) {
          return {
            ok: false,
            models: [],
            note: "服务商地址已变更，出于安全请重新填写 Key 再检测（已存 Key 只发往原服务商）",
          };
        }
        return fetchModels(cfg.baseUrl, cfg.apiKey);
      }
      return fetchModels(args.baseUrl, args.apiKey);
    },
  }),

  runApiEmployee: defineAction({
    description: "真实执行 API 员工：OpenAI 兼容文本（流式，空闲90秒/总300秒超时，超时自动缩短提示词重试一次）/图片直连其配置的模型，产出以员工身份回群并进待验收；同题任务防并行重复调用；失败标阻塞中文报错，绝不静默回退 Muse 额度；API 花费不自动记账，主人可在账本手动加入。视频/音频如实标注由秘书/画布执行。",
    request: z.object({
      employeeId: z.number().int().positive(),
      prompt: z.string().trim().min(1).max(8000),
      taskId: z.number().int().positive().nullable().default(null),
      taskTitle: z.string().max(200).default(""),
      meetingId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({ ok: z.boolean(), taskId: z.number().nullable(), note: z.string() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, args.employeeId));
      if (!emp) throw new Error("员工不存在");
      if (emp.suspended) throw new Error(`${emp.name} 已停职，不能派活，先复职`);
      if (emp.roleKey === "canvas_admin") throw new Error("画布管理员是 Muse原生转接，不能走 API 直连");
      if (emp.channel !== "api") throw new Error(`${emp.name} 不是 API 员工`);
      const title = args.taskTitle || args.prompt.slice(0, 60);
      let taskId = args.taskId;
      let meetingId: number | null = args.meetingId;
      if (taskId) {
        const [existingTask] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, taskId));
        if (!existingTask) throw new Error("任务不存在");
        // 已产出/已完成的任务不重复执行，防秘书重试重复扣 API 费
        if (existingTask.status === "review" || existingTask.status === "done")
          return { ok: true, taskId, note: `任务已${existingTask.status === "done" ? "完成" : "进待验收"}，不重复执行扣费` };
        meetingId = meetingId ?? existingTask.meetingId ?? null;
      }
      // 同题防并行：同一员工同任务/同标题正在调用 API 时挡回，不重复扣费、不标阻塞
      const lockKey = taskId ? `task:${taskId}` : `emp:${emp.id}:${normalizeTitle(title)}`;
      if (apiInFlight.has(lockKey))
        return { ok: false, taskId, note: `「${title}」正在执行中（API 调用未返回），本次未重复调用、不重复扣费；不要标阻塞，等原调用回写` };
      if (!taskId) {
        const doingRows = await db
          .select()
          .from(schema.tasks)
          .where(and(eq(schema.tasks.employeeId, emp.id), eq(schema.tasks.status, "doing")));
        const sameTopic = doingRows.find(
          (t) => normalizeTitle(t.title) === normalizeTitle(title) && staleMinutesOf(t.updatedAt) < 10,
        );
        if (sameTopic)
          return {
            ok: false,
            taskId: sameTopic.id,
            note: `同题任务「${title}」已在执行中（任务#${sameTopic.id}），本次未重复调用 API、不重复扣费；不要标阻塞，等它回写`,
          };
      }
      apiInFlight.add(lockKey);
      try {
      const meeting = await resolveMeeting(db, meetingId);
      meetingId = meeting.id;
      if (!taskId) {
        const [row] = await db
          .insert(schema.tasks)
          .values({ meetingId, title, description: args.prompt, employeeId: emp.id, status: "doing" })
          .returning();
        taskId = row?.id ?? null;
      } else {
        await db
          .update(schema.tasks)
          .set({ status: "doing", employeeId: emp.id, meetingId, updatedAt: now() })
          .where(eq(schema.tasks.id, taskId));
      }
      const fail = async (note: string) => {
        if (taskId)
          await db
            .update(schema.tasks)
            .set({ status: "blocked", blockReason: note, updatedAt: now() })
            .where(eq(schema.tasks.id, taskId));
        await postMessage(db, {
          meetingId,
          senderKind: "employee",
          employeeId: emp.id,
          senderName: emp.name,
          content: `主人，我这边执行失败了：${note}。已停住报错，没有改走 Muse 额度。`,
          taskId,
        });
        ctx.invalidateQueries();
        return { ok: false, taskId, note };
      };
      if (emp.category === "video" || emp.category === "audio") {
        const note = `${emp.category === "video" ? "视频" : "音频"} API 协议各家不一，本空间不假装直连；请由秘书安排或在 Muse画布生产，任务已记录。`;
        if (taskId)
          await db
            .update(schema.tasks)
            .set({ status: "blocked", blockReason: note, updatedAt: now() })
            .where(eq(schema.tasks.id, taskId));
        await postMessage(db, {
          meetingId,
          senderKind: "employee",
          employeeId: emp.id,
          senderName: emp.name,
          content: note,
          taskId,
        });
        ctx.invalidateQueries();
        return { ok: false, taskId, note };
      }
      if (!emp.apiConfigId) return fail("还没绑定 API 配置，请在「模型/API」里配置并绑定到我");
      const [cfg] = await db.select().from(schema.apiConfigs).where(eq(schema.apiConfigs.id, emp.apiConfigId));
      if (!cfg) return fail("绑定的 API 配置已被删除");
      if (!cfg.baseUrl || !cfg.model) return fail(`API 配置「${cfg.name}」缺服务商地址或模型`);
      if (emp.category !== "general" && cfg.category !== emp.category)
        return fail(`API 配置「${cfg.name}」是${cfg.category}类，与我的工种 ${emp.category} 不匹配，已停住不乱执行`);
      const empSkillRows = await db
        .select()
        .from(schema.employeeSkills)
        .where(eq(schema.employeeSkills.employeeId, emp.id))
        .orderBy(asc(schema.employeeSkills.sort), asc(schema.employeeSkills.id));
      const enabledSkills = resolveEnabledSkills(emp, empSkillRows.length ? empSkillRows : undefined);
      const card = skillCardWithSkills(emp, empSkillRows.length ? empSkillRows : undefined);
      // 输出限长：长交付拆分交付，先交核心部分，避免整篇生成超时被掐断
      const outputRule =
        "输出限长：全文控制在 6000 字以内，表格只留必要列、不要复述任务原文；内容实在装不下时先交核心交付并在结尾注明「余下部分待续」，不要为了写全而无限展开。";
      const execPrompt = card
        ? `${card}\n\n【本次任务】\n${args.prompt}\n\n按技能卡的交付格式产出，交稿前逐项对照质量清单自检；做不到的项如实说明，不要凑合。${outputRule}`
        : `${args.prompt}\n\n${outputRule}`;
      try {
        if (cfg.category === "image" || emp.category === "image") {
          // 生图提示词不塞整张技能卡（会污染画面），只带质量约束 + 已启用的图片写法技能
          const imageSkill = enabledSkills.find((s) => s.key === "image-writing");
          const img = await callImage(
            cfg.baseUrl,
            cfg.apiKey,
            cfg.model,
            card
              ? `${args.prompt}\n硬性约束：主体特征准确、构图与光线清晰、风格统一、画面内无可读文字（新图片模型：一次写清主体/构图/光线/风格，少堆关键词）。${imageSkill ? `\n图片写法：${imageSkill.coreRules}` : ""}`
              : args.prompt,
          );
          let url = img.url ?? "";
          let blobKey = "";
          if (img.url && !img.b64_json) {
            // 服务商图片链接常会过期：尽量下载转存为公司自己的文件，失败才保留原链接并如实标注
            try {
              const imgRes = await fetchWithTimeout(img.url, {}, 30000);
              if (imgRes.ok) {
                const buf = new Uint8Array(await imgRes.arrayBuffer());
                if (buf.length > 0 && buf.length <= 20 * 1024 * 1024) {
                  blobKey = `api-image-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
                  await ctx.blobs.put(blobKey, buf, {
                    contentType: imgRes.headers.get("content-type") || "image/png",
                  });
                  url = "";
                }
              }
            } catch {
              // 保留原链接，成果里注明可能过期
            }
          }
          if (img.b64_json) {
            const bytes = Uint8Array.from(atob(img.b64_json), (c) => c.charCodeAt(0));
            blobKey = `api-image-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
            await ctx.blobs.put(blobKey, bytes, { contentType: "image/png" });
            url = await ctx.blobs.getUrl(blobKey);
          }
          await db.insert(schema.artifacts).values({
            kind: "image",
            projectName: title,
            role: "image",
            title,
            content: blobKey ? args.prompt : `${args.prompt}（图片为服务商外链，可能过期）`,
            blobKey,
            url,
            taskId,
            employeeId: emp.id,
          });
          if (taskId)
            await db
              .update(schema.tasks)
              .set({ status: "review", result: `已生成图片（${cfg.name} / ${cfg.model}），见成果库`, actualCost: `API:${cfg.name}`, updatedAt: now() })
              .where(eq(schema.tasks.id, taskId));
          await postMessage(db, {
            meetingId,
            senderKind: "employee",
            employeeId: emp.id,
            senderName: emp.name,
            content: `图片生成好了（${cfg.name} / ${cfg.model}），已进成果库等主人验收。提示词：${args.prompt.slice(0, 200)}`,
            taskId,
          });
          // 账本只自动记 Muse：API 花费不自动记账，主人可在账本手动加入
          ctx.invalidateQueries();
          return { ok: true, taskId, note: "图片已生成，进待验收（API 花费未自动记账，可在账本手动加入）" };
        }
        let chatResult: Awaited<ReturnType<typeof callChat>>;
        let retryNote = "";
        try {
          chatResult = await callChat(cfg.baseUrl, cfg.apiKey, cfg.model, execPrompt);
        } catch (e) {
          if (!(e instanceof ApiCallError) || e.kind !== "timeout") throw e;
          // 超时自动重试一次：精简技能卡（只留相关段落）+ 任务截断 + 输出更短；
          // 第一次上游可能已计费，重试前先在群里如实标注，不静默重复扣费
          await postMessage(db, {
            meetingId,
            senderKind: "employee",
            employeeId: emp.id,
            senderName: emp.name,
            content: `${e.message}。我缩短提示词自动重试一次（精简技能卡、输出限长）；第一次调用上游可能已计费，以服务商账单为准。`,
            taskId,
          });
          ctx.invalidateQueries();
          const shortCard = condensedSkillCard(card);
          const shortPrompt = `${shortCard ? `${shortCard}\n\n` : ""}【本次任务】\n${args.prompt.slice(0, 4000)}\n\n只交核心交付，全文控制在 3000 字以内，表格精简，交稿前对照质量清单自检。`;
          chatResult = await callChat(cfg.baseUrl, cfg.apiKey, cfg.model, shortPrompt, 3500);
          retryNote = "（第一次调用超时后已缩短提示词重试成功；第一次上游可能已计费，以服务商账单为准）";
        }
        const { content, tokens, truncated } = chatResult;
        const finalContent = `${content}${truncated ? "\n\n（注：输出达到长度上限被截断，余下部分需要时再续交）" : ""}${retryNote ? `\n\n${retryNote}` : ""}`;
        if (taskId)
          await db
            .update(schema.tasks)
            .set({
              status: "review",
              result: finalContent,
              actualCost: `${tokens ? `API:${cfg.name}，${tokens} tokens` : `API:${cfg.name}`}（未自动记账）`,
              updatedAt: now(),
            })
            .where(eq(schema.tasks.id, taskId));
        await postMessage(db, {
          meetingId,
          senderKind: "employee",
          employeeId: emp.id,
          senderName: emp.name,
          content: finalContent,
          taskId,
        });
        // 账本只自动记 Muse：API 花费不自动记账，主人可在账本手动加入
        ctx.invalidateQueries();
        return { ok: true, taskId, note: "已生成，进待验收（API 花费未自动记账，可在账本手动加入）" };
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
      } finally {
        apiInFlight.delete(lockKey);
      }
    },
  }),

  addLedgerEntry: defineAction({
    description: "主人手动记一笔账：账本只自动记录 Muse 消耗，API 花费不自动记账，由主人在这里手动加入（可加可不加），与 Muse 分开、合计只算 Muse。",
    request: z.object({
      channel: z.enum(["muse", "api", "other"]).default("other"),
      label: z.string().trim().min(1).max(200),
      amount: z.number().nullable().default(null),
      note: z.string().max(500).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [row] = await db.insert(schema.ledger).values(args).returning();
      ctx.invalidateQueries();
      return { id: row?.id ?? 0 };
    },
  }),

  saveArtifact: defineAction({
    description: "主人手动归档一件成果到成果库（按项目归类：final成片/segment分段/image图片/process过程资料/history历史版本）。",
    request: z.object({
      kind: z.enum(["text", "image", "video", "audio", "doc"]).default("text"),
      projectName: z.string().max(200).default(""),
      role: z.enum(["final", "segment", "image", "process", "history"]).default("process"),
      sortOrder: z.number().int().min(0).max(999).default(0),
      duration: z.string().max(60).default(""),
      title: z.string().trim().min(1).max(200),
      content: z.string().max(20000).default(""),
      url: z.string().max(1000).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const siblings = await db.select().from(schema.artifacts);
      const existing = siblings.find(
        (x) =>
          normalizeProjectName(x.projectName.trim() || "未归项目") === normalizeProjectName(args.projectName.trim() || "未归项目") &&
          x.role === args.role &&
          normalizeTitle(x.title) === normalizeTitle(args.title) &&
          x.sortOrder === args.sortOrder,
      );
      if (existing) {
        await db
          .update(schema.artifacts)
          .set({
            kind: args.kind,
            projectName: args.projectName,
            content: args.content || existing.content,
            url: args.url || existing.url,
            duration: args.duration || existing.duration,
            archived: 0,
            archivedAt: null,
          })
          .where(eq(schema.artifacts.id, existing.id));
        ctx.invalidateQueries();
        return { id: existing.id };
      }
      const [row] = await db.insert(schema.artifacts).values(args).returning();
      ctx.invalidateQueries();
      return { id: row?.id ?? 0 };
    },
  }),

  setArtifactArchived: defineAction({
    description:
      "归档或恢复成果库里的一件成果（成片/分段/图片/过程/历史均可）：归档后默认展厅不显示，在「已归档」筛选里可恢复；不删任何文件。主人界面操作或主人明确指令时用。",
    request: z.object({ id: z.number().int().positive(), archived: z.boolean() }),
    response: z.object({ ok: z.boolean(), title: z.string(), archived: z.boolean() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [row] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, args.id)).limit(1);
      if (!row) throw new Error("这件成果不存在，可能已被删除");
      await db
        .update(schema.artifacts)
        .set({ archived: args.archived ? 1 : 0, archivedAt: args.archived ? now() : null })
        .where(eq(schema.artifacts.id, args.id));
      await db.insert(schema.ledger).values({
        channel: "other",
        label: `成果库${args.archived ? "归档" : "恢复"}：${row.title}`,
        note: `项目「${row.projectName.trim() || "未归项目"}」· ${row.role} · 主人操作`,
        taskId: row.taskId,
        employeeId: row.employeeId,
      });
      ctx.invalidateQueries();
      return { ok: true, title: row.title, archived: args.archived };
    },
  }),

  deleteArtifact: defineAction({
    description:
      "删除成果库里的一件成果记录（不可恢复）。删除属托管底线：秘书/托管不得代批或自行执行，只有主人界面二次确认或主人明确指令才可调用。只删公司成果记录，不删画布项目与本地文件；删除记账本日志。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), deletedTitle: z.string() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const [row] = await db.select().from(schema.artifacts).where(eq(schema.artifacts.id, args.id)).limit(1);
      if (!row) throw new Error("这件成果不存在，可能已被删除");
      await db.delete(schema.artifacts).where(eq(schema.artifacts.id, args.id));
      await db.insert(schema.ledger).values({
        channel: "other",
        label: `成果库删除：${row.title}`,
        note: `项目「${row.projectName.trim() || "未归项目"}」· ${row.role} · 只删公司成果记录，未动画布项目与本地文件 · 主人确认删除`,
        taskId: row.taskId,
        employeeId: row.employeeId,
      });
      ctx.invalidateQueries();
      return { ok: true, deletedTitle: row.title };
    },
  }),

  setProjectArchived: defineAction({
    description:
      "归档或恢复成果库整个项目卡：归档后默认展厅不显示该项目，在「已归档」筛选里可恢复（单件归档标记原样保留）。restoreArchivedItems=true 时恢复同时把项目内已归档单件一并恢复。主人界面操作或主人明确指令时用。",
    request: z.object({
      projectName: z.string().trim().min(1).max(200),
      archived: z.boolean(),
      restoreArchivedItems: z.boolean().default(false),
    }),
    response: z.object({ ok: z.boolean(), projectName: z.string(), archived: z.boolean(), restoredItems: z.number() }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      let restoredItems = 0;
      if (args.archived) {
        const [existing] = await db
          .select()
          .from(schema.archivedProjects)
          .where(eq(schema.archivedProjects.projectName, args.projectName))
          .limit(1);
        if (!existing) await db.insert(schema.archivedProjects).values({ projectName: args.projectName });
      } else {
        await db.delete(schema.archivedProjects).where(eq(schema.archivedProjects.projectName, args.projectName));
        if (args.restoreArchivedItems) {
          const rows = await db.select().from(schema.artifacts);
          for (const r of rows) {
            if ((r.projectName.trim() || "未归项目") === args.projectName && r.archived === 1) {
              await db.update(schema.artifacts).set({ archived: 0, archivedAt: null }).where(eq(schema.artifacts.id, r.id));
              restoredItems += 1;
            }
          }
        }
      }
      await db.insert(schema.ledger).values({
        channel: "other",
        label: `成果库项目${args.archived ? "归档" : "恢复"}：${args.projectName}`,
        note: restoredItems ? `同时恢复已归档单件 ${restoredItems} 件 · 主人操作` : "主人操作",
      });
      ctx.invalidateQueries();
      return { ok: true, projectName: args.projectName, archived: args.archived, restoredItems };
    },
  }),

  deleteProjectArtifacts: defineAction({
    description:
      "删除成果库某项目内全部成果记录（成片/分段/图片/过程/历史，含已归档，不可恢复）。删除属托管底线：秘书/托管不得代批或自行执行，只有主人界面二次确认或主人明确指令才可调用。只删公司成果记录，不删画布项目、任务与本地文件；删除记账本日志并返回计数。",
    request: z.object({ projectName: z.string().trim().min(1).max(200) }),
    response: z.object({ ok: z.boolean(), projectName: z.string(), deleted: z.number(), titles: z.array(z.string()) }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const rows = (await db.select().from(schema.artifacts)).filter(
        (r) => (r.projectName.trim() || "未归项目") === args.projectName,
      );
      for (const r of rows) await db.delete(schema.artifacts).where(eq(schema.artifacts.id, r.id));
      await db.delete(schema.archivedProjects).where(eq(schema.archivedProjects.projectName, args.projectName));
      const titles = rows.map((r) => r.title);
      await db.insert(schema.ledger).values({
        channel: "other",
        label: `成果库删除项目成果：${args.projectName}（${rows.length} 件）`,
        note: `${titles.join("；").slice(0, 480)}${titles.join("；").length > 480 ? "…" : ""} · 只删公司成果记录，未动画布项目、任务与本地文件 · 主人确认删除`,
      });
      ctx.invalidateQueries();
      return { ok: true, projectName: args.projectName, deleted: rows.length, titles };
    },
  }),

  clearTestData: defineAction({
    description:
      "清空测试数据（不可恢复），仅在主人明确下令并确认范围后调用，秘书/托管不得自行执行、不得代批。scope=messagesOnly：删全部会议/消息/派活记录，保留公司/员工/部门/任务/成果/审批/账本/API配置/托管设置；scope=fullRetest：另删任务/成果/审批/账本，只保留公司/员工/部门/API配置/托管设置/SOP。清空后自动建一场空白新会议为当前会议，返回各表删除计数。",
    request: z.object({ scope: z.enum(["messagesOnly", "fullRetest"]) }),
    response: z.object({
      ok: z.boolean(),
      scope: z.enum(["messagesOnly", "fullRetest"]),
      deleted: z.object({
        meetings: z.number(),
        messages: z.number(),
        dispatches: z.number(),
        tasks: z.number(),
        artifacts: z.number(),
        approvals: z.number(),
        ledger: z.number(),
        attachments: z.number(),
      }),
      newMeetingId: z.number(),
    }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.founded !== 1) throw new Error("公司还没建成");
      const countOf = async (table: typeof schema.meetings | typeof schema.messages | typeof schema.dispatches | typeof schema.tasks | typeof schema.artifacts | typeof schema.approvals | typeof schema.ledger | typeof schema.messageAttachments) => {
        const [r] = await db.select({ n: count() }).from(table);
        return r?.n ?? 0;
      };
      const deleted = {
        meetings: await countOf(schema.meetings),
        messages: await countOf(schema.messages),
        dispatches: await countOf(schema.dispatches),
        tasks: args.scope === "fullRetest" ? await countOf(schema.tasks) : 0,
        artifacts: args.scope === "fullRetest" ? await countOf(schema.artifacts) : 0,
        approvals: args.scope === "fullRetest" ? await countOf(schema.approvals) : 0,
        ledger: args.scope === "fullRetest" ? await countOf(schema.ledger) : 0,
        attachments: await countOf(schema.messageAttachments),
      };
      if (args.scope === "fullRetest") {
        await db.delete(schema.artifacts);
        await db.delete(schema.archivedProjects);
        await db.delete(schema.approvals);
        await db.delete(schema.ledger);
        await db.delete(schema.tasks);
      } else {
        // 任务保留，但来源会议/消息已删：断开引用，避免挂到新会议名下
        await db.update(schema.tasks).set({ meetingId: null, sourceMessageId: null });
      }
      await db.delete(schema.messageAttachments);
      await db.delete(schema.dispatches);
      await db.delete(schema.messages);
      await db.delete(schema.meetings);
      const [meeting] = await db.insert(schema.meetings).values({ title: "", status: "active" }).returning();
      if (!meeting) throw new Error("清空后新建会议失败");
      await db
        .update(schema.company)
        .set({ currentMeetingId: meeting.id, updatedAt: now() })
        .where(eq(schema.company.id, 1));
      if (args.scope === "messagesOnly") {
        await db.insert(schema.ledger).values({
          channel: "other",
          label: "清空测试数据（只清消息）",
          note: `删会议 ${deleted.meetings} 场、消息 ${deleted.messages} 条、派活 ${deleted.dispatches} 条；任务/成果/审批/账本保留 · 主人指令`,
        });
      }
      ctx.invalidateQueries();
      return { ok: true, scope: args.scope, deleted, newMeetingId: meeting.id };
    },
  }),

  cleanupDuplicates: defineAction({
    description:
      "清理残留/重复记录（不可恢复）：按显式 ids 删除残留或重复的任务、已决重复审批、重复账本条目，账本对账去重。删除属托管底线：秘书/托管永不代批、不得自行决定范围；只有主人明确批准清理（如「清理残留任务和重复审批，账本对账去重」）后才可调用，bossApproved 必须为 true、reason 写主人批准原话，ids 只传主人批准范围内的记录。进行中/待验收任务与待批审批拒绝删除（防误删在途工作与审批门）；重复任务的引用可用 taskReplacements 指向保留任务，其余引用断开、依赖改指保留任务。已不存在的 id 计入 missingIds 不报错，重复调用安全；实际删除记一条账本审计日志（金额为空、不影响合计），返回删除计数、清理后今日已代批、账本各渠道合计、剩余任务 id 与员工状态供复核。",
    request: z.object({
      bossApproved: z.literal(true),
      reason: z.string().trim().min(4).max(300),
      taskIds: z.array(z.number().int().positive()).max(50).default([]),
      approvalIds: z.array(z.number().int().positive()).max(50).default([]),
      ledgerIds: z.array(z.number().int().positive()).max(50).default([]),
      taskReplacements: z
        .array(z.object({ fromId: z.number().int().positive(), toId: z.number().int().positive() }))
        .max(50)
        .default([]),
    }),
    response: z.object({
      ok: z.boolean(),
      deleted: z.object({ tasks: z.number(), approvals: z.number(), ledger: z.number() }),
      deletedIds: z.object({
        taskIds: z.array(z.number()),
        approvalIds: z.array(z.number()),
        ledgerIds: z.array(z.number()),
      }),
      missingIds: z.object({
        taskIds: z.array(z.number()),
        approvalIds: z.array(z.number()),
        ledgerIds: z.array(z.number()),
      }),
      delegatedToday: z.number(),
      ledgerTotals: z.array(
        z.object({ channel: z.enum(["muse", "api", "other"]), count: z.number(), amountSum: z.number() }),
      ),
      remainingTaskIds: z.array(z.number()),
      employeeStatuses: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          status: z.string(),
          currentTaskId: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.founded !== 1) throw new Error("公司还没建成");
      const uniq = (ids: number[]) => [...new Set(ids)];
      const taskIds = uniq(args.taskIds);
      const approvalIds = uniq(args.approvalIds);
      const ledgerIds = uniq(args.ledgerIds);
      if (!taskIds.length && !approvalIds.length && !ledgerIds.length)
        throw new Error("没有指定要清理的记录：taskIds/approvalIds/ledgerIds 至少给一个显式 id");

      const [allTasks, allApprovals, allLedger] = await Promise.all([
        db.select().from(schema.tasks),
        db.select().from(schema.approvals),
        db.select().from(schema.ledger),
      ]);
      const taskById = new Map(allTasks.map((t) => [t.id, t]));
      const approvalById = new Map(allApprovals.map((a) => [a.id, a]));
      const ledgerById = new Map(allLedger.map((l) => [l.id, l]));

      // 引用改指：重复任务的审批/账本/成果/消息/依赖指向保留任务，不留悬空引用
      const replacements = new Map<number, number>();
      for (const r of args.taskReplacements) {
        if (!taskIds.includes(r.fromId)) throw new Error(`taskReplacements 的 fromId=${r.fromId} 不在 taskIds 里`);
        if (taskIds.includes(r.toId)) throw new Error(`保留任务 ${r.toId} 不能同时出现在 taskIds 里`);
        if (!taskById.has(r.toId)) throw new Error(`保留任务 ${r.toId} 不存在，无法改指引用`);
        replacements.set(r.fromId, r.toId);
      }

      const tasksToDelete = taskIds.map((id) => taskById.get(id)).filter((t): t is TaskRow => !!t);
      const approvalsToDelete = approvalIds
        .map((id) => approvalById.get(id))
        .filter((a): a is NonNullable<typeof a> => !!a);
      const ledgerToDelete = ledgerIds.map((id) => ledgerById.get(id)).filter((l): l is NonNullable<typeof l> => !!l);

      // 安全闸：不删在途工作、不删待批审批门；先全部校验再动手，避免删一半
      const activeTasks = tasksToDelete.filter((t) => t.status === "doing" || t.status === "review");
      if (activeTasks.length)
        throw new Error(
          `拒绝清理：任务 ${activeTasks.map((t) => `#${t.id}「${t.title}」(${t.status})`).join("、")} 正在进行/待验收，不是残留重复记录`,
        );
      const pendingApprovals = approvalsToDelete.filter((a) => a.status === "pending");
      if (pendingApprovals.length)
        throw new Error(
          `拒绝清理：审批 ${pendingApprovals.map((a) => `#${a.id}「${a.title}」`).join("、")} 还在待批，不能绕过审批门删除`,
        );

      const auditParts: string[] = [];
      if (tasksToDelete.length)
        auditParts.push(
          `删任务 ${tasksToDelete.map((t) => `#${t.id}「${t.title}」(${t.status}${replacements.has(t.id) ? `→保留#${replacements.get(t.id)}` : ""})`).join("、")}`,
        );
      if (approvalsToDelete.length)
        auditParts.push(
          `删重复审批 ${approvalsToDelete.map((a) => `#${a.id}「${a.title}」(${a.status}${a.estimateAmount != null ? ` ✦${a.estimateAmount}` : ""})`).join("、")}`,
        );
      if (ledgerToDelete.length)
        auditParts.push(
          `删重复账本 ${ledgerToDelete.map((l) => `#${l.id}「${l.label}」(${l.channel}${l.amount != null ? ` ${l.amount}` : ""})`).join("、")}`,
        );

      // 先改指/断开被删任务的引用，再删本体
      for (const t of tasksToDelete) {
        const target = replacements.get(t.id) ?? null;
        await db.update(schema.approvals).set({ taskId: target }).where(eq(schema.approvals.taskId, t.id));
        await db.update(schema.ledger).set({ taskId: target }).where(eq(schema.ledger.taskId, t.id));
        await db.update(schema.artifacts).set({ taskId: target }).where(eq(schema.artifacts.taskId, t.id));
        await db.update(schema.messages).set({ taskId: target }).where(eq(schema.messages.taskId, t.id));
      }
      if (tasksToDelete.length) {
        const deletedTaskIdSet = new Set(tasksToDelete.map((t) => t.id));
        for (const o of allTasks) {
          if (deletedTaskIdSet.has(o.id) || !o.dependsOn) continue;
          const deps = o.dependsOn.split(/[,，\s]+/).filter(Boolean);
          const next = [
            ...new Set(
              deps
                .map((d) => Number(d.replace(/^#/, "")))
                .filter((n) => Number.isInteger(n) && n > 0)
                .map((n) => (deletedTaskIdSet.has(n) ? (replacements.get(n) ?? 0) : n))
                .filter((n) => n > 0 && n !== o.id),
            ),
          ];
          if (next.join(",") !== deps.map((d) => Number(d.replace(/^#/, ""))).join(","))
            await db.update(schema.tasks).set({ dependsOn: next.join(",") }).where(eq(schema.tasks.id, o.id));
        }
      }
      for (const l of ledgerToDelete) await db.delete(schema.ledger).where(eq(schema.ledger.id, l.id));
      for (const a of approvalsToDelete) await db.delete(schema.approvals).where(eq(schema.approvals.id, a.id));
      for (const t of tasksToDelete) await db.delete(schema.tasks).where(eq(schema.tasks.id, t.id));

      const deletedCount = tasksToDelete.length + approvalsToDelete.length + ledgerToDelete.length;
      if (deletedCount > 0) {
        await db.insert(schema.ledger).values({
          channel: "other",
          label: "清理残留/重复记录（主人批准）",
          note: `${args.reason} · ${auditParts.join("；")}`.slice(0, 1000),
        });
      }

      // 复核口径：今日已代批、账本合计、剩余任务、员工状态（布布应回 idle）
      const [remainingTasks, remainingApprovals, remainingLedger, emps, dispatchRows] = await Promise.all([
        db.select().from(schema.tasks).orderBy(asc(schema.tasks.id)),
        db.select().from(schema.approvals),
        db.select({ channel: schema.ledger.channel, amount: schema.ledger.amount }).from(schema.ledger),
        db.select().from(schema.employees).orderBy(asc(schema.employees.sort), asc(schema.employees.id)),
        db.select().from(schema.dispatches).where(eq(schema.dispatches.status, "running")),
      ]);
      const pendingEmpIds = new Set(
        remainingApprovals.filter((a) => a.status === "pending" && a.employeeId != null).map((a) => a.employeeId as number),
      );
      const secretaryBusy = dispatchRows.some((d) => staleMinutesOf(d.updatedAt ?? d.startedAt) < STALE_MINUTES);
      ctx.invalidateQueries();
      return {
        ok: true,
        deleted: { tasks: tasksToDelete.length, approvals: approvalsToDelete.length, ledger: ledgerToDelete.length },
        deletedIds: {
          taskIds: tasksToDelete.map((t) => t.id),
          approvalIds: approvalsToDelete.map((a) => a.id),
          ledgerIds: ledgerToDelete.map((l) => l.id),
        },
        missingIds: {
          taskIds: taskIds.filter((id) => !taskById.has(id)),
          approvalIds: approvalIds.filter((id) => !approvalById.has(id)),
          ledgerIds: ledgerIds.filter((id) => !ledgerById.has(id)),
        },
        delegatedToday: await delegatedTodayAmount(db),
        ledgerTotals: (["muse", "api", "other"] as const).map((ch) => {
          const rows = remainingLedger.filter((l) => l.channel === ch);
          return { channel: ch, count: rows.length, amountSum: rows.reduce((acc, l) => acc + (l.amount ?? 0), 0) };
        }),
        remainingTaskIds: remainingTasks.map((t) => t.id),
        employeeStatuses: emps.map((e) => {
          const derived = deriveStatus(e, remainingTasks, pendingEmpIds, secretaryBusy);
          return { id: e.id, name: e.name, status: derived.status, currentTaskId: derived.currentTaskId };
        }),
      };
    },
  }),

  purgeProject: defineAction({
    description:
      "定向清理整场会议及其项目（不可恢复）：按 meetingId 删除该会议全部消息/附件/派活/任务，及与这些任务关联、或提及该项目名（任务画布项目名/成果项目名）的审批/成果/账本条目，成果与附件的 blob 原件一并删除；不留提及该项目的审计账本条目、不发系统消息。删除属托管底线：秘书/托管永不代批、不得自行执行；只有主人明确下令取消某项目并要求删干净时才可调用，bossApproved 必须为 true、reason 写主人原话。员工状态由剩余任务派生、自动回空闲，今日已代批按剩余审批重算；当前会议被删则切到剩余最近一场、无剩余则新建空白会议。其他会议的任务/成果/账本不受影响（仅清掉其对被删任务的依赖引用）。会议不存在返回 found=false 不报错。返回各表删除计数、今日已代批、当前会议 id 与员工状态供复核。",
    request: z.object({
      meetingId: z.number().int().positive(),
      bossApproved: z.literal(true),
      reason: z.string().trim().min(4).max(300),
    }),
    response: z.object({
      ok: z.boolean(),
      found: z.boolean(),
      meetingId: z.number(),
      reason: z.string(),
      projectNames: z.array(z.string()),
      deleted: z.object({
        meetings: z.number(),
        messages: z.number(),
        attachments: z.number(),
        dispatches: z.number(),
        tasks: z.number(),
        approvals: z.number(),
        artifacts: z.number(),
        ledger: z.number(),
        blobs: z.number(),
        blobsFailed: z.number(),
      }),
      delegatedToday: z.number(),
      currentMeetingId: z.number(),
      employeeStatuses: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          status: z.string(),
          currentTaskId: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.founded !== 1) throw new Error("公司还没建成");

      const employeeStatusesOf = async () => {
        const [remainingTasks, remainingApprovals, emps, dispatchRows] = await Promise.all([
          db.select().from(schema.tasks),
          db.select().from(schema.approvals),
          db.select().from(schema.employees).orderBy(asc(schema.employees.sort), asc(schema.employees.id)),
          db.select().from(schema.dispatches).where(eq(schema.dispatches.status, "running")),
        ]);
        const pendingEmpIds = new Set(
          remainingApprovals
            .filter((a) => a.status === "pending" && a.employeeId != null)
            .map((a) => a.employeeId as number),
        );
        const secretaryBusy = dispatchRows.some((d) => staleMinutesOf(d.updatedAt ?? d.startedAt) < STALE_MINUTES);
        return emps.map((e) => {
          const derived = deriveStatus(e, remainingTasks, pendingEmpIds, secretaryBusy);
          return { id: e.id, name: e.name, status: derived.status, currentTaskId: derived.currentTaskId };
        });
      };
      const zeroDeleted = {
        meetings: 0,
        messages: 0,
        attachments: 0,
        dispatches: 0,
        tasks: 0,
        approvals: 0,
        artifacts: 0,
        ledger: 0,
        blobs: 0,
        blobsFailed: 0,
      };

      const [meeting] = await db.select().from(schema.meetings).where(eq(schema.meetings.id, args.meetingId));
      if (!meeting) {
        const { current } = await ensureMeetings(db, comp);
        return {
          ok: true,
          found: false,
          meetingId: args.meetingId,
          reason: args.reason,
          projectNames: [],
          deleted: zeroDeleted,
          delegatedToday: await delegatedTodayAmount(db),
          currentMeetingId: current.id,
          employeeStatuses: await employeeStatusesOf(),
        };
      }

      const [allTasks, allMessages, allDispatches, allApprovals, allArtifacts, allLedger, allAttachments, allArchived] =
        await Promise.all([
          db.select().from(schema.tasks),
          db.select().from(schema.messages),
          db.select().from(schema.dispatches),
          db.select().from(schema.approvals),
          db.select().from(schema.artifacts),
          db.select().from(schema.ledger),
          db.select().from(schema.messageAttachments),
          db.select().from(schema.archivedProjects),
        ]);

      const meetingTasks = allTasks.filter((t) => t.meetingId === meeting.id);
      const taskIdSet = new Set(meetingTasks.map((t) => t.id));
      // 项目名取任务画布项目名与关联成果的项目名（不拿会议标题当匹配串，防误伤）
      const projectNames = [
        ...new Set(
          [
            ...meetingTasks.map((t) => t.canvasProject.trim()),
            ...allArtifacts.filter((a) => a.taskId != null && taskIdSet.has(a.taskId)).map((a) => a.projectName.trim()),
          ].filter((p) => p.length >= 2),
        ),
      ];
      const normalizedProjects = new Set(projectNames.map(normalizeProjectName).filter((p) => p.length >= 2));
      const mentionsProject = (text: string) => projectNames.some((p) => text.includes(p));

      const artifactsToDelete = allArtifacts.filter(
        (a) =>
          (a.taskId != null && taskIdSet.has(a.taskId)) ||
          (a.projectName.trim() && normalizedProjects.has(normalizeProjectName(a.projectName))),
      );
      const approvalsToDelete = allApprovals.filter(
        (a) => (a.taskId != null && taskIdSet.has(a.taskId)) || mentionsProject(`${a.title} ${a.detail}`),
      );
      const ledgerToDelete = allLedger.filter(
        (l) => (l.taskId != null && taskIdSet.has(l.taskId)) || mentionsProject(`${l.label} ${l.note}`),
      );
      const messagesToDelete = allMessages.filter(
        (m) => m.meetingId === meeting.id || (m.taskId != null && taskIdSet.has(m.taskId)),
      );
      const messageIdSet = new Set(messagesToDelete.map((m) => m.id));
      const attachmentsToDelete = allAttachments.filter(
        (a) => a.meetingId === meeting.id || (a.messageId != null && messageIdSet.has(a.messageId)),
      );
      const dispatchesToDelete = allDispatches.filter(
        (d) => d.meetingId === meeting.id || (d.messageId != null && messageIdSet.has(d.messageId)),
      );

      // blob 原件一并删；仍被保留成果/附件引用的 key 不动
      const artifactDeleteIds = new Set(artifactsToDelete.map((a) => a.id));
      const attachmentDeleteIds = new Set(attachmentsToDelete.map((a) => a.id));
      const keptBlobKeys = new Set(
        [
          ...allArtifacts.filter((a) => !artifactDeleteIds.has(a.id)).map((a) => a.blobKey),
          ...allAttachments.filter((a) => !attachmentDeleteIds.has(a.id)).map((a) => a.blobKey),
        ].filter(Boolean),
      );
      const blobKeysToDelete = [
        ...new Set(
          [...artifactsToDelete.map((a) => a.blobKey), ...attachmentsToDelete.map((a) => a.blobKey)].filter(
            (k) => k && !keptBlobKeys.has(k),
          ),
        ),
      ];

      const deleteByIds = async (
        table:
          | typeof schema.messageAttachments
          | typeof schema.dispatches
          | typeof schema.messages
          | typeof schema.ledger
          | typeof schema.approvals
          | typeof schema.artifacts
          | typeof schema.tasks,
        ids: number[],
      ) => {
        if (ids.length) await db.delete(table).where(inArray(table.id, ids));
      };
      await deleteByIds(schema.messageAttachments, attachmentsToDelete.map((a) => a.id));
      await deleteByIds(schema.dispatches, dispatchesToDelete.map((d) => d.id));
      await deleteByIds(schema.messages, messagesToDelete.map((m) => m.id));
      await deleteByIds(schema.ledger, ledgerToDelete.map((l) => l.id));
      await deleteByIds(schema.approvals, approvalsToDelete.map((a) => a.id));
      await deleteByIds(schema.artifacts, artifactsToDelete.map((a) => a.id));
      await deleteByIds(schema.tasks, meetingTasks.map((t) => t.id));
      await db.delete(schema.meetings).where(eq(schema.meetings.id, meeting.id));

      // 项目归档标记：该项目已无保留成果时一并清掉，不留项目名残影
      const remainingArtifactProjects = new Set(
        allArtifacts.filter((a) => !artifactDeleteIds.has(a.id)).map((a) => normalizeProjectName(a.projectName)),
      );
      for (const ap of allArchived) {
        const norm = normalizeProjectName(ap.projectName);
        if (normalizedProjects.has(norm) && !remainingArtifactProjects.has(norm))
          await db.delete(schema.archivedProjects).where(eq(schema.archivedProjects.id, ap.id));
      }

      // 其他会议任务对被删任务的依赖引用清掉，不留悬空 id
      for (const o of allTasks) {
        if (taskIdSet.has(o.id) || !o.dependsOn) continue;
        const deps = o.dependsOn
          .split(/[,，\s]+/)
          .map((d) => Number(d.replace(/^#/, "")))
          .filter((n) => Number.isInteger(n) && n > 0);
        const next = deps.filter((n) => !taskIdSet.has(n));
        if (next.length !== deps.length)
          await db.update(schema.tasks).set({ dependsOn: next.join(",") }).where(eq(schema.tasks.id, o.id));
      }

      let blobsDeleted = 0;
      let blobsFailed = 0;
      for (const key of blobKeysToDelete) {
        try {
          await ctx.blobs.delete(key);
          blobsDeleted += 1;
        } catch {
          blobsFailed += 1;
        }
      }

      // 当前会议：被删或已失效则切剩余最近一场，无剩余建空白会议
      const remainingMeetings = await db
        .select()
        .from(schema.meetings)
        .orderBy(desc(schema.meetings.updatedAt), desc(schema.meetings.id));
      let currentMeetingId = comp.currentMeetingId ?? 0;
      if (!remainingMeetings.some((m) => m.id === currentMeetingId)) {
        const next = remainingMeetings[0];
        if (next) {
          currentMeetingId = next.id;
        } else {
          const [created] = await db.insert(schema.meetings).values({ title: "", status: "active" }).returning();
          if (!created) throw new Error("清理后新建空白会议失败");
          currentMeetingId = created.id;
        }
        await db
          .update(schema.company)
          .set({ currentMeetingId, updatedAt: now() })
          .where(eq(schema.company.id, 1));
      }

      // 不写审计账本、不发系统消息：删干净就是不留提及该项目的记录
      ctx.invalidateQueries();
      return {
        ok: true,
        found: true,
        meetingId: meeting.id,
        reason: args.reason,
        projectNames,
        deleted: {
          meetings: 1,
          messages: messagesToDelete.length,
          attachments: attachmentsToDelete.length,
          dispatches: dispatchesToDelete.length,
          tasks: meetingTasks.length,
          approvals: approvalsToDelete.length,
          artifacts: artifactsToDelete.length,
          ledger: ledgerToDelete.length,
          blobs: blobsDeleted,
          blobsFailed,
        },
        delegatedToday: await delegatedTodayAmount(db),
        currentMeetingId,
        employeeStatuses: await employeeStatusesOf(),
      };
    },
  }),

  setDelegation: defineAction({
    description:
      "主人开启/收回托管授权：托管时秘书在单任务与单日上限（账本口径✦）内代批验收与批量，底线四件（超上限/发布/删除/切换API渠道，及对外发送）仍须主人；可设到期时间，到期自动收回亲批。收回立即生效。开启时自动扫一遍待批与待验收。",
    request: z.object({
      mode: z.enum(["manual", "trusted"]),
      taskLimit: z.number().min(0).max(1000000000).nullable().default(null),
      dailyLimit: z.number().min(0).max(1000000000).nullable().default(null),
      expiresAt: z.string().max(40).nullable().default(null),
    }),
    response: z.object({
      ok: z.boolean(),
      mode: z.enum(["manual", "trusted"]),
      autoApproved: z.number(),
      stillPending: z.number(),
      reviewTasks: z.number(),
    }),
    async handler(ctx, args) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.founded !== 1) throw new Error("公司还没建成");
      const expiresAt = args.expiresAt ? new Date(args.expiresAt) : null;
      if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new Error("到期时间无效");
      if (args.mode === "trusted" && expiresAt && expiresAt.getTime() <= Date.now())
        throw new Error("到期时间已过去，请选未来时间或长期");
      await db
        .update(schema.company)
        .set({
          delegationMode: args.mode,
          delegationTaskLimit: args.mode === "trusted" ? args.taskLimit : comp.delegationTaskLimit,
          delegationDailyLimit: args.mode === "trusted" ? args.dailyLimit : comp.delegationDailyLimit,
          delegationExpiresAt: args.mode === "trusted" ? expiresAt : null,
          updatedAt: now(),
        })
        .where(eq(schema.company.id, 1));
      const pending = await db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.status, "pending"))
        .orderBy(asc(schema.approvals.id));
      const reviewTasks = await db.select().from(schema.tasks).where(eq(schema.tasks.status, "review"));
      if (args.mode === "manual") {
        await postMessage(db, {
          senderKind: "system",
          senderName: "系统",
          content: `${comp.bossTitle}已收回托管授权，回到亲批模式：在途待确认停住，等主人逐个批准。`,
        });
        ctx.invalidateQueries();
        return { ok: true, mode: "manual" as const, autoApproved: 0, stillPending: pending.length, reviewTasks: reviewTasks.length };
      }
      const updatedComp: CompanyRow = {
        ...comp,
        delegationMode: "trusted",
        delegationTaskLimit: args.taskLimit,
        delegationDailyLimit: args.dailyLimit,
        delegationExpiresAt: expiresAt,
      };
      let dailyUsed = await delegatedTodayAmount(db);
      const autoApprovedTitles: string[] = [];
      const stillPendingTitles: string[] = [];
      for (const a of pending) {
        const amount = a.estimateAmount ?? parseEstimateAmount(a.estimate);
        const verdict = canAutoApprove(updatedComp, a.kind, amount, dailyUsed, `${a.title} ${a.detail}`);
        if (verdict.ok) {
          await db
            .update(schema.approvals)
            .set({ status: "approved", decidedBy: "secretary", decisionBasis: verdict.reason, estimateAmount: amount, decidedAt: now() })
            .where(eq(schema.approvals.id, a.id));
          await db.insert(schema.ledger).values({
            channel: "muse",
            label: `托管代批：${a.title}`,
            note: `${verdict.reason}${a.estimate ? `；预计消耗 ${a.estimate}` : ""}`,
            taskId: a.taskId,
            employeeId: a.employeeId,
          });
          dailyUsed += amount ?? 0;
          autoApprovedTitles.push(a.title);
        } else {
          await db.update(schema.approvals).set({ decisionBasis: verdict.reason }).where(eq(schema.approvals.id, a.id));
          stillPendingTitles.push(`${a.title}（${verdict.reason}）`);
        }
      }
      await postMessage(db, {
        senderKind: "system",
        senderName: "系统",
        content: `${comp.bossTitle}开启托管授权：单任务上限 ${args.taskLimit != null ? `✦${args.taskLimit}` : "未设"}、单日上限 ${args.dailyLimit != null ? `✦${args.dailyLimit}` : "未设"}${expiresAt ? `、到期 ${expiresAt.toLocaleString("zh-CN")}` : "、长期"}。秘书在上限内代批；超上限、发布、删除、切换 API 渠道、对外发送仍须主人。${autoApprovedTitles.length ? `已代批 ${autoApprovedTitles.length} 件。` : ""}`,
      });
      ctx.invalidateQueries();
      if (autoApprovedTitles.length || reviewTasks.length) {
        const dedupeKey = `delegation-${Date.now()}`;
        const delegationMeeting = await resolveMeeting(db);
        const [dispatch] = await db
          .insert(schema.dispatches)
          .values({ dedupeKey, meetingId: delegationMeeting.id, stage: "托管处理中" })
          .returning();
        if (dispatch) {
          await spawnSecretary(ctx, {
            dispatchId: dispatch.id,
            dedupeKey,
            instruction: [
              `主人刚开启托管授权，请处理积压：`,
              autoApprovedTitles.length
                ? `已代批通过（继续执行，不要再等主人）：${autoApprovedTitles.join("；")}`
                : "",
              reviewTasks.length
                ? `待验收任务 ${reviewTasks.length} 个：${reviewTasks.map((t) => `id=${t.id}「${t.title}」`).join("；")}。请先按质检标准审查（有质检员工就以其身份出结论），再用 reportWork 把每个任务以 status=review 回写并填 qcVerdict（pass/fail）与 qcNote 依据，系统据此代批通过或打回；拿不准的填 qcVerdict=na 留给主人。`
                : "",
              stillPendingTitles.length ? `仍等主人亲批（不要执行）：${stillPendingTitles.join("；")}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
            mentionNote: "这是托管开启后的积压处理指令。",
            meetingId: delegationMeeting.id,
          });
        }
      }
      ctx.invalidateQueries();
      return {
        ok: true,
        mode: "trusted" as const,
        autoApproved: autoApprovedTitles.length,
        stillPending: stillPendingTitles.length,
        reviewTasks: reviewTasks.length,
      };
    },
  }),

  applyRosterSlimming: defineAction({
    description:
      "一次性迁移（主人已批准）：AI视频公司 10岗精简为 5岗——删图图/影影/声声/剪剪/制制（任务与成果保留、改为未指派），探探+发发合并为选题运营，新增画布管理员（Muse原生），空部门清理，现有成果按项目归类。已执行过则直接跳过，不重复删人。",
    request: z.object({}),
    response: z.object({
      ok: z.boolean(),
      skipped: z.boolean(),
      removed: z.array(z.string()),
      added: z.array(z.string()),
      classified: z.number(),
    }),
    async handler(ctx) {
      const db = dbOf(ctx);
      const comp = await ensureCompany(db);
      if (comp.rosterSlimmed === 1) return { ok: true, skipped: true, removed: [], added: [], classified: 0 };
      if (comp.founded !== 1) return { ok: true, skipped: true, removed: [], added: [], classified: 0 };
      const emps = await db.select().from(schema.employees);
      const oldNames = ["图图", "影影", "声声", "剪剪", "制制", "探探", "发发"];
      const hasOldRoster = emps.some((e) => oldNames.includes(e.name));
      if (comp.typeKey !== "ai-video" && !hasOldRoster) {
        await db.update(schema.company).set({ rosterSlimmed: 1 }).where(eq(schema.company.id, 1));
        return { ok: true, skipped: true, removed: [], added: [], classified: 0 };
      }
      const removed: string[] = [];
      const added: string[] = [];
      const removeEmployee = async (emp: EmployeeRow) => {
        await db.update(schema.tasks).set({ employeeId: null }).where(eq(schema.tasks.employeeId, emp.id));
        await db.update(schema.artifacts).set({ employeeId: null }).where(eq(schema.artifacts.employeeId, emp.id));
        await db.update(schema.approvals).set({ employeeId: null }).where(eq(schema.approvals.employeeId, emp.id));
        await db.update(schema.ledger).set({ employeeId: null }).where(eq(schema.ledger.employeeId, emp.id));
        await db.delete(schema.employees).where(eq(schema.employees.id, emp.id));
        removed.push(`${emp.name}（${emp.title}）`);
      };
      for (const name of ["图图", "影影", "声声", "剪剪", "制制"]) {
        const emp = emps.find((e) => e.name === name && e.fixed === 0);
        if (emp) await removeEmployee(emp);
      }
      // 探探+发发合并为选题运营：保留探探改职责，删发发
      const preset = PRESETS.find((p) => p.key === "ai-video");
      const opsRole = preset?.roles.find((r) => r.title === "选题运营");
      const canvasRole = preset?.roles.find((r) => r.title === "画布管理员");
      const tantan = emps.find((e) => e.name === "探探" && e.fixed === 0);
      const fafa = emps.find((e) => e.name === "发发" && e.fixed === 0);
      if (tantan && opsRole) {
        await db
          .update(schema.employees)
          .set({ title: opsRole.title, duties: opsRole.duties, skills: opsRole.skills, persona: opsRole.persona, updatedAt: now() })
          .where(eq(schema.employees.id, tantan.id));
      }
      if (fafa) await removeEmployee(fafa);
      if (!tantan && opsRole) {
        await createRoles(db, [opsRole]);
        added.push(`${opsRole.name}（${opsRole.title}）`);
      }
      // 新增画布管理员（已有则确保 Muse原生）
      const existingCanvas = emps.find((e) => e.title === "画布管理员" && e.fixed === 0);
      if (!existingCanvas && canvasRole) {
        await createRoles(db, [canvasRole]);
        added.push(`${canvasRole.name}（${canvasRole.title}）`);
      } else if (existingCanvas && existingCanvas.channel !== "muse") {
        await db
          .update(schema.employees)
          .set({ channel: "muse", apiConfigId: null, updatedAt: now() })
          .where(eq(schema.employees.id, existingCanvas.id));
      }
      // 部门精简：统筹支持部→运营部，选题运营归运营部，删空部门（总裁办保留）
      let depts = await db.select().from(schema.departments);
      const legacyDept = depts.find((d) => d.name === "统筹支持部");
      const opsDeptExisting = depts.find((d) => d.name === "运营部");
      if (legacyDept && !opsDeptExisting) {
        await db.update(schema.departments).set({ name: "运营部" }).where(eq(schema.departments.id, legacyDept.id));
      }
      depts = await db.select().from(schema.departments);
      const opsDept = depts.find((d) => d.name === "运营部");
      const allEmps = await db.select().from(schema.employees);
      const opsEmp = allEmps.find((e) => e.title === "选题运营");
      if (opsEmp && opsDept && opsEmp.departmentId !== opsDept.id) {
        await db.update(schema.employees).set({ departmentId: opsDept.id }).where(eq(schema.employees.id, opsEmp.id));
      }
      const finalEmps = await db.select().from(schema.employees);
      for (const d of depts) {
        if (d.name === "总裁办") continue;
        if (!finalEmps.some((e) => e.departmentId === d.id)) {
          await db.delete(schema.departments).where(eq(schema.departments.id, d.id));
        }
      }
      // 名册排序：阿编、镜子、画布管理员、严严、选题运营
      const order = ["编剧", "分镜导演", "画布管理员", "一致性质检", "选题运营"];
      for (const [i, title] of order.entries()) {
        const emp = finalEmps.find((e) => e.title === title && e.fixed === 0);
        if (emp) await db.update(schema.employees).set({ sort: i }).where(eq(schema.employees.id, emp.id));
      }
      // 现有成果按项目归类（不丢失）：项目名取任务画布项目/任务名，角色按类型与标题判定
      const taskRows = await db.select().from(schema.tasks);
      const taskById = new Map(taskRows.map((t) => [t.id, t]));
      const artifactRows = await db.select().from(schema.artifacts);
      let classified = 0;
      for (const a of artifactRows) {
        if (a.projectName && a.role !== "process") continue;
        const task = a.taskId ? taskById.get(a.taskId) : undefined;
        const projectName = a.projectName || task?.canvasProject || "未归项目";
        let role = a.role;
        if (role === "process") {
          if (a.kind === "video" && /成片|最终|final/i.test(a.title)) role = "final";
          else if (a.kind === "video") role = "segment";
          else if (a.kind === "image") role = "image";
        }
        const segMatch = a.title.match(/第\s*(\d+)\s*段/);
        await db
          .update(schema.artifacts)
          .set({ projectName, role, sortOrder: a.sortOrder || (segMatch?.[1] ? Number(segMatch[1]) : 0) })
          .where(eq(schema.artifacts.id, a.id));
        classified += 1;
      }
      // SOP：旧默认制度直接升级为新版（含画布转接+托管）；主人改过的只追加缺失章节
      if (!comp.sop.includes("画布管理员")) {
        const isOldDefault = comp.sop.includes("公司制度（秘书派活时自动遵守）");
        await db
          .update(schema.company)
          .set({ sop: isOldDefault ? DEFAULT_SOP : `${comp.sop}\n\n${DEFAULT_SOP}` })
          .where(eq(schema.company.id, 1));
      }
      await db.update(schema.company).set({ rosterSlimmed: 1, updatedAt: now() }).where(eq(schema.company.id, 1));
      await postMessage(db, {
        senderKind: "system",
        senderName: "系统",
        content: `岗位精简完成：${removed.length ? `离职 ${removed.join("、")}（其任务与成果保留）` : "无离职"}；${added.length ? `入职 ${added.join("、")}；` : ""}探探与发发合并为选题运营。现员工 5 人：阿编（编剧）、镜子（分镜导演）、布布（画布管理员）、严严（一致性质检）、探探（选题运营）。生图/生视频/配音/剪辑在 Muse画布生产，画布管理员转接。`,
      });
      ctx.invalidateQueries();
      return { ok: true, skipped: false, removed, added, classified };
    },
  }),
} satisfies ActionsModule;
