"use client";

import {
  type ChangeEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  advanceState,
  appendEvent,
  applyBounceBurst,
  applyContact,
  createInitialState,
  deriveMetrics,
  formatLocalDateTime,
  normalizeLoadedState,
  resetShift,
  runEngineSelfTests,
  setSystemFlag,
  setTimeScale,
  updateLineConfig,
  type ContactInput,
  type LineConfig,
  type SelfTestResult,
  type SimulatorState,
} from "@/lib/simulator";

interface SnapshotEnvelope {
  ok: boolean;
  error?: string;
  snapshot: null | {
    state: unknown;
    slot: "A" | "B";
    sequence: number;
    savedAt: number;
    redundancyHealthy: boolean;
  };
}

interface ConfigDraft {
  projectName: string;
  productModel: string;
  planTotal: string;
  taktSeconds: string;
  fixtureBoardCount: string;
  targetWorkMinutes: string;
  plannedAttendance: string;
  actualAttendance: string;
  shiftStart: string;
}

type SaveStatus = "loading" | "safe" | "writing" | "error";

const initialState = createInitialState(0);

function toDraft(config: LineConfig): ConfigDraft {
  return {
    projectName: config.projectName,
    productModel: config.productModel,
    planTotal: String(config.planTotal),
    taktSeconds: String(config.taktSeconds),
    fixtureBoardCount: String(config.fixtureBoardCount),
    targetWorkMinutes: String(config.targetWorkMinutes),
    plannedAttendance: String(config.plannedAttendance),
    actualAttendance: String(config.actualAttendance),
    shiftStart: formatLocalDateTime(config.shiftStartMs),
  };
}

