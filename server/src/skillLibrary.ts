// 共享技能库：与 Muse画布同一套核心规则，公司侧按员工绑定取用。
// 来源只借方法与结构、全部自写改写，不整段复制任何仓库内容；
// 且已适配 Muse 自家最新模型——视频一次生成 30 秒（≤30 秒单段直出，
// >30 秒才分段末帧接力）、图片新模型一次写清主体/构图/光线/风格。
// 别家模型（Seedance/可灵/Veo 等）专属参数语法一律不注入。
// 防冲突：与员工技能卡 / MODEL_RULE 重叠处以已有技能卡与 30 秒口径为准，
// 这里只补缺口；派活注入时只带该员工已启用技能的精简核心规则，停用的不注入。

export type LibrarySkill = {
key: string;
name: string;
desc: string;
coreRules: string;
source: string;
};

export const SKILL_SOURCES =
"技能来源与署名（自写适配版，只借方法不整段复制）：video-shotcraft（Apache-2.0，借镜头配方思路）；muse-video-prompt-skill（MIT，借六段式骨架）；smixs/visual-skills（CC BY 4.0，作者 Serge Shima — github.com/smixs/visual-skills，借图片/视频写法结构）；cinematic-video-prompt-skill（MIT，借电影术语分类）；universal-video-skills（MIT，借通用方法）。全部已改写适配 Muse 自家模型：视频 30 秒一段、图片新模型；别家模型专属语法不注入。与已有技能卡冲突时以技能卡与 30 秒口径为准。";

