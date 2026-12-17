import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Crosshair, Maximize, Play, Square } from "lucide-react";
import type { Department, Employee } from "./lib";
import {
OFFICE_W,
PX_PER_UNIT,
computeOfficeLayout,
isAtDesk,
peekMotion,
statusBubble,
statusColor,
stepMotion,
to3D,
type OfficeLayout,
type Zone,
} from "./officeLayout";

// 3D 巡视：与 2D 共用 officeLayout 的同一份布局与步行状态——
// 同一部门顺序、同一工位（同座号）、同一员工位置与状态气泡，只是立体画法。
// 步速与 2D 一致地悠闲、走走停停；可旋转/缩放/平移、点选、跟随、自动巡视。

type Agent3D = {
  emp: Employee;
  group: THREE.Group;
  armL: THREE.Mesh;
  armR: THREE.Mesh;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  light: THREE.Mesh;
  ring: THREE.Mesh;
  label: THREE.Sprite;
  bubble: THREE.Sprite;
  bubbleText: string;
};

export function Office3D({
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
  const wrapRef = useRef<HTMLDivElement>(null);
  const dataRef = useRef({ departments, employees, selectedId });
  dataRef.current = { departments, employees, selectedId };
  const controlRef = useRef<{ follow: (id: number | null) => void; patrol: (on: boolean) => void; reset: () => void } | null>(null);
  const [following, setFollowing] = useState(false);
  const [patrolling, setPatrolling] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError("这台设备暂时打不开 3D（WebGL 不可用），2D 巡视照常能用。");
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isPhone = wrap.clientWidth < 640;
    renderer.setPixelRatio(Math.min(isPhone ? 1.5 : 1.75, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    wrap.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    renderer.domElement.setAttribute("aria-label", "3D办公室巡视图，可旋转缩放平移、点击员工");

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#dfe9f5");
    scene.fog = new THREE.Fog("#dfe9f5", 90, 220);
    const camera = new THREE.PerspectiveCamera(isPhone ? 52 : 42, 1, 0.1, 400);
    // 初始视角正对办公室：总裁办在远景、休息区在近景，与 2D 上下左右一致
    const initialLayout = computeOfficeLayout(dataRef.current.departments, dataRef.current.employees);
    const homeFor = (layout: OfficeLayout) => {
      const depth = layout.height / PX_PER_UNIT;
      return {
        pos: isPhone
          ? new THREE.Vector3(4, 21, depth / 2 + 21)
          : new THREE.Vector3(17, 22, depth / 2 + 21),
        tgt: new THREE.Vector3(0, 0, 0),
      };
    };
    let home = homeFor(initialLayout);
    camera.position.copy(home.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(home.tgt);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 8;
    controls.maxDistance = 120;

    scene.add(new THREE.HemisphereLight("#ffffff", "#c9b18c", 0.95));
    const sun = new THREE.DirectionalLight("#fff2dd", 1.9);
    sun.position.set(18, 30, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(isPhone ? 1024 : 2048, isPhone ? 1024 : 2048);
    sun.shadow.camera.left = -32;
    sun.shadow.camera.right = 32;
    sun.shadow.camera.top = 32;
    sun.shadow.camera.bottom = -32;
    scene.add(sun);
    const fill = new THREE.DirectionalLight("#bcd6ff", 0.5);
    fill.position.set(-16, 14, -10);
    scene.add(fill);

    const world = new THREE.Group();
    scene.add(world);
    const agents = new Map<number, Agent3D>();
    let followId: number | null = null;
    let patrolOn = false;
    let patrolIdx = 0;
    let patrolNextAt = 0;
    const patrolGoal = { pos: home.pos.clone(), tgt: home.tgt.clone(), active: false };

    controlRef.current = {
      follow: (id) => {
        followId = id;
        if (id != null) patrolOn = false;
      },
      patrol: (on) => {
        patrolOn = on;
        patrolIdx = 0;
        patrolNextAt = 0;
        if (on) followId = null;
      },
      reset: () => {
        followId = null;
        patrolOn = false;
        patrolGoal.pos.copy(home.pos);
        patrolGoal.tgt.copy(home.tgt);
        patrolGoal.active = true;
      },
    };
    controls.addEventListener("start", () => {
      patrolGoal.active = false;
      if (patrolOn) {
        patrolOn = false;
        setPatrolling(false);
      }
    });

    const resize = () => {
      const w = Math.max(300, wrap.clientWidth);
      const h = Math.max(300, wrap.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    // 静态场景重建（部门结构变化时）
    let structureKey = "";
    let currentLayout = initialLayout;
    const rebuildStatic = (depts: Department[], emps: Employee[]) => {
      while (world.children.length) {
        const child = world.children.pop()!;
        world.remove(child);
      }
      agents.clear();
      currentLayout = buildStatic(world, depts, emps, agents);
      home = homeFor(currentLayout);
    };

    const clock = new THREE.Clock();
    let raf = 0;
    let disposed = false;
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downAt = 0;
    let downXY = { x: 0, y: 0 };

    const onDown = (e: PointerEvent) => {
      downAt = performance.now();
      downXY = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      if (performance.now() - downAt > 350) return;
      if (Math.hypot(e.clientX - downXY.x, e.clientY - downXY.y) > 8) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const groups = [...agents.values()].map((a) => a.group);
      const hits = raycaster.intersectObjects(groups, true);
      const hit = hits[0];
      if (hit) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj && obj.userData.empId == null) obj = obj.parent;
        if (obj && typeof obj.userData.empId === "number") onSelect(obj.userData.empId);
      }
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);

    const animate = () => {
      if (disposed) return;
      raf = requestAnimationFrame(animate);
      try {
        const dt = Math.min(0.05, clock.getDelta());
        const t = clock.elapsedTime;
        const { departments: depts, employees: emps, selectedId: sel } = dataRef.current;
        const key = `${depts.map((d) => `${d.id}:${d.name}:${d.color}`).join("|")}#${emps.map((e) => `${e.id}:${e.departmentId ?? 0}:${e.name}:${e.color}:${e.fixed}`).join("|")}`;
        if (key !== structureKey) {
          structureKey = key;
          rebuildStatic(depts, emps);
        }
        // 同步员工状态：位置来自与 2D 共享的步行状态（同速、走走停停、切换不瞬移）
        const office = currentLayout;
        const nowMs = performance.now();
        for (const emp of emps) {
          const agent = agents.get(emp.id);
          if (!agent) continue;
          agent.emp = emp;
          const motion = stepMotion(emp, office, nowMs, dt, reduced);
          const pos3 = to3D(motion, office);
          agent.group.position.set(pos3.x, motion.walking && !reduced ? Math.abs(Math.sin(motion.phase)) * 0.06 : 0, pos3.z);
          if (motion.walking) {
            const targetRot = Math.atan2(motion.tx - motion.x, motion.ty - motion.y);
            agent.group.rotation.y = lerpAngle(agent.group.rotation.y, targetRot, 0.08);
          } else if (isAtDesk(emp)) {
            agent.group.rotation.y = lerpAngle(agent.group.rotation.y, Math.PI, 0.08);
          } else {
            agent.group.rotation.y = lerpAngle(agent.group.rotation.y, 0, 0.05);
          }
          // 手臂/腿：摆动相位与位移一致；打字与举手放缓
          if (emp.status === "review" && !motion.walking) {
            agent.armR.rotation.x = -2.6 + (reduced ? 0 : Math.sin(t * 3.2 + emp.id) * 0.3);
            agent.armL.rotation.x = 0.2;
            agent.legL.rotation.x = 0;
            agent.legR.rotation.x = 0;
          } else if (emp.status === "working" && !motion.walking) {
            agent.armR.rotation.x = -0.9 + (reduced ? 0 : Math.sin(t * 7 + emp.id) * 0.16);
            agent.armL.rotation.x = -0.9 + (reduced ? 0 : Math.cos(t * 7 + emp.id) * 0.16);
            agent.legL.rotation.x = 0;
            agent.legR.rotation.x = 0;
          } else if (motion.walking && !reduced) {
            agent.armR.rotation.x = Math.sin(motion.phase) * 0.5;
            agent.armL.rotation.x = -Math.sin(motion.phase) * 0.5;
            agent.legL.rotation.x = -Math.sin(motion.phase) * 0.55;
            agent.legR.rotation.x = Math.sin(motion.phase) * 0.55;
          } else {
            agent.armR.rotation.x *= 0.9;
            agent.armL.rotation.x *= 0.9;
            agent.legL.rotation.x *= 0.9;
            agent.legR.rotation.x *= 0.9;
          }
          // 状态灯 + 选中光圈（与 2D 同色同人）
          const lightMat = agent.light.material as THREE.MeshStandardMaterial;
          const color = statusColor(emp.status);
          lightMat.color.set(color);
          lightMat.emissive.set(color);
          lightMat.emissiveIntensity = emp.status === "blocked" && !reduced ? 1.3 + Math.sin(t * 5) * 0.7 : 0.9;
          agent.light.scale.setScalar(sel === emp.id ? 1.7 : 1);
          agent.ring.visible = sel === emp.id;
          if (agent.ring.visible) {
            const pulse = reduced ? 1 : 1 + Math.sin(t * 3.5) * 0.12;
            agent.ring.scale.setScalar(pulse);
          }
          // 状态气泡（文案与 2D 共用）
          const bubble = statusBubble(emp);
          if (bubble !== agent.bubbleText) setBubble(agent, emp, bubble);
          agent.group.traverse((o) => {
            if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.userData.body) {
              o.material.transparent = emp.status === "offline";
              o.material.opacity = emp.status === "offline" ? 0.45 : 1;
            }
          });
        }

        // 跟随镜头
        if (followId != null) {
          const agent = agents.get(followId);
          if (agent) {
            const p = agent.group.position;
            controls.target.lerp(new THREE.Vector3(p.x, 1.1, p.z), 0.08);
            const desired = new THREE.Vector3(p.x + 5.5, 5, p.z + 7);
            camera.position.lerp(desired, 0.04);
          }
        }
        // 自动巡视：依次飞过各部门与员工
        if (patrolOn && t >= patrolNextAt) {
          const stops: { pos: THREE.Vector3; tgt: THREE.Vector3 }[] = [];
          for (const zone of [currentLayout.bossZone, ...currentLayout.deptZones, currentLayout.loungeZone]) {
            const c2 = to3D({ x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 }, currentLayout);
            const c = new THREE.Vector3(c2.x, 0.8, c2.z);
            stops.push({ pos: c.clone().add(new THREE.Vector3(7, 8, 11)), tgt: c });
          }
          for (const emp of emps) {
            const agent = agents.get(emp.id);
            if (agent) {
              const p = agent.group.position.clone();
              stops.push({ pos: p.clone().add(new THREE.Vector3(4, 3.6, 5.5)), tgt: p.clone().setY(1.1) });
            }
          }
          if (stops.length) {
            const stop = stops[patrolIdx % stops.length]!;
            patrolGoal.pos.copy(stop.pos);
            patrolGoal.tgt.copy(stop.tgt);
            patrolGoal.active = true;
            patrolIdx += 1;
            patrolNextAt = t + 4.2;
          }
        }
        if (patrolGoal.active && followId == null) {
          camera.position.lerp(patrolGoal.pos, reduced ? 1 : 0.035);
          controls.target.lerp(patrolGoal.tgt, reduced ? 1 : 0.05);
          if (camera.position.distanceTo(patrolGoal.pos) < 0.25 && !patrolOn) patrolGoal.active = false;
        }
        controls.update();
        renderer.render(scene, camera);
      } catch (err) {
        setError(`3D 渲染出错：${err instanceof Error ? err.message : String(err)}。2D 巡视照常能用。`);
        disposed = true;
      }
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      controls.dispose();
      renderer.dispose();
      wrap.removeChild(renderer.domElement);
      controlRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (following && selectedId != null) controlRef.current?.follow(selectedId);
    if (!following) controlRef.current?.follow(null);
  }, [following, selectedId]);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center rounded-2xl bg-[#dfe9f5] p-6 text-center text-sm text-[#33415c]">
        {error}
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl">
      <div ref={wrapRef} className="h-full w-full" style={{ touchAction: "none" }} />
      <div className="absolute right-3 top-3 flex flex-wrap justify-end gap-1.5">
        <button
          type="button"
          aria-label={patrolling ? "停止自动巡视" : "开始自动巡视"}
          onClick={() => {
            const next = !patrolling;
            setPatrolling(next);
            if (next) setFollowing(false);
            controlRef.current?.patrol(next);
          }}
          className={`flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold shadow ${patrolling ? "bg-[#16233a] text-white" : "bg-white/90 text-[#16233a]"}`}
        >
          {patrolling ? <Square size={16} /> : <Play size={16} />}
          {patrolling ? "停止巡视" : "自动巡视"}
        </button>
        <button
          type="button"
          aria-label={following ? "取消跟随员工" : "跟随选中员工"}
          disabled={selectedId == null}
          onClick={() => {
            const next = !following;
            setFollowing(next);
            if (next) {
              setPatrolling(false);
              controlRef.current?.patrol(false);
            }
          }}
          className={`flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold shadow disabled:opacity-40 ${following ? "bg-[#f28ba8] text-white" : "bg-white/90 text-[#16233a]"}`}
        >
          <Crosshair size={16} />
          跟随
        </button>
        <button
          type="button"
          aria-label="3D办公室重置视角"
          onClick={() => {
            setFollowing(false);
            setPatrolling(false);
            controlRef.current?.reset();
          }}
          className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/90 text-[#16233a] shadow"
        >
          <Maximize size={18} />
        </button>
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 rounded-xl bg-white/85 px-3 py-2 text-xs text-[#33415c] shadow">
        拖动旋转 · 双指/滚轮缩放 · 点员工看详情
      </div>
    </div>
  );
}

function lerpAngle(a: number, b: number, k: number) {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * k;
}

function mat(color: string, roughness = 0.75) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.02 });
}

function box(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0, roughness = 0.75) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, roughness));
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function setBubble(agent: Agent3D, emp: Employee, text: string) {
  agent.bubbleText = text;
  const old = agent.bubble;
  const bg =
    emp.status === "blocked" ? "#e5484d" : emp.status === "waiting_approval" ? "#8b5cf6" : "#ffffff";
  const fg = emp.status === "blocked" || emp.status === "waiting_approval" ? "#ffffff" : "#8a5a00";
  const next = text ? textSprite(text, fg, 0.58, bg) : textSprite(" ", fg, 0.58, bg);
  next.position.copy(old.position);
  next.visible = Boolean(text);
  agent.group.remove(old);
  agent.group.add(next);
  agent.bubble = next;
  const mat = old.material as THREE.SpriteMaterial;
  mat.map?.dispose();
  mat.dispose();
}