function boardClock(ms: number) {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    date: `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
  };
}

function wholeMinutes(ms: number) {
  return Math.max(0, Math.floor(ms / 60_000));
}

function remainingSeconds(ms: number) {
  return Math.max(0, Math.ceil(ms / 1_000));
}

function elapsedSeconds(ms: number) {
  return Math.max(0, Math.floor(ms / 1_000));
}

function eventClock(ms: number) {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

function asFinite(value: string, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function LineBoardSimulator() {
  const [state, setState] = useState<SimulatorState>(initialState);
  const [hydrated, setHydrated] = useState(false);
  const [draft, setDraft] = useState<ConfigDraft>(() => toDraft(initialState.config));
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("loading");
  const [saveMessage, setSaveMessage] = useState("正在读取本机双槽存储");
  const [slotInfo, setSlotInfo] = useState("--");
  const [frozenDisplay, setFrozenDisplay] = useState<SimulatorState | null>(null);
  const [selfTests, setSelfTests] = useState<SelfTestResult[]>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const stateRef = useRef(state);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const boardRef = useRef<HTMLElement>(null);

  const installState = useCallback((next: SimulatorState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const persistState = useCallback((snapshotState: SimulatorState, urgent = false) => {
    if (urgent) {
      setSaveStatus("writing");
      setSaveMessage("正在写入A/B双槽");
    }

    const operation = saveQueueRef.current.then(async () => {
      const response = await fetch("/api/snapshot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state: snapshotState }),
      });
      const result = (await response.json()) as SnapshotEnvelope;
      if (!response.ok || !result.ok || !result.snapshot) {
        throw new Error(result.error ?? "持久化写入失败");
      }
      setSaveStatus("safe");
      setSaveMessage(result.snapshot.redundancyHealthy ? "双槽校验正常 · 数据已落盘" : "首槽已写入 · 等待冗余槽");
      setSlotInfo(`${result.snapshot.slot} / #${result.snapshot.sequence}`);
    });

    saveQueueRef.current = operation.catch((error: unknown) => {
      setSaveStatus("error");
      setSaveMessage(error instanceof Error ? error.message : "持久化写入失败");
    });
    return operation;
  }, []);

  const loadSnapshot = useCallback(async () => {
    const response = await fetch("/api/snapshot", { cache: "no-store" });
    const result = (await response.json()) as SnapshotEnvelope;
    if (!response.ok || !result.ok) throw new Error(result.error ?? "读取持久化状态失败");
    return result.snapshot;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      try {
        const snapshot = await loadSnapshot();
        if (cancelled) return;
        if (!snapshot) {
          const fresh = createInitialState(Date.now());
          installState(fresh);
          setDraft(toDraft(fresh.config));
          setHydrated(true);
          void persistState(fresh, true);
          return;
        }

        let restored = normalizeLoadedState(snapshot.state, Date.now());
        restored = advanceState(restored, Math.max(0, Date.now() - snapshot.savedAt));
        restored = appendEvent(
          restored,
          "本机数据恢复完成",
          `已从${snapshot.slot}槽恢复序号 #${snapshot.sequence}，产量未丢失。`,
          "success",
        );
        installState(restored);
        setDraft(toDraft(restored.config));
        setSlotInfo(`${snapshot.slot} / #${snapshot.sequence}`);
        setSaveStatus("safe");
        setSaveMessage(snapshot.redundancyHealthy ? "双槽校验正常 · 数据已恢复" : "仅一个有效槽 · 建议再写入一次");
        if (!restored.system.communicationOnline) setFrozenDisplay(restored);
        setHydrated(true);
        void persistState(restored);
      } catch (error) {
        if (cancelled) return;
        const fallback = appendEvent(
          createInitialState(Date.now()),
          "持久化层启动失败",
          error instanceof Error ? error.message : "未知错误",
          "danger",
        );
        installState(fallback);
        setDraft(toDraft(fallback.config));
        setSaveStatus("error");
        setSaveMessage(error instanceof Error ? error.message : "持久化层启动失败");
        setHydrated(true);
      }
    };
    void boot();
    return () => {
      cancelled = true;
    };
  }, [installState, loadSnapshot, persistState]);

  useEffect(() => {
    if (!hydrated) return;
    let lastRealMs = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const delta = now - lastRealMs;
      lastRealMs = now;
      setState((previous) => {
        const next = advanceState(previous, delta);
        stateRef.current = next;
        return next;
      });
    }, 200);
    return () => window.clearInterval(timer);
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const autosave = window.setInterval(() => {
      if (stateRef.current.system.powered) void persistState(stateRef.current);
    }, 1_000);
    const emergencySave = () => {
      const body = new Blob([JSON.stringify({ state: stateRef.current })], {
        type: "application/json",
      });
      navigator.sendBeacon("/api/snapshot", body);
    };
    window.addEventListener("pagehide", emergencySave);
    return () => {
      window.clearInterval(autosave);
      window.removeEventListener("pagehide", emergencySave);
    };
  }, [hydrated, persistState]);

  useEffect(() => {
    const onFullscreen = () => setIsFullscreen(document.fullscreenElement === boardRef.current);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => document.removeEventListener("fullscreenchange", onFullscreen);
  }, []);

  const fireContact = useCallback(
    (input: ContactInput, bounce = false) => {
      const previous = stateRef.current;
      const result = bounce
        ? applyBounceBurst(previous, input, Date.now())
        : applyContact(previous, input, Date.now());
      if (result.state !== previous) {
        installState(result.state);
        void persistState(result.state, result.accepted);
      }
    },
    [installState, persistState],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, button")) return;
      if (event.code === "Digit1") fireContact("start");
      if (event.code === "Digit2") fireContact("stop");
      if (event.code === "Digit3" || event.code === "Space") {
        event.preventDefault();
        fireContact("count");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fireContact]);

  const displayState = state.system.communicationOnline ? state : frozenDisplay ?? state;
  const metrics = deriveMetrics(displayState);
  const actualTargetPercent = Math.min(999, Math.max(0, metrics.planRate));
  const clock = boardClock(displayState.virtualNowMs);
  const events = [...state.events].reverse();

  const toggleSystem = (flag: "mcuOnline" | "communicationOnline") => {
    const current = stateRef.current;
    const nextValue = !current.system[flag];
    if (flag === "communicationOnline") {
      if (!nextValue) setFrozenDisplay(current);
      else setFrozenDisplay(null);
    }
    const next = setSystemFlag(current, flag, nextValue);
    installState(next);
    void persistState(next, true);
  };

  const togglePower = async () => {
    const current = stateRef.current;
    if (current.system.powered) {
      const poweredOff = setSystemFlag(current, "powered", false);
      installState(poweredOff);
      await persistState(poweredOff, true);
      return;
    }

    setSaveStatus("loading");
    setSaveMessage("上电自检并校验A/B槽");
    try {
      const snapshot = await loadSnapshot();
      let recovered = snapshot
        ? normalizeLoadedState(snapshot.state, Date.now())
        : createInitialState(Date.now());
      if (snapshot) recovered = advanceState(recovered, Math.max(0, Date.now() - snapshot.savedAt));
      recovered = {
        ...setSystemFlag(recovered, "powered", true),
        runtime: { ...recovered.runtime, mode: "stopped" },
      };
      recovered = appendEvent(
        recovered,
        "断电恢复验证通过",
        `产量 ${recovered.runtime.actualQty} 件已恢复；为安全起见，上电后保持停机。`,
        "success",
      );
      installState(recovered);
      setDraft(toDraft(recovered.config));
      await persistState(recovered, true);
    } catch (error) {
      setSaveStatus("error");
      setSaveMessage(error instanceof Error ? error.message : "上电恢复失败");
    }
  };

  const rebootApplication = async () => {
    await persistState(stateRef.current, true);
    window.location.reload();
  };

  const changeDraft = (field: keyof ConfigDraft, value: string) => {
    setDraft((previous) => ({ ...previous, [field]: value }));
  };

  const submitConfig = (event: FormEvent) => {
    event.preventDefault();
    const current = stateRef.current;
    const parsedShiftStart = new Date(draft.shiftStart).getTime();
    const next = updateLineConfig(current, {
      projectName: draft.projectName,
      productModel: draft.productModel,
      planTotal: asFinite(draft.planTotal, current.config.planTotal),
      taktSeconds: asFinite(draft.taktSeconds, current.config.taktSeconds),
      fixtureBoardCount: asFinite(draft.fixtureBoardCount, current.config.fixtureBoardCount),
      targetWorkMinutes: asFinite(draft.targetWorkMinutes, current.config.targetWorkMinutes),
      plannedAttendance: asFinite(draft.plannedAttendance, current.config.plannedAttendance),
      actualAttendance: asFinite(draft.actualAttendance, current.config.actualAttendance),
      shiftStartMs: Number.isFinite(parsedShiftStart) ? parsedShiftStart : current.config.shiftStartMs,
    });
    installState(next);
    setDraft(toDraft(next.config));
    void persistState(next, true);
  };

  const startNewShift = () => {
    if (!window.confirm("确定开始新班次？产量、停机次数和时间统计将归零。")) return;
    const next = resetShift(stateRef.current);
    installState(next);
    setDraft(toDraft(next.config));
    void persistState(next, true);
  };

  const changeTimeScale = (scale: 1 | 60 | 360) => {
    const next = setTimeScale(stateRef.current, scale);
    installState(next);
    void persistState(next, true);
  };

  const uploadImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImageBusy(true);
    try {
      const response = await fetch("/api/vehicle-image", {
        method: "PUT",
        headers: { "content-type": file.type || "application/octet-stream" },
        body: file,
      });
      const result = (await response.json()) as { ok: boolean; error?: string; version?: number };
      if (!response.ok || !result.ok || !result.version) throw new Error(result.error ?? "图片上传失败");
      const next = appendEvent(
        updateLineConfig(stateRef.current, { vehicleImageVersion: result.version }),
        "车型图片已导入",
        `${file.name} 已写入本机图片存储。`,
        "success",
      );
      installState(next);
      await persistState(next, true);
    } catch (error) {
      const next = appendEvent(
        stateRef.current,
        "车型图片导入失败",
        error instanceof Error ? error.message : "未知错误",
        "danger",
      );
      installState(next);
    } finally {
      setImageBusy(false);
    }
  };

  const enterBoardFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await boardRef.current?.requestFullscreen();
  };

  const runSelfTests = () => setSelfTests(runEngineSelfTests());
  const passedTests = selfTests.filter((test) => test.passed).length;

  return (
    <div className={`simulator-app ${hydrated ? "is-ready" : "is-booting"}`}>
      <header className="app-toolbar">
        <div className="app-identity">
          <span className="app-mark">LB</span>
          <div>
            <strong>线束产线看板盒子</strong>
            <span>V1 全功能数字样机 · 本机离线模式</span>
          </div>
        </div>
        <div className="toolbar-actions">
          <div className={`save-indicator ${saveStatus}`}>
            <span className="status-dot" />
            <div>
              <strong>{saveMessage}</strong>
              <span>存储槽 {slotInfo}</span>
            </div>
          </div>
          <button className="toolbar-button" type="button" onClick={enterBoardFullscreen}>
            {isFullscreen ? "退出全屏" : "全屏看板"}
          </button>
        </div>
      </header>

      <main className="simulator-workspace">
        <section className="board-stage" ref={boardRef} aria-label="生产看板预览">
          <div className="line-board excel-board">
            <header className="excel-board-header">
              <h1>汽车线束组装流水线信息化系统</h1>
              <time dateTime={new Date(displayState.virtualNowMs).toISOString()}>
                <span>{hydrated ? clock.date : "----/--/--"}</span>
                <span>{hydrated ? clock.time : "--:--:--"}</span>
              </time>
            </header>

            <div className="excel-alert-stack" aria-live="polite">
              {!state.system.communicationOnline && (
                <div className="excel-board-alert">通信链路中断：画面保持最后一次有效数据</div>
              )}
              {!state.system.mcuOnline && <div className="excel-board-alert danger">MCU离线：触点输入已锁止</div>}
            </div>

            <div className="excel-board-body">
              <section className="excel-left-panel" aria-label="项目与生产参数">
                <div className="excel-project-block">
                  <div className="excel-entry-row">
                    <span>项目名称：</span>
                    <strong>{displayState.config.projectName}</strong>
                  </div>
                  <div className="excel-entry-row">
                    <span>产品型号：</span>
                    <strong>{displayState.config.productModel}</strong>
                  </div>
                  <div className="excel-vehicle-row">
                    <span>车型图片：</span>
                    <div className="excel-vehicle-column">
                      <div className="excel-vehicle-frame">
                        {displayState.config.vehicleImageVersion ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={`/api/vehicle-image?v=${displayState.config.vehicleImageVersion}`} alt={`${displayState.config.productModel} 车型`} />
                        ) : (
                          <div className="excel-vehicle-empty">
                            <strong>车型图片</strong>
                            <small>请在右侧仿真台导入</small>
                          </div>
                        )}
                      </div>
                      <label className={`excel-image-button ${imageBusy ? "disabled" : ""}`}>
                        {imageBusy ? "正在导入" : "更换图片"}
                        <input type="file" accept="image/png,image/jpeg,image/webp" disabled={imageBusy} onChange={uploadImage} />
                      </label>
                    </div>
                  </div>
                </div>

                <div className="excel-small-metrics">
                  <div className="excel-small-column">
                    <div className="excel-small-row"><span>节拍时间：</span><strong>{displayState.config.taktSeconds}</strong><em>s</em></div>
                    <div className="excel-small-row"><span>工装板数：</span><strong>{displayState.config.fixtureBoardCount}</strong><em>块</em></div>
                    <div className="excel-small-row"><span>停机次数：</span><strong>{displayState.runtime.stopCount}</strong><em>次</em></div>
                    <div className="excel-small-row"><span>目标工作时间：</span><strong>{displayState.config.targetWorkMinutes}</strong><em>M</em></div>
                    <div className="excel-small-row"><span>计划出勤人数：</span><strong>{displayState.config.plannedAttendance}</strong><em>人</em></div>
                  </div>
                  <div className="excel-small-column">
                    <div className="excel-small-row"><span>节拍倒计：</span><strong>{remainingSeconds(displayState.runtime.taktRemainingMs)}</strong><em>s</em></div>
                    <div className={`excel-small-row ${metrics.isOverdue ? "alarm" : ""}`}><span>节拍倒计提醒：</span><strong>{elapsedSeconds(displayState.runtime.overdueMs)}</strong><em>s</em></div>
                    <div className="excel-small-row"><span>停机时间：</span><strong>{wholeMinutes(displayState.runtime.stopMs)}</strong><em>M</em></div>
                    <div className="excel-small-row"><span>运行时间：</span><strong>{wholeMinutes(displayState.runtime.runMs)}</strong><em>M</em></div>
                    <div className="excel-small-row"><span>实际出勤人数：</span><strong>{displayState.config.actualAttendance}</strong><em>人</em></div>
                  </div>
                </div>
              </section>

              <section className="excel-kpi-panel" aria-label="产量与达成率">
                <div className="excel-kpi-row">
                  <span>计划生产总量：</span><strong>{displayState.config.planTotal.toLocaleString("zh-CN")}</strong><em>PCS</em>
                </div>
                <div className="excel-kpi-row">
                  <span>现在生产目标：</span><strong>{metrics.currentTarget.toLocaleString("zh-CN")}</strong><em>PCS</em>
                </div>
                <div className="excel-kpi-row">
                  <span>实际生产数量：</span><strong>{displayState.runtime.actualQty.toLocaleString("zh-CN")}</strong><em>PCS</em>
                </div>
                <div className={`excel-kpi-row variance ${metrics.variance >= 0 ? "positive" : "negative"}`}>
                  <span>实际与目标差：</span><strong>{metrics.variance > 0 ? "+" : ""}{metrics.variance}</strong><em>PCS</em>
                </div>
                <div className="excel-kpi-row rate">
                  <span>总计划达成率：</span><strong>{actualTargetPercent.toFixed(2)}</strong><em>%</em>
                </div>
              </section>
            </div>
          </div>

          {!state.system.powered && (
            <div className="power-overlay">
              <div className="power-box">
                <span className="power-symbol">OFF</span><h2>设备已断电</h2>
                <p>画面与运行计时停止；班次时间仍按RTC继续。数据已写入A/B双槽。</p>
                <button type="button" onClick={togglePower}>恢复上电并校验数据</button>
              </div>
            </div>
          )}
        </section>

        <aside className="control-panel" aria-label="仿真控制台">
          <div className="console-heading">
            <div><span className="eyebrow">ENGINEERING CONSOLE</span><h2>设备仿真台</h2></div>
            <span className="console-live">LIVE</span>
          </div>

          <section className="console-section contact-section">
            <div className="section-title">
              <div><h3>3路无源常开触点</h3><p>快捷键 1 启动 · 2 停机 · 3/空格 计数</p></div><span>80ms防抖</span>
            </div>
            <div className="contact-buttons">
              <button className="contact-button start" type="button" onClick={() => fireContact("start")}><span>DI-01</span><strong>启动</strong><small>瞬时闭合</small></button>
              <button className="contact-button stop" type="button" onClick={() => fireContact("stop")}><span>DI-02</span><strong>停机</strong><small>瞬时闭合</small></button>
              <button className="contact-button count" type="button" onClick={() => fireContact("count")}><span>DI-03</span><strong>限位 +1</strong><small>完成一件</small></button>
            </div>
            <button className="secondary-action full" type="button" onClick={() => fireContact("count", true)}>模拟限位开关机械抖动 ×5</button>
          </section>

          <details className="console-section" open>
            <summary>生产参数与遥控输入</summary>
            <form className="config-form" onSubmit={submitConfig}>
              <label className="wide-field"><span>项目名称（支持中文）</span><input value={draft.projectName} onChange={(event) => changeDraft("projectName", event.target.value)} /></label>
              <label className="wide-field"><span>产品型号</span><input value={draft.productModel} onChange={(event) => changeDraft("productModel", event.target.value)} /></label>
              <label><span>计划总量 / PCS</span><input type="number" min="1" value={draft.planTotal} onChange={(event) => changeDraft("planTotal", event.target.value)} /></label>
              <label><span>标准节拍 / 秒</span><input type="number" min="1" step="0.1" value={draft.taktSeconds} onChange={(event) => changeDraft("taktSeconds", event.target.value)} /></label>
              <label><span>目标工时 / 分钟</span><input type="number" min="1" value={draft.targetWorkMinutes} onChange={(event) => changeDraft("targetWorkMinutes", event.target.value)} /></label>
              <label><span>工装板数 / 块</span><input type="number" min="0" value={draft.fixtureBoardCount} onChange={(event) => changeDraft("fixtureBoardCount", event.target.value)} /></label>
              <label><span>计划出勤 / 人</span><input type="number" min="0" value={draft.plannedAttendance} onChange={(event) => changeDraft("plannedAttendance", event.target.value)} /></label>
              <label><span>实际出勤 / 人</span><input type="number" min="0" value={draft.actualAttendance} onChange={(event) => changeDraft("actualAttendance", event.target.value)} /></label>
              <label className="wide-field"><span>班次开始时间</span><input type="datetime-local" value={draft.shiftStart} onChange={(event) => changeDraft("shiftStart", event.target.value)} /></label>
              <div className="form-actions wide-field">
                <button className="primary-action" type="submit">保存参数</button>
                <label className={`secondary-action file-action ${imageBusy ? "disabled" : ""}`}>{imageBusy ? "正在写入图片" : "导入车型图片"}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={imageBusy} onChange={uploadImage} /></label>
                <button className="danger-action" type="button" onClick={startNewShift}>新建班次</button>
              </div>
            </form>
          </details>

          <details className="console-section" open>
            <summary>时间加速与故障注入</summary>
            <div className="speed-row">
              <span>仿真速度</span>
              <div>{([1, 60, 360] as const).map((scale) => <button className={state.timeScale === scale ? "selected" : ""} type="button" key={scale} onClick={() => changeTimeScale(scale)}>{scale}×</button>)}</div>
            </div>
            <div className="fault-grid">
              <button className={!state.system.communicationOnline ? "fault-active" : ""} type="button" onClick={() => toggleSystem("communicationOnline")}><span>通信链路</span><strong>{state.system.communicationOnline ? "正常" : "已断开"}</strong></button>
              <button className={!state.system.mcuOnline ? "fault-active" : ""} type="button" onClick={() => toggleSystem("mcuOnline")}><span>输入控制器</span><strong>{state.system.mcuOnline ? "MCU正常" : "MCU离线"}</strong></button>
              <button className="fault-danger" type="button" onClick={togglePower}><span>电源故障</span><strong>模拟突然断电</strong></button>
              <button type="button" onClick={rebootApplication}><span>应用故障</span><strong>模拟程序重启</strong></button>
            </div>
          </details>

          <details className="console-section" open>
            <summary>V1自动验收</summary>
            <div className="test-header"><p>7项测试覆盖触点、节拍、目标与恢复逻辑。</p><button className="secondary-action" type="button" onClick={runSelfTests}>运行自检</button></div>
            {selfTests.length > 0 && (
              <div className="test-results">
                <div className={`test-score ${passedTests === selfTests.length ? "pass" : "fail"}`}>{passedTests}/{selfTests.length} 通过</div>
                {selfTests.map((test) => <div className="test-item" key={test.name}><span>{test.passed ? "通过" : "失败"}</span><div><strong>{test.name}</strong><small>{test.detail}</small></div></div>)}
              </div>
            )}
          </details>

          <section className="console-section event-section">
            <div className="section-title"><div><h3>事件记录</h3><p>最近 {events.length} 条 · 本机时间</p></div></div>
            <div className="event-list">
              {events.map((event) => <article className={`event-row ${event.tone}`} key={event.id}><time>{eventClock(event.atMs)}</time><div><strong>{event.title}</strong><p>{event.detail}</p></div></article>)}
            </div>
          </section>
        </aside>
      </main>

      {!hydrated && <div className="boot-overlay"><div className="boot-box"><span>BOOT</span><strong>正在启动V1数字样机</strong><p>校验本机数据库、图片存储与A/B恢复槽</p></div></div>}
    </div>
  );
}
