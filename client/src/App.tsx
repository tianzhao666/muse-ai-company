import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
Archive,
Building2,
CalendarClock,
Check,
ChevronDown,
ClipboardList,
Landmark,
KeyRound,
ShieldCheck,
History,
LayoutDashboard,
MessagesSquare,
Package,
Paperclip,
Link2,
Pencil,
RotateCcw,
Plus,
ScrollText,
Settings,
Sparkles,
Trash2,
Users,
Wallet,
X,
} from "lucide-react";
import { api } from "./api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import {
APPROVAL_KIND,
Avatar,
CATEGORY_LABEL,
CHANNEL_LABEL,
Modal,
STATUS_META,
StatusPill,
TASK_STATUS,
dangerBtn,
fmtTime,
ghostBtn,
inputCls,
labelCls,
latestModel,
meetingDisplayTitle,
newClientKey,
primaryBtn,
type Employee,
type State,
type Task,
} from "./lib";
import { Office2D } from "./Office2D";
import { computeOfficeLayout } from "./officeLayout";
import { Office3D } from "./Office3D";
import {
ATTACH_ACCEPT,
ATTACH_HINT,
AttachmentCard,
PendingTray,
pendingFromFiles,
preparePending,
validatePending,
type PendingAttachment,
} from "./attachments";

const FIELDS = actionFields<typeof Actions>();

type Tab = "patrol" | "chat" | "board" | "overview" | "roster" | "artifacts" | "ledger" | "settings";
type RoleDraft = {
  department: string;
  title: string;
  name: string;
  duties: string;
  skills: string;
  persona: string;
  category: "text" | "image" | "video" | "audio" | "general";
  channel: "muse" | "api" | "web" | "tool";
  color: string;
  selected: boolean;
};

export function App() {
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({}),
    refetchInterval: (query) => {
      const d = query.state.data as State | undefined;
      return d?.dispatches.some((x) => x.status === "running") ? 3000 : 15000;
    },
  });
  const [tab, setTab] = useState<Tab>("patrol");
  const [selectedEmpId, setSelectedEmpId] = useState<number | null>(null);
  const [detailEmpId, setDetailEmpId] = useState<number | null>(null);
  const [mentionEmpId, setMentionEmpId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });

  if (state.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[var(--bg)] text-[var(--dim)]">
        正在打开公司大门…
      </div>
    );
  }
  if (state.error || !state.data) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[var(--bg)] p-6 text-center">
        <p className="text-[var(--text)]">公司数据加载失败</p>
        <p className="text-sm text-[var(--dim)]">{state.error instanceof Error ? state.error.message : "未知错误"}</p>
        <button type="button" className={primaryBtn} onClick={() => state.refetch()}>
          重试
        </button>
      </div>
    );
  }
  const data = state.data;
  const detailEmp = data.employees.find((e) => e.id === detailEmpId) ?? null;
  const openDetail = (id: number) => {
    setSelectedEmpId(id);
    setDetailEmpId(id);
  };

  if (!data.company.founded) {
    return <Onboarding data={data} onDone={invalidate} />;
  }

  const counts = {
    working: data.employees.filter((e) => e.status === "working").length,
    blocked: data.employees.filter((e) => e.status === "blocked").length,
    review: data.tasks.filter((t) => t.status === "review").length,
    approvals: data.approvals.filter((a) => a.status === "pending").length,
  };
  const running = [...data.dispatches]
    .filter((d) => d.status === "running" || d.status === "waiting_approval")
    .sort((a, b) => b.staleMinutes - a.staleMinutes || b.id - a.id)[0];

  const tabs: { key: Tab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { key: "patrol", label: "巡视", icon: <Building2 size={17} /> },
    { key: "chat", label: "会议室", icon: <MessagesSquare size={17} />, badge: counts.approvals },
    { key: "board", label: "看板", icon: <ClipboardList size={17} />, badge: counts.review },
    { key: "overview", label: "总览", icon: <LayoutDashboard size={17} /> },
    { key: "roster", label: "名册", icon: <Users size={17} /> },
    { key: "artifacts", label: "成果库", icon: <Package size={17} /> },
    { key: "ledger", label: "账本", icon: <Wallet size={17} /> },
    { key: "settings", label: "设置", icon: <Settings size={17} /> },
  ];

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--surface)]/95 pt-safe backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 pb-2 pt-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-lg font-black tracking-tight">{data.company.name}</h1>
            <span className="rounded-full bg-[#16233a] px-2.5 py-0.5 text-xs font-semibold text-white dark:bg-[#f28ba8] dark:text-[#2a1220]">
              {data.company.typeLabel}
            </span>
            <span className="text-xs text-[var(--dim)]">
              {data.company.bossTitle}是最大 Boss · 秘书{data.company.secretaryName}派活
            </span>
            <span className="ml-auto flex gap-2 text-xs font-medium">
              <span className="text-[#1d9e5f]">工作中 {counts.working}</span>
              {counts.blocked > 0 && <span className="text-[#e5484d]">阻塞 {counts.blocked}</span>}
              {counts.review > 0 && <span className="text-[#d98a06]">待验收 {counts.review}</span>}
              {counts.approvals > 0 && <span className="text-[#8b5cf6]">等批准 {counts.approvals}</span>}
            </span>
          </div>
          {running && (
            <StageBar
              dispatch={running}
              meetingTitle={data.meetings.find((m) => m.id === running.meetingId)?.title ?? ""}
              invalidate={invalidate}
              setNotice={setNotice}
            />
          )}
          <nav aria-label="公司功能" className="mt-2 flex flex-wrap gap-1.5">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-current={tab === t.key ? "page" : undefined}
                onClick={() => setTab(t.key)}
                className={`relative inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold ${
                  tab === t.key ? "bg-[#16233a] text-white dark:bg-[#f28ba8] dark:text-[#2a1220]" : "bg-[var(--bg)] text-[var(--dim)]"
                }`}
              >
                {t.icon}
                {t.label}
                {t.badge ? (
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#e5484d] px-1 text-[11px] font-bold text-white">
                    {t.badge}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-24 pt-4">
        {notice && (
          <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-[#fdf3e0] px-4 py-3 text-sm text-[#8a5a00]">
            <span>{notice}</span>
            <button type="button" aria-label="关闭提示" onClick={() => setNotice("")}>
              <X size={16} />
            </button>
          </div>
        )}
        <DelegationBanner data={data} invalidate={invalidate} setNotice={setNotice} />
        {tab === "patrol" && (
          <PatrolView
            data={data}
            selectedId={selectedEmpId}
            onSelect={setSelectedEmpId}
            onOpenDetail={openDetail}
            onGoChat={() => setTab("chat")}
          />
        )}
        {tab === "chat" && (
          <ChatView
            data={data}
            mentionEmpId={mentionEmpId}
            setMentionEmpId={setMentionEmpId}
            onSelectEmp={openDetail}
            invalidate={invalidate}
            setNotice={setNotice}
            onGoBoard={() => setTab("board")}
          />
        )}
        {tab === "board" && <BoardView data={data} invalidate={invalidate} setNotice={setNotice} onSelectEmp={openDetail} />}
        {tab === "overview" && <OverviewView data={data} onSelectEmp={openDetail} invalidate={invalidate} setNotice={setNotice} />}
        {tab === "roster" && <RosterView data={data} invalidate={invalidate} setNotice={setNotice} onSelectEmp={openDetail} />}
        {tab === "artifacts" && <ArtifactsView data={data} invalidate={invalidate} setNotice={setNotice} />}
        {tab === "ledger" && <LedgerView data={data} invalidate={invalidate} />}
        {tab === "settings" && <SettingsView data={data} invalidate={invalidate} setNotice={setNotice} />}
      </main>

      {detailEmp && (
        <EmployeeDetail
          data={data}
          emp={detailEmp}
          onClose={() => setDetailEmpId(null)}
          onMention={() => {
            setMentionEmpId(detailEmp.id);
            setDetailEmpId(null);
            setTab("chat");
          }}
          invalidate={invalidate}
          setNotice={setNotice}
        />
      )}
    </div>
  );
}


function DelegationBanner({ data, invalidate, setNotice }: { data: State; invalidate: () => void; setNotice: (s: string) => void }) {
  const d = data.company.delegation;
  const trusted = d.mode === "trusted";
  const [editing, setEditing] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [taskLimit, setTaskLimit] = useState(d.taskLimit != null ? String(d.taskLimit) : "200");
  const [dailyLimit, setDailyLimit] = useState(d.dailyLimit != null ? String(d.dailyLimit) : "1000");
  const [expiry, setExpiry] = useState<"long" | "tonight" | "custom">("long");
  const [customExpiry, setCustomExpiry] = useState("");
  const [error, setError] = useState("");
  const setDelegation = useMutation({
    mutationFn: (args: { mode: "manual" | "trusted"; taskLimit: number | null; dailyLimit: number | null; expiresAt: string | null }) =>
      api.setDelegation(args),
    onSuccess: (res) => {
      invalidate();
      setEditing(false);
      setConfirmRevoke(false);
      setNotice(
        res.mode === "trusted"
          ? `托管已开启：秘书在上限内代批${res.autoApproved ? `，已代批积压 ${res.autoApproved} 件` : ""}${res.reviewTasks ? `，${res.reviewTasks} 个待验收已交秘书按质检处理` : ""}${res.stillPending ? `，${res.stillPending} 件底线/超上限仍等主人` : ""}`
          : "托管已收回，回到亲批模式，在途待确认停住等主人",
      );
    },
    onError: (e) => setError(e instanceof Error ? e.message : "授权操作失败"),
  });
  const openEditing = () => {
    // 打开时从服务端最新值同步，避免横幅挂久了改上限时显示旧数字
    setTaskLimit(d.taskLimit != null ? String(d.taskLimit) : "200");
    setDailyLimit(d.dailyLimit != null ? String(d.dailyLimit) : "1000");
    setExpiry("long");
    setCustomExpiry("");
    setError("");
    setEditing(true);
  };
  const enable = () => {
    const tl = taskLimit.trim() ? Number(taskLimit) : null;
    const dl = dailyLimit.trim() ? Number(dailyLimit) : null;
    if ((tl != null && (Number.isNaN(tl) || tl < 0)) || (dl != null && (Number.isNaN(dl) || dl < 0))) {
      setError("上限要填不小于 0 的数字（账本口径 ✦），留空表示不设上限");
      return;
    }
    let expiresAt: string | null = null;
    if (expiry === "tonight") {
      const t = new Date();
      t.setHours(23, 59, 59, 0);
      expiresAt = t.toISOString();
    } else if (expiry === "custom") {
      if (!customExpiry) {
        setError("选了自定义到期，请填到期时间");
        return;
      }
      expiresAt = new Date(customExpiry).toISOString();
    }
    setError("");
    setDelegation.mutate({ mode: "trusted", taskLimit: tl, dailyLimit: dl, expiresAt });
  };
  return (
    <div
      className={`mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border-2 px-4 py-3 ${
        trusted ? "border-[#2fbf71] bg-[#eafaf1] dark:bg-[#173325]" : "border-[var(--border)] bg-[var(--surface)]"
      }`}
      role="status"
      aria-label="授权模式"
    >
      <span className="flex items-center gap-1.5 font-black">
        {trusted ? <ShieldCheck size={18} className="text-[#1d9e5f]" /> : <KeyRound size={18} className="text-[var(--dim)]" />}
        {trusted ? "托管模式" : "亲批模式"}
      </span>
      <span className="text-sm text-[var(--dim)]">
        {trusted
          ? `秘书${data.company.secretaryName}在上限内代批：单任务 ${d.taskLimit != null ? `✦${d.taskLimit}` : "不限"} · 单日 ${d.dailyLimit != null ? `✦${d.dailyLimit}` : "不限"} · 今日已代批预计 ✦${d.delegatedToday}${d.dailyLimit != null ? `（剩 ✦${Math.max(0, d.dailyLimit - d.delegatedToday)}）` : ""}${d.expiresAt ? ` · 到期 ${fmtTime(d.expiresAt)} 自动收回` : " · 长期"}。超上限/发布/删除/切换API/对外发送仍须主人。`
          : `${d.expired ? "托管已到期自动收回。" : ""}验收、花钱、批量、发布、删除都等主人逐个批准。开启托管后秘书在上限内替主人批，看板不用逐个点。`}
      </span>
      <span className="ml-auto flex gap-1.5">
        {trusted ? (
          confirmRevoke ? (
            <>
              <button
                type="button"
                className={dangerBtn}
                disabled={setDelegation.isPending}
                onClick={() => setDelegation.mutate({ mode: "manual", taskLimit: null, dailyLimit: null, expiresAt: null })}
              >
                确认收回托管
              </button>
              <button type="button" className={ghostBtn} onClick={() => setConfirmRevoke(false)}>
                取消
              </button>
            </>
          ) : (
            <>
              <button type="button" className={ghostBtn} onClick={openEditing}>
                改上限/期限
              </button>
              <button type="button" className={dangerBtn} onClick={() => setConfirmRevoke(true)}>
                一键收回托管
              </button>
            </>
          )
        ) : (
          <button type="button" className={primaryBtn} onClick={openEditing}>
            <ShieldCheck size={16} /> 开启托管授权
          </button>
        )}
      </span>
      {editing && (
        <Modal title={trusted ? "调整托管授权" : "开启托管授权"} onClose={() => setEditing(false)}>
          <p className="mb-3 text-sm leading-relaxed text-[var(--dim)]">
            托管后秘书{data.company.secretaryName}替主人批：任务验收按质检报告通过/打回、批量生成在上限内直接放行、员工交接自动流转。每笔代批记审批日志与账本（账本页可查）。
            底线四件永不代批：超上限、对外发布、删除、切换 API 渠道（对外发送同理）。上限单位是公司账本口径 ✦（秘书报价时按 ✦数字 写预计消耗），不是真实额度金额。
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="dlg-task-limit" className={labelCls}>单任务预计消耗上限（✦，留空不限）</label>
              <input {...FIELDS.setDelegation.taskLimit} id="dlg-task-limit" className={inputCls} inputMode="decimal" value={taskLimit} onChange={(e) => setTaskLimit(e.target.value)} />
            </div>
            <div>
              <label htmlFor="dlg-daily-limit" className={labelCls}>单日代批上限（✦，留空不限）</label>
              <input {...FIELDS.setDelegation.dailyLimit} id="dlg-daily-limit" className={inputCls} inputMode="decimal" value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)} />
            </div>
            <div>
              <label htmlFor="dlg-expiry" className={labelCls}>授权期限</label>
              <select id="dlg-expiry" className={inputCls} value={expiry} onChange={(e) => setExpiry(e.target.value as typeof expiry)}>
                <option value="long">长期（手动收回）</option>
                <option value="tonight">到今晚 23:59</option>
                <option value="custom">自定义到期</option>
              </select>
            </div>
            {expiry === "custom" && (
              <div>
                <label htmlFor="dlg-expiry-custom" className={labelCls}>到期时间</label>
                <input
                  id="dlg-expiry-custom"
                  type="datetime-local"
                  className={inputCls}
                  value={customExpiry}
                  onChange={(e) => setCustomExpiry(e.target.value)}
                />
              </div>
            )}
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-[#c92a2e]">
              {error}
            </p>
          )}
          <button type="button" className={`${primaryBtn} mt-4 w-full`} disabled={setDelegation.isPending} onClick={enable}>
            {setDelegation.isPending ? "处理中…" : trusted ? "保存托管设置" : "确认开启托管"}
          </button>
        </Modal>
      )}
    </div>
  );
}

