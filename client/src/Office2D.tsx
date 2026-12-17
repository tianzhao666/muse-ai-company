import { useEffect, useRef } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import type { Department, Employee } from "./lib";
import {
OFFICE_W,
computeOfficeLayout,
peekMotion,
statusBubble,
statusColor,
stepMotion,
type MotionState,
type Zone,
} from "./officeLayout";

// 2D 像素巡视：与 3D 共用 officeLayout 的同一份布局与步行状态，
// 部门顺序、工位、员工位置、状态气泡与 3D 严格对应，只是画法不同。
// 步速悠闲（约旧版四分之一）、走走停停；无任务不假装忙碌。

export function Office2D({
  departments,
  employees,
  selectedId,
  onSelect,
}: {
  departments: Department[];
  employees: Employee[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ scale: 0.6, ox: 0, oy: 0, fitted: false });
  const dataRef = useRef({ departments, employees, selectedId });
  dataRef.current = { departments, employees, selectedId };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let disposed = false;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(300, rect.width * dpr);
      canvas.height = Math.max(300, rect.height * dpr);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      if (!viewRef.current.fitted) fit();
    };
    const fit = () => {
      const rect = wrap.getBoundingClientRect();
      const { height } = computeOfficeLayout(dataRef.current.departments, dataRef.current.employees);
      // 首次打开整图完整适配（手机也不裁切），之后可缩放平移看细节
      const scale = Math.min(rect.width / OFFICE_W, rect.height / height) * 0.98;
      viewRef.current = {
        scale,
        ox: (rect.width - OFFICE_W * scale) / 2,
        oy: Math.max(4, (rect.height - height * scale) / 2),
        fitted: true,
      };
    };
    (canvas as unknown as { __fit: () => void }).__fit = fit;
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let lastT = 0;
    const draw = (t: number) => {
      if (disposed) return;
      raf = requestAnimationFrame(draw);
      const dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 0.016;
      lastT = t;
      const { departments: depts, employees: emps, selectedId: sel } = dataRef.current;
      const office = computeOfficeLayout(depts, emps);
      const { height } = office;
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const view = viewRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#e9e2d4";
      ctx.fillRect(0, 0, rect.width, rect.height);
      ctx.translate(view.ox, view.oy);
      ctx.scale(view.scale, view.scale);

      // 地板
      ctx.fillStyle = "#f3ecdd";
      roundRect(ctx, 0, 0, OFFICE_W, height, 18);
      ctx.fill();
      ctx.strokeStyle = "#d8cbb2";
      ctx.lineWidth = 3;
      ctx.stroke();
      // 木地板纹
      ctx.strokeStyle = "rgba(180,150,110,0.18)";
      ctx.lineWidth = 2;
      for (let x = 40; x < OFFICE_W; x += 80) {
        ctx.beginPath();
        ctx.moveTo(x, 6);
        ctx.lineTo(x, height - 6);
        ctx.stroke();
      }

      // 顶部：总裁办 + 会议室 + 茶水间（与 3D 同一相对位置）
      drawZone(ctx, office.bossZone);
      drawZone(ctx, office.meetingZone);
      drawZone(ctx, office.teaZone);
      // 会议桌
      ctx.fillStyle = "#a97c50";
      roundRect(ctx, office.meetingTable.x - 96, office.meetingTable.y - 26, 192, 52, 26);
      ctx.fill();
      ctx.fillStyle = "#c99b6a";
      roundRect(ctx, office.meetingTable.x - 86, office.meetingTable.y - 20, 172, 40, 20);
      ctx.fill();
      // 茶水间柜台
      ctx.fillStyle = "#7a5c3e";
      roundRect(ctx, office.teaCounter.x - 45, office.teaCounter.y - 17, 90, 34, 6);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "bold 15px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("☕", office.teaCounter.x, office.teaCounter.y + 6);

      // 部门分区（顺序与 3D 一致）+ 未分配 + 休息区
      for (const zone of office.deptZones) drawZone(ctx, zone);
      if (office.homelessZone) drawZone(ctx, office.homelessZone);
      drawZone(ctx, office.loungeZone);
      ctx.fillStyle = "#e8b4c4";
      roundRect(ctx, office.sofas[0]!.x - 75, office.sofas[0]!.y - 17, 150, 34, 12);
      ctx.fill();
      ctx.fillStyle = "#a8c8e8";
      roundRect(ctx, office.sofas[1]!.x - 75, office.sofas[1]!.y - 17, 150, 34, 12);
      ctx.fill();
      for (const spot of office.plants) plant(ctx, spot.x, spot.y);

      // 工位（座号与 3D 一致）
      for (const desk of office.desks.values()) drawDesk(ctx, desk.x, desk.y, desk.seat);

      // 推进共享步行状态（悠闲步速、走走停停），切换到 3D 时从同一位置继续
      const people = emps.map((emp) => ({ emp, motion: stepMotion(emp, office, t, dt, reduced) }));
      people.sort((a, b) => a.motion.y - b.motion.y);
      for (const { emp, motion } of people) drawPerson(ctx, emp, motion, t, reduced, sel === emp.id);
    };
    raf = requestAnimationFrame(draw);

    // 平移 / 缩放 / 点选
    const pointers = new Map<number, { x: number; y: number }>();
    let downAt = 0;
    let downPos = { x: 0, y: 0 };
    let lastPinch = 0;
    const toWorld = (cx: number, cy: number) => {
      const rect = canvas.getBoundingClientRect();
      const view = viewRef.current;
      return { x: (cx - rect.left - view.ox) / view.scale, y: (cy - rect.top - view.oy) / view.scale };
    };
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      downAt = performance.now();
      downPos = { x: e.clientX, y: e.clientY };
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        viewRef.current.ox += e.clientX - prev.x;
        viewRef.current.oy += e.clientY - prev.y;
      } else if (pointers.size === 2) {
        const pts = [...pointers.values()];
        const pinch = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        if (lastPinch > 0) zoomAt(canvas, viewRef, pinch / lastPinch, (pts[0]!.x + pts[1]!.x) / 2, (pts[0]!.y + pts[1]!.y) / 2);
        lastPinch = pinch;
      }
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) lastPinch = 0;
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (performance.now() - downAt < 350 && moved < 8) {
        const w = toWorld(e.clientX, e.clientY);
        const office = computeOfficeLayout(dataRef.current.departments, dataRef.current.employees);
        let bestId: number | null = null;
        let bestD = 44;
        for (const emp of dataRef.current.employees) {
          const motion = peekMotion(emp, office);
          const d = Math.hypot(motion.x - w.x, motion.y - 14 - w.y);
          if (d < bestD) {
            bestD = d;
            bestId = emp.id;
          }
        }
        if (bestId != null) onSelect(bestId);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(canvas, viewRef, e.deltaY < 0 ? 1.12 : 0.89, e.clientX, e.clientY);
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const zoomBtn = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    zoomAt(canvas, viewRef, factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden rounded-2xl" style={{ touchAction: "none" }}>
      <canvas ref={canvasRef} aria-label="2D像素办公室巡视图，可拖动平移、缩放、点击员工" className="block" />
      <div className="absolute right-3 top-3 flex gap-1.5">
        <button type="button" aria-label="放大2D办公室" onClick={() => zoomBtn(1.25)} className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/90 text-[#16233a] shadow">
          <Plus size={18} />
        </button>
        <button type="button" aria-label="缩小2D办公室" onClick={() => zoomBtn(0.8)} className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/90 text-[#16233a] shadow">
          <Minus size={18} />
        </button>
        <button
          type="button"
          aria-label="2D办公室适应视图"
          onClick={() => (canvasRef.current as unknown as { __fit?: () => void } | null)?.__fit?.()}
          className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/90 text-[#16233a] shadow"
        >
          <Maximize size={18} />
        </button>
      </div>
    </div>
  );
}

function zoomAt(
  canvas: HTMLCanvasElement,
  viewRef: React.MutableRefObject<{ scale: number; ox: number; oy: number; fitted: boolean }>,
  factor: number,
  clientX: number,
  clientY: number,
) {
  const rect = canvas.getBoundingClientRect();
  const view = viewRef.current;
  const next = Math.max(0.18, Math.min(2.4, view.scale * factor));
  const k = next / view.scale;
  view.ox = clientX - rect.left - (clientX - rect.left - view.ox) * k;
  view.oy = clientY - rect.top - (clientY - rect.top - view.oy) * k;
  view.scale = next;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawZone(ctx: CanvasRenderingContext2D, zone: Zone) {
  const { x, y, w, h, color, label } = zone;
  ctx.fillStyle = hexA(color, 0.13);
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = hexA(color, 0.55);
  ctx.lineWidth = 2.5;
  ctx.setLineDash([8, 6]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  roundRect(ctx, x + 10, y + 8, Math.min(w - 20, label.length * 16 + 22), 26, 8);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = "bold 14px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(label, x + 20, y + 26);
}

function hexA(hex: string, alpha: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(143,163,191,${alpha})`;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function plant(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = "#b06a3b";
  ctx.fillRect(x - 9, y + 8, 18, 16);
  ctx.fillStyle = "#2f9e63";
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, Math.PI * 2);
  ctx.arc(x - 13, y + 8, 11, 0, Math.PI * 2);
  ctx.arc(x + 13, y + 8, 11, 0, Math.PI * 2);
  ctx.fill();
}

function drawDesk(ctx: CanvasRenderingContext2D, x: number, y: number, seat: number) {
  // 椅子
  ctx.fillStyle = "#5b6b82";
  roundRect(ctx, x - 15, y + 16, 30, 26, 8);
  ctx.fill();
  // 桌面
  ctx.fillStyle = "#c99b6a";
  roundRect(ctx, x - 38, y - 22, 76, 34, 6);
  ctx.fill();
  ctx.fillStyle = "#b98a58";
  roundRect(ctx, x - 38, y + 4, 76, 8, 4);
  ctx.fill();
  // 显示器
  ctx.fillStyle = "#26334a";
  roundRect(ctx, x - 19, y - 34, 38, 26, 4);
  ctx.fill();
  ctx.fillStyle = "#9fd8ff";
  ctx.fillRect(x - 15, y - 30, 30, 18);
  ctx.fillStyle = "rgba(38,51,74,0.55)";
  ctx.fillRect(x - 12, y - 26, 18, 3);
  ctx.fillRect(x - 12, y - 20, 24, 3);
  // 键盘
  ctx.fillStyle = "#eef1f6";
  roundRect(ctx, x - 16, y - 4, 32, 9, 3);
  ctx.fill();
  // 工位号（与 3D 同号）
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.beginPath();
  ctx.arc(x + 32, y + 8, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#64748f";
  ctx.font = "bold 11px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(String(seat), x + 32, y + 12);
}

function drawPerson(ctx: CanvasRenderingContext2D, emp: Employee, motion: MotionState, t: number, reduced: boolean, selected: boolean) {
  const pos = motion;
  const walking = motion.walking;
  // 步伐起伏与摆腿共用 motion.phase（按位移推进），不滑步
  const bob = reduced ? 0 : walking ? Math.abs(Math.sin(motion.phase)) * 2.5 : Math.sin(t / 900 + emp.id) * 0.8;
  const x = pos.x;
  const y = pos.y - bob;
  const offline = emp.status === "offline";
  ctx.save();
  if (offline) ctx.globalAlpha = 0.45;
  // 影子
  ctx.fillStyle = "rgba(60,45,25,0.18)";
  ctx.beginPath();
  ctx.ellipse(x, pos.y + 22, 15, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  if (selected) {
    const pulse = reduced ? 0 : Math.sin(t / 360) * 2;
    ctx.strokeStyle = "#e56b8c";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.ellipse(x, pos.y + 22, 24 + pulse, 9 + pulse * 0.4, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 腿
  ctx.fillStyle = "#33415c";
  const legSwing = walking && !reduced ? Math.sin(motion.phase) * 5 : 0;
  ctx.fillRect(x - 9, y + 8, 7, 14 + legSwing * 0.4);
  ctx.fillRect(x + 2, y + 8, 7, 14 - legSwing * 0.4);
  // 身体
  ctx.fillStyle = emp.color;
  roundRect(ctx, x - 13, y - 14, 26, 25, 8);
  ctx.fill();
  // 手臂：工作中打字抖动，待验收举手
  ctx.strokeStyle = emp.color;
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  const typing = emp.status === "working" && !walking;
  const armY = typing && !reduced ? Math.sin(t / 160 + emp.id) * 2.5 : 0;
  ctx.beginPath();
  if (emp.status === "review") {
    ctx.moveTo(x + 11, y - 8);
    ctx.lineTo(x + 22, y - 30 + (reduced ? 0 : Math.sin(t / 320) * 2.5));
  } else {
    ctx.moveTo(x + 11, y - 8);
    ctx.lineTo(x + 17, y + 4 + armY);
  }
  ctx.moveTo(x - 11, y - 8);
  ctx.lineTo(x - 17, y + 4 - armY);
  ctx.stroke();
  // 头
  ctx.fillStyle = "#ffd9b8";
  ctx.beginPath();
  ctx.arc(x, y - 26, 12, 0, Math.PI * 2);
  ctx.fill();
  // 头发
  ctx.fillStyle = shade(emp.color, -40);
  ctx.beginPath();
  ctx.arc(x, y - 30, 12, Math.PI * 0.95, Math.PI * 2.05);
  ctx.fill();
  ctx.fillRect(x - 12, y - 32, 24, 6);
  // 眼睛
  ctx.fillStyle = "#26334a";
  if (offline) {
    ctx.fillRect(x - 7, y - 26, 5, 2);
    ctx.fillRect(x + 3, y - 26, 5, 2);
  } else {
    ctx.beginPath();
    ctx.arc(x - 4.5, y - 25, 1.8, 0, Math.PI * 2);
    ctx.arc(x + 4.5, y - 25, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 名字 + 状态点
  ctx.font = "bold 13px sans-serif";
  ctx.textAlign = "center";
  const label = emp.fixed === 1 ? `${emp.name} · Boss` : emp.fixed === 2 ? `${emp.name} · 秘书` : emp.name;
  const w = ctx.measureText(label).width + 18;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  roundRect(ctx, x - w / 2, pos.y + 26, w, 20, 10);
  ctx.fill();
  ctx.fillStyle = statusColor(emp.status);
  ctx.beginPath();
  ctx.arc(x - w / 2 + 10, pos.y + 36, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#26334a";
  ctx.fillText(label, x + 5, pos.y + 40);

  // 气泡（文案与 3D 共用 statusBubble）
  const bubble = statusBubble(emp);
  if (bubble) {
    ctx.font = "bold 12px sans-serif";
    const bw = ctx.measureText(bubble).width + 16;
    const by = y - 66 + (reduced ? 0 : Math.sin(t / 700 + emp.id) * 1.5);
    ctx.fillStyle = emp.status === "blocked" ? "#e5484d" : emp.status === "waiting_approval" ? "#8b5cf6" : "#fff";
    roundRect(ctx, x - bw / 2, by, bw, 22, 11);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - 5, by + 22);
    ctx.lineTo(x + 5, by + 22);
    ctx.lineTo(x, by + 29);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = emp.status === "blocked" || emp.status === "waiting_approval" ? "#fff" : "#8a5a00";
    ctx.fillText(bubble, x, by + 15);
  }
}

function shade(hex: string, amt: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  const r = clamp(((n >> 16) & 255) + amt);
  const g = clamp(((n >> 8) & 255) + amt);
  const b = clamp((n & 255) + amt);
  return `rgb(${r},${g},${b})`;
}
