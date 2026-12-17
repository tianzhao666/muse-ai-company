import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { ApiResponse } from "./api";
import type { api } from "./api";

export type State = ApiResponse<typeof api, "getState">;
export type Employee = State["employees"][number];
export type Task = State["tasks"][number];
export type Department = State["departments"][number];
export type Meeting = State["meetings"][number];

/** 会议显示标题：未命名显示日期时间。 */
export function meetingDisplayTitle(m: Meeting): string {
  if (m.title) return m.title;
  return `未命名会议 · ${fmtTime(m.createdAt)}`;
}

export const STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  working: { label: "工作中", color: "#1d9e5f", bg: "#e2f6ec" },
  preparing: { label: "等上游", color: "#b7791f", bg: "#fdf6e0" },
  ready: { label: "待启动", color: "#c2610a", bg: "#fdeeda" },
  idle: { label: "空闲待命", color: "#64748f", bg: "#eef1f6" },
  blocked: { label: "阻塞", color: "#e5484d", bg: "#fdecec" },
  review: { label: "待验收", color: "#d98a06", bg: "#fdf3e0" },
  waiting_approval: { label: "等批准", color: "#8b5cf6", bg: "#f1eafd" },
  offline: { label: "停职离线", color: "#9aa3b2", bg: "#f0f0f0" },
};

export const TASK_STATUS: Record<string, string> = {
  preparing: "准备中",
  doing: "进行中",
  review: "待验收",
  done: "已完成",
  blocked: "已阻塞",
};

export const CHANNEL_LABEL: Record<string, string> = {
  muse: "Muse原生（默认）",
  api: "API员工（可选）",
  web: "网页平台中转",
  tool: "工具/画布",
};

export const CATEGORY_LABEL: Record<string, string> = {
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "音频",
  general: "综合",
};

export const APPROVAL_KIND: Record<string, string> = {
  spend: "花钱",
  batch: "批量生成",
  publish: "发布",
  delete: "删除",
  send: "对外发送",
  other: "其他",
};

export function Avatar({ name, color, size = 40 }: { name: string; color: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white"
      style={{ width: size, height: size, background: color, fontSize: size * 0.42 }}
    >
      {name.slice(0, 1)}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? STATUS_META.idle!;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
      style={{ color: meta.color, background: meta.bg }}
    >
      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
      {meta.label}
    </span>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className={`max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe shadow-2xl sm:rounded-3xl ${wide ? "sm:max-w-2xl" : "sm:max-w-lg"}`}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-[var(--text)]">{title}</h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg)] text-[var(--dim)]"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[#f28ba8]";
export const labelCls = "mb-1 block text-xs font-semibold text-[var(--dim)]";
export const primaryBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#16233a] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40 dark:bg-[#f28ba8] dark:text-[#2a1220]";
export const ghostBtn =
  "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--text)] disabled:opacity-40";
export const dangerBtn =
  "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-[#fdecec] px-3 py-2 text-sm font-medium text-[#c92a2e] disabled:opacity-40";

export function fmtTime(isoStr: string) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function newClientKey() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 从模型名里猜版本号，标「疑似最新」：取名字中最大的数字序列比较。 */
export function latestModel(models: string[]): string | null {
  if (!models.length) return null;
  const score = (m: string) => {
    const nums = m.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    return nums.reduce((acc, n, i) => acc + n / Math.pow(100, i), 0);
  };
  let best = models[0]!;
  for (const m of models) if (score(m) > score(best)) best = m;
  return best;
}
