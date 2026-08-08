export type MachineMode = "running" | "stopped";
export type ContactInput = "start" | "stop" | "count";
export type EventTone = "info" | "success" | "warning" | "danger";

export interface LineConfig {
  projectName: string;
  productModel: string;
  planTotal: number;
  taktSeconds: number;
  fixtureBoardCount: number;
  targetWorkMinutes: number;
  plannedAttendance: number;
  actualAttendance: number;
  shiftStartMs: number;
  vehicleImageVersion: number | null;
}

export interface LineEvent {
  id: number;
  atMs: number;
  tone: EventTone;
  title: string;
  detail: string;
}

export interface SimulatorState {
  version: 1;
  virtualNowMs: number;
  timeScale: 1 | 60 | 360;
  config: LineConfig;
  runtime: {
    mode: MachineMode;
    hasStarted: boolean;
    actualQty: number;
    stopCount: number;
    runMs: number;
    stopMs: number;
    taktRemainingMs: number;
    overdueMs: number;
    lastContactRealMs: Record<ContactInput, number>;
  };
  system: {
    powered: boolean;
    mcuOnline: boolean;
    communicationOnline: boolean;
  };
  eventSequence: number;
  events: LineEvent[];
}

export interface ContactResult {
  state: SimulatorState;
  accepted: boolean;
  reason: "accepted" | "debounced" | "wrong-state" | "offline";
}

export interface DerivedMetrics {
  currentTarget: number;
  variance: number;
  planRate: number;
  shiftElapsedMs: number;
  taktDisplayMs: number;
  isOverdue: boolean;
}

export interface SelfTestResult {
  name: string;
  passed: boolean;
  detail: string;
}

export const CONTACT_DEBOUNCE_MS = 80;
const MAX_EVENTS = 80;

const defaultLastContact = (): Record<ContactInput, number> => ({
  start: Number.NEGATIVE_INFINITY,
  stop: Number.NEGATIVE_INFINITY,
  count: Number.NEGATIVE_INFINITY,
});

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function cleanText(value: unknown, fallback: string, maxLength = 40) {
  const text = String(value ?? "").trim();
  return (text || fallback).slice(0, maxLength);
}

export function createInitialState(nowMs = Date.now()): SimulatorState {
  return {
    version: 1,
    virtualNowMs: nowMs,
    timeScale: 1,
    config: {
      projectName: "汽车线束总装线",
      productModel: "待录入产品型号",
      planTotal: 600,
      taktSeconds: 20,
      fixtureBoardCount: 12,
      targetWorkMinutes: 600,
      plannedAttendance: 20,
      actualAttendance: 10,
      shiftStartMs: nowMs,
      vehicleImageVersion: null,
    },
    runtime: {
      mode: "stopped",
      hasStarted: false,
      actualQty: 0,
      stopCount: 0,
      runMs: 0,
      stopMs: 0,
      taktRemainingMs: 20_000,
      overdueMs: 0,
      lastContactRealMs: defaultLastContact(),
    },
    system: {
      powered: true,
      mcuOnline: true,
      communicationOnline: true,
    },
    eventSequence: 1,
    events: [
      {
        id: 1,
        atMs: nowMs,
        tone: "info",
        title: "仿真系统就绪",
        detail: "等待启动触点闭合。当前目标按班次时间计算。",
      },
    ],
  };
}

