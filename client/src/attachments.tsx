// 会议室附件：选择/拖拽/粘贴上传，发送前在浏览器里抽视频帧、压图片分析图、提文本，
// 服务端存原件并提取附件信息（原始素材）；秘书先分诊，需要分析叫探探深挖。支持范围与限制如实标注。
import { fileToBase64 } from "@hatch/space-sdk/client";
import { Download, FileText, Link2, Music, X } from "lucide-react";
import type { State } from "./lib";

export type Attachment = State["attachments"][number];
export type AttachKind = Attachment["kind"];

export const ATTACH_MAX_FILES = 6;
export const ATTACH_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const ATTACH_MAX_TOTAL_BYTES = 40 * 1024 * 1024;
export const ATTACH_ACCEPT =
  "image/*,video/mp4,video/quicktime,video/webm,audio/*,.pdf,.txt,.md,.csv,.json,.log,.doc,.docx,.xls,.xlsx,.ppt,.pptx";
export const ATTACH_HINT =
  "可上传图片、视频(mp4/mov/webm)、音频、文档(pdf/txt/md/csv/json/docx/xlsx/pptx)与链接；最多6个、单文件25MB、总计40MB。秘书先分诊，需要分析的叫探探分析，简报出来再排活；简单附件秘书直接安排。";