function buildStatic(
  world: THREE.Group,
  departments: Department[],
  employees: Employee[],
  agents: Map<number, Agent3D>,
): OfficeLayout {
  const office = computeOfficeLayout(departments, employees);
  const floorW = OFFICE_W / PX_PER_UNIT;
  const floorD = office.height / PX_PER_UNIT;
  const floor = new THREE.Mesh(new THREE.BoxGeometry(floorW, 0.4, floorD), mat("#e8dcc4", 0.9));
  floor.position.y = -0.2;
  floor.receiveShadow = true;
  world.add(floor);
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(floorW + 2, 0.5, floorD + 2), mat("#c9b18c", 0.9));
  skirt.position.y = -0.55;
  world.add(skirt);
  // 后墙与窗（2D 顶部一侧）
  const wallZ = -floorD / 2 - 0.2;
  world.add(box(floorW, 7, 0.4, "#f4efe4", 0, 3.5, wallZ, 0.95));
  for (let i = -2; i <= 2; i++) {
    const win = box(6.4, 3.6, 0.15, "#bfe0f7", i * 8.6, 4.2, wallZ + 0.25, 0.25);
    (win.material as THREE.MeshStandardMaterial).emissive = new THREE.Color("#8fc7ee");
    (win.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.35;
    world.add(win);
  }

  // 分区地毯 + 牌子：位置/顺序/颜色与 2D 分区一一对应
  const drawZone3D = (zone: Zone) => {
    const center = to3D({ x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 }, office);
    const carpet = new THREE.Mesh(
      new THREE.BoxGeometry(zone.w / PX_PER_UNIT, 0.08, zone.h / PX_PER_UNIT),
      mat(zone.color, 0.95),
    );
    (carpet.material as THREE.MeshStandardMaterial).transparent = true;
    (carpet.material as THREE.MeshStandardMaterial).opacity = 0.26;
    carpet.position.set(center.x, 0.04, center.z);
    carpet.receiveShadow = true;
    world.add(carpet);
    const signPos = to3D({ x: zone.x + zone.w / 2, y: zone.y + 26 }, office);
    const sign = textSprite(zone.label, zone.color === "#16233a" ? "#16233a" : shade(zone.color, -70), 0.95);
    sign.position.set(signPos.x, 3.1, signPos.z);
    world.add(sign);
  };
  drawZone3D(office.bossZone);
  drawZone3D(office.meetingZone);
  drawZone3D(office.teaZone);
  for (const zone of office.deptZones) drawZone3D(zone);
  if (office.homelessZone) drawZone3D(office.homelessZone);
  drawZone3D(office.loungeZone);

  // 会议桌（与 2D 同位置）
  const mt = to3D(office.meetingTable, office);
  const meeting = new THREE.Group();
  const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 0.18, 28), mat("#a97c50", 0.6));
  tableTop.scale.set(1.55, 1, 0.55);
  tableTop.position.y = 0.85;
  tableTop.castShadow = true;
  meeting.add(tableTop);
  meeting.add(box(0.4, 0.85, 0.4, "#7a5c3e", 0, 0.42, 0));
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    meeting.add(chair(Math.cos(angle) * 4.6, Math.sin(angle) * 1.9, -angle + Math.PI / 2, "#5b6b82"));
  }
  meeting.position.set(mt.x, 0, mt.z);
  world.add(meeting);
  // 茶水间柜台
  const tc = to3D(office.teaCounter, office);
  world.add(box(3.8, 1.05, 1.4, "#7a5c3e", tc.x, 0.52, tc.z, 0.8));
  const coffee = textSprite("☕", "#7a5c3e", 0.8);
  coffee.position.set(tc.x, 1.7, tc.z);
  world.add(coffee);
  // 休息区沙发与绿植（与 2D 同位置）
  office.sofas.forEach((spot, i) => {
    const p = to3D(spot, office);
    const s = sofa(i === 0 ? "#e8b4c4" : "#a8c8e8");
    s.scale.set(1.8, 1, 1.15);
    if (i === 1) s.rotation.y = Math.PI;
    s.position.set(p.x, 0, p.z);
    world.add(s);
  });
  for (const spot of office.plants) {
    const p = to3D(spot, office);
    world.add(plant(p.x, p.z));
  }

  // 工位 + 员工：座号、位置与 2D 完全一致
  const empById = new Map(employees.map((e) => [e.id, e]));
  for (const [empId, deskSpot] of office.desks) {
    const emp = empById.get(empId);
    if (!emp) continue;
    const p = to3D(deskSpot, office);
    world.add(desk(p.x, p.z));
    const seat = textSprite(`工位${deskSpot.seat}`, "#64748f", 0.42);
    seat.position.set(p.x + 1.45, 1.25, p.z + 0.55);
    world.add(seat);
    const agent = makePerson(emp);
    const motion = peekMotion(emp, office);
    const mp = to3D(motion, office);
    agent.group.position.set(mp.x, 0, mp.z);
    world.add(agent.group);
    agents.set(emp.id, agent);
  }
  return office;
}