export function normalizeLoadedState(raw: unknown, nowMs = Date.now()): SimulatorState {
  if (!raw || typeof raw !== "object") return createInitialState(nowMs);
  const candidate = raw as Partial<SimulatorState>;
  const base = createInitialState(nowMs);
  const config = candidate.config ?? base.config;
  const runtime = candidate.runtime ?? base.runtime;
  const system = candidate.system ?? base.system;
  const virtualNowMs = clampNumber(candidate.virtualNowMs, 0, Number.MAX_SAFE_INTEGER, nowMs);
  const taktSeconds = clampNumber(config.taktSeconds, 1, 86_400, base.config.taktSeconds);

  return {
    version: 1,
    virtualNowMs,
    timeScale: candidate.timeScale === 60 || candidate.timeScale === 360 ? candidate.timeScale : 1,
    config: {
      projectName: cleanText(config.projectName, base.config.projectName),
      productModel: cleanText(config.productModel, base.config.productModel),
      planTotal: Math.round(clampNumber(config.planTotal, 1, 99_999_999, base.config.planTotal)),
      taktSeconds,
      fixtureBoardCount: Math.round(
        clampNumber(config.fixtureBoardCount, 0, 99_999, base.config.fixtureBoardCount),
      ),
      targetWorkMinutes: clampNumber(
        config.targetWorkMinutes,
        1,
        10_080,
        base.config.targetWorkMinutes,
      ),
      plannedAttendance: Math.round(
        clampNumber(config.plannedAttendance, 0, 99_999, base.config.plannedAttendance),
      ),
      actualAttendance: Math.round(
        clampNumber(config.actualAttendance, 0, 99_999, base.config.actualAttendance),
      ),
      shiftStartMs: clampNumber(config.shiftStartMs, 0, Number.MAX_SAFE_INTEGER, virtualNowMs),
      vehicleImageVersion:
        typeof config.vehicleImageVersion === "number" ? config.vehicleImageVersion : null,
    },
    runtime: {
      mode: runtime.mode === "running" ? "running" : "stopped",
      hasStarted: Boolean(runtime.hasStarted),
      actualQty: Math.round(clampNumber(runtime.actualQty, 0, 999_999_999, 0)),
      stopCount: Math.round(clampNumber(runtime.stopCount, 0, 999_999_999, 0)),
      runMs: clampNumber(runtime.runMs, 0, Number.MAX_SAFE_INTEGER, 0),
      stopMs: clampNumber(runtime.stopMs, 0, Number.MAX_SAFE_INTEGER, 0),
      taktRemainingMs: clampNumber(runtime.taktRemainingMs, 0, taktSeconds * 1000, taktSeconds * 1000),
      overdueMs: clampNumber(runtime.overdueMs, 0, Number.MAX_SAFE_INTEGER, 0),
      // A reboot must not inherit a debounce window from the previous process.
      lastContactRealMs: defaultLastContact(),
    },
    system: {
      powered: system.powered !== false,
      mcuOnline: system.mcuOnline !== false,
      communicationOnline: system.communicationOnline !== false,
    },
    eventSequence: Math.round(clampNumber(candidate.eventSequence, 0, Number.MAX_SAFE_INTEGER, 0)),
    events: Array.isArray(candidate.events)
      ? candidate.events.slice(-MAX_EVENTS).filter((event): event is LineEvent => Boolean(event?.title))
      : base.events,
  };
}

export function appendEvent(
  state: SimulatorState,
  title: string,
  detail: string,
  tone: EventTone = "info",
): SimulatorState {
  const id = state.eventSequence + 1;
  const event: LineEvent = { id, atMs: state.virtualNowMs, tone, title, detail };
  return {
    ...state,
    eventSequence: id,
    events: [...state.events, event].slice(-MAX_EVENTS),
  };
}

export function advanceState(state: SimulatorState, realDeltaMs: number): SimulatorState {
  const safeRealDelta = clampNumber(realDeltaMs, 0, 60_000, 0);
  if (safeRealDelta === 0) return state;

  const deltaMs = safeRealDelta * state.timeScale;
  const next: SimulatorState = {
    ...state,
    virtualNowMs: state.virtualNowMs + deltaMs,
    runtime: { ...state.runtime },
  };

  if (!state.system.powered || !state.system.mcuOnline || !state.runtime.hasStarted) {
    return next;
  }

  if (state.runtime.mode === "stopped") {
    next.runtime.stopMs += deltaMs;
    return next;
  }

  next.runtime.runMs += deltaMs;
  if (state.runtime.taktRemainingMs > 0) {
    const consumed = Math.min(state.runtime.taktRemainingMs, deltaMs);
    next.runtime.taktRemainingMs -= consumed;
    next.runtime.overdueMs += deltaMs - consumed;
  } else {
    next.runtime.overdueMs += deltaMs;
  }
  return next;
}