export const SKILL_LIBRARY: LibrarySkill[] = [
{
key: "narrative-30s",
name: "30秒叙事节拍",
desc: "一段直出的完整小故事节拍，阿编写剧本用",
coreRules:
"≤30秒按一条连续叙事弧写：0-3秒钩子（冲突/悬念/反差开场，不平铺背景）→3-10秒立人物与处境→10-20秒升级或笑点推进→20-27秒高潮或反转→27-30秒情绪落点收尾。节拍是同一段内的连续动作链，不是分段断点；每5-8秒一个变化即可。中文台词短句（一句≤12字优先）、避正脸长对白，用画外音/侧脸/背影/字幕承载。>30秒才按每段≤30秒分章，每章自带小钩子与落点、章间留承接动作。",
source: "universal-video-skills（MIT）方法借鉴 + Muse 30秒口径自写",
},
{
key: "six-part",
name: "六段式提示词骨架",
desc: "视频生成提示词六部分写全，≤30秒只出一条",
coreRules:
"视频提示词按六部分写：①风格基调一句（画风/色调/质感）②主体与锚点（角色外貌服装标志物逐字固定）③场景环境（地点/陈设/光源方向）④时间轴动作链（按0-3/3-10/10-20/20-27/27-30秒等区间写连续动作）⑤镜头与光线（景别/机位/运镜先后衔接成一条运动线）⑥硬性约束与参考图分工（无可读文字、哪张图管脸/服装/场景）。≤30秒只出1条；>30秒每段1条并标段间接点。只写自然语言指令，不写别家模型的参数语法。",
source: "muse-video-prompt-skill（MIT）六段式借鉴，适配 Muse 30秒自写",
},
{
key: "shot-cards",
name: "镜头配方卡精选",
desc: "推近/跟随/环绕/拉远/卡点/特写，主运镜≤2",
coreRules:
"从镜头配方里挑着用，一段主运镜≤2种：推近（情绪逼近，写清起止景别）/跟随（陪人物移动，保持相对位置）/环绕（展示空间或高光时刻，角度克制）/拉远（收尾揭示全貌）/卡点（动作或音乐重拍处切景别或定格）/特写（只给情绪、手部关键动作或道具）。运镜写成先后衔接的一条运动线并注明速度变化（缓推/加速/停住），不写同一时刻互相矛盾的复合运动；每次景别变化要有动机（人物走近、转身、抬头），不靠硬切堆镜头。",
source: "video-shotcraft（Apache-2.0）只借镜头配方思路，自写精选",
},
{
key: "cinematic-terms",
name: "电影术语词表",
desc: "景别/运镜/光线/构图/调色，技术词≤8个",
coreRules:
"术语按类取用：景别（远景/全景/中景/近景/特写）·机位（平视/俯拍/仰拍/过肩）·运镜（推/拉/摇/移/跟/环绕）·光线（顺光/侧光/逆光轮廓/窗边自然光，写清光源方向）·构图（三分法/中心对称/前景遮挡/留白）·调色（暖调/冷调/低饱和，写具体色倾向）。一段技术词≤8个且互不矛盾，每个术语后跟具体对象（如「侧光打在左脸」），禁用「梦幻/唯美/高级感」等抽象词当指令。",
source: "cinematic-video-prompt-skill（MIT）术语分类借鉴，自写词表",
},
{
key: "image-writing",
name: "图片新模型写法",
desc: "主体/构图/光线/风格/文字一次写清，少堆关键词",
coreRules:
"图片提示词一次写清五件事：主体（特征逐字具体）/构图（站位、景别、画幅、留白）/光线（光源方向与氛围）/风格（画风、色调、质感一句定调）/文字要求（需要字时写明内容与位置，不需要就写「画面内无可读文字」）。有参考图时写清分工：哪张管脸、哪张管服装、哪张管场景。少堆关键词、不用旧式负面词串，约束一律写成正面要求；三视图要全身正侧背同服装同发型，首帧构图要与视频0-3秒节拍衔接，封面主体大、文字少、对比强。",
source: "smixs/visual-skills（CC BY 4.0，Serge Shima — github.com/smixs/visual-skills）写法结构借鉴，自写适配",
},
{
key: "generation-execution",
name: "生成执行顺序门",
desc: "三视图→首帧→视频→配音→合成，成本按30秒单元",
coreRules:
"生产严格串行走顺序门：三视图定妆→首帧→视频生成→配音（需要时）→合成（仅>30秒多段或叠加音轨时）。≤30秒一段直出不拼接；>30秒逐段生成、段间真实末帧接力、每段核验再下一段。成本按生成单元报：视频单元=ceil(总时长/30)，30秒片=1个单元+图片/配音实际件数。汇报前核验节点真实状态，假生成（无真实任务/批次未授权）不许装忙；已生成的不重复生成、不重复扣费，续跑只补未完成单元；每阶段回写进度与心跳。",
source: "universal-video-skills（MIT）方法借鉴 + 公司顺序门自写",
},
{
key: "qc-checklist",
name: "质检清单",
desc: "抽帧查脸/手/道具/文字，段内连贯，多段查接缝",
coreRules:
"按节拍点抽帧（开头/3秒/10秒/20秒/27秒/结尾）逐项查：脸（与三视图锚点比对，段尾与段首重点比，防长段后半漂移）/手（手指数量、握持接触）/道具（标志物是否消失变形）/文字（可读文字、字幕错字、招牌乱码逐字核）/段内连贯（动作链连续、景别变化自然、无跳变）/场景（陈设光源色调全程一致）/音画（音轨存在、口型不错位）。>30秒多段另逐接缝查交界前后帧。问题分致命/瑕疵两级，结论 pass/fail 必须附时间点证据；≤30秒返工=整段重生成并注明改哪个节拍、提醒再耗1个视频单元。",
source: "universal-video-skills（MIT）方法借鉴 + 公司质检口径自写",
},
{
key: "cover-topic",
name: "封面与选题",
desc: "选题四项评分、标题钩子、封面文案与复盘",
coreRules:
"选题先四项评分再排序：受众匹配/情绪强度/制作难度（按30秒单段可实现性评，>30秒注明多段成本）/差异化；热点与对标只借结构节奏不抄内容，引用注明来源时间、不编造热度数据。标题利益点+悬念、≤20字、不标题党到货不对板；封面文案与画面主体一致、字少而大。发布走审批（托管不代批）；发完按完播看钩子节拍、互动看共鸣点、转化看行动引导复盘，结论落到下一条改什么。",
source: "smixs/visual-skills（CC BY 4.0，Serge Shima — github.com/smixs/visual-skills）结构借鉴 + 公司运营口径自写",
},
];