function desk(x: number, z: number) {
  const g = new THREE.Group();
  g.add(box(2.5, 0.14, 1.15, "#c99b6a", 0, 0.92, 0, 0.6));
  g.add(box(0.12, 0.9, 1.0, "#a97c50", -1.12, 0.45, 0));
  g.add(box(0.12, 0.9, 1.0, "#a97c50", 1.12, 0.45, 0));
  const monitor = box(1.15, 0.72, 0.08, "#26334a", 0, 1.45, -0.32, 0.4);
  g.add(monitor);
  const screen = box(1.02, 0.6, 0.03, "#9fd8ff", 0, 1.45, -0.27, 0.25);
  (screen.material as THREE.MeshStandardMaterial).emissive = new THREE.Color("#6db9e8");
  (screen.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.7;
  g.add(screen);
  g.add(box(0.14, 0.42, 0.14, "#26334a", 0, 1.08, -0.32));
  g.add(box(0.95, 0.05, 0.34, "#eef1f6", 0, 1.02, 0.18, 0.5));
  g.add(chair(0, 1.25, Math.PI, "#5b6b82"));
  g.position.set(x, 0, z);
  return g;
}

function chair(x: number, z: number, rotY: number, color: string) {
  const g = new THREE.Group();
  g.add(box(0.78, 0.12, 0.72, color, 0, 0.55, 0, 0.85));
  g.add(box(0.78, 0.85, 0.12, color, 0, 1.05, 0.34, 0.85));
  g.add(box(0.1, 0.55, 0.1, "#33415c", 0, 0.27, 0));
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  return g;
}

function sofa(color: string) {
  const g = new THREE.Group();
  g.add(box(3.4, 0.7, 1.3, color, 0, 0.45, 0, 0.95));
  g.add(box(3.4, 1.0, 0.35, color, 0, 0.95, -0.5, 0.95));
  g.add(box(0.4, 0.75, 1.3, color, -1.65, 0.7, 0, 0.95));
  g.add(box(0.4, 0.75, 1.3, color, 1.65, 0.7, 0, 0.95));
  return g;
}

function plant(x: number, z: number) {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.32, 0.6, 12), mat("#b06a3b", 0.85));
  pot.position.y = 0.3;
  pot.castShadow = true;
  g.add(pot);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.9, 8), mat("#7a5c3e", 0.9));
  trunk.position.y = 1.0;
  g.add(trunk);
  const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(0.85, 1), mat("#2f9e63", 0.9));
  leaves.position.y = 1.95;
  leaves.castShadow = true;
  g.add(leaves);
  const leaves2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), mat("#3cb878", 0.9));
  leaves2.position.set(0.55, 1.55, 0.25);
  leaves2.castShadow = true;
  g.add(leaves2);
  g.position.set(x, 0, z);
  return g;
}