const EXT_KIND: Record<string, AttachKind> = {
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", heic: "image", heif: "image", bmp: "image",
  mp4: "video", mov: "video", webm: "video", m4v: "video",
  mp3: "audio", wav: "audio", m4a: "audio", ogg: "audio", flac: "audio", aac: "audio",
  pdf: "document", txt: "document", md: "document", csv: "document", json: "document", log: "document",
  doc: "document", docx: "document", xls: "document", xlsx: "document", ppt: "document", pptx: "document",
};
export const attachExt = (name: string) => (name.split(".").pop() ?? "").toLowerCase();
export function classifyFile(file: File): AttachKind | null {
  const byExt = EXT_KIND[attachExt(file.name)];
  if (byExt) return byExt;
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  if (file.type.startsWith("text/") || file.type === "application/pdf") return "document";
  return null;
}
export const fmtBytes = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`;

export type PendingAttachment = {
  key: string;
  kind: AttachKind;
  name: string;
  size: number;
  file?: File;
  linkUrl?: string;
  previewUrl?: string;
};

/** 校验一批待传附件，返回可加入的与错误提示（超限/不支持如实报，不静默丢弃）。 */
export function validatePending(
  current: PendingAttachment[],
  incoming: PendingAttachment[],
): { accepted: PendingAttachment[]; errors: string[] } {
  const errors: string[] = [];
  const accepted: PendingAttachment[] = [];
  let total = current.reduce((acc, p) => acc + p.size, 0);
  for (const p of incoming) {
    if (current.length + accepted.length >= ATTACH_MAX_FILES) {
      errors.push(`一次最多传 ${ATTACH_MAX_FILES} 个附件，「${p.name}」没加上，分开发`);
      continue;
    }
    if (p.size > ATTACH_MAX_FILE_BYTES) {
      errors.push(`「${p.name}」${fmtBytes(p.size)}，超过单文件上限 25MB，压缩或裁剪后再传`);
      continue;
    }
    if (total + p.size > ATTACH_MAX_TOTAL_BYTES) {
      errors.push(`附件总计将超过 40MB，「${p.name}」没加上，分开发`);
      continue;
    }
    total += p.size;
    accepted.push(p);
  }
  return { accepted, errors };
}

export function pendingFromFiles(files: FileList | File[]): { items: PendingAttachment[]; errors: string[] } {
  const items: PendingAttachment[] = [];
  const errors: string[] = [];
  for (const file of Array.from(files)) {
    const kind = classifyFile(file);
    if (!kind) {
      errors.push(`「${file.name}」的类型暂不支持。支持图片、视频(mp4/mov/webm)、音频、pdf/txt/md/csv/json/docx/xlsx/pptx 等文档与链接`);
      continue;
    }
    items.push({
      key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      kind,
      name: file.name,
      size: file.size,
      file,
      previewUrl: kind === "image" || kind === "video" ? URL.createObjectURL(file) : undefined,
    });
  }
  return { items, errors };
}

// ---- 发送前预处理：抽帧/分析图/文本/元数据 ----

function canvasJpegBase64(canvas: HTMLCanvasElement, quality = 0.82): string {
  const url = canvas.toDataURL("image/jpeg", quality);
  return url.slice(url.indexOf(",") + 1);
}

async function imageAnalysisBase64(file: File): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const g = canvas.getContext("2d");
    if (!g) return "";
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvasJpegBase64(canvas);
  } catch {
    return "";
  }
}

type MediaMeta = { durationSec: number | null; width: number | null; height: number | null };
function loadMediaMeta(url: string, kind: "video" | "audio"): Promise<MediaMeta> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    el.preload = "metadata";
    el.muted = true;
    const done = (meta: MediaMeta) => {
      el.removeAttribute("src");
      resolve(meta);
    };
    const timer = setTimeout(() => done({ durationSec: null, width: null, height: null }), 8000);
    el.onloadedmetadata = () => {
      clearTimeout(timer);
      done({
        durationSec: Number.isFinite(el.duration) ? el.duration : null,
        width: kind === "video" ? (el as HTMLVideoElement).videoWidth || null : null,
        height: kind === "video" ? (el as HTMLVideoElement).videoHeight || null : null,
      });
    };
    el.onerror = () => {
      clearTimeout(timer);
      done({ durationSec: null, width: null, height: null });
    };
    el.src = url;
  });
}

async function videoFrames(url: string, durationSec: number | null): Promise<{ dataBase64: string; atSec: number }[]> {
  if (!durationSec || durationSec <= 0) return [];
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  const frames: { dataBase64: string; atSec: number }[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 10000);
      video.onloadeddata = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error("load"));
      };
    });
    for (const frac of [0.08, 0.3, 0.5, 0.72, 0.92]) {
      const atSec = Math.min(durationSec - 0.05, Math.max(0, durationSec * frac));
      const ok = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 6000);
        video.onseeked = () => {
          clearTimeout(timer);
          resolve(true);
        };
        video.currentTime = atSec;
      });
      if (!ok || !video.videoWidth) continue;
      const scale = Math.min(1, 640 / video.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const g = canvas.getContext("2d");
      if (!g) continue;
      g.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({ dataBase64: canvasJpegBase64(canvas, 0.8), atSec });
    }
  } catch {
    // 抽帧失败如实由服务端标注，需要分析时探探复制原件用 ffmpeg 抽
  } finally {
    video.removeAttribute("src");
  }
  return frames;
}

export type AttachmentPayload = {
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

export async function preparePending(p: PendingAttachment): Promise<AttachmentPayload> {
  const base: AttachmentPayload = {
    fileName: p.name,
    mimeType: p.file?.type ?? "",
    dataBase64: "",
    linkUrl: p.linkUrl ?? "",
    frames: [],
    analysisImageBase64: "",
    extractedText: "",
    durationSec: null,
    width: null,
    height: null,
  };
  if (!p.file) return base;
  const { dataBase64 } = await fileToBase64(p.file);
  base.dataBase64 = dataBase64;
  const objectUrl = URL.createObjectURL(p.file);
  try {
    if (p.kind === "image") {
      base.analysisImageBase64 = await imageAnalysisBase64(p.file);
    } else if (p.kind === "video") {
      const meta = await loadMediaMeta(objectUrl, "video");
      Object.assign(base, meta);
      base.frames = await videoFrames(objectUrl, meta.durationSec);
    } else if (p.kind === "audio") {
      const meta = await loadMediaMeta(objectUrl, "audio");
      base.durationSec = meta.durationSec;
    } else if (["txt", "md", "csv", "json", "log"].includes(attachExt(p.name)) || p.file.type.startsWith("text/")) {
      base.extractedText = (await p.file.text()).slice(0, 120000);
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  return base;
}

// ---- 展示 ----

const STATUS_LABEL: Record<Attachment["analysisStatus"], { label: string; cls: string }> = {
  ready: { label: "附件信息已备 · 待秘书分诊", cls: "bg-[#e2f6ec] text-[#1d7a4c]" },
  partial: { label: "附件信息部分提取 · 待秘书分诊", cls: "bg-[#fdf3e0] text-[#9a6206]" },
  blocked: { label: "附件信息提取受阻 · 待秘书分诊", cls: "bg-[#fdecec] text-[#c92a2e]" },
};
const KIND_LABEL: Record<AttachKind, string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
  document: "文档",
  link: "链接",
};

export function AttachmentCard({ att }: { att: Attachment }) {
  const status = STATUS_LABEL[att.analysisStatus];
  const metaBits = [
    att.durationSec ? `约${Math.round(att.durationSec)}秒` : "",
    att.width && att.height ? `${att.width}×${att.height}` : "",
    att.frameCount ? `抽帧${att.frameCount}` : "",
    att.sizeBytes ? fmtBytes(att.sizeBytes) : "",
  ].filter(Boolean);
  return (
    <div className="mt-2 w-[min(78vw,380px)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-left text-[var(--text)]">
      {att.kind === "image" && att.url && (
        <a href={att.url} target="_blank" rel="noreferrer" aria-label={`查看大图 ${att.fileName}`}>
          <img src={att.url} alt={att.fileName} className="max-h-64 w-full object-cover" loading="lazy" />
        </a>
      )}
      {att.kind === "video" && att.url && (
        <video src={att.url} controls preload="metadata" playsInline className="max-h-72 w-full bg-black" aria-label={`视频 ${att.fileName}`} />
      )}
      {att.kind === "audio" && att.url && (
        <div className="px-3 pt-3">
          <audio src={att.url} controls preload="metadata" className="w-full" aria-label={`音频 ${att.fileName}`} />
        </div>
      )}
      <div className="px-3 py-2.5">
        <p className="flex items-start gap-2 text-sm font-semibold">
          {att.kind === "document" && <FileText size={16} className="mt-0.5 shrink-0 text-[#e56b8c]" />}
          {att.kind === "audio" && <Music size={16} className="mt-0.5 shrink-0 text-[#e56b8c]" />}
          {att.kind === "link" && <Link2 size={16} className="mt-0.5 shrink-0 text-[#e56b8c]" />}
          <span className="min-w-0 flex-1 break-all">{att.fileName}</span>
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--dim)]">
          <span className="rounded-full bg-[var(--bg)] px-2 py-0.5 font-semibold">{KIND_LABEL[att.kind]}</span>
          {metaBits.length > 0 && <span>{metaBits.join(" · ")}</span>}
          <span className={`rounded-full px-2 py-0.5 font-semibold ${status.cls}`}>{status.label}</span>
          {att.url && (
            <a
              href={att.url}
              target="_blank"
              rel="noreferrer"
              download={att.kind === "link" ? undefined : att.fileName}
              className="ml-auto inline-flex items-center gap-1 font-semibold text-[#e56b8c]"
            >
              <Download size={13} /> {att.kind === "link" ? "打开链接" : "下载原件"}
            </a>
          )}
        </p>
        {(att.analysis || att.analysisNote || att.extractedTextPreview) && (
          <details className="mt-1.5">
            <summary className="min-h-8 cursor-pointer py-1 text-xs font-bold text-[#e56b8c]">查看附件信息</summary>
            {att.analysis && <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--dim)]">{att.analysis}</p>}
            {att.analysisNote && <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">提取方式：{att.analysisNote}</p>}
            {att.extractedTextPreview && (
              <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[var(--bg)] p-2 text-xs leading-relaxed text-[var(--dim)]">
                {att.extractedTextPreview}
              </p>
            )}
          </details>
        )}
      </div>
    </div>
  );
}

export function PendingTray({
  items,
  onRemove,
  disabled,
}: {
  items: PendingAttachment[];
  onRemove: (key: string) => void;
  disabled?: boolean;
}) {
  if (!items.length) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-2" aria-label="待发送附件">
      {items.map((p) => (
        <li
          key={p.key}
          className="relative flex max-w-[220px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] py-1.5 pl-1.5 pr-8"
        >
          {p.kind === "image" && p.previewUrl ? (
            <img src={p.previewUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
          ) : p.kind === "video" && p.previewUrl ? (
            <video src={p.previewUrl} muted preload="metadata" playsInline className="h-10 w-10 shrink-0 rounded-lg bg-black object-cover" />
          ) : (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--surface)] text-[#e56b8c]">
              {p.kind === "link" ? <Link2 size={18} /> : p.kind === "audio" ? <Music size={18} /> : <FileText size={18} />}
            </span>
          )}
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold">{p.name}</span>
            <span className="block text-[11px] text-[var(--dim)]">
              {KIND_LABEL[p.kind]}
              {p.size ? ` · ${fmtBytes(p.size)}` : ""}
            </span>
          </span>
          <button
            type="button"
            aria-label={`移除附件 ${p.name}`}
            disabled={disabled}
            onClick={() => onRemove(p.key)}
            className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--dim)]"
          >
            <X size={13} />
          </button>
        </li>
      ))}
    </ul>
  );
}