export function applyContact(
  state: SimulatorState,
  input: ContactInput,
  contactRealMs = Date.now(),
): ContactResult {
  if (!state.system.powered || !state.system.mcuOnline) {
    return {
      state: appendEvent(
        state,
        `${contactLabel(input)}触点未执行`,
        state.system.powered ? "MCU离线，输入被安全忽略。" : "设备处于断电状态。",
        "danger",
      ),
      accepted: false,
      reason: "offline",
    };
  }

  const lastAt = state.runtime.lastContactRealMs[input];
  if (contactRealMs - lastAt < CONTACT_DEBOUNCE_MS) {
    return { state, accepted: false, reason: "debounced" };
  }

  const withDebounce: SimulatorState = {
    ...state,
    runtime: {
      ...state.runtime,
      lastContactRealMs: { ...state.runtime.lastContactRealMs, [input]: contactRealMs },
    },
  };

  if (input === "start") {
    if (state.runtime.mode === "running") {
      return {
        state: appendEvent(withDebounce, "启动触点重复", "设备已经处于运行状态。", "warning"),
        accepted: false,
        reason: "wrong-state",
      };
    }
    return {
      state: appendEvent(
        {
          ...withDebounce,
          runtime: { ...withDebounce.runtime, mode: "running", hasStarted: true },
        },
        "设备启动",
        "启动无源常开触点闭合，节拍继续计时。",
        "success",
      ),
      accepted: true,
      reason: "accepted",
    };
  }

  if (input === "stop") {
    if (state.runtime.mode === "stopped") {
      return {
        state: appendEvent(withDebounce, "停机触点重复", "设备已经处于停机状态。", "warning"),
        accepted: false,
        reason: "wrong-state",
      };
    }
    return {
      state: appendEvent(
        {
          ...withDebounce,
          runtime: {
            ...withDebounce.runtime,
            mode: "stopped",
            stopCount: withDebounce.runtime.stopCount + 1,
          },
        },
        "设备停机",
        "停机无源常开触点闭合，节拍已暂停。",
        "warning",
      ),
      accepted: true,
      reason: "accepted",
    };
  }

  if (state.runtime.mode !== "running") {
    return {
      state: appendEvent(withDebounce, "计数触点未计入", "停机状态下的限位信号已忽略。", "warning"),
      accepted: false,
      reason: "wrong-state",
    };
  }

  const nextQuantity = withDebounce.runtime.actualQty + 1;
  return {
    state: appendEvent(
      {
        ...withDebounce,
        runtime: {
          ...withDebounce.runtime,
          actualQty: nextQuantity,
          taktRemainingMs: withDebounce.config.taktSeconds * 1000,
          overdueMs: 0,
        },
      },
      "完成品计数 +1",
      `限位触点有效，累计产量 ${nextQuantity} 件；下一件节拍自动开始。`,
      "success",
    ),
    accepted: true,
    reason: "accepted",
  };
}

export function applyBounceBurst(
  state: SimulatorState,
  input: ContactInput,
  contactRealMs = Date.now(),
): ContactResult {
  let current = state;
  let accepted = 0;
  let filtered = 0;
  let lastReason: ContactResult["reason"] = "debounced";

  for (let index = 0; index < 5; index += 1) {
    const result = applyContact(current, input, contactRealMs + index * 5);
    current = result.state;
    lastReason = result.reason;
    if (result.accepted) accepted += 1;
    if (result.reason === "debounced") filtered += 1;
  }

  if (filtered > 0) {
    current = appendEvent(
      current,
      "触点防抖完成",
      `5次机械抖动中，${accepted}次有效、${filtered}次被80ms硬件窗口滤除。`,
      "info",
    );
  }

  return {
    state: current,
    accepted: accepted > 0,
    reason: accepted > 0 ? "accepted" : lastReason,
  };
}

export function setSystemFlag(
  state: SimulatorState,
  flag: keyof SimulatorState["system"],
  value: boolean,
): SimulatorState {
  const label = {
    powered: "主电源",
    mcuOnline: "MCU",
    communicationOnline: "通信链路",
  }[flag];
  const detail = value ? `${label}已恢复。` : `${label}故障已注入。`;
  return appendEvent(
    { ...state, system: { ...state.system, [flag]: value } },
    value ? `${label}恢复` : `${label}异常`,
    detail,
    value ? "success" : "danger",
  );
}

export function setTimeScale(state: SimulatorState, timeScale: 1 | 60 | 360): SimulatorState {
  return appendEvent(
    { ...state, timeScale },
    "仿真速度变更",
    `虚拟时间倍率已切换为 ${timeScale}×。触点防抖仍按真实毫秒计算。`,
    "info",
  );
}

export function updateLineConfig(
  state: SimulatorState,
  patch: Partial<LineConfig>,
): SimulatorState {
  const merged = normalizeLoadedState(
    { ...state, config: { ...state.config, ...patch } },
    state.virtualNowMs,
  );
  return appendEvent(
    { ...merged, events: state.events, eventSequence: state.eventSequence },
    "生产参数已更新",
    "项目、班次及看板参数已保存到本机持久化层。",
    "info",
  );
}