function makePerson(emp: Employee): Agent3D {
  const group = new THREE.Group();
  group.userData.empId = emp.id;
  const bodyMat = mat(emp.color, 0.7);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.55, 6, 14), bodyMat);
  body.position.y = 0.95;
  body.castShadow = true;
  body.userData.body = true;
  group.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.32, 20, 16), mat("#ffd9b8", 0.6));
  head.position.y = 1.72;
  head.castShadow = true;
  head.userData.body = true;
  group.add(head);
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.345, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
    mat(shade(emp.color, -55), 0.85),
  );
  hair.position.y = 1.76;
  hair.userData.body = true;
  group.add(hair);
  const armGeo = new THREE.CapsuleGeometry(0.1, 0.42, 4, 10);
  armGeo.translate(0, -0.28, 0);
  const armL = new THREE.Mesh(armGeo, mat(emp.color, 0.7));
  armL.position.set(-0.44, 1.28, 0);
  armL.castShadow = true;
  armL.userData.body = true;
  const armR = new THREE.Mesh(armGeo, mat(emp.color, 0.7));
  armR.position.set(0.44, 1.28, 0);
  armR.castShadow = true;
  armR.userData.body = true;
  group.add(armL, armR);
  const legGeo = new THREE.CapsuleGeometry(0.12, 0.34, 4, 10);
  legGeo.translate(0, -0.3, 0);
  const legL = new THREE.Mesh(legGeo, mat("#33415c", 0.85));
  legL.position.set(-0.17, 0.62, 0);
  legL.userData.body = true;
  const legR = new THREE.Mesh(legGeo, mat("#33415c", 0.85));
  legR.position.set(0.17, 0.62, 0);
  legR.userData.body = true;
  group.add(legL, legR);
  // 选中光圈（与 2D 粉色圈对应）
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.78, 36),
    new THREE.MeshBasicMaterial({ color: "#e56b8c", side: THREE.DoubleSide, transparent: true, opacity: 0.95 }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  ring.visible = false;
  group.add(ring);
  const light = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 14, 12),
    new THREE.MeshStandardMaterial({ color: "#8fa3bf", emissive: "#8fa3bf", emissiveIntensity: 0.9, roughness: 0.4 }),
  );
  light.position.y = 2.32;
  group.add(light);
  const labelText = emp.fixed === 1 ? `${emp.name} · Boss` : emp.fixed === 2 ? `${emp.name} · 秘书` : emp.name;
  const label = textSprite(labelText, "#16233a", 0.72);
  label.position.y = 2.72;
  group.add(label);
  const bubble = textSprite(" ", "#8a5a00", 0.58);
  bubble.position.y = 3.35;
  bubble.visible = false;
  group.add(bubble);
  return { emp, group, armL, armR, legL, legR, light, ring, label, bubble, bubbleText: "" };
}

function textSprite(text: string, color: string, scale: number, bg = "rgba(255,255,255,0.92)") {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  ctx.font = "bold 44px sans-serif";
  const w = Math.ceil(ctx.measureText(text).width) + 36;
  canvas.width = w;
  canvas.height = 64;
  const c = canvas.getContext("2d")!;
  c.fillStyle = bg;
  const r = 30;
  c.beginPath();
  c.moveTo(r, 2);
  c.arcTo(w - 2, 2, w - 2, 62, r);
  c.arcTo(w - 2, 62, 2, 62, r);
  c.arcTo(2, 62, 2, 2, r);
  c.arcTo(2, 2, w - 2, 2, r);
  c.closePath();
  c.fill();
  c.font = "bold 40px sans-serif";
  c.fillStyle = color;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, w / 2, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set((w / 64) * scale, scale, 1);
  return sprite;
}

function shade(hex: string, amt: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  const r = clamp(((n >> 16) & 255) + amt);
  const g = clamp(((n >> 8) & 255) + amt);
  const b = clamp((n & 255) + amt);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}