function StageBar({
  dispatch,
  meetingTitle,
  invalidate,
  setNotice,
}: {
  dispatch: State["dispatches"][number];
  meetingTitle?: string;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  const nudge = useMutation({
    mutationFn: () => api.nudgeWork({ taskId: null, dispatchId: dispatch.id, clientKey: newClientKey() }),
    onSuccess: (res) => {
      invalidate();
      setNotice(res.duplicate ? res.note : "已催办：秘书先核查画布真实状态，只续跑未完成部分，不重复生成扣费");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "催办失败"),
  });
  useEffect(() => {
    const start = new Date(dispatch.startedAt).getTime();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [dispatch.startedAt]);
  const hh = Math.floor(elapsed / 3600);
  const mm = String(Math.floor((elapsed % 3600) / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");
  const waiting = dispatch.status === "waiting_approval";
  const stale = !waiting && dispatch.staleMinutes >= 15;
  return (
    <div
      className={`mt-2 flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-sm ${
        stale
          ? "bg-[#fdecec] text-[#a11f24] dark:bg-[#3a1f24] dark:text-[#f2a9a9]"
          : waiting
            ? "bg-[#f1eafd] text-[#5b3aa8] dark:bg-[#2a2138] dark:text-[#c4a8f5]"
            : "bg-[#fdf0f4] text-[#a13d5c] dark:bg-[#3a1f2b] dark:text-[#f2a9bf]"
      }`}
      role="status"
    >
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        {!stale && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-50" />}
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-current" />
      </span>
      <span className="min-w-0 font-semibold">
        {waiting ? `等主人批准：${dispatch.stage}` : dispatch.stage}
        {meetingTitle ? <span className="font-normal opacity-80"> · 会议「{meetingTitle}」</span> : null}
        {stale && (
          <span className="block text-xs font-bold sm:inline sm:pl-2">
            已 {dispatch.staleMinutes} 分钟无进展回报，可能卡住（假生成/顺序门未放行/超时），点催办核查续跑
          </span>
        )}
        {dispatch.note && <span className="block truncate text-xs font-normal opacity-80">{dispatch.note}</span>}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-2">
        <span className="font-mono text-xs">
          已用 {hh > 0 ? `${hh}:` : ""}
          {mm}:{ss}
        </span>
        {!waiting && (
          <button
            type="button"
            className={`${stale ? primaryBtn : ghostBtn} min-h-9 px-3 text-xs`}
            disabled={nudge.isPending}
            onClick={() => nudge.mutate()}
          >
            {nudge.isPending ? "催办中…" : "催办/核查续跑"}
          </button>
        )}
      </span>
    </div>
  );
}

// ---------------- 开局 ----------------

function Onboarding({ data, onDone }: { data: State; onDone: () => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [typeKey, setTypeKey] = useState("");
  const [customDesc, setCustomDesc] = useState("");
  const [companyName, setCompanyName] = useState("AI公司");
  const [bossTitle, setBossTitle] = useState("主人");
  const [roles, setRoles] = useState<RoleDraft[]>([]);
  const [roleNote, setRoleNote] = useState("");
  const [error, setError] = useState("");

  const recommend = useMutation({
    mutationFn: () => api.recommendRoles({ typeKey, description: customDesc }),
    onSuccess: (res) => {
      setRoles(res.roles.map((r) => ({ ...r, selected: true })));
      setRoleNote(res.note);
      setStep(2);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "推荐岗位失败"),
  });
  const found = useMutation({
    mutationFn: () => {
      const preset = data.presets.find((p) => p.key === typeKey);
      return api.foundCompany({
        name: companyName.trim() || "AI公司",
        typeKey,
        typeLabel: preset?.label ?? (customDesc.trim() ? "自定义公司" : "综合公司"),
        description: customDesc,
        bossTitle: bossTitle.trim() || "主人",
        roles: roles.filter((r) => r.selected).map(({ selected: _s, ...r }) => r),
      });
    },
    onSuccess: onDone,
    onError: (e) => setError(e instanceof Error ? e.message : "建公司失败"),
  });

  const selectedCount = roles.filter((r) => r.selected).length;

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">
      <main className="mx-auto max-w-3xl px-4 pb-24 pt-safe">
        <div className="pb-2 pt-8">
          <p className="text-sm font-semibold text-[#e56b8c]">主人，欢迎来到您的公司总部</p>
          <h1 className="mt-1 text-3xl font-black tracking-tight">先选：这家公司是干什么的？</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            您是最大 Boss，桃是秘书兼 COO。选好类型后桃会推荐部门与岗位，您勾选、改名、改部门，再一键生成员工入职。所有岗位默认用 Muse 原生模型，接入 API 后可再切换。之后随时能增删改，也能追加别的公司类型。
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-3 rounded-xl bg-[#fdecec] px-4 py-3 text-sm text-[#c92a2e]">
            {error}
          </div>
        )}

        {step === 1 && (
          <section aria-label="选择公司类型">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {data.presets.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  aria-pressed={typeKey === p.key}
                  onClick={() => setTypeKey(p.key)}
                  className={`rounded-2xl border-2 p-4 text-left transition ${
                    typeKey === p.key
                      ? "border-[#f28ba8] bg-[#fdf0f4] dark:bg-[#3a1f2b]"
                      : "border-[var(--border)] bg-[var(--surface)]"
                  }`}
                >
                  <span className="flex items-center justify-between font-bold">
                    {p.label}
                    <span className="text-xs font-medium text-[var(--dim)]">推荐 {p.roleCount} 岗</span>
                  </span>
                  <span className="mt-1 block text-sm text-[var(--dim)]">{p.tagline}</span>
                </button>
              ))}
            </div>
            <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <label htmlFor="custom-desc" className={labelCls}>
                或者自定义：描述您想开的公司（桃按描述推荐岗位）
              </label>
              <textarea
                {...FIELDS.recommendRoles.description} id="custom-desc" 
                className={inputCls}
                rows={3}
                placeholder="例如：做宠物用品的跨境电商，兼做短视频带货"
                value={customDesc}
                onChange={(e) => {
                  setCustomDesc(e.target.value);
                  if (e.target.value.trim()) setTypeKey("");
                }}
              />
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="company-name" className={labelCls}>
                    公司名
                  </label>
                  <input {...FIELDS.foundCompany.name} id="company-name"  className={inputCls} value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="boss-title" className={labelCls}>
                    您的称呼
                  </label>
                  <input {...FIELDS.foundCompany.bossTitle} id="boss-title"  className={inputCls} value={bossTitle} onChange={(e) => setBossTitle(e.target.value)} />
                </div>
              </div>
            </div>
            <button
              type="button"
              className={`${primaryBtn} mt-4 w-full text-base`}
              disabled={(!typeKey && !customDesc.trim()) || recommend.isPending}
              onClick={() => {
                setError("");
                recommend.mutate();
              }}
            >
              <Sparkles size={18} />
              {recommend.isPending ? "桃正在推荐岗位…" : "让桃推荐岗位"}
            </button>
            {!typeKey && !customDesc.trim() && <p className="mt-2 text-center text-xs text-[var(--dim)]">先选一个类型，或写一句自定义描述</p>}
          </section>
        )}

        {step === 2 && (
          <section aria-label="推荐岗位清单">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-xl font-black">推荐岗位</h2>
              <button type="button" className={ghostBtn} onClick={() => setStep(1)}>
                ← 换公司类型
              </button>
            </div>
            <p className="mb-3 text-sm text-[var(--dim)]">
              {roleNote}。Boss 与秘书桃为固定成员，不用选。所有岗位默认 Muse 原生模型（类别只是工种）；接入 API 后可在名册里逐个或按类别切换，失败不回退，也可随时切回。
            </p>
            <RoleDraftList roles={roles} setRoles={setRoles} />
            <button
              type="button"
              className={`${primaryBtn} mt-4 w-full text-base`}
              disabled={selectedCount === 0 || found.isPending}
              onClick={() => {
                setError("");
                found.mutate();
              }}
            >
              <Building2 size={18} />
              {found.isPending ? "正在生成员工入职…" : `一键生成 ${selectedCount} 名员工，开张`}
            </button>
            {selectedCount === 0 && <p className="mt-2 text-center text-xs text-[var(--dim)]">至少勾选一个岗位</p>}
          </section>
        )}
      </main>
    </div>
  );
}

function RoleDraftList({ roles, setRoles }: { roles: RoleDraft[]; setRoles: (r: RoleDraft[]) => void }) {
  const update = (idx: number, patch: Partial<RoleDraft>) =>
    setRoles(roles.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  return (
    <>
    <p className="mb-2 rounded-xl bg-[#fdf0f4] px-3 py-2 text-xs text-[#a13d5c] dark:bg-[#3a1f2b] dark:text-[#f2a9bf]">
      默认模型：Muse 原生（全部岗位）· API 为可选，入职后在「名册 / 设置 → 模型/API」切换
    </p>
    <ul className="space-y-2.5">
      {roles.map((role, idx) => (
        <li
          key={`${role.title}-${idx}`}
          className={`rounded-2xl border p-3.5 ${role.selected ? "border-[#f2c4d2] bg-[var(--surface)]" : "border-[var(--border)] bg-[var(--surface)] opacity-55"}`}
        >
          <div className="flex items-start gap-3">
            <label className="flex min-h-10 items-center gap-2">
              <input
                type="checkbox"
                aria-label={`选择岗位 ${role.title}`}
                checked={role.selected}
                onChange={(e) => update(idx, { selected: e.target.checked })}
                className="h-5 w-5 accent-[#e56b8c]"
              />
            </label>
            <Avatar name={role.name} color={role.color} size={42} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">{role.title}</span>
                <span className="rounded-full bg-[var(--bg)] px-2 py-0.5 text-xs text-[var(--dim)]">
                  {CHANNEL_LABEL[role.channel]} · {CATEGORY_LABEL[role.category]}工种
                </span>
              </div>
              <p className="mt-0.5 text-sm text-[var(--dim)]">{role.duties}</p>
              <p className="text-xs text-[var(--dim)]">
                技能：{role.skills}｜人格：{role.persona}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor={`role-name-${idx}`} className={labelCls}>
                    员工名字
                  </label>
                  <input
                    {...FIELDS.foundCompany.roles.name} id={`role-name-${idx}`} aria-label={`员工名字 ${role.title}`} 
                    className={inputCls}
                    value={role.name}
                    onChange={(e) => update(idx, { name: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor={`role-dept-${idx}`} className={labelCls}>
                    部门
                  </label>
                  <input
                    {...FIELDS.foundCompany.roles.department} id={`role-dept-${idx}`} aria-label={`部门 ${role.title}`} 
                    className={inputCls}
                    value={role.department}
                    onChange={(e) => update(idx, { department: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </div>
        </li>
      ))}
    </ul>
    </>
  );
}

// ---------------- 巡视 ----------------

function PatrolView({
  data,
  selectedId,
  onSelect,
  onOpenDetail,
  onGoChat,
}: {
  data: State;
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onOpenDetail: (id: number) => void;
  onGoChat: () => void;
}) {
  const [mode, setMode] = useState<"2d" | "3d">("2d");
  const [panelOpen, setPanelOpen] = useState(false);
  const selectedEmp = data.employees.find((e) => e.id === selectedId) ?? null;
  const selectedDesk = selectedEmp
    ? computeOfficeLayout(data.departments, data.employees).desks.get(selectedEmp.id)
    : undefined;
  return (
    <section aria-label="办公室巡视">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl bg-[var(--surface)] p-1" role="group" aria-label="巡视模式">
          {(["2d", "3d"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`min-h-10 rounded-lg px-4 text-sm font-bold ${mode === m ? "bg-[#16233a] text-white dark:bg-[#f28ba8] dark:text-[#2a1220]" : "text-[var(--dim)]"}`}
            >
              {m === "2d" ? "2D 像素巡视" : "3D 巡视"}
            </button>
          ))}
        </div>
        <p className="text-xs text-[var(--dim)]">
          {mode === "2d" ? "拖动平移、滚轮/双指缩放，点小人选中" : "拖动旋转、双指缩放，点员工选中，可跟随与自动巡视"}
        </p>
        <button type="button" className={`${ghostBtn} ml-auto`} onClick={onGoChat}>
          <MessagesSquare size={16} /> 去会议室下令
        </button>
      </div>
      <div className="h-[56dvh] min-h-[360px]">
        {mode === "2d" ? (
          <Office2D departments={data.departments} employees={data.employees} selectedId={selectedId} onSelect={onSelect} />
        ) : (
          <Office3D departments={data.departments} employees={data.employees} selectedId={selectedId} onSelect={onSelect} />
        )}
      </div>
      <p className="mt-3 rounded-xl bg-[var(--surface)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
        2D 与 3D 是同一间办公室的两种看法：部门顺序与分区、每人的工位号、颜色、状态与任务气泡完全对应；点选一名员工后切换视图，选中的还是同一个人（粉色光圈）。
      </p>
      {selectedEmp && (
        <div className="mt-3 flex flex-col gap-3 rounded-2xl border-2 border-[#f2c4d2] bg-[var(--surface)] px-4 py-3 sm:flex-row sm:items-center" role="status">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Avatar name={selectedEmp.name} color={selectedEmp.color} size={42} />
            <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 font-black">
              已选中 {selectedEmp.name}
              <StatusPill status={selectedEmp.status} />
            </p>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              {selectedDesk ? `${selectedDesk.deptName} · 工位${selectedDesk.seat} · ` : ""}
              {selectedEmp.title}
              {selectedEmp.currentTaskTitle ? ` · ${selectedEmp.currentTaskTitle}` : " · 暂无任务"}
              {" · "}切换 2D/3D 仍是同一个人
            </p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" className={primaryBtn} onClick={() => onOpenDetail(selectedEmp.id)}>
              查看员工卡
            </button>
            <button type="button" className={ghostBtn} onClick={() => onSelect(null)}>
              取消选中
            </button>
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
        {Object.entries(STATUS_META).map(([key, meta]) => (
          <span key={key} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: meta.color }} />
            {meta.label}
          </span>
        ))}
        <span>状态来自真实任务：没活的员工在休息区待命，不假装忙碌。</span>
      </div>
      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <button
          type="button"
          aria-expanded={panelOpen}
          onClick={() => setPanelOpen(!panelOpen)}
          className="flex min-h-12 w-full items-center justify-between px-4 py-3 text-left font-bold"
        >
          全员状态（{data.employees.length} 人）
          <ChevronDown size={18} className={panelOpen ? "rotate-180 transition" : "transition"} />
        </button>
        {panelOpen && (
          <ul className="divide-y divide-[var(--border)] px-2 pb-2">
            {data.employees.map((emp) => (
              <li key={emp.id}>
                <button
                  type="button"
                  onClick={() => onSelect(emp.id)}
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-[var(--bg)]"
                >
                  <Avatar name={emp.name} color={emp.color} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      {emp.name} <span className="text-xs font-normal text-[var(--dim)]">{emp.title}</span>
                    </span>
                    <span className="block truncate text-xs text-[var(--dim)]">
                      {emp.currentTaskTitle || (emp.status === "idle" ? "休息区待命" : STATUS_META[emp.status]?.label)}
                    </span>
                  </span>
                  <StatusPill status={emp.status} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ---------------- 员工详情 ----------------

/** 员工当前已启用绑定技能名（库内 + 自定义），名册与员工卡共用。 */
function boundSkillNames(data: State, emp: Employee): string[] {
  const libNames = emp.enabledSkillKeys
    .map((key) => data.skillLibrary.find((s) => s.key === key)?.name)
    .filter((n): n is string => Boolean(n));
  const customNames = emp.customSkills.filter((c) => c.enabled).map((c) => `${c.name}（自定义）`);
  return [...libNames, ...customNames];
}

/** 自定义技能冲突即时提示（与服务端同一口径：旧10秒分段/别家模型语法）。 */
function customSkillConflictHint(name: string, coreRules: string): string {
  const text = `${name} ${coreRules}`;
  const hits: string[] = [];
  const patterns: [RegExp, string][] = [
    [/(每|按|拆成?|分成?)\s*(10|十)\s*秒|(10|十)\s*秒\s*(一段|分段|拆)|拆(成)?\s*[3三]\s*段/, "旧的10秒分段写法"],
    [/seedance/i, "Seedance 专属语法"],
    [/可灵|kling/i, "可灵/Kling 专属语法"],
    [/\bveo\b|runway|pika|\bsora\b/i, "别家视频模型专属语法"],
    [/negative\s*prompt|负面词串/i, "旧式负面词串"],
    [/--(ar|v|style|niji)\b/, "Midjourney 参数语法"],
  ];
  for (const [re, label] of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    if (/不|禁止|避免|勿|别/.test(text.slice(Math.max(0, m.index - 8), m.index))) continue;
    if (!hits.includes(label)) hits.push(label);
  }
  return hits.length
    ? `与 Muse 自家模型口径冲突（${hits.join("、")}）：保存后派活注入以 30 秒一段口径与已有技能卡为准，冲突部分不生效，建议改成 30 秒单段写法。`
    : "";
}

type CustomSkillDraft = { id?: number; name: string; coreRules: string; enabled: boolean };

/** 员工详情技能库：勾选启用/停用共享技能、添加自定义技能，保存后派活只注入已启用的。 */
function SkillLibrarySection({
  data,
  emp,
  invalidate,
  setNotice,
}: {
  data: State;
  emp: Employee;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const [enabledKeys, setEnabledKeys] = useState<string[]>(emp.enabledSkillKeys);
  const [customs, setCustoms] = useState<CustomSkillDraft[]>(
    emp.customSkills.map((c) => ({ id: c.id, name: c.name, coreRules: c.coreRules, enabled: c.enabled })),
  );
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [savedNote, setSavedNote] = useState("");

  // 未编辑时跟随服务端最新绑定（保存后拿到自定义技能 id，避免重复添加）
  useEffect(() => {
    if (dirty) return;
    setEnabledKeys(emp.enabledSkillKeys);
    setCustoms(emp.customSkills.map((c) => ({ id: c.id, name: c.name, coreRules: c.coreRules, enabled: c.enabled })));
  }, [emp, dirty]);

  const toggle = (key: string, on: boolean) => {
    setDirty(true);
    setSavedNote("");
    setEnabledKeys((cur) => (on ? [...new Set([...cur, key])] : cur.filter((k) => k !== key)));
  };
  const patchCustom = (idx: number, patch: Partial<CustomSkillDraft>) => {
    setDirty(true);
    setSavedNote("");
    setCustoms((cur) => cur.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  const save = useMutation({
    mutationFn: () =>
      api.saveEmployeeSkills({
        employeeId: emp.id,
        enabledKeys,
        customSkills: customs.map((c) => ({ id: c.id, name: c.name.trim(), coreRules: c.coreRules.trim(), enabled: c.enabled })),
      }),
    onSuccess: (res) => {
      setDirty(false);
      setError("");
      setSavedNote(
        res.conflictWarning ||
          `已保存：${emp.name} 当前启用 ${res.enabledCount} 项技能，派活时只注入已启用技能的核心规则。`,
      );
      setNotice(`${emp.name} 的技能绑定已保存（启用 ${res.enabledCount} 项）`);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "技能绑定保存失败"),
  });

  const submit = () => {
    const blank = customs.findIndex((c) => !c.name.trim() || !c.coreRules.trim());
    if (blank >= 0) {
      setError(`第 ${blank + 1} 个自定义技能要填名称和核心规则，填好再保存（或删掉它）`);
      return;
    }
    setError("");
    save.mutate();
  };

  return (
    <section aria-label={`${emp.name} 的技能库`} className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
      <h3 className="font-black">技能库 · 可添加、可更换</h3>
      <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
        与 Muse画布同一套共享核心规则，已适配自家模型（视频 30 秒一段、图片新模型）。勾选启用/停用即可更换绑定；派活时只注入已启用技能的精简核心规则，停用的不注入。
        {emp.skillsCustomized ? "当前是主人保存过的绑定。" : "当前是默认推荐套，保存后以勾选为准。"}
      </p>
      <ul className="mt-3 space-y-2">
        {data.skillLibrary.map((skill) => {
          const on = enabledKeys.includes(skill.key);
          const recommended = emp.recommendedSkillKeys.includes(skill.key);
          return (
            <li key={skill.key} className="rounded-xl bg-[var(--surface)] px-3 py-2.5">
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  aria-label={`启用技能 ${skill.name}`}
                  className="mt-1 h-5 w-5 shrink-0 accent-[#e56b8c]"
                  checked={on}
                  onChange={(e) => toggle(skill.key, e.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                    {skill.name}
                    {recommended && (
                      <span className="rounded-full bg-[#fdeef3] px-2 py-0.5 text-xs font-semibold text-[#c2436b] dark:bg-[#3a2230] dark:text-[#f28ba8]">
                        推荐给{emp.name}
                      </span>
                    )}
                    <span className="text-xs font-medium text-[var(--dim)]">{on ? "已启用" : "已停用"}</span>
                  </span>
                  <span className="mt-0.5 block text-xs text-[var(--dim)]">{skill.desc}</span>
                </span>
              </label>
              <details className="ml-8 mt-1">
                <summary className="min-h-8 cursor-pointer py-1 text-xs font-semibold text-[#e56b8c]">
                  查看核心规则与来源
                </summary>
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--dim)]">{skill.coreRules}</p>
                <p className="mt-1 text-xs text-[var(--dim)]">来源：{skill.source}</p>
              </details>
            </li>
          );
        })}
      </ul>

      <h4 className="mb-2 mt-4 text-sm font-black">自定义技能</h4>
      {customs.length === 0 && <p className="text-xs text-[var(--dim)]">还没有自定义技能，点下面添加（名称 + 核心规则，保存后持久生效）。</p>}
      <div className="space-y-2.5">
        {customs.map((custom, idx) => {
          const hint = customSkillConflictHint(custom.name, custom.coreRules);
          return (
            <div key={custom.id ?? `new-${idx}`} className="rounded-xl bg-[var(--surface)] px-3 py-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={`启用自定义技能 ${custom.name || idx + 1}`}
                  className="h-5 w-5 shrink-0 accent-[#e56b8c]"
                  checked={custom.enabled}
                  onChange={(e) => patchCustom(idx, { enabled: e.target.checked })}
                />
                <input
                  {...FIELDS.saveEmployeeSkills.customSkills.name}
                  aria-label={`自定义技能 ${idx + 1} 名称`}
                  className={inputCls}
                  placeholder="技能名称，如：猫咪表情包节奏"
                  value={custom.name}
                  onChange={(e) => patchCustom(idx, { name: e.target.value })}
                />
                <button
                  type="button"
                  aria-label={`删除自定义技能 ${custom.name || idx + 1}`}
                  className={dangerBtn}
                  onClick={() => {
                    setDirty(true);
                    setCustoms((cur) => cur.filter((_, i) => i !== idx));
                  }}
                >
                  <Trash2 size={15} /> 删除
                </button>
              </div>
              <textarea
                {...FIELDS.saveEmployeeSkills.customSkills.coreRules}
                aria-label={`自定义技能 ${idx + 1} 核心规则`}
                className={`${inputCls} mt-2`}
                rows={3}
                placeholder="核心规则：派活时会精简注入这段，如「先给钩子再给反转，台词一句不超过12字」"
                value={custom.coreRules}
                onChange={(e) => patchCustom(idx, { coreRules: e.target.value })}
              />
              {hint && <p className="mt-1.5 text-xs font-medium text-[#b7791f]">{hint}</p>}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={ghostBtn}
          onClick={() => {
            setDirty(true);
            setSavedNote("");
            setCustoms((cur) => [...cur, { name: "", coreRules: "", enabled: true }]);
          }}
        >
          <Plus size={15} /> 添加自定义技能
        </button>
        <button type="button" className={primaryBtn} disabled={save.isPending} onClick={submit}>
          <Check size={16} /> 保存技能绑定
        </button>
        {dirty && <span className="text-xs font-medium text-[#b7791f]">有未保存的修改</span>}
      </div>
      {error && <p className="mt-2 text-sm font-medium text-[#c92a2e]">{error}</p>}
      {savedNote && <p className="mt-2 whitespace-pre-wrap text-sm font-medium text-[#1d9e5f]">{savedNote}</p>}
      <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">{data.skillSources}</p>
    </section>
  );
}

function EmployeeDetail({
  data,
  emp,
  onClose,
  onMention,
  invalidate,
  setNotice,
}: {
  data: State;
  emp: Employee;
  onClose: () => void;
  onMention: () => void;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const dept = data.departments.find((d) => d.id === emp.departmentId);
  const myTasks = data.tasks.filter((t) => t.employeeId === emp.id);
  const apiCfg = data.apiConfigs.find((c) => c.id === emp.apiConfigId);
  const suspend = useMutation({
    mutationFn: () => api.setSuspended({ id: emp.id, suspended: !emp.suspended }),
    onSuccess: () => {
      invalidate();
      setNotice(emp.suspended ? `${emp.name} 已复职` : `${emp.name} 已停职，不再接新任务`);
      onClose();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "操作失败"),
  });
  return (
    <Modal title={`员工卡 · ${emp.name}`} onClose={onClose} wide>
      <div className="flex items-start gap-4">
        <Avatar name={emp.name} color={emp.color} size={64} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xl font-black">{emp.name}</span>
            <StatusPill status={emp.status} />
            {emp.fixed === 1 && <span className="rounded-full bg-[#16233a] px-2 py-0.5 text-xs font-bold text-white">最大 Boss</span>}
            {emp.fixed === 2 && <span className="rounded-full bg-[#f28ba8] px-2 py-0.5 text-xs font-bold text-white">秘书兼 COO</span>}
          </div>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {dept?.name ?? "未分配部门"} · {emp.title}
          </p>
          <p className="text-sm text-[var(--dim)]">
            渠道：{CHANNEL_LABEL[emp.channel]}
            {emp.channel === "api" && `（${CATEGORY_LABEL[emp.category]}${apiCfg ? ` · ${apiCfg.name} / ${apiCfg.model || "未选模型"}` : " · 未绑定配置"}）`}
            {emp.channel === "web" && emp.platform && `（${emp.platform}）`}
          </p>
        </div>
      </div>
      <dl className="mt-4 space-y-2 text-sm">
        {emp.duties && (
          <div>
            <dt className="font-bold">职责</dt>
            <dd className="text-[var(--dim)]">{emp.duties}</dd>
          </div>
        )}
        {emp.skills && (
          <div>
            <dt className="font-bold">技能</dt>
            <dd className="text-[var(--dim)]">{emp.skills}</dd>
          </div>
        )}
        {emp.fixed !== 1 && (
          <div>
            <dt className="font-bold">绑定技能{emp.skillsCustomized ? "" : "（默认推荐套）"}</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {boundSkillNames(data, emp).length ? (
                boundSkillNames(data, emp).map((name) => (
                  <span key={name} className="rounded-full bg-[#fdeef3] px-2.5 py-1 text-xs font-semibold text-[#c2436b] dark:bg-[#3a2230] dark:text-[#f28ba8]">
                    {name}
                  </span>
                ))
              ) : (
                <span className="text-[var(--dim)]">未启用任何技能，在下方技能库勾选添加</span>
              )}
            </dd>
          </div>
        )}
        {emp.persona && (
          <div>
            <dt className="font-bold">人格</dt>
            <dd className="text-[var(--dim)]">{emp.persona}</dd>
          </div>
        )}
        {emp.permissions && (
          <div>
            <dt className="font-bold">权限</dt>
            <dd className="text-[var(--dim)]">{emp.permissions}</dd>
          </div>
        )}
        {emp.memoryNote && (
          <div>
            <dt className="font-bold">工作记忆</dt>
            <dd className="whitespace-pre-wrap text-[var(--dim)]">{emp.memoryNote}</dd>
          </div>
        )}
        {emp.skillCard && (
          <div>
            <dt className="font-bold">专业技能卡{emp.skillCardCustom ? "（主人定制版）" : ""}</dt>
            <dd>
              <details>
                <summary className="min-h-9 cursor-pointer py-1.5 font-semibold text-[#e56b8c]">
                  查看定位使命 / 工作流 / 交付格式 / 质量清单
                </summary>
                <p className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--bg)] p-3 leading-relaxed text-[var(--dim)]">
                  {emp.skillCard}
                </p>
              </details>
              <span className="text-xs text-[var(--dim)]">派活与执行时自动注入提示词，按卡下任务包、按清单验收。</span>
            </dd>
          </div>
        )}
        <div>
          <dt className="font-bold">当前在干什么</dt>
          <dd className="text-[var(--dim)]">
            {emp.currentTaskTitle
              ? emp.currentTaskTitle
              : emp.status === "idle"
                ? "休息区待命，暂无任务"
                : STATUS_META[emp.status]?.label}
          </dd>
        </div>
      </dl>
      {emp.fixed !== 1 && (
        <SkillLibrarySection key={emp.id} data={data} emp={emp} invalidate={invalidate} setNotice={setNotice} />
      )}
      <h3 className="mb-2 mt-5 font-bold">
        历史任务（准备中 {emp.taskCounts.preparing} · 进行中 {emp.taskCounts.doing} · 待验收 {emp.taskCounts.review} · 已完成 {emp.taskCounts.done} · 阻塞 {emp.taskCounts.blocked}）
      </h3>
      {myTasks.length === 0 ? (
        <p className="text-sm text-[var(--dim)]">还没有接过任务。</p>
      ) : (
        <ul className="max-h-56 space-y-1.5 overflow-y-auto">
          {myTasks.slice(0, 20).map((t) => (
            <li key={t.id} className="flex items-center gap-2 rounded-xl bg-[var(--bg)] px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              <span className="shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-medium">{TASK_STATUS[t.status]}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        {emp.fixed !== 1 && (
          <button type="button" className={primaryBtn} onClick={onMention}>
            <MessagesSquare size={16} /> @ {emp.name} 派活
          </button>
        )}
        {emp.fixed === 0 && (
          <button type="button" className={ghostBtn} disabled={suspend.isPending} onClick={() => suspend.mutate()}>
            {emp.suspended ? "复职" : "停职"}
          </button>
        )}
      </div>
    </Modal>
  );
}

// ---------------- 会议室群聊 ----------------

function ChatView({
  data,
  mentionEmpId,
  setMentionEmpId,
  onSelectEmp,
  invalidate,
  setNotice,
  onGoBoard,
}: {
  data: State;
  mentionEmpId: number | null;
  setMentionEmpId: (id: number | null) => void;
  onSelectEmp: (id: number) => void;
  invalidate: () => void;
  setNotice: (s: string) => void;
  onGoBoard: () => void;
}) {
  const [text, setText] = useState("");
  const [mentionAll, setMentionAll] = useState(false);
  const [inputError, setInputError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingApprovals = data.approvals.filter((a) => a.status === "pending");
  const empById = useMemo(() => new Map(data.employees.map((e) => [e.id, e])), [data.employees]);
  const currentMeeting = data.meetings.find((m) => m.id === data.currentMeetingId) ?? data.meetings[0];
  const archived = currentMeeting?.status === "archived";

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [data.messages.length, data.currentMeetingId]);

  const addPending = (incoming: PendingAttachment[], errors: string[] = []) => {
    setPending((cur) => {
      const { accepted, errors: limitErrors } = validatePending(cur, incoming);
      const all = [...errors, ...limitErrors];
      if (all.length) setInputError(all.join("；"));
      else setInputError("");
      return [...cur, ...accepted];
    });
  };
  const addFiles = (files: FileList | File[]) => {
    const { items, errors } = pendingFromFiles(files);
    addPending(items, errors);
  };
  const addLink = () => {
    const url = linkText.trim();
    if (!/^https?:\/\//i.test(url)) {
      setInputError("链接要以 http:// 或 https:// 开头");
      return;
    }
    addPending([{ key: `${Date.now()}-link`, kind: "link", name: url, size: 0, linkUrl: url }]);
    setLinkText("");
    setLinkOpen(false);
  };
  const send = useMutation({
    mutationFn: async (content: string) => {
      setPreparing(true);
      try {
        const attachments = [];
        for (const p of pending) attachments.push(await preparePending(p));
        return await api.sendMessage({
          content,
          clientKey: newClientKey(),
          meetingId: data.currentMeetingId,
          mentionEmployeeId: mentionAll ? null : mentionEmpId,
          mentionAll,
          attachments,
        });
      } finally {
        setPreparing(false);
      }
    },
    onSuccess: () => {
      setText("");
      setMentionAll(false);
      setPending((cur) => {
        cur.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl));
        return [];
      });
      invalidate();
    },
    onError: (e) => setInputError(e instanceof Error ? e.message : "发送失败，指令未发出"),
  });
  const decide = useMutation({
    mutationFn: (args: { id: number; approved: boolean }) => api.decideApproval(args),
    onSuccess: (_r, args) => {
      invalidate();
      setNotice(args.approved ? "已批准，秘书继续执行" : "已拒绝，相关任务标阻塞");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "审批操作失败"),
  });
  const briefing = useMutation({
    mutationFn: () => api.requestBriefing({ clientKey: newClientKey(), meetingId: data.currentMeetingId }),
    onSuccess: () => {
      invalidate();
      setNotice(`已让秘书${data.company.secretaryName}汇报现状，稍等片刻看群聊`);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "汇报请求失败"),
  });

  const createMeeting = useMutation({
    mutationFn: () => api.createMeeting({ title: "" }),
    onSuccess: (res) => {
      setHistoryOpen(false);
      setRenaming(false);
      setConfirmArchive(false);
      invalidate();
      setNotice(res.reused ? "已切到空白新会议，下令吧主人" : "新会议已开启，干净空白页；旧会议在历史里完整保留");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "开启新会议失败"),
  });
  const selectMeeting = useMutation({
    mutationFn: (id: number) => api.selectMeeting({ id }),
    onSuccess: () => {
      setHistoryOpen(false);
      setRenaming(false);
      setConfirmArchive(false);
      invalidate();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "切换会议失败"),
  });
  const renameMeeting = useMutation({
    mutationFn: (title: string) => api.renameMeeting({ id: data.currentMeetingId, title }),
    onSuccess: () => {
      setRenaming(false);
      invalidate();
      setNotice("会议已改名");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "改名失败"),
  });
  const archiveMeeting = useMutation({
    mutationFn: () => api.archiveMeeting({ id: data.currentMeetingId }),
    onSuccess: () => {
      setConfirmArchive(false);
      invalidate();
      setNotice("会议已归档，只读查看；任务、审批、成果、账本不受影响，可随时恢复继续");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "归档失败"),
  });
  const resumeMeeting = useMutation({
    mutationFn: () => api.resumeMeeting({ id: data.currentMeetingId }),
    onSuccess: () => {
      invalidate();
      setNotice("会议已恢复，可以继续发言");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "恢复失败"),
  });

  const submit = () => {
    if (send.isPending || preparing) return;
    if (!text.trim() && !pending.length) {
      setInputError("写一句指令，或上传附件/链接再发送");
      return;
    }
    setInputError("");
    send.mutate(text.trim());
  };
  const attachmentsByMessage = useMemo(() => {
    const map = new Map<number, typeof data.attachments>();
    for (const a of data.attachments) {
      if (a.messageId == null) continue;
      const list = map.get(a.messageId) ?? [];
      list.push(a);
      map.set(a.messageId, list);
    }
    return map;
  }, [data.attachments]);

  return (
    <section aria-label="会议室群聊">
      {pendingApprovals.length > 0 && (
        <div className="mb-3 rounded-2xl border-2 border-[#d6c2f5] bg-[#f7f2fe] p-4 dark:bg-[#2a2138]">
          <h2 className="font-black text-[#6d3fc4] dark:text-[#c4a8f5]">等主人批准（{pendingApprovals.length}）</h2>
          <ul className="mt-2 space-y-3">
            {pendingApprovals.map((a) => (
              <li key={a.id} className="rounded-xl bg-[var(--surface)] p-3">
                <p className="font-bold">
                  <span className="mr-2 rounded-full bg-[#f1eafd] px-2 py-0.5 text-xs font-bold text-[#6d3fc4]">{APPROVAL_KIND[a.kind]}</span>
                  {a.title}
                </p>
                {a.detail && <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--dim)]">{a.detail}</p>}
                {a.estimate && <p className="mt-1 text-sm font-medium">预计消耗：{a.estimate}</p>}
                {a.decisionBasis && <p className="mt-1 text-xs text-[#8b5cf6]">{a.decisionBasis}</p>}
                <div className="mt-2 flex gap-2">
                  <button type="button" className={primaryBtn} disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, approved: true })}>
                    <Check size={16} /> 批准
                  </button>
                  <button type="button" className={dangerBtn} disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, approved: false })}>
                    <X size={16} /> 拒绝
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
        <aside
          aria-label="会议历史"
          className={`${historyOpen ? "block" : "hidden"} w-full shrink-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 lg:block lg:w-72`}
        >
          <h2 className="flex items-center gap-1.5 px-1 font-black">
            <History size={16} /> 会议历史
            <span className="ml-auto text-xs font-medium text-[var(--dim)]">{data.meetings.length} 场</span>
          </h2>
          <ul className="mt-2 max-h-[46dvh] space-y-1.5 overflow-y-auto lg:max-h-[62dvh]">
            {data.meetings.map((m) => {
              const isCurrent = m.id === data.currentMeetingId;
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    aria-current={isCurrent ? "true" : undefined}
                    disabled={selectMeeting.isPending}
                    onClick={() => !isCurrent && selectMeeting.mutate(m.id)}
                    className={`w-full rounded-xl px-3 py-2.5 text-left ${
                      isCurrent ? "bg-[#fdf0f4] ring-2 ring-[#f28ba8] dark:bg-[#3a1f2b]" : "bg-[var(--bg)]"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-bold">{meetingDisplayTitle(m)}</span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          m.status === "archived" ? "bg-[var(--surface)] text-[var(--dim)]" : "bg-[#e2f6ec] text-[#1d9e5f]"
                        }`}
                      >
                        {m.status === "archived" ? "已归档" : "进行中"}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-xs text-[var(--dim)]">
                      {fmtTime(m.updatedAt)} · {m.messageCount} 条消息 · {m.taskCount} 个任务
                      {isCurrent ? " · 当前会议" : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 px-1 text-xs leading-relaxed text-[var(--dim)]">
            每场会议独立存档，消息不叠加、不串场；归档后只读，可恢复继续。
          </p>
        </aside>

        <div
          className={`flex min-w-0 flex-1 flex-col rounded-2xl border bg-[var(--surface)] ${dragOver ? "border-2 border-dashed border-[#f28ba8]" : "border-[var(--border)]"}`}
          onDragOver={(e) => {
            if (archived) return;
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (!archived && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
          }}
        >
          <div className="border-b border-[var(--border)] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                {renaming ? (
                  <form
                    className="flex items-center gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (renameText.trim()) renameMeeting.mutate(renameText.trim());
                    }}
                  >
                    <label className="sr-only" htmlFor="meeting-title-input">
                      会议标题
                    </label>
                    <input
                      {...FIELDS.renameMeeting.title}
                      id="meeting-title-input"
                      className={`${inputCls} min-w-0 flex-1`}
                      value={renameText}
                      onChange={(e) => setRenameText(e.target.value)}
                      autoFocus
                    />
                    <button type="submit" className={`${primaryBtn} min-h-10 shrink-0`} disabled={renameMeeting.isPending || !renameText.trim()}>
                      保存
                    </button>
                    <button type="button" className={`${ghostBtn} shrink-0`} onClick={() => setRenaming(false)}>
                      取消
                    </button>
                  </form>
                ) : (
                  <>
                    <h2 className="truncate font-black">{currentMeeting ? meetingDisplayTitle(currentMeeting) : "会议"}</h2>
                    <p className="text-xs text-[var(--dim)]">
                      {archived ? "已归档 · 只读查看" : "进行中"}
                      {currentMeeting ? ` · ${currentMeeting.messageCount} 条消息 · ${currentMeeting.taskCount} 个任务` : ""}
                    </p>
                  </>
                )}
              </div>
              <button
                type="button"
                className={`${primaryBtn} shrink-0`}
                disabled={createMeeting.isPending}
                onClick={() => createMeeting.mutate()}
              >
                <Plus size={16} /> {createMeeting.isPending ? "开启中…" : "开启新会议"}
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                className={`${ghostBtn} lg:hidden`}
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen(!historyOpen)}
              >
                <History size={15} /> 会议历史（{data.meetings.length}）
                <ChevronDown size={15} className={historyOpen ? "rotate-180" : ""} />
              </button>
              {!renaming && (
                <button
                  type="button"
                  className={ghostBtn}
                  onClick={() => {
                    setRenameText(currentMeeting?.title ?? "");
                    setRenaming(true);
                  }}
                >
                  <Pencil size={15} /> 重命名
                </button>
              )}
              {archived ? (
                <button type="button" className={ghostBtn} disabled={resumeMeeting.isPending} onClick={() => resumeMeeting.mutate()}>
                  <RotateCcw size={15} /> 恢复继续
                </button>
              ) : confirmArchive ? (
                <>
                  <button type="button" className={dangerBtn} disabled={archiveMeeting.isPending} onClick={() => archiveMeeting.mutate()}>
                    确认归档（只读）
                  </button>
                  <button type="button" className={ghostBtn} onClick={() => setConfirmArchive(false)}>
                    取消
                  </button>
                </>
              ) : (
                <button type="button" className={ghostBtn} onClick={() => setConfirmArchive(true)}>
                  <Archive size={15} /> 结束并归档
                </button>
              )}
            </div>
            {archived && (
              <p className="mt-2 rounded-xl bg-[var(--bg)] px-3 py-2 text-sm text-[var(--dim)]">
                这场会议已归档，只能回看完整记录；点「恢复继续」后才能发言。任务、审批、成果、账本都不受归档影响。
              </p>
            )}
          </div>
        <div ref={scrollRef} className="h-[52dvh] min-h-[340px] space-y-4 overflow-y-auto p-4" aria-live="polite">
          {data.messagesTruncated && (
            <p className="mx-auto w-fit rounded-full bg-[var(--bg)] px-3 py-1 text-center text-xs text-[var(--dim)]">
              本场消息较多，只显示最近 300 条
            </p>
          )}
          {data.messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <Avatar name={data.company.secretaryName} color="#f28ba8" size={44} />
              <p className="text-sm text-[var(--dim)]">
                新会议开始，我是秘书{data.company.secretaryName}。主人下令吧，也可以上传视频/图片/音频/文档/链接——我先分诊，需要分析的叫探探分析，简报出来我再排活。这场会议的消息只记在这里，不和旧会议叠加。
              </p>
            </div>
          )}
          {data.messages.map((m) => {
            const emp = m.employeeId ? empById.get(m.employeeId) : undefined;
            const isBoss = m.senderKind === "boss";
            const isSystem = m.senderKind === "system";
            if (isSystem) {
              return (
                <p key={m.id} className="mx-auto w-fit max-w-full rounded-full bg-[var(--bg)] px-3 py-1 text-center text-xs text-[var(--dim)]">
                  {m.content}
                </p>
              );
            }
            return (
              <div key={m.id} className={`flex gap-2.5 ${isBoss ? "flex-row-reverse" : ""}`}>
                <button
                  type="button"
                  aria-label={emp ? `查看 ${m.senderName} 的员工卡` : m.senderName}
                  onClick={() => emp && onSelectEmp(emp.id)}
                  className="shrink-0"
                >
                  <Avatar name={m.senderName} color={emp?.color ?? (isBoss ? "#16233a" : "#f28ba8")} size={38} />
                </button>
                <div className={`min-w-0 max-w-[82%] ${isBoss ? "text-right" : ""}`}>
                  <p className="text-xs text-[var(--dim)]">
                    <span className="font-bold text-[var(--text)]">{m.senderName}</span>
                    {m.senderKind === "secretary" && " · 秘书"}
                    {emp && m.senderKind === "employee" && ` · ${emp.title}`}
                    {" · "}
                    {fmtTime(m.createdAt)}
                  </p>
                  <div
                    className={`mt-1 inline-block whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-left text-sm leading-relaxed ${
                      isBoss
                        ? "rounded-tr-md bg-[#16233a] text-white dark:bg-[#f28ba8] dark:text-[#2a1220]"
                        : m.senderKind === "secretary"
                          ? "rounded-tl-md bg-[#fdf0f4] dark:bg-[#3a1f2b]"
                          : "rounded-tl-md bg-[var(--bg)]"
                    }`}
                  >
                    {m.content}
                  </div>
                  {(attachmentsByMessage.get(m.id) ?? []).map((att) => (
                    <AttachmentCard key={att.id} att={att} />
                  ))}
                  {m.taskId && (
                    <button type="button" onClick={onGoBoard} className="mt-1 block text-xs font-medium text-[#e56b8c] underline">
                      查看任务卡 #{m.taskId}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="border-t border-[var(--border)] p-3 pb-safe">
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-[var(--dim)]">派给：</span>
            <button
              type="button"
              aria-pressed={!mentionAll && mentionEmpId === null}
              onClick={() => {
                setMentionAll(false);
                setMentionEmpId(null);
              }}
              className={`min-h-9 rounded-full px-3 text-sm font-semibold ${!mentionAll && mentionEmpId === null ? "bg-[#f28ba8] text-white" : "bg-[var(--bg)] text-[var(--dim)]"}`}
            >
              秘书{data.company.secretaryName}（拆任务派活）
            </button>
            <button
              type="button"
              aria-pressed={mentionAll}
              onClick={() => setMentionAll(!mentionAll)}
              className={`min-h-9 rounded-full px-3 text-sm font-semibold ${mentionAll ? "bg-[#16233a] text-white" : "bg-[var(--bg)] text-[var(--dim)]"}`}
            >
              @所有人开会
            </button>
            <label className="sr-only" htmlFor="mention-select">
              直派单个员工
            </label>
            <select
              id="mention-select"
              className="min-h-9 rounded-full bg-[var(--bg)] px-3 text-sm font-semibold text-[var(--text)]"
              value={mentionEmpId ?? ""}
              onChange={(e) => {
                setMentionAll(false);
                setMentionEmpId(e.target.value ? Number(e.target.value) : null);
              }}
            >
              <option value="">@ 单个员工…</option>
              {data.employees
                .filter((e) => e.fixed !== 1 && !e.suspended)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    @{e.name}（{e.title}）
                  </option>
                ))}
            </select>
            <button type="button" className={`${ghostBtn} ml-auto`} disabled={briefing.isPending || archived} onClick={() => briefing.mutate()}>
              <CalendarClock size={16} /> 秘书汇报现状
            </button>
          </div>
          <PendingTray
            items={pending}
            disabled={send.isPending || preparing}
            onRemove={(key) =>
              setPending((cur) => {
                const target = cur.find((p) => p.key === key);
                if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
                return cur.filter((p) => p.key !== key);
              })
            }
          />
          {linkOpen && (
            <div className="mb-2 flex items-center gap-2">
              <label className="sr-only" htmlFor="attach-link-input">
                附件链接
              </label>
              <input
                id="attach-link-input"
                className={`${inputCls} min-w-0 flex-1`}
                placeholder="粘贴链接 https://…（秘书分诊，需要分析交探探真实打开核查）"
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addLink();
                }}
              />
              <button type="button" className={`${primaryBtn} shrink-0`} onClick={addLink}>
                添加链接
              </button>
              <button type="button" className={`${ghostBtn} shrink-0`} onClick={() => setLinkOpen(false)}>
                取消
              </button>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ATTACH_ACCEPT}
            aria-label="上传附件文件"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="flex flex-col gap-2">
            <div className="flex shrink-0 gap-1.5">
              <button
                type="button"
                className={ghostBtn}
                disabled={archived || send.isPending || preparing}
                onClick={() => fileInputRef.current?.click()}
                aria-label="上传附件"
              >
                <Paperclip size={16} /> 附件
              </button>
              <button
                type="button"
                className={ghostBtn}
                disabled={archived || send.isPending || preparing}
                onClick={() => setLinkOpen(!linkOpen)}
                aria-label="添加链接附件"
                aria-expanded={linkOpen}
              >
                <Link2 size={16} /> 链接
              </button>
            </div>
            <div className="flex-1">
              <label className="sr-only" htmlFor="boss-input">
                给公司的指令
              </label>
              <textarea
                {...FIELDS.sendMessage.content} id="boss-input" 
                className={`${inputCls} resize-none`}
                rows={2}
                disabled={archived}
                placeholder={archived ? "会议已归档，恢复继续后才能发言" : "下令吧，主人。也可只传附件（如一段参考视频），我先分诊、需要分析叫探探；可拖拽/粘贴文件到这里"}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
                }}
                onPaste={(e) => {
                  if (e.clipboardData.files.length) {
                    e.preventDefault();
                    addFiles(e.clipboardData.files);
                  }
                }}
              />
            </div>
            <button
              type="button"
              className={`${primaryBtn} shrink-0 self-end`}
              disabled={send.isPending || preparing || archived || (!text.trim() && !pending.length)}
              onClick={submit}
            >
              {preparing ? "处理附件中…" : send.isPending ? (pending.length ? "上传中…" : "发送中…") : pending.length ? `发送（${pending.length}个附件）` : "发送指令"}
            </button>
          </div>
          {inputError && (
            <p role="alert" className="mt-1.5 text-sm text-[#c92a2e]">
              {inputError}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[var(--dim)]">{ATTACH_HINT}</p>
          <p className="mt-1 text-xs text-[var(--dim)]">
            {data.company.delegation.mode === "trusted"
              ? "托管中：上限内的批量/花钱秘书代批放行，验收按质检结论代批；超上限、发布、删除、切换API、对外发送仍等您批准。"
              : "亲批中：花钱、批量生成、发布、删除、对外发送先进审批队列等您批准；成果进待验收，只能由您通过或打回。"}
          </p>
        </div>
        </div>
      </div>
    </section>
  );
}

// ---------------- 任务看板 ----------------

function BoardView({
  data,
  invalidate,
  setNotice,
  onSelectEmp,
}: {
  data: State;
  invalidate: () => void;
  setNotice: (s: string) => void;
  onSelectEmp: (id: number) => void;
}) {
  const [column, setColumn] = useState<string>("doing");
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const [rejecting, setRejecting] = useState<Task | null>(null);
  const [confirmDeleteTask, setConfirmDeleteTask] = useState<number | null>(null);
  const columns = ["preparing", "doing", "review", "done", "blocked"];
  const empById = new Map(data.employees.map((e) => [e.id, e]));

  const setStatus = useMutation({
    mutationFn: (args: { id: number; status: Task["status"]; blockReason?: string }) =>
      api.setTaskStatus({ id: args.id, status: args.status, blockReason: args.blockReason ?? "" }),
    onSuccess: invalidate,
    onError: (e) => setNotice(e instanceof Error ? e.message : "流转失败"),
  });
  const approve = useMutation({
    mutationFn: (id: number) => api.approveTask({ id }),
    onSuccess: () => {
      invalidate();
      setNotice("已通过验收，成果归档进成果库");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "验收失败"),
  });
  const nudge = useMutation({
    mutationFn: (id: number) => api.nudgeWork({ taskId: id, dispatchId: null, clientKey: newClientKey() }),
    onSuccess: (res) => {
      invalidate();
      setNotice(res.duplicate ? res.note : "已催办：秘书先核查画布真实状态，只续跑未完成部分，不重复生成扣费");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "催办失败"),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.deleteTask({ id }),
    onSuccess: invalidate,
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除失败"),
  });

  const card = (task: Task) => {
    const emp = task.employeeId ? empById.get(task.employeeId) : undefined;
    return (
      <article key={task.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <h3 className="font-bold leading-snug">{task.title}</h3>
        {task.description && <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-[var(--dim)]">{task.description}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
          {emp ? (
            <button type="button" onClick={() => onSelectEmp(emp.id)} className="inline-flex items-center gap-1.5 font-semibold text-[var(--text)]">
              <Avatar name={emp.name} color={emp.color} size={22} /> {emp.name} · {emp.title}
            </button>
          ) : (
            <span>未指派</span>
          )}
          <span>#{task.id}</span>
          <span>{fmtTime(task.updatedAt)}</span>
        </div>
        {(task.progressStage || task.estimate || task.actualCost || task.dependsOn || task.canvasProject || task.meetingTitle) && (
          <ul className="mt-2 space-y-0.5 text-xs text-[var(--dim)]">
            {task.progressStage && (
              <li className="font-bold text-[var(--text)]">当前阶段：{task.progressStage}</li>
            )}
            {task.estimate && <li>预计消耗：{task.estimate}</li>}
            {task.actualCost && <li>实际消耗：{task.actualCost}</li>}
            {task.dependsOn && <li>依赖任务：{task.dependsOn.split(",").map((s) => `#${s.trim()}`).join("、")}</li>}
            {task.unfinishedDeps.length > 0 && task.status === "preparing" && (
              <li className="font-medium text-[#b7791f]">等上游完成：{task.unfinishedDeps.join("、")}</li>
            )}
            {task.unfinishedDeps.length === 0 && task.status === "preparing" && (
              <li className="font-medium text-[#c2610a]">无未完成依赖，待启动：点「开始做」，或确认是残留/重复任务后删除</li>
            )}
            {task.canvasProject && <li>画布项目：{task.canvasProject}（生产在 Muse画布）</li>}
            {task.meetingTitle && <li>来自会议：{task.meetingTitle}</li>}
          </ul>
        )}
        {task.status === "doing" && task.staleMinutes >= 15 && (
          <p className="mt-2 rounded-xl bg-[#fdecec] px-3 py-2 text-sm font-medium text-[#a11f24]">
            已 {task.staleMinutes} 分钟无进展回报，可能卡住（假生成/顺序门未放行/超时）。点「催办/核查续跑」，秘书先查画布真实状态再续跑，不重复生成扣费。
          </p>
        )}
        {task.blockReason && <p className="mt-2 rounded-xl bg-[#fdecec] px-3 py-2 text-sm text-[#c92a2e]">阻塞：{task.blockReason}</p>}
        {task.rejectReason && task.status !== "done" && (
          <p className="mt-2 rounded-xl bg-[#fdf3e0] px-3 py-2 text-sm text-[#8a5a00]">上次打回：{task.rejectReason}</p>
        )}
        {task.result && (
          <details className="mt-2">
            <summary className="min-h-9 cursor-pointer py-1.5 text-sm font-semibold text-[#e56b8c]">查看成果</summary>
            <p className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--bg)] p-3 text-sm leading-relaxed">{task.result}</p>
          </details>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {task.status === "review" && (
            <>
              <button type="button" className={`${primaryBtn} min-h-10`} disabled={approve.isPending} onClick={() => approve.mutate(task.id)}>
                <Check size={16} /> 通过验收
              </button>
              <button type="button" className={dangerBtn} onClick={() => setRejecting(task)}>
                打回
              </button>
            </>
          )}
          {task.status === "preparing" && (
            <button type="button" className={ghostBtn} onClick={() => setStatus.mutate({ id: task.id, status: "doing" })}>
              开始做
            </button>
          )}
          {task.status === "doing" && (
            <>
              <button type="button" className={ghostBtn} onClick={() => setStatus.mutate({ id: task.id, status: "review" })}>
                送待验收
              </button>
              <button
                type="button"
                className={ghostBtn}
                onClick={() => setStatus.mutate({ id: task.id, status: "blocked", blockReason: "主人手动标记阻塞" })}
              >
                标阻塞
              </button>
            </>
          )}
          {task.status === "blocked" && (
            <button type="button" className={ghostBtn} onClick={() => setStatus.mutate({ id: task.id, status: "doing" })}>
              解除阻塞
            </button>
          )}
          {(task.status === "doing" || task.status === "blocked" || (task.status === "preparing" && task.unfinishedDeps.length === 0)) && (
            <button
              type="button"
              className={task.staleMinutes >= 15 || task.status === "blocked" ? `${primaryBtn} min-h-10` : ghostBtn}
              disabled={nudge.isPending}
              onClick={() => nudge.mutate(task.id)}
            >
              {nudge.isPending ? "催办中…" : "催办/核查续跑"}
            </button>
          )}
          <button type="button" className={ghostBtn} onClick={() => setEditing(task)} aria-label={`编辑任务 ${task.title}`}>
            <Pencil size={15} /> 编辑
          </button>
          {confirmDeleteTask === task.id ? (
            <>
              <button type="button" className={dangerBtn} disabled={del.isPending} onClick={() => del.mutate(task.id)}>
                确认删除
              </button>
              <button type="button" className={ghostBtn} onClick={() => setConfirmDeleteTask(null)}>
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              className={dangerBtn}
              aria-label={`删除任务 ${task.title}`}
              onClick={() => setConfirmDeleteTask(task.id)}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <section aria-label="任务看板">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-black">任务看板</h2>
        <span className="text-xs text-[var(--dim)]">
          准备中 → 进行中 → 待验收 → 已完成；卡住转阻塞。
          {data.company.delegation.mode === "trusted" ? "托管中：验收按质检结论由秘书代批，主人也可亲自点。" : "亲批中：验收只能主人点。"}
        </span>
        <button type="button" className={`${primaryBtn} ml-auto`} onClick={() => setEditing("new")}>
          <Plus size={16} /> 新建任务
        </button>
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5 lg:hidden" role="group" aria-label="选择任务状态列">
        {columns.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={column === c}
            onClick={() => setColumn(c)}
            className={`min-h-10 rounded-xl px-3 text-sm font-bold ${column === c ? "bg-[#16233a] text-white dark:bg-[#f28ba8] dark:text-[#2a1220]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
          >
            {TASK_STATUS[c]}（{data.tasks.filter((t) => t.status === c).length}）
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        {columns.map((c) => {
          const tasks = data.tasks.filter((t) => t.status === c);
          return (
            <div key={c} className={column === c ? "block" : "hidden lg:block"}>
              <h3 className="mb-2 hidden items-center gap-2 font-black lg:flex">
                {TASK_STATUS[c]}
                <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs">{tasks.length}</span>
              </h3>
              <div className="space-y-3">
                {tasks.length === 0 && <p className="rounded-2xl border border-dashed border-[var(--border)] p-4 text-center text-sm text-[var(--dim)]">暂无{TASK_STATUS[c]}任务</p>}
                {tasks.map(card)}
              </div>
            </div>
          );
        })}
      </div>
      {editing && (
        <TaskEditor
          data={data}
          task={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          invalidate={invalidate}
          setNotice={setNotice}
        />
      )}
      {rejecting && (
        <RejectModal task={rejecting} onClose={() => setRejecting(null)} invalidate={invalidate} setNotice={setNotice} />
      )}
    </section>
  );
}

function TaskEditor({
  data,
  task,
  onClose,
  invalidate,
  setNotice,
}: {
  data: State;
  task: Task | null;
  onClose: () => void;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [employeeId, setEmployeeId] = useState<string>(task?.employeeId ? String(task.employeeId) : "");
  const [status, setStatus] = useState<Task["status"]>(task?.status ?? "preparing");
  const [dependsOn, setDependsOn] = useState(task?.dependsOn ?? "");
  const [estimate, setEstimate] = useState(task?.estimate ?? "");
  const [canvasProject, setCanvasProject] = useState(task?.canvasProject ?? "");
  const [progressStage, setProgressStage] = useState(task?.progressStage ?? "");
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: () =>
      api.saveTask({
        id: task?.id,
        title: title.trim(),
        description,
        employeeId: employeeId ? Number(employeeId) : null,
        status,
        dependsOn,
        estimate,
        canvasProject,
        progressStage,
        meetingId: task?.meetingId ?? data.currentMeetingId,
      }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "保存失败"),
  });
  return (
    <Modal title={task ? `编辑任务 #${task.id}` : "新建任务"} onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label htmlFor="task-title" className={labelCls}>任务标题 *</label>
          <input {...FIELDS.saveTask.title} id="task-title"  className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label htmlFor="task-desc" className={labelCls}>任务说明</label>
          <textarea {...FIELDS.saveTask.description} id="task-desc"  className={inputCls} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="task-emp" className={labelCls}>指派员工</label>
            <select id="task-emp" className={inputCls} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">未指派</option>
              {data.employees.filter((e) => e.fixed !== 1).map((e) => (
                <option key={e.id} value={e.id}>{e.name}（{e.title}）</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="task-status" className={labelCls}>状态</label>
            <select id="task-status" className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as Task["status"])}>
              {Object.entries(TASK_STATUS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="task-deps" className={labelCls}>依赖任务 id（逗号分隔）</label>
            <input {...FIELDS.saveTask.dependsOn} id="task-deps"  className={inputCls} placeholder="例如 3,5" value={dependsOn} onChange={(e) => setDependsOn(e.target.value)} />
          </div>
          <div>
            <label htmlFor="task-estimate" className={labelCls}>预计消耗</label>
            <input {...FIELDS.saveTask.estimate} id="task-estimate"  className={inputCls} placeholder="例如 约2次生图" value={estimate} onChange={(e) => setEstimate(e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="task-canvas" className={labelCls}>Muse画布项目名（生产在画布时填）</label>
            <input {...FIELDS.saveTask.canvasProject} id="task-canvas"  className={inputCls} value={canvasProject} onChange={(e) => setCanvasProject(e.target.value)} />
          </div>
          <div>
            <label htmlFor="task-stage" className={labelCls}>当前阶段（如 段2视频/合成/质检）</label>
            <input {...FIELDS.saveTask.progressStage} id="task-stage"  className={inputCls} value={progressStage} onChange={(e) => setProgressStage(e.target.value)} />
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-[#c92a2e]">{error}</p>}
        <button
          type="button"
          className={`${primaryBtn} w-full`}
          disabled={save.isPending}
          onClick={() => {
            if (!title.trim()) {
              setError("任务标题不能为空");
              return;
            }
            save.mutate();
          }}
        >
          {save.isPending ? "保存中…" : "保存任务"}
        </button>
      </div>
    </Modal>
  );
}

function RejectModal({
  task,
  onClose,
  invalidate,
  setNotice,
}: {
  task: Task;
  onClose: () => void;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const reject = useMutation({
    mutationFn: () => api.rejectTask({ id: task.id, reason: reason.trim() }),
    onSuccess: () => {
      invalidate();
      setNotice("已打回，秘书安排返工");
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "打回失败"),
  });
  return (
    <Modal title={`打回「${task.title}」`} onClose={onClose}>
      <label htmlFor="reject-reason" className={labelCls}>打回原因（员工按这个返工）*</label>
      <textarea {...FIELDS.rejectTask.reason} id="reject-reason"  className={inputCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如：第二段接缝卡顿，脸也漂了，重做第二段" />
      {error && <p role="alert" className="mt-2 text-sm text-[#c92a2e]">{error}</p>}
      <button
        type="button"
        className={`${primaryBtn} mt-4 w-full`}
        disabled={reject.isPending}
        onClick={() => {
          if (!reason.trim()) {
            setError("写一句打回原因，员工才知道改什么");
            return;
          }
          reject.mutate();
        }}
      >
        {reject.isPending ? "打回中…" : "确认打回返工"}
      </button>
    </Modal>
  );
}

// ---------------- 总览 / 组织架构 ----------------

function OverviewView({
  data,
  onSelectEmp,
  invalidate,
  setNotice,
}: {
  data: State;
  onSelectEmp: (id: number) => void;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const boss = data.employees.find((e) => e.fixed === 1);
  const secretary = data.employees.find((e) => e.fixed === 2);
  const briefing = useMutation({
    mutationFn: () => api.requestBriefing({ clientKey: newClientKey() }),
    onSuccess: () => {
      invalidate();
      setNotice(`已让秘书${data.company.secretaryName}汇报现状，去会议室看`);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "汇报请求失败"),
  });
  const stats = [
    { label: "员工总数", value: data.employees.length },
    { label: "工作中", value: data.employees.filter((e) => e.status === "working").length },
    { label: "阻塞", value: data.employees.filter((e) => e.status === "blocked").length },
    { label: "待验收任务", value: data.tasks.filter((t) => t.status === "review").length },
    { label: "等批准", value: data.approvals.filter((a) => a.status === "pending").length },
    { label: "已完成任务", value: data.tasks.filter((t) => t.status === "done").length },
  ];
  const personChip = (emp: Employee, big = false) => (
    <button
      key={emp.id}
      type="button"
      onClick={() => onSelectEmp(emp.id)}
      className={`flex items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-left ${big ? "px-4 py-3" : "px-3 py-2.5"}`}
    >
      <Avatar name={emp.name} color={emp.color} size={big ? 46 : 36} />
      <span className="min-w-0">
        <span className="block truncate font-bold">
          {emp.name} <span className="text-xs font-normal text-[var(--dim)]">{emp.title}</span>
        </span>
        <span className="block truncate text-xs text-[var(--dim)]">
          {emp.currentTaskTitle || STATUS_META[emp.status]?.label}
        </span>
      </span>
      <StatusPill status={emp.status} />
    </button>
  );
  return (
    <section aria-label="公司总览与组织架构">
      <div className="mb-4 grid grid-cols-3 gap-2.5 sm:grid-cols-6">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl bg-[var(--surface)] p-3 text-center">
            <p className="font-mono text-2xl font-black">{s.value}</p>
            <p className="text-xs text-[var(--dim)]">{s.label}</p>
          </div>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" className={primaryBtn} disabled={briefing.isPending} onClick={() => briefing.mutate()}>
          <CalendarClock size={16} /> 让秘书汇报现状
        </button>
      </div>
      <div className="flex flex-col items-center gap-2">
        {boss && personChip(boss, true)}
        <div className="h-6 w-0.5 bg-[var(--border)]" aria-hidden />
        {secretary && personChip(secretary, true)}
        <div className="h-6 w-0.5 bg-[var(--border)]" aria-hidden />
      </div>
      <div className="mt-2 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.departments
          .filter((d) => data.employees.some((e) => e.departmentId === d.id && e.fixed === 0))
          .map((dept) => (
            <div key={dept.id} className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <h3 className="mb-2 flex items-center gap-2 font-black">
                <span className="h-3.5 w-3.5 rounded" style={{ background: dept.color }} />
                {dept.name}
                <span className="text-xs font-normal text-[var(--dim)]">
                  {data.employees.filter((e) => e.departmentId === dept.id && e.fixed === 0).length} 人
                </span>
              </h3>
              <div className="space-y-2">
                {data.employees.filter((e) => e.departmentId === dept.id && e.fixed === 0).map((e) => personChip(e))}
              </div>
            </div>
          ))}
        {data.employees.some((e) => e.fixed === 0 && !data.departments.some((d) => d.id === e.departmentId)) && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3">
            <h3 className="mb-2 font-black">未分配部门</h3>
            <div className="space-y-2">
              {data.employees
                .filter((e) => e.fixed === 0 && !data.departments.some((d) => d.id === e.departmentId))
                .map((e) => personChip(e))}
            </div>
          </div>
        )}
      </div>
      <div className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm leading-relaxed">
        <h3 className="mb-1 flex items-center gap-2 font-black">
          <Landmark size={17} /> 公司与 Muse画布的分工
        </h3>
        <p className="text-[var(--dim)]">
          公司管人：谁来做、做到哪了、花了多少、谁批准。画布管生产：节点连线、三视图→首帧→视频生成（30秒一段直出，超30秒才分段）→合成的串行管线。在公司下令，画布管理员转接去画布生产（一项目一会话、盯节点状态），任务卡记录画布项目名，成片回成果库；画布保持可单独使用，想精细改节点就进画布，只想下令和验收就留在公司。
        </p>
      </div>
    </section>
  );
}

// ---------------- 员工名册 ----------------

function RosterView({
  data,
  invalidate,
  setNotice,
  onSelectEmp,
}: {
  data: State;
  invalidate: () => void;
  setNotice: (s: string) => void;
  onSelectEmp: (id: number) => void;
}) {
  const [editing, setEditing] = useState<Employee | "new" | null>(null);
  const [deptEditing, setDeptEditing] = useState<{ id?: number; name: string; color: string } | null>(null);
  const [runTarget, setRunTarget] = useState<Employee | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [confirmDeleteDept, setConfirmDeleteDept] = useState<number | null>(null);

  const delEmp = useMutation({
    mutationFn: (id: number) => api.deleteEmployee({ id }),
    onSuccess: () => {
      invalidate();
      setConfirmDelete(null);
      setNotice("员工已辞退，其任务变为未指派");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除失败"),
  });
  const suspend = useMutation({
    mutationFn: (emp: Employee) => api.setSuspended({ id: emp.id, suspended: !emp.suspended }),
    onSuccess: invalidate,
    onError: (e) => setNotice(e instanceof Error ? e.message : "操作失败"),
  });
  const saveDept = useMutation({
    mutationFn: () => api.saveDepartment({ id: deptEditing?.id, name: deptEditing?.name.trim() ?? "", color: deptEditing?.color ?? "#8fa3bf" }),
    onSuccess: () => {
      invalidate();
      setDeptEditing(null);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "部门保存失败"),
  });
  const delDept = useMutation({
    mutationFn: (id: number) => api.deleteDepartment({ id }),
    onSuccess: () => {
      invalidate();
      setConfirmDeleteDept(null);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "部门删除失败"),
  });

  return (
    <section aria-label="员工名册">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-black">员工名册</h2>
        <span className="text-xs text-[var(--dim)]">Boss 与秘书为固定成员；所有员工默认 Muse 原生模型，接入 API 后可逐个切换（也可切回），其余可增删改、停职复职。每名员工绑定共享技能库技能（点「技能库」可勾选更换、加自定义），派活只注入已启用的。</span>
        <button type="button" className={`${primaryBtn} ml-auto`} onClick={() => setEditing("new")}>
          <Plus size={16} /> 招新员工
        </button>
      </div>

      <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-black">部门</h3>
          {data.departments.map((d) => (
            <span key={d.id} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg)] py-1 pl-2.5 pr-1 text-sm font-medium">
              <span className="h-3 w-3 rounded" style={{ background: d.color }} />
              {d.name}
              <button type="button" aria-label={`编辑部门 ${d.name}`} className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--dim)]" onClick={() => setDeptEditing({ id: d.id, name: d.name, color: d.color })}>
                <Pencil size={14} />
              </button>
              {confirmDeleteDept === d.id ? (
                <>
                  <button type="button" className="min-h-8 rounded-full bg-[#fdecec] px-2 text-xs font-bold text-[#c92a2e]" disabled={delDept.isPending} onClick={() => delDept.mutate(d.id)}>
                    确认删部门
                  </button>
                  <button type="button" className="min-h-8 rounded-full px-2 text-xs text-[var(--dim)]" onClick={() => setConfirmDeleteDept(null)}>
                    取消
                  </button>
                </>
              ) : (
                <button type="button" aria-label={`删除部门 ${d.name}`} className="flex h-8 w-8 items-center justify-center rounded-full text-[#c92a2e]" onClick={() => setConfirmDeleteDept(d.id)}>
                  <Trash2 size={14} />
                </button>
              )}
            </span>
          ))}
          <button type="button" className={ghostBtn} onClick={() => setDeptEditing({ name: "", color: "#7fb2e5" })}>
            <Plus size={15} /> 新部门
          </button>
        </div>
        {deptEditing && (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (deptEditing.name.trim()) saveDept.mutate();
              else setNotice("部门名不能为空");
            }}
          >
            <div>
              <label htmlFor="dept-name" className={labelCls}>部门名</label>
              <input {...FIELDS.saveDepartment.name} id="dept-name"  className={inputCls} value={deptEditing.name} onChange={(e) => setDeptEditing({ ...deptEditing, name: e.target.value })} />
            </div>
            <div>
              <label htmlFor="dept-color" className={labelCls}>颜色</label>
              <input id="dept-color" type="color" className="h-11 w-16 rounded-xl border border-[var(--border)] bg-[var(--bg)]" value={deptEditing.color} onChange={(e) => setDeptEditing({ ...deptEditing, color: e.target.value })} />
            </div>
            <button type="submit" className={primaryBtn} disabled={saveDept.isPending}>保存部门</button>
            <button type="button" className={ghostBtn} onClick={() => setDeptEditing(null)}>取消</button>
          </form>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.employees.map((emp) => {
          const dept = data.departments.find((d) => d.id === emp.departmentId);
          const cfg = data.apiConfigs.find((c) => c.id === emp.apiConfigId);
          return (
            <article key={emp.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-start gap-3">
                <button type="button" aria-label={`查看 ${emp.name} 员工卡`} onClick={() => onSelectEmp(emp.id)}>
                  <Avatar name={emp.name} color={emp.color} size={48} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-black">
                    {emp.name}
                    <StatusPill status={emp.status} />
                  </p>
                  <p className="text-sm text-[var(--dim)]">{dept?.name ?? "未分配"} · {emp.title}</p>
                  <p className="text-xs text-[var(--dim)]">
                    {CHANNEL_LABEL[emp.channel]} · {CATEGORY_LABEL[emp.category]}
                    {emp.channel === "api" && (cfg ? ` · ${cfg.name}/${cfg.model || "未选模型"}` : " · 未绑定API")}
                    {emp.channel === "web" && emp.platform && ` · ${emp.platform}`}
                  </p>
                </div>
              </div>
              {emp.duties && <p className="mt-2 line-clamp-2 text-sm text-[var(--dim)]">{emp.duties}</p>}
              {emp.fixed !== 1 && (
                <p className="mt-2 flex flex-wrap items-center gap-1.5" aria-label={`${emp.name} 绑定技能`}>
                  <span className="text-xs font-semibold text-[var(--dim)]">绑定技能</span>
                  {boundSkillNames(data, emp).length ? (
                    boundSkillNames(data, emp).map((name) => (
                      <span key={name} className="rounded-full bg-[#fdeef3] px-2 py-0.5 text-xs font-semibold text-[#c2436b] dark:bg-[#3a2230] dark:text-[#f28ba8]">
                        {name}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-[var(--dim)]">未启用</span>
                  )}
                </p>
              )}
              <p className="mt-1.5 truncate text-xs text-[var(--dim)]">
                {emp.currentTaskTitle || "暂无任务"} · 完成 {emp.taskCounts.done}
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <button type="button" className={ghostBtn} onClick={() => setEditing(emp)}>
                  <Pencil size={15} /> 编辑
                </button>
                {emp.fixed !== 1 && (
                  <button type="button" className={ghostBtn} aria-label={`打开 ${emp.name} 的技能库`} onClick={() => onSelectEmp(emp.id)}>
                    <Sparkles size={15} /> 技能库
                  </button>
                )}
                {emp.channel === "api" && emp.fixed === 0 && (
                  <button type="button" className={ghostBtn} onClick={() => setRunTarget(emp)}>
                    <Sparkles size={15} /> 直接派活
                  </button>
                )}
                {emp.fixed === 0 && (
                  <>
                    <button type="button" className={ghostBtn} disabled={suspend.isPending} onClick={() => suspend.mutate(emp)}>
                      {emp.suspended ? "复职" : "停职"}
                    </button>
                    {confirmDelete === emp.id ? (
                      <>
                        <button type="button" className={dangerBtn} disabled={delEmp.isPending} onClick={() => delEmp.mutate(emp.id)}>
                          确认辞退
                        </button>
                        <button type="button" className={ghostBtn} onClick={() => setConfirmDelete(null)}>
                          取消
                        </button>
                      </>
                    ) : (
                      <button type="button" className={dangerBtn} onClick={() => setConfirmDelete(emp.id)}>
                        <Trash2 size={15} /> 辞退
                      </button>
                    )}
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {editing && (
        <EmployeeEditor
          data={data}
          emp={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          invalidate={invalidate}
          setNotice={setNotice}
        />
      )}
      {runTarget && (
        <RunApiModal emp={runTarget} onClose={() => setRunTarget(null)} invalidate={invalidate} setNotice={setNotice} />
      )}
    </section>
  );
}

function EmployeeEditor({
  data,
  emp,
  onClose,
  invalidate,
  setNotice,
}: {
  data: State;
  emp: Employee | null;
  onClose: () => void;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const [form, setForm] = useState({
    name: emp?.name ?? "",
    departmentId: emp?.departmentId ? String(emp.departmentId) : "",
    title: emp?.title ?? "",
    persona: emp?.persona ?? "",
    duties: emp?.duties ?? "",
    skills: emp?.skills ?? "",
    permissions: emp?.permissions ?? "",
    channel: emp?.channel ?? "muse",
    category: emp?.category ?? "general",
    apiConfigId: emp?.apiConfigId ? String(emp.apiConfigId) : "",
    platform: emp?.platform ?? "",
    color: emp?.color ?? "#f28ba8",
    memoryNote: emp?.memoryNote ?? "",
    skillCard: emp?.skillCard ?? "",
  });
  const [error, setError] = useState("");
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const save = useMutation({
    mutationFn: () =>
      api.saveEmployee({
        id: emp?.id,
        name: form.name.trim(),
        departmentId: form.departmentId ? Number(form.departmentId) : null,
        title: form.title,
        persona: form.persona,
        duties: form.duties,
        skills: form.skills,
        permissions: form.permissions,
        channel: form.channel as Employee["channel"],
        category: form.category as Employee["category"],
        apiConfigId: form.apiConfigId ? Number(form.apiConfigId) : null,
        platform: form.platform,
        color: form.color,
        memoryNote: form.memoryNote,
        // 没改过的默认卡不落库，保留跟随内置升级；改过才存主人定制版
        skillCard: emp && !emp.skillCardCustom && form.skillCard === emp.skillCard ? "" : form.skillCard,
      }),
    onSuccess: () => {
      invalidate();
      setNotice(emp ? "员工卡已更新" : "新员工已入职");
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "保存失败"),
  });
  return (
    <Modal title={emp ? `编辑员工 · ${emp.name}` : "招新员工"} onClose={onClose} wide>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="emp-name" className={labelCls}>名字 *</label>
          <input {...FIELDS.saveEmployee.name} id="emp-name"  className={inputCls} value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div>
          <label htmlFor="emp-title" className={labelCls}>职位</label>
          <input {...FIELDS.saveEmployee.title} id="emp-title"  className={inputCls} value={form.title} onChange={(e) => set({ title: e.target.value })} />
        </div>
        <div>
          <label htmlFor="emp-dept" className={labelCls}>部门</label>
          <select id="emp-dept" className={inputCls} value={form.departmentId} onChange={(e) => set({ departmentId: e.target.value })}>
            <option value="">未分配</option>
            {data.departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="emp-color" className={labelCls}>头像颜色</label>
          <input id="emp-color" type="color" className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)]" value={form.color} onChange={(e) => set({ color: e.target.value })} />
        </div>
        <div>
          <label htmlFor="emp-channel" className={labelCls}>
            模型渠道（默认 Muse 原生，API 可选）{emp?.roleKey === "canvas_admin" || form.title === "画布管理员" ? "· 画布管理员固定 Muse原生转接，不可切 API" : ""}
          </label>
          <select
            id="emp-channel"
            className={inputCls}
            value={emp?.roleKey === "canvas_admin" || form.title === "画布管理员" ? "muse" : form.channel}
            disabled={emp?.roleKey === "canvas_admin" || form.title === "画布管理员"}
            onChange={(e) => set({ channel: e.target.value as Employee["channel"] })}
          >
            <option value="muse">Muse原生（默认模型，零配置，共享主人额度）</option>
            <option value="api">API员工（可选，接入 API 后绑定配置使用）</option>
            <option value="web">网页平台（秘书中转，回复原文）</option>
            <option value="tool">工具/画布</option>
          </select>
        </div>
        <div>
          <label htmlFor="emp-category" className={labelCls}>工种类别（不决定模型）</label>
          <select id="emp-category" className={inputCls} value={form.category} onChange={(e) => set({ category: e.target.value as Employee["category"] })}>
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        {form.channel === "muse" && (
          <p className="text-xs text-[var(--dim)] sm:col-span-2">当前使用默认的 Muse 原生模型。想换别的模型，先在「设置 → 模型/API」接入配置，再把这里切到 API 员工并绑定；随时可切回 Muse。</p>
        )}
        {form.channel === "api" && (
          <div className="sm:col-span-2">
            <label htmlFor="emp-api" className={labelCls}>绑定 API 配置（在「设置 → 模型/API」里添加；切换后优先 API，失败停住报错不回退 Muse）</label>
            <select id="emp-api" className={inputCls} value={form.apiConfigId} onChange={(e) => set({ apiConfigId: e.target.value })}>
              <option value="">未绑定</option>
              {data.apiConfigs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}（{CATEGORY_LABEL[c.category]} · {c.model || "未选模型"} · {c.health === "ok" ? "绿" : c.health === "fail" ? "红" : "未检测"}）
                </option>
              ))}
            </select>
            {(form.category === "video" || form.category === "audio") && (
              <p className="mt-1 text-xs text-[#8a5a00]">视频/音频 API 协议各家不一，本空间如实标注由秘书/画布执行，不假装直连。</p>
            )}
          </div>
        )}
        {form.channel === "web" && (
          <div className="sm:col-span-2">
            <label htmlFor="emp-platform" className={labelCls}>网页平台名</label>
            <input {...FIELDS.saveEmployee.platform} id="emp-platform"  className={inputCls} placeholder="例如 ChatGPT / Gemini / 豆包" value={form.platform} onChange={(e) => set({ platform: e.target.value })} />
          </div>
        )}
        <div className="sm:col-span-2">
          <label htmlFor="emp-duties" className={labelCls}>职责</label>
          <textarea {...FIELDS.saveEmployee.duties} id="emp-duties"  className={inputCls} rows={2} value={form.duties} onChange={(e) => set({ duties: e.target.value })} />
        </div>
        <div>
          <label htmlFor="emp-skills" className={labelCls}>技能</label>
          <input {...FIELDS.saveEmployee.skills} id="emp-skills"  className={inputCls} value={form.skills} onChange={(e) => set({ skills: e.target.value })} />
        </div>
        <div>
          <label htmlFor="emp-persona" className={labelCls}>人格</label>
          <input {...FIELDS.saveEmployee.persona} id="emp-persona"  className={inputCls} value={form.persona} onChange={(e) => set({ persona: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="emp-permissions" className={labelCls}>权限</label>
          <input {...FIELDS.saveEmployee.permissions} id="emp-permissions"  className={inputCls} placeholder="例如 可直接交付文本；花钱须主人批准" value={form.permissions} onChange={(e) => set({ permissions: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="emp-skillcard" className={labelCls}>专业技能卡（定位使命/工作流/交付格式/质量清单，派活与执行时注入提示词；清空恢复内置默认卡）</label>
          <textarea {...FIELDS.saveEmployee.skillCard} id="emp-skillcard" className={inputCls} rows={8} value={form.skillCard} onChange={(e) => set({ skillCard: e.target.value })} placeholder="留空用内置专业技能卡" />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="emp-memory" className={labelCls}>工作记忆备注（换模型不丢，派活时带上）</label>
          <textarea {...FIELDS.saveEmployee.memoryNote} id="emp-memory"  className={inputCls} rows={2} value={form.memoryNote} onChange={(e) => set({ memoryNote: e.target.value })} />
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-[#c92a2e]">{error}</p>}
      <button
        type="button"
        className={`${primaryBtn} mt-4 w-full`}
        disabled={save.isPending}
        onClick={() => {
          if (!form.name.trim()) {
            setError("员工名字不能为空");
            return;
          }
          save.mutate();
        }}
      >
        {save.isPending ? "保存中…" : emp ? "保存员工卡" : "确认入职"}
      </button>
    </Modal>
  );
}

function RunApiModal({
  emp,
  onClose,
  invalidate,
  setNotice,
}: {
  emp: Employee;
  onClose: () => void;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState("");
  const run = useMutation({
    mutationFn: () => api.runApiEmployee({ employeeId: emp.id, prompt: prompt.trim(), taskId: null, taskTitle: "" }),
    onSuccess: (res) => {
      invalidate();
      setNotice(res.ok ? `${emp.name} 已产出，进待验收` : `${emp.name} 执行失败已标阻塞：${res.note}`);
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "执行失败"),
  });
  return (
    <Modal title={`直接派活给 ${emp.name}（API员工）`} onClose={onClose}>
      <p className="mb-3 text-sm text-[var(--dim)]">
        真实调用 {emp.name} 绑定的 API 模型（{CATEGORY_LABEL[emp.category]}）。失败会停住报错，绝不悄悄改走 Muse 额度。
      </p>
      <label htmlFor="api-prompt" className={labelCls}>任务内容 / 提示词 *</label>
      <textarea {...FIELDS.runApiEmployee.prompt} id="api-prompt"  className={inputCls} rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={emp.category === "image" ? "描述要生成的图片" : "写清要 TA 产出什么"} />
      {error && <p role="alert" className="mt-2 text-sm text-[#c92a2e]">{error}</p>}
      <button
        type="button"
        className={`${primaryBtn} mt-4 w-full`}
        disabled={run.isPending}
        onClick={() => {
          if (!prompt.trim()) {
            setError("先写任务内容");
            return;
          }
          run.mutate();
        }}
      >
        {run.isPending ? `${emp.name} 正在执行…` : "开始执行"}
      </button>
    </Modal>
  );
}

// ---------------- 成果库（项目展厅） ----------------

type ArtifactItem = State["artifacts"][number];

function ArtifactsView({ data, invalidate, setNotice }: { data: State; invalidate: () => void; setNotice: (s: string) => void }) {
  const [filter, setFilter] = useState<"all" | "done" | "doing" | "archived">("all");
  const [confirmDelete, setConfirmDelete] = useState<
    | { kind: "item"; item: ArtifactItem }
    | { kind: "project"; name: string; total: number; finals: number; segments: number; images: number; other: number }
    | null
  >(null);
  const [search, setSearch] = useState("");
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"text" | "image" | "video" | "audio" | "doc">("video");
  const [role, setRole] = useState<"final" | "segment" | "image" | "process" | "history">("final");
  const [projectName, setProjectName] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [url, setUrl] = useState("");
  const [duration, setDuration] = useState("");
  const [sortOrder, setSortOrder] = useState("0");
  const [error, setError] = useState("");
  const empById = new Map(data.employees.map((e) => [e.id, e]));

  const save = useMutation({
    mutationFn: () =>
      api.saveArtifact({
        kind,
        role,
        projectName: projectName.trim(),
        title: title.trim(),
        content,
        url: url.trim(),
        duration: duration.trim(),
        sortOrder: Number(sortOrder) || 0,
      }),
    onSuccess: () => {
      invalidate();
      setAdding(false);
      setTitle("");
      setContent("");
      setUrl("");
      setDuration("");
      setSortOrder("0");
      setNotice("已归档到成果库对应项目");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "归档失败"),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.deleteArtifact({ id }),
    onSuccess: (res) => {
      invalidate();
      setConfirmDelete(null);
      setNotice(`已删除成果「${res.deletedTitle}」（只删公司记录，画布与本地文件未动，已记账本）`);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除失败"),
  });
  const setItemArchived = useMutation({
    mutationFn: (v: { id: number; archived: boolean }) => api.setArtifactArchived(v),
    onSuccess: (res) => {
      invalidate();
      setNotice(res.archived ? `已归档「${res.title}」，在「已归档」筛选里可恢复` : `已恢复「${res.title}」到展厅`);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "归档操作失败"),
  });
  const setProjectArchived = useMutation({
    mutationFn: (v: { projectName: string; archived: boolean; restoreArchivedItems: boolean }) => api.setProjectArchived(v),
    onSuccess: (res) => {
      invalidate();
      setNotice(
        res.archived
          ? `项目「${res.projectName}」已归档，默认展厅不再显示，在「已归档」里可恢复`
          : `项目「${res.projectName}」已恢复到展厅${res.restoredItems ? `，同时恢复 ${res.restoredItems} 件已归档成果` : ""}`,
      );
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "项目归档操作失败"),
  });
  const nudgeTransfer = useMutation({
    mutationFn: (taskId: number) => api.nudgeWork({ taskId, dispatchId: null, clientKey: newClientKey() }),
    onSuccess: (res) => {
      invalidate();
      setNotice(res.duplicate ? res.note : "已催办布布：核查画布项目并把媒体文件转存回成果库，转存后这里可直接播放下载");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "催办转存失败"),
  });
  const delProject = useMutation({
    mutationFn: (projectName: string) => api.deleteProjectArtifacts({ projectName }),
    onSuccess: (res) => {
      invalidate();
      setConfirmDelete(null);
      setOpenProject(null);
      setNotice(`已删除项目「${res.projectName}」全部 ${res.deleted} 件成果记录（画布项目、任务与本地文件未动，已记账本）`);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除项目成果失败"),
  });

  const baseProjects = useMemo(() => {
    const map = new Map<
      string,
      { name: string; items: ArtifactItem[]; tasks: Task[]; projectArchived: boolean; projectArchivedAt: string }
    >();
    const ensure = (name: string) => {
      const key = name.trim() || "未归项目";
      let p = map.get(key);
      if (!p) {
        p = { name: key, items: [], tasks: [], projectArchived: false, projectArchivedAt: "" };
        map.set(key, p);
      }
      return p;
    };
    for (const a of data.artifacts) ensure(a.projectName).items.push(a);
    for (const ap of data.archivedProjects) {
      const p = ensure(ap.projectName);
      p.projectArchived = true;
      p.projectArchivedAt = ap.archivedAt;
    }
    for (const t of data.tasks) {
      if (!t.canvasProject.trim()) continue;
      const key = t.canvasProject.trim();
      // 已完成且无成果的画布任务不再单独成卡（成果删光后卡片随之消失）；生产中的仍成卡
      if (map.has(key) || t.status !== "done") ensure(key).tasks.push(t);
    }
    return [...map.values()];
  }, [data.artifacts, data.tasks, data.archivedProjects]);

  const archivedGroupCount = baseProjects.filter(
    (p) => p.projectArchived || p.items.some((a) => a.archived),
  ).length;

  const projects = useMemo(() => {
    return baseProjects
      .map((p) => {
        const activeItems = p.items.filter((a) => !a.archived);
        const archivedItems = p.items.filter((a) => a.archived);
        // 已归档筛选：整项目归档的显示全部单件；只有单件归档的只显示已归档单件
        const displayItems = filter === "archived" ? (p.projectArchived ? p.items : archivedItems) : activeItems;
        const finals = displayItems.filter((a) => a.role === "final");
        const segments = displayItems.filter((a) => a.role === "segment").sort((x, y) => x.sortOrder - y.sortOrder || x.id - y.id);
        const images = displayItems.filter((a) => a.role === "image");
        const process = displayItems.filter((a) => a.role === "process");
        const history = displayItems.filter((a) => a.role === "history");
        const done = finals.length > 0 || (p.tasks.length > 0 && p.tasks.every((t) => t.status === "done"));
        const latest = displayItems.reduce((acc, a) => (a.createdAt > acc ? a.createdAt : acc), p.projectArchivedAt);
        const cover = images.find((a) => a.url && a.urlPlayable)?.url ?? "";
        const finalVideo = finals.find((a) => a.url && a.urlPlayable);
        return {
          ...p,
          displayItems,
          activeCount: activeItems.length,
          archivedCount: archivedItems.length,
          finals,
          segments,
          images,
          process,
          history,
          done,
          latest,
          cover,
          finalVideo,
          duration: finals.find((a) => a.duration)?.duration ?? displayItems.find((a) => a.duration)?.duration ?? "",
        };
      })
      .sort((x, y) => y.latest.localeCompare(x.latest));
  }, [baseProjects, filter]);

  const visible = projects.filter((p) => {
    if (search.trim() && !p.name.toLowerCase().includes(search.trim().toLowerCase())) return false;
    if (filter === "archived") return p.projectArchived || p.archivedCount > 0;
    if (p.projectArchived) return false;
    // 单件全归档且无生产中任务的项目，默认展厅不显示
    if (p.activeCount === 0 && !p.tasks.some((t) => t.status !== "done")) return false;
    if (filter === "done") return p.done;
    if (filter === "doing") return !p.done;
    return true;
  });

  const mediaActions = (a: ArtifactItem) => (
    <span className="flex flex-wrap gap-1.5">
      {a.url && a.urlPlayable && (
        <a href={a.url} download target="_blank" rel="noreferrer" className={`${ghostBtn} min-h-9 px-2.5 text-xs`}>
          下载
        </a>
      )}
      {a.url && !a.urlPlayable && a.taskId && (
        <button
          type="button"
          className={`${primaryBtn} min-h-9 px-2.5 text-xs`}
          aria-label={`让布布把 ${a.title} 从画布转存回成果库`}
          disabled={nudgeTransfer.isPending}
          onClick={() => nudgeTransfer.mutate(a.taskId!)}
        >
          {nudgeTransfer.isPending ? "催办中…" : "让布布转存回来"}
        </button>
      )}
      <button
        type="button"
        className={`${ghostBtn} min-h-9 px-2.5 text-xs`}
        aria-label={`${a.archived ? "恢复" : "归档"}成果 ${a.title}`}
        disabled={setItemArchived.isPending}
        onClick={() => setItemArchived.mutate({ id: a.id, archived: !a.archived })}
      >
        {a.archived ? <RotateCcw size={14} /> : <Archive size={14} />} {a.archived ? "恢复" : "归档"}
      </button>
      <button
        type="button"
        className={`${dangerBtn} min-h-9 px-2.5 text-xs`}
        aria-label={`删除成果 ${a.title}`}
        onClick={() => setConfirmDelete({ kind: "item", item: a })}
      >
        <Trash2 size={14} /> 删除
      </button>
    </span>
  );
  const itemMeta = (a: ArtifactItem) => {
    const emp = a.employeeId ? empById.get(a.employeeId) : undefined;
    return (
      <p className="text-xs text-[var(--dim)]">
        {emp ? `${emp.name} · ` : ""}
        {fmtTime(a.createdAt)}
        {a.duration ? ` · ${a.duration}` : ""}
        {a.archived ? ` · 已归档${a.archivedAt ? ` ${fmtTime(a.archivedAt)}` : ""}` : ""}
      </p>
    );
  };
  const textItem = (a: ArtifactItem) => (
    <li key={a.id} className="rounded-xl bg-[var(--bg)] p-3">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-bold">{a.title}</p>
          {itemMeta(a)}
        </div>
        {mediaActions(a)}
      </div>
      {a.kind === "image" && a.url && a.urlPlayable && <img src={a.url} alt={a.title} className="mt-2 max-h-64 w-full rounded-xl object-contain" />}
      {a.kind === "video" && a.url && a.urlPlayable && <video src={a.url} controls className="mt-2 max-h-64 w-full rounded-xl bg-black object-contain" />}
      {a.kind === "audio" && a.url && a.urlPlayable && <audio src={a.url} controls className="mt-2 w-full" aria-label={a.title} />}
      {a.url && !a.urlPlayable && (
        <p className="mt-2 rounded-xl bg-[#fdf3e0] px-3 py-2 text-sm text-[#8a5a00]">
          {a.urlNote || "媒体链接在公司内打不开"}（画布项目：{a.projectName.trim() || "未归项目"}）
        </p>
      )}
      {a.content && (
        <details className="mt-1">
          <summary className="min-h-9 cursor-pointer py-1.5 text-sm font-semibold text-[#e56b8c]">查看内容</summary>
          <p className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--surface)] p-3 text-sm leading-relaxed">{a.content}</p>
        </details>
      )}
      {a.url && a.urlPlayable && a.kind !== "image" && a.kind !== "video" && a.kind !== "audio" && (
        <a href={a.url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-sm text-[#e56b8c] underline">
          {a.url}
        </a>
      )}
    </li>
  );

  return (
    <section aria-label="成果库">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-black">成果库</h2>
        <span className="text-xs text-[var(--dim)]">按项目陈列最终成果：成片、分段、图片。不要的单件或整个项目可归档收起，也可删除（只删公司记录，不动画布与本地文件）。</span>
        <button type="button" className={`${primaryBtn} ml-auto`} onClick={() => setAdding(true)}>
          <Plus size={16} /> 手动归档
        </button>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {(
          [
            ["all", "全部项目"],
            ["done", "已完成"],
            ["doing", "进行中"],
            ["archived", `已归档${archivedGroupCount ? ` (${archivedGroupCount})` : ""}`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`min-h-10 rounded-xl px-3.5 text-sm font-bold ${filter === key ? "bg-[#16233a] text-white dark:bg-[#f28ba8] dark:text-[#2a1220]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
          >
            {label}
          </button>
        ))}
        <div className="min-w-44 flex-1 sm:max-w-xs">
          <label className="sr-only" htmlFor="art-search">
            搜项目名
          </label>
          <input id="art-search" className={inputCls} placeholder="搜项目名…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-8 text-center text-sm text-[var(--dim)]">
          {filter === "archived"
            ? "已归档区是空的。单件成果或整个项目归档后会收进这里，随时可恢复或删除。"
            : projects.length === 0
              ? "还没有项目成果。去会议室下令，画布管理员把成片、分段和图片带回这里，按项目陈列。"
              : "没有符合筛选的项目，换个筛选或搜索词看看。归档收起的在「已归档」里。"}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visible.map((p) => {
            const open = openProject === p.name;
            return (
              <article key={p.name} className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)]">
                <div className="relative h-48 bg-[#16233a]">
                  {p.cover ? (
                    <img src={p.cover} alt={`${p.name} 封面`} className="h-full w-full object-cover" />
                  ) : p.finalVideo ? (
                    <video src={p.finalVideo.url} muted preload="metadata" className="h-full w-full object-cover" aria-label={`${p.name} 成片预览`} />
                  ) : (
                    <div className="flex h-full items-center justify-center px-6 text-center text-sm text-white/70">
                      {p.done ? "已完成，暂无封面图" : "生产中，成片与封面还没回来"}
                    </div>
                  )}
                  <span
                    className={`absolute left-3 top-3 rounded-full px-2.5 py-1 text-xs font-bold text-white ${filter === "archived" ? "bg-[#64748f]" : p.done ? "bg-[#1d9e5f]" : "bg-[#d98a06]"}`}
                  >
                    {filter === "archived" ? (p.projectArchived ? "项目已归档" : "含已归档成果") : p.done ? "已完成" : "进行中"}
                  </span>
                  {p.duration && (
                    <span className="absolute bottom-3 right-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-bold text-white">{p.duration}</span>
                  )}
                </div>
                <div className="p-4">
                  <h3 className="truncate text-lg font-black">{p.name}</h3>
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    成片 {p.finals.length} · 分段 {p.segments.length} · 图片 {p.images.length}
                    {p.finals.length > 0 && !p.finalVideo ? " · 成片未转存（公司内打不开）" : ""}
                    {filter !== "archived" && p.archivedCount > 0 ? ` · 已归档 ${p.archivedCount} 件` : ""}
                    {p.latest ? ` · ${filter === "archived" ? "归档/更新" : p.done ? "完成" : "更新"}于 ${fmtTime(p.latest)}` : ""}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      className={`${open ? ghostBtn : primaryBtn} min-w-36 flex-1`}
                      aria-expanded={open}
                      onClick={() => setOpenProject(open ? null : p.name)}
                    >
                      {open ? "收起项目" : "打开项目看成片"}
                      <ChevronDown size={16} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
                    </button>
                    {filter === "archived" ? (
                      <button
                        type="button"
                        className={ghostBtn}
                        aria-label={`恢复项目 ${p.name}`}
                        disabled={setProjectArchived.isPending}
                        onClick={() =>
                          setProjectArchived.mutate({
                            projectName: p.name,
                            archived: false,
                            restoreArchivedItems: !p.projectArchived,
                          })
                        }
                      >
                        <RotateCcw size={15} /> 恢复项目
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={ghostBtn}
                        aria-label={`归档项目 ${p.name}`}
                        disabled={setProjectArchived.isPending}
                        onClick={() => setProjectArchived.mutate({ projectName: p.name, archived: true, restoreArchivedItems: false })}
                      >
                        <Archive size={15} /> 归档项目
                      </button>
                    )}
                    {(p.items.length > 0 || p.projectArchived) && (
                      <button
                        type="button"
                        className={dangerBtn}
                        aria-label={`删除项目 ${p.name} 全部成果`}
                        onClick={() =>
                          setConfirmDelete({
                            kind: "project",
                            name: p.name,
                            total: p.items.length,
                            finals: p.items.filter((a) => a.role === "final").length,
                            segments: p.items.filter((a) => a.role === "segment").length,
                            images: p.items.filter((a) => a.role === "image").length,
                            other: p.items.filter((a) => a.role === "process" || a.role === "history").length,
                          })
                        }
                      >
                        <Trash2 size={15} /> 删除项目
                      </button>
                    )}
                  </div>

                  {open && (
                    <div className="mt-4 space-y-5">
                      <div>
                        <h4 className="mb-2 font-black">最终成片</h4>
                        {p.finals.length === 0 ? (
                          <p className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center text-sm text-[var(--dim)]">
                            成片还没回来{p.segments.length ? "，先看下面的分段" : ""}。
                          </p>
                        ) : (
                          <ul className="space-y-3">
                            {p.finals.map((a) => (
                              <li key={a.id}>
                                {a.kind === "video" && a.url && a.urlPlayable ? (
                                  <video src={a.url} controls className="aspect-video w-full rounded-2xl bg-black object-contain" aria-label={a.title} />
                                ) : a.kind === "image" && a.url && a.urlPlayable ? (
                                  <img src={a.url} alt={a.title} className="w-full rounded-2xl object-contain" />
                                ) : (
                                  <p className="rounded-xl bg-[#fdf3e0] p-3 text-sm text-[#8a5a00]">
                                    {a.url && !a.urlPlayable
                                      ? `成片在 Muse画布项目「${p.name}」里，公司内链接打不开（跨空间相对路径）。去画布查看，或催办让布布把成片文件转存回成果库。`
                                      : `成片文件未附链接：${a.title}`}
                                  </p>
                                )}
                                <div className="mt-1.5 flex flex-wrap items-start gap-2">
                                  <div className="min-w-0 flex-1">
                                    <p className="font-bold">{a.title}</p>
                                    {itemMeta(a)}
                                  </div>
                                  {mediaActions(a)}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div>
                        <h4 className="mb-2 font-black">分段视频（{p.segments.length}）</h4>
                        {p.segments.length === 0 ? (
                          <p className="text-sm text-[var(--dim)]">暂无分段视频。</p>
                        ) : (
                          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            {p.segments.map((a, i) => (
                              <li key={a.id} className="overflow-hidden rounded-2xl bg-[var(--bg)]">
                                {a.url && a.urlPlayable ? (
                                  <video src={a.url} controls preload="metadata" className="aspect-video w-full bg-black object-contain" aria-label={a.title} />
                                ) : (
                                  <p className="flex aspect-video items-center justify-center px-4 text-center text-sm text-[#8a5a00]">
                                    {a.url ? `分段在画布项目「${p.name}」里，公司内打不开，去画布看或让布布转存` : "分段文件未附链接"}
                                  </p>
                                )}
                                <div className="p-3">
                                  <p className="font-bold">
                                    第 {a.sortOrder || i + 1} 段 · {a.title}
                                  </p>
                                  {itemMeta(a)}
                                  <div className="mt-1.5">{mediaActions(a)}</div>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div>
                        <h4 className="mb-2 font-black">生成图片（{p.images.length}）</h4>
                        {p.images.length === 0 ? (
                          <p className="text-sm text-[var(--dim)]">暂无生成图片（三视图/首帧/海报）。</p>
                        ) : (
                          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                            {p.images.map((a) => (
                              <li key={a.id} className="overflow-hidden rounded-2xl bg-[var(--bg)]">
                                {a.url && a.urlPlayable ? (
                                  <img src={a.url} alt={a.title} className="aspect-[4/3] w-full object-cover" />
                                ) : (
                                  <p className="flex aspect-[4/3] items-center justify-center px-3 text-center text-xs text-[#8a5a00]">
                                    {a.url ? `图片在画布项目「${p.name}」里，公司内打不开，去画布看或让布布转存` : "图片未附链接"}
                                  </p>
                                )}
                                <div className="p-2.5">
                                  <p className="truncate text-sm font-bold">{a.title}</p>
                                  {itemMeta(a)}
                                  <div className="mt-1">{mediaActions(a)}</div>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <details>
                        <summary className="min-h-10 cursor-pointer rounded-xl bg-[var(--bg)] px-3.5 py-2.5 font-bold">
                          过程资料（{p.process.length}）· 剧本 / 分镜 / 质检报告 / 提示词
                        </summary>
                        {p.process.length === 0 ? (
                          <p className="mt-2 text-sm text-[var(--dim)]">暂无过程资料。</p>
                        ) : (
                          <ul className="mt-2 space-y-2">{p.process.map(textItem)}</ul>
                        )}
                      </details>
                      <details>
                        <summary className="min-h-10 cursor-pointer rounded-xl bg-[var(--bg)] px-3.5 py-2.5 font-bold">
                          历史版本（{p.history.length}）· 失败 / 打回的旧版
                        </summary>
                        {p.history.length === 0 ? (
                          <p className="mt-2 text-sm text-[var(--dim)]">暂无历史版本。</p>
                        ) : (
                          <ul className="mt-2 space-y-2">{p.history.map(textItem)}</ul>
                        )}
                      </details>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {confirmDelete && (
        <Modal title={confirmDelete.kind === "item" ? "删除这件成果？" : "删除整个项目的成果？"} onClose={() => setConfirmDelete(null)}>
          {confirmDelete.kind === "item" ? (
            <div className="space-y-3 text-sm leading-relaxed">
              <p>
                将删除「<span className="font-bold">{confirmDelete.item.title}</span>」
                （项目「{confirmDelete.item.projectName.trim() || "未归项目"}」·{" "}
                {{ final: "最终成片", segment: "分段视频", image: "生成图片", process: "过程资料", history: "历史版本" }[confirmDelete.item.role]}）。
              </p>
              <p className="text-[var(--dim)]">
                删除不可恢复。只删公司成果库里的这条记录，不删 Muse画布里的项目，也不删本地文件。删除会记入账本日志。只是看着碍眼的话，归档收起就够了，随时能恢复。
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${dangerBtn} min-h-11 flex-1`} disabled={del.isPending} onClick={() => del.mutate(confirmDelete.item.id)}>
                  <Trash2 size={15} /> {del.isPending ? "删除中…" : "确认删除，不可恢复"}
                </button>
                <button type="button" className={`${ghostBtn} min-h-11`} onClick={() => setConfirmDelete(null)}>
                  取消
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-sm leading-relaxed">
              <p>
                将删除项目「<span className="font-bold">{confirmDelete.name}</span>」在成果库的全部{" "}
                <span className="font-bold">{confirmDelete.total} 件</span>成果记录：成片 {confirmDelete.finals}、分段{" "}
                {confirmDelete.segments}、图片 {confirmDelete.images}、过程/历史 {confirmDelete.other}（含已归档的）。
              </p>
              <p className="text-[var(--dim)]">
                删除不可恢复。只删公司成果库记录，不删 Muse画布项目、不删任务、不删本地文件；若该项目还有生产中的任务，项目卡可能以「进行中」重新出现。删除会记入账本日志。只是碍眼的话，归档整个项目就够了。
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={`${dangerBtn} min-h-11 flex-1`}
                  disabled={delProject.isPending}
                  onClick={() => delProject.mutate(confirmDelete.name)}
                >
                  <Trash2 size={15} /> {delProject.isPending ? "删除中…" : `确认删除全部 ${confirmDelete.total} 件`}
                </button>
                <button type="button" className={`${ghostBtn} min-h-11`} onClick={() => setConfirmDelete(null)}>
                  取消
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {adding && (
        <Modal title="手动归档成果" onClose={() => setAdding(false)}>
          <div className="space-y-3">
            <div>
              <label htmlFor="art-project" className={labelCls}>项目名</label>
              <input {...FIELDS.saveArtifact.projectName} id="art-project" className={inputCls} placeholder="例如 新品30秒视频" value={projectName} onChange={(e) => setProjectName(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="art-role" className={labelCls}>归类</label>
                <select id="art-role" className={inputCls} value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                  <option value="final">最终成片</option>
                  <option value="segment">分段视频</option>
                  <option value="image">生成图片</option>
                  <option value="process">过程资料</option>
                  <option value="history">历史版本</option>
                </select>
              </div>
              <div>
                <label htmlFor="art-kind" className={labelCls}>文件类型</label>
                <select id="art-kind" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                  <option value="video">视频</option>
                  <option value="image">图片</option>
                  <option value="audio">音频</option>
                  <option value="text">文本</option>
                  <option value="doc">文档</option>
                </select>
              </div>
              <div>
                <label htmlFor="art-sort" className={labelCls}>段号（分段用）</label>
                <input {...FIELDS.saveArtifact.sortOrder} id="art-sort" className={inputCls} inputMode="numeric" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
              </div>
              <div>
                <label htmlFor="art-duration" className={labelCls}>时长（如 30秒）</label>
                <input {...FIELDS.saveArtifact.duration} id="art-duration" className={inputCls} value={duration} onChange={(e) => setDuration(e.target.value)} />
              </div>
            </div>
            <div>
              <label htmlFor="art-title" className={labelCls}>标题 *</label>
              <input {...FIELDS.saveArtifact.title} id="art-title" className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div>
              <label htmlFor="art-url" className={labelCls}>媒体链接（成片/分段/图片填这里，可播放下载）</label>
              <input {...FIELDS.saveArtifact.url} id="art-url" className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} />
            </div>
            <div>
              <label htmlFor="art-content" className={labelCls}>内容（过程资料用）</label>
              <textarea {...FIELDS.saveArtifact.content} id="art-content" className={inputCls} rows={4} value={content} onChange={(e) => setContent(e.target.value)} />
            </div>
            {error && (
              <p role="alert" className="text-sm text-[#c92a2e]">
                {error}
              </p>
            )}
            <button
              type="button"
              className={`${primaryBtn} w-full`}
              disabled={save.isPending}
              onClick={() => {
                if (!title.trim()) {
                  setError("标题不能为空");
                  return;
                }
                save.mutate();
              }}
            >
              归档到项目
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

// ---------------- 账本 ----------------

function LedgerView({ data, invalidate }: { data: State; invalidate: () => void }) {
  const [channel, setChannel] = useState<"muse" | "api" | "other">("api");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const add = useMutation({
    mutationFn: () =>
      api.addLedgerEntry({
        channel,
        label: label.trim(),
        amount: amount.trim() ? Number(amount) : null,
        note,
      }),
    onSuccess: () => {
      invalidate();
      setLabel("");
      setAmount("");
      setNote("");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "记账失败"),
  });
  // 合计用服务端全量汇总（列表只显示最近150笔）；Muse渠道金额是账本口径✦，不是人民币
  const totalOf = (ch: string) => data.ledgerTotals.find((t) => t.channel === ch) ?? { count: 0, amountSum: 0 };
  const unitOf = (ch: string) => (ch === "muse" ? "✦" : "¥");
  const channelLabel: Record<string, string> = { muse: "Muse额度（自动记）", api: "API花费（手动记）", other: "其他" };
  return (
    <section aria-label="账本">
      <h2 className="mb-1 text-xl font-black">账本</h2>
      <p className="mb-3 text-sm text-[var(--dim)]">
        账本只自动记录 Muse 自己的消耗，顶部合计也只算 Muse。API 花费不再自动记账——想记就在下面手动加入，不记也行，已有的 API 记录保留并单独显示、不计入合计。Muse原生派活只记笔数与口径（真实额度以 Muse 账户为准，不编数字）。
      </p>
      <div className="mb-4 grid grid-cols-3 gap-2.5">
        {(["muse", "api", "other"] as const).map((ch) => (
          <div key={ch} className="rounded-2xl bg-[var(--surface)] p-3.5 text-center">
            <p className="text-xs font-semibold text-[var(--dim)]">{ch === "muse" ? "账本合计 · 只算 Muse" : channelLabel[ch]}{ch === "api" ? " · 不计入合计" : ""}</p>
            <p className="mt-1 font-mono text-xl font-black">{totalOf(ch).count} 笔</p>
            <p className="text-xs text-[var(--dim)]">
              已填金额合计 {unitOf(ch)}{ch === "muse" ? totalOf(ch).amountSum : totalOf(ch).amountSum.toFixed(2)}
              {ch === "muse" ? "（账本口径）" : ""}
            </p>
          </div>
        ))}
      </div>
      <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="mb-1 flex items-center gap-2 font-black">
          <ShieldCheck size={17} className="text-[#1d9e5f]" /> 代批日志
        </h3>
        <p className="mb-2 text-xs text-[var(--dim)]">托管模式下秘书替主人批的每一笔都在这里：批了什么、依据、预计消耗、时间。主人亲批的也在审批记录里。</p>
        {data.approvals.filter((a) => a.decidedBy === "secretary").length === 0 ? (
          <p className="text-sm text-[var(--dim)]">还没有代批记录。开启托管后，秘书代批的验收与批量会出现在这里。</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {data.approvals
              .filter((a) => a.decidedBy === "secretary")
              .map((a) => (
                <li key={a.id} className="py-2.5 text-sm">
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${a.status === "approved" ? "bg-[#e2f6ec] text-[#1d9e5f]" : "bg-[#fdecec] text-[#c92a2e]"}`}>
                      {a.status === "approved" ? "代批通过" : "代批打回"}
                    </span>
                    <span className="font-medium">{a.title}</span>
                    {a.estimate && <span className="text-[var(--dim)]">预计 {a.estimate}</span>}
                    <span className="ml-auto text-xs text-[var(--dim)]">{a.decidedAt ? fmtTime(a.decidedAt) : fmtTime(a.createdAt)}</span>
                  </p>
                  {a.decisionBasis && <p className="mt-0.5 text-xs text-[var(--dim)]">依据：{a.decisionBasis}</p>}
                </li>
              ))}
          </ul>
        )}
      </div>
      <form
        className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!label.trim()) {
            setError("先写这笔账是干什么的");
            return;
          }
          if (amount.trim() && Number.isNaN(Number(amount))) {
            setError("金额要填数字");
            return;
          }
          setError("");
          add.mutate();
        }}
      >
        <h3 className="mb-2 font-black">手动记一笔（API 花费在这里加，可加可不加）</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label htmlFor="ledger-channel" className={labelCls}>渠道</label>
            <select id="ledger-channel" className={inputCls} value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
              <option value="muse">Muse额度</option>
              <option value="api">API花费</option>
              <option value="other">其他</option>
            </select>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label htmlFor="ledger-label" className={labelCls}>名目 *</label>
            <input {...FIELDS.addLedgerEntry.label} id="ledger-label"  className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div>
            <label htmlFor="ledger-amount" className={labelCls}>金额（{channel === "muse" ? "✦账本口径" : "元"}，可空）</label>
            <input id="ledger-amount" className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div>
            <label htmlFor="ledger-note" className={labelCls}>备注</label>
            <input {...FIELDS.addLedgerEntry.note} id="ledger-note"  className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-[#c92a2e]">{error}</p>}
        <button type="submit" className={`${primaryBtn} mt-3`} disabled={add.isPending}>
          记账
        </button>
      </form>
      {data.ledger.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-8 text-center text-sm text-[var(--dim)]">账本还空着。Muse 派活会自动记账；API 花费不自动记，想记用上面的表单手动加入。</p>
      ) : (
        <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4">
          {data.ledger.map((l) => (
            <li key={l.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-3 text-sm">
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${l.channel === "api" ? "bg-[#e3eefc] text-[#2b5ea7]" : l.channel === "muse" ? "bg-[#fdf0f4] text-[#a13d5c]" : "bg-[var(--bg)] text-[var(--dim)]"}`}>
                {channelLabel[l.channel]}
              </span>
              <span className="font-medium">{l.label}</span>
              {l.amount != null && <span className="font-mono font-bold">{unitOf(l.channel)}{l.channel === "muse" ? l.amount : l.amount.toFixed(2)}</span>}
              {l.note && <span className="text-[var(--dim)]">{l.note}</span>}
              <span className="ml-auto text-xs text-[var(--dim)]">{fmtTime(l.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-[var(--dim)]">提示：审批队列里的「预计消耗」就是批量开工前的报价，主人批准后才执行。列表显示最近 150 笔，顶部合计是全量。</p>
    </section>
  );
}

// ---------------- 设置 ----------------

function SettingsView({ data, invalidate, setNotice }: { data: State; invalidate: () => void; setNotice: (s: string) => void }) {
  const [companyForm, setCompanyForm] = useState({
    name: data.company.name,
    bossTitle: data.company.bossTitle,
    secretaryName: data.company.secretaryName,
    description: data.company.description,
    sop: data.company.sop,
  });
  const [appendType, setAppendType] = useState("");
  const [appendDesc, setAppendDesc] = useState("");
  const [appendRoles, setAppendRoles] = useState<RoleDraft[]>([]);
  const [appendNote, setAppendNote] = useState("");
  const [apiEditing, setApiEditing] = useState<State["apiConfigs"][number] | "new" | null>(null);
  const [confirmApplyId, setConfirmApplyId] = useState<number | null>(null);
  const [confirmDeleteCfgId, setConfirmDeleteCfgId] = useState<number | null>(null);
  const [clearScope, setClearScope] = useState<"messagesOnly" | "fullRetest">("messagesOnly");
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearAck, setClearAck] = useState(false);

  const saveCompany = useMutation({
    mutationFn: () => api.updateCompany(companyForm),
    onSuccess: () => {
      invalidate();
      setNotice("公司设置已保存，制度已同步给秘书");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "保存失败"),
  });
  const recommend = useMutation({
    mutationFn: () => api.recommendRoles({ typeKey: appendType, description: appendDesc }),
    onSuccess: (res) => {
      setAppendRoles(res.roles.map((r) => ({ ...r, selected: true })));
      setAppendNote(res.note);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "推荐失败"),
  });
  const addRoles = useMutation({
    mutationFn: () => api.addRoles({ roles: appendRoles.filter((r) => r.selected).map(({ selected: _s, ...r }) => r) }),
    onSuccess: (res) => {
      invalidate();
      setAppendRoles([]);
      setNotice(`已追加 ${res.added} 名员工入职，现有员工不受影响`);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "追加失败"),
  });
  const testCfg = useMutation({
    mutationFn: (id: number) => api.testApiConfig({ id }),
    onSuccess: (res) => {
      invalidate();
      setNotice(res.ok ? `检测通过（绿）：${res.note}` : `检测失败（红）：${res.note}`);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "检测失败"),
  });
  const applyCfg = useMutation({
    mutationFn: (id: number) => api.applyApiConfigToCategory({ id }),
    onSuccess: (res) => {
      invalidate();
      setConfirmApplyId(null);
      setNotice(
        res.updated
          ? `已把 ${res.updated} 名${CATEGORY_LABEL[res.category] ?? res.category}类员工切换到该 API 模型（失败不回退 Muse，可随时切回）`
          : "没有同类别的普通员工可切换",
      );
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "切换失败"),
  });
  const resetCfg = useMutation({
    mutationFn: (id: number) => api.resetApiEmployeesToMuse({ id }),
    onSuccess: (res) => {
      invalidate();
      setNotice(res.updated ? `已把 ${res.updated} 名员工切回默认的 Muse 原生模型` : "没有绑定该配置的员工");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "切回失败"),
  });
  const delCfg = useMutation({
    mutationFn: (id: number) => api.deleteApiConfig({ id }),
    onSuccess: () => {
      invalidate();
      setConfirmDeleteCfgId(null);
      setNotice("API 配置已删除，绑定员工已切回 Muse 原生");
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除失败"),
  });
  const clearData = useMutation({
    mutationFn: () => api.clearTestData({ scope: clearScope }),
    onSuccess: (res) => {
      invalidate();
      setClearConfirmOpen(false);
      setClearAck(false);
      const d = res.deleted;
      setNotice(
        res.scope === "messagesOnly"
          ? `已清空消息记录：会议 ${d.meetings} 场、消息 ${d.messages} 条、派活 ${d.dispatches} 条。任务/成果/审批/账本保留，已开一场空白新会议。`
          : `已全清重测：会议 ${d.meetings} 场、消息 ${d.messages} 条、派活 ${d.dispatches} 条、任务 ${d.tasks} 个、成果 ${d.artifacts} 件、审批 ${d.approvals} 条、账本 ${d.ledger} 笔。公司/员工/部门/API/托管/SOP 保留，已开空白新会议，全员待命。`,
      );
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "清空失败"),
  });
  const totalMessages = data.meetings.reduce((acc, m) => acc + m.messageCount, 0);

  return (
    <section aria-label="设置" className="space-y-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-black">
          <Building2 size={18} /> 公司设置
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="set-name" className={labelCls}>公司名</label>
            <input {...FIELDS.updateCompany.name} id="set-name"  className={inputCls} value={companyForm.name} onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })} />
          </div>
          <div>
            <label htmlFor="set-boss" className={labelCls}>Boss 称呼</label>
            <input {...FIELDS.updateCompany.bossTitle} id="set-boss"  className={inputCls} value={companyForm.bossTitle} onChange={(e) => setCompanyForm({ ...companyForm, bossTitle: e.target.value })} />
          </div>
          <div>
            <label htmlFor="set-secretary" className={labelCls}>秘书名字</label>
            <input {...FIELDS.updateCompany.secretaryName} id="set-secretary"  className={inputCls} value={companyForm.secretaryName} onChange={(e) => setCompanyForm({ ...companyForm, secretaryName: e.target.value })} />
          </div>
        </div>
        <div className="mt-3">
          <label htmlFor="set-desc" className={labelCls}>公司描述</label>
          <input {...FIELDS.updateCompany.description} id="set-desc"  className={inputCls} value={companyForm.description} onChange={(e) => setCompanyForm({ ...companyForm, description: e.target.value })} />
        </div>
        <div className="mt-3">
          <label htmlFor="set-sop" className={labelCls}>公司制度 SOP（秘书每次派活自动带上）</label>
          <textarea {...FIELDS.updateCompany.sop} id="set-sop"  className={inputCls} rows={7} value={companyForm.sop} onChange={(e) => setCompanyForm({ ...companyForm, sop: e.target.value })} />
        </div>
        <button type="button" className={`${primaryBtn} mt-3`} disabled={saveCompany.isPending} onClick={() => saveCompany.mutate()}>
          <ScrollText size={16} /> 保存公司设置与制度
        </button>
      </div>

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-black">
          <Sparkles size={18} /> 追加公司类型 / 推荐岗位
        </h2>
        <p className="mb-3 text-sm text-[var(--dim)]">换个方向或扩编：再选一类公司，桃推荐岗位，勾选后追加生成，不删除现有员工。</p>
        <div className="flex flex-wrap gap-1.5">
          {data.presets.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={appendType === p.key}
              onClick={() => setAppendType(p.key)}
              className={`min-h-10 rounded-xl px-3 text-sm font-semibold ${appendType === p.key ? "bg-[#f28ba8] text-white" : "bg-[var(--bg)] text-[var(--dim)]"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-52 flex-1">
            <label htmlFor="append-desc" className={labelCls}>或自定义描述</label>
            <input
              {...FIELDS.recommendRoles.description} id="append-desc" 
              className={inputCls}
              placeholder="例如：再加一个做直播带货的团队"
              value={appendDesc}
              onChange={(e) => {
                setAppendDesc(e.target.value);
                if (e.target.value.trim()) setAppendType("");
              }}
            />
          </div>
          <button
            type="button"
            className={primaryBtn}
            disabled={(!appendType && !appendDesc.trim()) || recommend.isPending}
            onClick={() => recommend.mutate()}
          >
            {recommend.isPending ? "推荐中…" : "推荐岗位"}
          </button>
        </div>
        {appendRoles.length > 0 && (
          <div className="mt-4">
            <p className="mb-2 text-sm text-[var(--dim)]">{appendNote}</p>
            <RoleDraftList roles={appendRoles} setRoles={setAppendRoles} />
            <button
              type="button"
              className={`${primaryBtn} mt-3`}
              disabled={appendRoles.every((r) => !r.selected) || addRoles.isPending}
              onClick={() => addRoles.mutate()}
            >
              追加生成 {appendRoles.filter((r) => r.selected).length} 名员工
            </button>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 text-lg font-black">
            <Settings size={18} /> 模型 / API 设置
          </h2>
          <button type="button" className={`${primaryBtn} ml-auto`} onClick={() => setApiEditing("new")}>
            <Plus size={16} /> 添加 API 配置
          </button>
        </div>
        <p className="mb-3 text-sm text-[var(--dim)]">
          所有员工默认使用 Muse 原生模型，这里是可选的 API 接入：按文本/图片/视频/音频分类添加配置后，可把某名员工或整个类别切换过去，也可随时切回 Muse。Key 只存服务端、界面掩码显示、不导出。文本与图片（OpenAI 兼容）可直连执行；视频/音频协议不一，如实标注由秘书/画布执行。API 失败停住报错，绝不静默回退 Muse 额度。
        </p>
        {data.apiConfigs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border)] p-5 text-center text-sm text-[var(--dim)]">
            还没有 API 配置。全员默认 Muse 原生模型、零配置已能干活；想让员工用别的模型时再添加。
          </p>
        ) : (
          <ul className="space-y-2.5">
            {data.apiConfigs.map((cfg) => (
              <li key={cfg.id} className="rounded-2xl bg-[var(--bg)] p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    aria-label={cfg.health === "ok" ? "检测通过" : cfg.health === "fail" ? "检测失败" : "未检测"}
                    className={`h-3 w-3 rounded-full ${cfg.health === "ok" ? "bg-[#2fbf71]" : cfg.health === "fail" ? "bg-[#e5484d]" : "bg-[#c3cad6]"}`}
                  />
                  <span className="font-black">{cfg.name}</span>
                  <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs">{CATEGORY_LABEL[cfg.category]}</span>
                  <span className="text-sm text-[var(--dim)]">{cfg.model || "未选模型"}</span>
                  <span className="ml-auto flex gap-1.5">
                    <button type="button" className={ghostBtn} disabled={testCfg.isPending} onClick={() => testCfg.mutate(cfg.id)}>
                      检测
                    </button>
                    <button type="button" className={ghostBtn} onClick={() => setApiEditing(cfg)}>
                      <Pencil size={15} /> 编辑
                    </button>
                    {confirmDeleteCfgId === cfg.id ? (
                      <>
                        <button type="button" className={dangerBtn} disabled={delCfg.isPending} onClick={() => delCfg.mutate(cfg.id)}>
                          确认删除
                        </button>
                        <button type="button" className={ghostBtn} onClick={() => setConfirmDeleteCfgId(null)}>
                          取消
                        </button>
                      </>
                    ) : (
                      <button type="button" className={dangerBtn} aria-label={`删除 API 配置 ${cfg.name}`} onClick={() => setConfirmDeleteCfgId(cfg.id)}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </span>
                </div>
                <p className="mt-1 break-all text-xs text-[var(--dim)]">
                  {cfg.baseUrl || "未填地址"} · Key {cfg.hasKey ? cfg.keyMasked : "未填"}
                  {cfg.checkedAt && ` · 上次检测 ${fmtTime(cfg.checkedAt)}`}
                </p>
                {cfg.healthNote && <p className={`mt-1 text-xs ${cfg.health === "fail" ? "text-[#c92a2e]" : "text-[var(--dim)]"}`}>{cfg.healthNote}</p>}
                <p className="mt-1 text-xs text-[var(--dim)]">
                  绑定员工：{data.employees.filter((e) => e.apiConfigId === cfg.id).map((e) => e.name).join("、") || "无"}
                  {" · "}同类别普通员工 {data.employees.filter((e) => e.fixed === 0 && e.category === cfg.category).length} 名
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {confirmApplyId === cfg.id ? (
                    <>
                      <button type="button" className={primaryBtn} disabled={applyCfg.isPending} onClick={() => applyCfg.mutate(cfg.id)}>
                        确认：{CATEGORY_LABEL[cfg.category]}类员工全切到此 API
                      </button>
                      <button type="button" className={ghostBtn} onClick={() => setConfirmApplyId(null)}>
                        取消
                      </button>
                    </>
                  ) : (
                    <button type="button" className={ghostBtn} onClick={() => setConfirmApplyId(cfg.id)}>
                      应用到{CATEGORY_LABEL[cfg.category]}类员工
                    </button>
                  )}
                  <button
                    type="button"
                    className={ghostBtn}
                    disabled={resetCfg.isPending || !data.employees.some((e) => e.apiConfigId === cfg.id)}
                    onClick={() => resetCfg.mutate(cfg.id)}
                  >
                    绑定员工切回 Muse 默认
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-2xl border border-[#f3c2c2] bg-[var(--surface)] p-4">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-black">
          <Trash2 size={18} className="text-[#c92a2e]" /> 清空测试数据
        </h2>
        <p className="mb-3 text-sm text-[var(--dim)]">
          重新测试前清场用，不可恢复。删除属托管底线：秘书/托管不会代批或自行清空，只有主人这里确认、或主人明确下令才会执行。清空后自动开一场空白新会议。
        </p>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="清空范围">
          <button
            type="button"
            role="radio"
            aria-checked={clearScope === "messagesOnly"}
            onClick={() => setClearScope("messagesOnly")}
            className={`rounded-2xl border p-3.5 text-left ${clearScope === "messagesOnly" ? "border-[#e56b8c] bg-[#fdf0f4] dark:bg-[#2a1a24]" : "border-[var(--border)] bg-[var(--bg)]"}`}
          >
            <span className="font-black">只清消息记录</span>
            <span className="mt-1 block text-sm leading-relaxed text-[var(--dim)]">
              删全部会议（{data.meetings.length} 场）、消息（{totalMessages} 条）与派活记录。保留公司、员工、部门、任务、成果、审批、账本、API 配置与托管设置。
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={clearScope === "fullRetest"}
            onClick={() => setClearScope("fullRetest")}
            className={`rounded-2xl border p-3.5 text-left ${clearScope === "fullRetest" ? "border-[#e5484d] bg-[#fdecec] dark:bg-[#2a1618]" : "border-[var(--border)] bg-[var(--bg)]"}`}
          >
            <span className="font-black">全清重测</span>
            <span className="mt-1 block text-sm leading-relaxed text-[var(--dim)]">
              会议、消息、派活、任务、成果、审批、账本全删。只保留公司、员工、部门、API 配置、托管设置与 SOP；全员回到待命。
            </span>
          </button>
        </div>
        <button
          type="button"
          className={`${dangerBtn} mt-3 min-h-11`}
          onClick={() => {
            setClearAck(false);
            setClearConfirmOpen(true);
          }}
        >
          <Trash2 size={15} /> {clearScope === "messagesOnly" ? "清空消息记录…" : "全清重测…"}
        </button>
      </div>

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm leading-relaxed">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-black">
          <Landmark size={18} /> 关于这家公司
        </h2>
        <p className="text-[var(--dim)]">
          形态借鉴了网上热门项目（只借形态、全部原创实现，不抄代码与素材）：Pixel Agents（MIT，2D 像素办公室状态动画）、Tiny
          Office（秘书路由、经理派活评审、3D 交接）、Hermes Virtual Office（MIT，3D 低多边形分部门工位）；WorkAdventure（AGPL）只借地图分区形态，Muse控制台（无许可证）只借群聊/员工卡/任务卡/阶段条形态。
        </p>
        <p className="mt-2 text-[var(--dim)]">
          说清边界：没有每名员工一台独立云电脑——默认的 Muse原生员工是秘书派出的分身、共享主人额度；接入 API 并切换后才是真·不同模型；网页平台员工由秘书中转、回复原文呈现。打开/刷新不自动续跑，不开无限续聊，同一指令只执行一次。
        </p>
      </div>

      {clearConfirmOpen && (
        <Modal title={clearScope === "messagesOnly" ? "确认只清消息记录？" : "确认全清重测？"} onClose={() => setClearConfirmOpen(false)}>
          <div className="space-y-3 text-sm leading-relaxed">
            {clearScope === "messagesOnly" ? (
              <p>
                将删除全部 <span className="font-bold">{data.meetings.length} 场会议、{totalMessages} 条消息</span>及派活记录，不可恢复。
                任务、成果、审批、账本、员工、API 配置与托管设置都保留；清空后自动开一场空白新会议。
              </p>
            ) : (
              <p>
                将删除全部 <span className="font-bold">{data.meetings.length} 场会议、{totalMessages} 条消息</span>、派活记录，
                以及全部任务、成果、审批与账本，不可恢复。只保留公司、员工、部门、API 配置、托管设置与 SOP；
                清空后自动开一场空白新会议，全员待命。实际删除计数以完成后提示为准。
              </p>
            )}
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl bg-[var(--bg)] px-3 py-2">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0"
                checked={clearAck}
                onChange={(e) => setClearAck(e.target.checked)}
                aria-label="我确认清空不可恢复"
              />
              <span>我确认：删掉的记录不可恢复</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={`${dangerBtn} min-h-11 flex-1`}
                disabled={!clearAck || clearData.isPending}
                onClick={() => clearData.mutate()}
              >
                <Trash2 size={15} /> {clearData.isPending ? "清空中…" : clearScope === "messagesOnly" ? "确认清空消息记录" : "确认全清重测"}
              </button>
              <button type="button" className={`${ghostBtn} min-h-11`} onClick={() => setClearConfirmOpen(false)}>
                取消
              </button>
            </div>
          </div>
        </Modal>
      )}

      {apiEditing && (
        <ApiConfigEditor
          cfg={apiEditing === "new" ? null : apiEditing}
          onClose={() => setApiEditing(null)}
          invalidate={invalidate}
          setNotice={setNotice}
        />
      )}
    </section>
  );
}

function ApiConfigEditor({
  cfg,
  onClose,
  invalidate,
  setNotice,
}: {
  cfg: State["apiConfigs"][number] | null;
  onClose: () => void;
  invalidate: () => void;
  setNotice: (s: string) => void;
}) {
  const [name, setName] = useState(cfg?.name ?? "");
  const [category, setCategory] = useState<"text" | "image" | "video" | "audio">(cfg?.category ?? "text");
  const [baseUrl, setBaseUrl] = useState(cfg?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(cfg?.model ?? "");
  const [models, setModels] = useState<string[]>(cfg?.models ?? []);
  const [healthNote, setHealthNote] = useState("");
  const [error, setError] = useState("");
  const latest = latestModel(models);

  const testDraft = useMutation({
    mutationFn: () => api.testApiDraft({ baseUrl: baseUrl.trim(), apiKey, configId: cfg?.id }),
    onSuccess: (res) => {
      setModels(res.models);
      setHealthNote(res.ok ? `检测通过（绿）：${res.note}` : `检测失败（红）：${res.note}`);
      if (res.ok && res.models.length && !model) setModel(latestModel(res.models) ?? res.models[0] ?? "");
    },
    onError: (e) => setHealthNote(`检测失败（红）：${e instanceof Error ? e.message : "未知错误"}`),
  });
  const save = useMutation({
    mutationFn: () =>
      api.saveApiConfig({ id: cfg?.id, name: name.trim(), category, baseUrl: baseUrl.trim(), apiKey, model: model.trim() }),
    onSuccess: () => {
      invalidate();
      setNotice("API 配置已保存（Key 掩码显示）");
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "保存失败"),
  });

  return (
    <Modal title={cfg ? `编辑 API 配置 · ${cfg.name}` : "添加 API 配置"} onClose={onClose} wide>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="api-name" className={labelCls}>配置名 *</label>
          <input {...FIELDS.saveApiConfig.name} id="api-name"  className={inputCls} placeholder="例如 我的中转站-文本" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label htmlFor="api-category" className={labelCls}>类别</label>
          <select id="api-category" className={inputCls} value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
            <option value="text">文本</option>
            <option value="image">图片</option>
            <option value="video">视频（秘书/画布执行）</option>
            <option value="audio">音频（秘书/画布执行）</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="api-base" className={labelCls}>服务商地址（OpenAI 兼容 Base URL）</label>
          <input {...FIELDS.saveApiConfig.baseUrl} id="api-base"  className={inputCls} placeholder="https://example.com/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="api-key" className={labelCls}>
            API Key{cfg?.hasKey ? `（已存 ${cfg.keyMasked}，留空不修改）` : ""}
          </label>
          <input {...FIELDS.saveApiConfig.apiKey} id="api-key"  type="password" autoComplete="off" className={inputCls} placeholder="sk-…" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={ghostBtn}
          disabled={!baseUrl.trim() || testDraft.isPending}
          onClick={() => testDraft.mutate()}
        >
          {testDraft.isPending ? "检测中…" : "检测并拉模型列表"}
        </button>
        {healthNote && (
          <span role="status" className={`text-sm font-medium ${healthNote.includes("失败") ? "text-[#c92a2e]" : "text-[#1d9e5f]"}`}>
            {healthNote}
          </span>
        )}
      </div>
      {models.length > 0 && (
        <div className="mt-3">
          <p className="mb-1.5 text-xs font-semibold text-[var(--dim)]">点选模型（标「疑似最新」的是按版本号猜的最新款）</p>
          <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
            {models.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={model === m}
                onClick={() => setModel(m)}
                className={`min-h-9 rounded-full px-3 text-sm font-medium ${model === m ? "bg-[#16233a] text-white dark:bg-[#f28ba8] dark:text-[#2a1220]" : "bg-[var(--bg)] text-[var(--dim)]"}`}
              >
                {m}
                {m === latest && <span className="ml-1.5 rounded-full bg-[#2fbf71] px-1.5 py-0.5 text-[11px] font-bold text-white">疑似最新</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="mt-3">
        <label htmlFor="api-model" className={labelCls}>模型（也可手填）</label>
        <input {...FIELDS.saveApiConfig.model} id="api-model"  className={inputCls} value={model} onChange={(e) => setModel(e.target.value)} />
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-[#c92a2e]">{error}</p>}
      <button
        type="button"
        className={`${primaryBtn} mt-4 w-full`}
        disabled={save.isPending}
        onClick={() => {
          if (!name.trim()) {
            setError("配置名不能为空");
            return;
          }
          save.mutate();
        }}
      >
        {save.isPending ? "保存中…" : "保存 API 配置"}
      </button>
    </Modal>
  );
}
