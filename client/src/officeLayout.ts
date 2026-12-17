import type { Department, Employee } from "./lib";

// 2D 与 3D 是同一间办公室的两种看法：共用这一份布局与步行状态。
// 部门顺序、分区位置、工位分配（部门内第几个）、休息区位置、员工当前位置
// 全部由这里统一计算，两个视图只负责把同一坐标画成平面或立体。
// 坐标系：2D 像素坐标（宽 960），3D 按 PX_PER_UNIT 换算，x 向右、y 向下对应 z 向外，
// 因此 2D 顶部的总裁办/会议室在 3D 里是远景、底部的休息区是近景，左右不镜像。

export const OFFICE_W = 960;
export const PX_PER_UNIT = 24;

// 悠闲步行：约旧 2D 速度（约 144px/s）的四分之一，3D 换算后同速。
export const WALK_TO_DESK_SPEED = 42; // px/s，回工位
export const STROLL_SPEED = 30; // px/s，休息区散步

export type Spot = { x: number; y: number };
export type DeskSpot = Spot & { seat: number; deptId: number | null; deptName: string };
export type Zone = {
  key: string;
  label: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type OfficeLayout = {
  width: number;
  height: number;
  bossZone: Zone;
  meetingZone: Zone;
  teaZone: Zone;
  deptZones: Zone[];
  homelessZone: Zone | null;
  loungeZone: Zone;
  desks: Map<number, DeskSpot>;
  loungeHomes: Map<number, Spot>;
  meetingTable: Spot;
  teaCounter: Spot;
  sofas: Spot[];
  plants: Spot[];
};

export function computeOfficeLayout(departments: Department[], employees: Employee[]): OfficeLayout {
  const desks = new Map<number, DeskSpot>();
  const fixed = employees.filter((e) => e.fixed > 0);
  const bossDeptId = fixed.find((e) => e.departmentId != null)?.departmentId ?? null;
  const bossDept = departments.find((d) => d.id === bossDeptId);
  // 总裁办成员：Boss、秘书在前，其余按名册顺序
  const fixedRank = (e: Employee) => (e.fixed === 1 ? 0 : e.fixed === 2 ? 1 : 2);
  const bossMembers = employees
    .filter((e) => bossDeptId != null && e.departmentId === bossDeptId)
    .sort((a, b) => fixedRank(a) - fixedRank(b));
  const bossRows = Math.max(1, Math.ceil(Math.max(2, bossMembers.length) / 2));
  const topH = 118 + (bossRows - 1) * 88;

  const bossZone: Zone = { key: "boss", label: "总裁办 · Boss 与秘书", color: bossDept?.color ?? "#16233a", x: 20, y: 16, w: 300, h: topH };
  const meetingZone: Zone = { key: "meeting", label: "会议室", color: "#8fa3bf", x: 336, y: 16, w: 360, h: topH };
  const teaZone: Zone = { key: "tea", label: "茶水间", color: "#4fc3a1", x: 712, y: 16, w: 228, h: topH };

  bossMembers.forEach((emp, idx) => {
    desks.set(emp.id, {
      x: idx % 2 === 0 ? 92 : 216,
      y: 84 + Math.floor(idx / 2) * 88,
      seat: idx + 1,
      deptId: bossDeptId,
      deptName: bossDept?.name ?? "总裁办",
    });
  });
  // 固定成员若不在总裁办部门，也给固定工位，保证人人有座
  for (const emp of fixed) {
    if (!desks.has(emp.id)) {
      desks.set(emp.id, {
        x: emp.fixed === 1 ? 92 : 216,
        y: 84,
        seat: emp.fixed,
        deptId: emp.departmentId,
        deptName: "总裁办",
      });
    }
  }

  // 部门分区：按名册部门顺序（与总览/名册一致），只画有员工的部门
  const visibleDepts = departments.filter(
    (d) => d.id !== bossDeptId && employees.some((e) => e.departmentId === d.id),
  );
  const cols = visibleDepts.length <= 2 ? 1 : visibleDepts.length <= 4 ? 2 : 3;
  const zoneW = (OFFICE_W - 40 - (cols - 1) * 16) / cols;
  const deptZones: Zone[] = [];
  let y = 16 + topH + 16;
  let rowH = 0;
  visibleDepts.forEach((dept, i) => {
    const members = employees.filter((e) => e.departmentId === dept.id);
    const deskCols = Math.max(1, Math.floor((zoneW - 24) / 92));
    const rows = Math.max(1, Math.ceil(members.length / deskCols));
    const h = 64 + rows * 96;
    if (i % cols === 0 && i > 0) {
      y += rowH + 16;
      rowH = 0;
    }
    rowH = Math.max(rowH, h);
    const x = 20 + (i % cols) * (zoneW + 16);
    members.forEach((emp, idx) => {
      desks.set(emp.id, {
        x: x + 56 + (idx % deskCols) * 92,
        y: y + 78 + Math.floor(idx / deskCols) * 96,
        seat: idx + 1,
        deptId: dept.id,
        deptName: dept.name,
      });
    });
    deptZones.push({ key: `dept-${dept.id}`, label: dept.name, color: dept.color, x, y, w: zoneW, h });
  });
  let cursorY = visibleDepts.length ? y + rowH + 16 : 16 + topH + 16;

  // 未分配部门的员工：一排工位，同样有座号
  const homeless = employees.filter((e) => !desks.has(e.id));
  let homelessZone: Zone | null = null;
  if (homeless.length) {
    const perRow = 9;
    const rows = Math.ceil(homeless.length / perRow);
    const h = 64 + rows * 96;
    homelessZone = { key: "homeless", label: "未分配部门", color: "#9aa3b2", x: 20, y: cursorY, w: OFFICE_W - 40, h };
    homeless.forEach((emp, idx) => {
      desks.set(emp.id, {
        x: 80 + (idx % perRow) * 92,
        y: cursorY + 78 + Math.floor(idx / perRow) * 96,
        seat: idx + 1,
        deptId: null,
        deptName: "未分配部门",
      });
    });
    cursorY += h + 16;
  }

  // 休息区：每名普通员工一个固定的待命位置（两视图一致），空闲时在附近小范围走动
  const regular = employees.filter((e) => e.fixed === 0);
  const loungeCols = 10;
  const loungeRows = Math.max(1, Math.ceil(regular.length / loungeCols));
  const loungeH = 84 + (loungeRows - 1) * 40;
  const loungeZone: Zone = {
    key: "lounge",
    label: "休息区 · 空闲员工在这里待命",
    color: "#c99b6a",
    x: 20,
    y: cursorY,
    w: OFFICE_W - 40,
    h: loungeH,
  };
  const loungeHomes = new Map<number, Spot>();
  regular.forEach((emp, idx) => {
    loungeHomes.set(emp.id, {
      x: 96 + (idx % loungeCols) * 86,
      y: cursorY + 52 + Math.floor(idx / loungeCols) * 40,
    });
  });

  const height = cursorY + loungeH + 20;
  return {
    width: OFFICE_W,
    height,
    bossZone,
    meetingZone,
    teaZone,
    deptZones,
    homelessZone,
    loungeZone,
    desks,
    loungeHomes,
    meetingTable: { x: 516, y: 16 + topH / 2 + 4 },
    teaCounter: { x: 805, y: 16 + topH / 2 + 8 },
    sofas: [
      { x: 145, y: cursorY + loungeH - 28 },
      { x: 775, y: cursorY + loungeH - 28 },
    ],
    plants: [
      { x: 736, y: 52 },
      { x: 902, y: 16 + topH - 22 },
      { x: 480, y: cursorY + loungeH - 26 },
      { x: 52, y: cursorY + 44 },
      { x: 908, y: cursorY + 44 },
    ],
  };
}

/** 2D 坐标 → 3D 地面坐标（x 右、z 向外/近景），左右与前后都不镜像。 */
export function to3D(spot: Spot, layout: OfficeLayout): { x: number; z: number } {
  return {
    x: (spot.x - OFFICE_W / 2) / PX_PER_UNIT,
    z: (spot.y - layout.height / 2) / PX_PER_UNIT,
  };
}

export function deskSeatSpot(layout: OfficeLayout, empId: number): Spot {
  const desk = layout.desks.get(empId);
  if (!desk) return { x: OFFICE_W / 2, y: layout.loungeZone.y + 52 };
  return { x: desk.x, y: desk.y + 26 };
}

export function isAtDesk(emp: Employee): boolean {
  return (
    emp.fixed > 0 ||
    emp.status === "working" ||
    emp.status === "blocked" ||
    emp.status === "review" ||
    emp.status === "waiting_approval" ||
    emp.status === "ready" ||
    emp.status === "offline"
  );
}

/** 两视图共用的状态气泡文案。 */
export function statusBubble(emp: Employee): string {
  switch (emp.status) {
    case "blocked":
      return "！阻塞";
    case "waiting_approval":
      return "等批准";
    case "review":
      return "待验收";
    case "working":
      return emp.currentTaskTitle ? truncate(emp.currentTaskTitle, 16) : "工作中";
    case "preparing":
      return "等上游";
    case "ready":
      return "待启动";
    case "offline":
      return "停职中";
    default:
      return "";
  }
}

export function statusColor(status: string): string {
  switch (status) {
    case "working":
      return "#2fbf71";
    case "preparing":
      return "#d9a406";
    case "ready":
      return "#e07b24";
    case "blocked":
      return "#e5484d";
    case "review":
      return "#f5a623";
    case "waiting_approval":
      return "#8b5cf6";
    case "offline":
      return "#9aa3b2";
    default:
      return "#8fa3bf";
  }
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

// ---- 共享步行状态：切换 2D/3D 时同一个人从同一位置继续走，不瞬移 ----

export type MotionState = {
  x: number;
  y: number;
  tx: number;
  ty: number;
  walking: boolean;
  /** 步伐相位，只在走动时按位移推进，腿/摆臂与速度匹配不滑步 */
  phase: number;
  pauseUntil: number;
  mode: "desk" | "lounge";
  wanderCount: number;
};

const motionStore = new Map<number, MotionState>();

function pseudoRandom(seed: number): number {
  let t = (seed * 2654435761) >>> 0;
  t ^= t >> 15;
  t = Math.imul(t, 2246822519) >>> 0;
  t ^= t >> 13;
  return (t >>> 0) / 4294967296;
}

function homeSpot(emp: Employee, layout: OfficeLayout): Spot {
  return isAtDesk(emp)
    ? deskSeatSpot(layout, emp.id)
    : (layout.loungeHomes.get(emp.id) ?? deskSeatSpot(layout, emp.id));
}

export function peekMotion(emp: Employee, layout: OfficeLayout): MotionState {
  const existing = motionStore.get(emp.id);
  if (existing) return existing;
  const home = homeSpot(emp, layout);
  const state: MotionState = {
    x: home.x,
    y: home.y,
    tx: home.x,
    ty: home.y,
    walking: false,
    phase: emp.id * 1.37,
    // 首次出现先安静待一会儿（每人错开），不要一打开就满场走
    pauseUntil: performance.now() + 6000 + pseudoRandom(emp.id * 7 + 1) * 9000,
    mode: isAtDesk(emp) ? "desk" : "lounge",
    wanderCount: 0,
  };
  motionStore.set(emp.id, state);
  return state;
}

/**
 * 推进一名员工的步行状态一帧。走走停停：
 * 有活/阻塞/待验收/停职 → 慢慢走回自己工位坐下；
 * 空闲 → 在休息区自己的待命位附近小范围散步，走一段停很久。
 */
export function stepMotion(
  emp: Employee,
  layout: OfficeLayout,
  now: number,
  dtSeconds: number,
  reduced: boolean,
): MotionState {
  const state = peekMotion(emp, layout);
  const mode = isAtDesk(emp) ? "desk" : "lounge";
  if (mode !== state.mode) {
    state.mode = mode;
    const home = homeSpot(emp, layout);
    state.tx = home.x;
    state.ty = home.y;
    state.pauseUntil = 0;
  }
  if (mode === "desk") {
    const seat = deskSeatSpot(layout, emp.id);
    state.tx = seat.x;
    state.ty = seat.y;
  }
  if (reduced) {
    state.x = state.tx;
    state.y = state.ty;
    state.walking = false;
    return state;
  }
  const dx = state.tx - state.x;
  const dy = state.ty - state.y;
  const dist = Math.hypot(dx, dy);
  if (dist > 2) {
    const speed = mode === "desk" ? WALK_TO_DESK_SPEED : STROLL_SPEED;
    const step = Math.min(dist, speed * Math.min(dtSeconds, 0.05));
    state.x += (dx / dist) * step;
    state.y += (dy / dist) * step;
    // 步伐相位按实际位移推进：一步约 30px 一个完整摆腿周期
    state.phase += (step / 30) * Math.PI * 2;
    state.walking = true;
    if (Math.hypot(state.tx - state.x, state.ty - state.y) <= 2) {
      state.x = state.tx;
      state.y = state.ty;
      state.walking = false;
      // 到达后停留：休息区停 9–18 秒再考虑小走一段
      state.pauseUntil = now + 9000 + pseudoRandom(emp.id * 31 + state.wanderCount * 7 + 3) * 9000;
    }
    return state;
  }
  state.walking = false;
  if (mode === "lounge" && now >= state.pauseUntil) {
    state.wanderCount += 1;
    const home = layout.loungeHomes.get(emp.id) ?? { x: state.x, y: state.y };
    const angle = pseudoRandom(emp.id * 101 + state.wanderCount * 13) * Math.PI * 2;
    const radius = 40 + pseudoRandom(emp.id * 57 + state.wanderCount * 17) * 80;
    const lounge = layout.loungeZone;
    state.tx = clamp(home.x + Math.cos(angle) * radius, lounge.x + 44, lounge.x + lounge.w - 44);
    state.ty = clamp(home.y + Math.sin(angle) * radius * 0.35, lounge.y + 44, lounge.y + lounge.h - 24);
    // 目标太近就继续待着
    if (Math.hypot(state.tx - state.x, state.ty - state.y) < 24) {
      state.tx = state.x;
      state.ty = state.y;
      state.pauseUntil = now + 8000;
    }
  }
  return state;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}