export function resetShift(state: SimulatorState): SimulatorState {
  const now = state.virtualNowMs;
  const reset: SimulatorState = {
    ...state,
    config: { ...state.config, shiftStartMs: now },
    runtime: {
      mode: "stopped",
      hasStarted: false,
      actualQty: 0,
      stopCount: 0,
      runMs: 0,
      stopMs: 0,
      taktRemainingMs: state.config.taktSeconds * 1000,
      overdueMs: 0,
      lastContactRealMs: defaultLastContact(),
    },
  };
  return appendEvent(reset, "新班次已建立", "产量、停机次数和时间统计已归零。", "success");
}

export function deriveMetrics(state: SimulatorState): DerivedMetrics {
  const shiftElapsedMs = Math.max(0, state.virtualNowMs - state.config.shiftStartMs);
  const targetDurationMs = Math.max(1, state.config.targetWorkMinutes * 60_000);
  const progress = Math.min(1, shiftElapsedMs / targetDurationMs);
  const currentTarget = Math.min(state.config.planTotal, Math.floor(state.config.planTotal * progress));
  const planRate = state.config.planTotal > 0 ? (state.runtime.actualQty / state.config.planTotal) * 100 : 0;
  return {
    currentTarget,
    variance: state.runtime.actualQty - currentTarget,
    planRate,
    shiftElapsedMs,
    taktDisplayMs: state.runtime.overdueMs > 0 ? state.runtime.overdueMs : state.runtime.taktRemainingMs,
    isOverdue: state.runtime.overdueMs > 0,
  };
}

export function formatDuration(ms: number, includeDays = false) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const base = [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
  return includeDays && days > 0 ? `${days}天 ${base}` : base;
}

export function formatTakt(ms: number) {
  const seconds = Math.max(0, ms / 1000);
  if (seconds < 100) return seconds.toFixed(1);
  return Math.floor(seconds).toString();
}

export function formatLocalDateTime(ms: number) {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function contactLabel(input: ContactInput) {
  if (input === "start") return "启动";
  if (input === "stop") return "停机";
  return "计数";
}

export function runEngineSelfTests(): SelfTestResult[] {
  const tests: SelfTestResult[] = [];
  const push = (name: string, passed: boolean, detail: string) => tests.push({ name, passed, detail });

  let state = createInitialState(1_000_000);
  state = applyContact(state, "start", 10_000).state;
  push("启动触点", state.runtime.mode === "running", "常开触点闭合后进入运行态");

  const quantityBefore = state.runtime.actualQty;
  state = applyBounceBurst(state, "count", 20_000).state;
  push(
    "限位计数与防抖",
    state.runtime.actualQty === quantityBefore + 1,
    "5次抖动只允许1次有效计数",
  );

  state = advanceState(state, 5_000);
  state = applyContact(state, "stop", 30_000).state;
  const pausedAt = state.runtime.taktRemainingMs;
  state = advanceState(state, 10_000);
  push(
    "停机暂停节拍",
    state.runtime.taktRemainingMs === pausedAt,
    "停机期间倒计时保持不变",
  );

  const targetBefore = deriveMetrics(state).currentTarget;
  state = advanceState(state, 60_000);
  const targetAfter = deriveMetrics(state).currentTarget;
  push(
    "目标按班次推进",
    targetAfter > targetBefore,
    "即使停机，当前生产目标仍随班次时间增加",
  );

  state = applyContact(state, "start", 50_000).state;
  state = advanceState(state, state.config.taktSeconds * 1_000 + 2_000);
  const wasOverdue = state.runtime.overdueMs >= 2_000;
  state = applyContact(state, "count", 60_000).state;
  push(
    "超时正计时复位",
    wasOverdue && state.runtime.overdueMs === 0,
    "超节拍后正计时，完成一件后自动回到完整节拍",
  );

  const snapshot = JSON.stringify(state);
  const recovered = normalizeLoadedState(JSON.parse(snapshot), state.virtualNowMs);
  push(
    "状态序列化恢复",
    recovered.runtime.actualQty === state.runtime.actualQty && recovered.runtime.stopCount === state.runtime.stopCount,
    "产量与停机次数在重启后保持一致",
  );

  const offline = setSystemFlag(state, "mcuOnline", false);
  const ignored = applyContact(offline, "count", 70_000);
  push(
    "MCU故障安全",
    !ignored.accepted && ignored.state.runtime.actualQty === offline.runtime.actualQty,
    "MCU离线时输入不会误计数",
  );

  return tests;
}