const LIBRARY_BY_KEY = new Map(SKILL_LIBRARY.map((s) => [s.key, s]));
export const librarySkill = (key: string) => LIBRARY_BY_KEY.get(key);

/** 默认推荐绑定：按职位/角色。主人可在员工详情里勾选更换，保存后以保存的为准。 */
export function defaultSkillKeys(emp: { fixed: number; roleKey: string; title: string}): string[] {
if (emp.fixed === 1) return []; // Boss 不干活，不绑技能
if (emp.fixed === 2) return ["six-part"]; // 秘书派活任务包按六段式写清
if (emp.roleKey === "canvas_admin") return ["generation-execution", "six-part"];
const byTitle: Record<string, string[]> = {
编剧: ["narrative-30s", "six-part"],
分镜导演: ["shot-cards", "cinematic-terms", "image-writing"],
画布管理员: ["generation-execution", "six-part"],
一致性质检: ["qc-checklist"],
选题运营: ["cover-topic", "image-writing"],
文案写手: ["narrative-30s"],
图文设计师: ["image-writing", "cover-topic"],
视频剪辑: ["shot-cards", "qc-checklist"],
动效设计师: ["shot-cards", "cinematic-terms"],
插画师: ["image-writing"],
视觉设计师: ["image-writing"],
账号运营: ["cover-topic"],
竞品分析师: ["cover-topic"],
};
return byTitle[emp.title]?? [];
}

export type EnabledSkill = { key: string; name: string; coreRules: string; isCustom: boolean};

/** 派活注入文本：只带已启用技能的精简核心规则。无启用技能返回空串。 */
export function enabledSkillsText(skills: EnabledSkill[]): string {
if (!skills.length) return "";
const lines = skills.map((s) => {
const rules = s.coreRules.trim();
const clipped = rules.length > 700? `${rules.slice(0, 700)}…`: rules;
return `- ${clipped}`;
});
return `已启用技能（核心规则精简注入；与技能卡/MODEL_RULE 重叠或冲突处以技能卡与 Muse 30秒口径为准，停用的技能不注入）：\n${lines.join("\n")}`;
}

// 自定义技能冲突检测：旧10秒分段话术与别家模型专属语法。
// 命中不拒绝保存，但提示主人且注入时以 30 秒口径为准（见 enabledSkillsText 抬头与 MODEL_RULE）。
const CONFLICT_PATTERNS: { re: RegExp; label: string}[] = [
{ re: /(每|按|拆成?|分成?)\s*(10|十)\s*秒/, label: "旧的10秒分段写法"},
{ re: /(10|十)\s*秒\s*(一段|分段|拆)/, label: "旧的10秒分段写法"},
{ re: /拆(成)?\s*[3三]\s*段/, label: "把30秒拆成3段的旧写法"},
{ re: /seedance/i, label: "Seedance 专属语法"},
{ re: /可灵|kling/i, label: "可灵/Kling 专属语法"},
{ re: /\bveo\b/i, label: "Veo 专属语法"},
{ re: /runway|pika|\bsora\b/i, label: "别家视频模型专属语法"},
{ re: /negative\s*prompt|负面词串/i, label: "旧式负面词串"},
{ re: /--(ar|v|style|niji)\b/, label: "Midjourney 参数语法"},
];

export function skillConflictWarning(name: string, coreRules: string): string {
const text = `${name} ${coreRules}`;
const hits: string[] = [];
for (const { re, label} of CONFLICT_PATTERNS) {
const m = re.exec(text);
if (!m) continue;
// 「不要按10秒拆」这类否定表述不算冲突
const before = text.slice(Math.max(0, m.index - 8), m.index);
if (/不|禁止|避免|勿|别/.test(before)) continue;
if (!hits.includes(label)) hits.push(label);
}
if (!hits.length) return "";
return `自定义技能「${name}」里有与 Muse 自家模型口径冲突的写法（${hits.join("、")}）：已保存，但派活注入时以 30 秒一段口径与已有技能卡为准，冲突部分不生效。建议改成 30 秒单段写法再保存。`;
}
