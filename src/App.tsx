import { Profiler, useEffect, useMemo, useRef, useState, type ProfilerOnRenderCallback } from "react";
import "./styles.css";
import type { Camera } from "./sim/camera";
import { defaultBodies, defaultParams, initialWorld } from "./sim/defaults";
import {
  loadPersistedParams,
  loadPersistedUserPresets,
} from "./sim/presetStorage";
import { PRESETS } from "./sim/presets";
import type {
  BodyState,
  DiagnosticsSnapshot,
  LockMode,
  PresetProfile,
  SimParams,
  WorldState,
} from "./sim/types";
import { CanvasDiagnostics } from "./ui/CanvasDiagnostics";
import { ControlPanel } from "./ui/ControlPanel";
import { EditProfileDialog } from "./ui/EditProfileDialog";
import { SaveProfileDialog } from "./ui/SaveProfileDialog";
import { StageControls } from "./ui/stage/StageControls";
import { StageHud } from "./ui/stage/StageHud";
import { HoverTooltip } from "./ui/stage/HoverTooltip";
import { useCanvasCameraControls } from "./ui/useCanvasCameraControls";
import { useStageViewport } from "./ui/useStageViewport";
import { useSimulationHotkeys } from "./ui/useSimulationHotkeys";
import { useSimulationLoop } from "./sim/useSimulationLoop";
import type { TrailDerivationCache } from "./sim/simulationFrame";
import { useHoverTooltipState } from "./ui/useHoverTooltipState";
import { useSimulationSession } from "./sim/useSimulationSession";
import { useUserPresetCommands } from "./sim/useUserPresetCommands";
import { selectedUserPresetIbcDirty } from "./sim/profileValidation";
import { useAppPersistence } from "./ui/useAppPersistence";
import { useAppRuntimeState } from "./ui/useAppRuntimeState";
import { useAppUiPreferences } from "./ui/useAppUiPreferences";
import { useAppViewModels } from "./ui/useAppViewModels";
import { decideDiagnosticsPublish } from "./ui/diagnosticsPublishPolicy";
import { useStableCallback } from "./ui/useStableCallback";
import { IDLE_STEP_ACCELERATION, type StepAccelerationState } from "./ui/stepAcceleration";
import {
  adjustedSimulationSpeed,
  diagnosticsSnapshot,
} from "./sim/simulationPolicies";
import {
  clampHistoryMaxSteps,
  createSimulationHistory,
  getSimulationHistoryMetrics,
  setHistoryMaxSteps,
  type SimulationHistory,
  type SimulationHistoryMetrics,
} from "./sim/simulationHistory";
import { perfMonitor } from "./perf/perfMonitor";
import { loadCanvasDiagnosticsOpenState } from "./ui/uiPrefsStorage";

const initialCamera: Camera = {
  center: { x: 0, y: 0 },
  worldUnitsPerPixel: 0.01,
};

const BODY_COLORS = ["#f7b731", "#60a5fa", "#8bd450"];
const FAST_REFRAME_FRAMES = 60;
const MAX_HISTORY_STEPS = 300;
const HISTORY_DEPTH_INPUT_MIN = 50;
const HISTORY_DEPTH_INPUT_MAX = 2000;
const PUBLISH_HZ_DIAGNOSTICS_OPEN = 15;
const PUBLISH_HZ_DIAGNOSTICS_CLOSED = 10;
const RUNNING_DIAGNOSTICS_PUBLISH_HZ = 10;
const RUNNING_DIAGNOSTICS_PUBLISH_INTERVAL_MS = 1000 / RUNNING_DIAGNOSTICS_PUBLISH_HZ;
const APP_VERSION = __APP_VERSION__;
const TOP_OVERLAY_LAYOUT_PADDING_PX = 8;

type PublishedDiagnostics = {
  world: WorldState;
  params: SimParams;
  snapshot: DiagnosticsSnapshot;
};

function App() {
  const [params, setParams] = useState<SimParams>(loadPersistedParams);
  const [userPresets, setUserPresets] = useState<PresetProfile[]>(loadPersistedUserPresets);
  const [draftBodies, setDraftBodies] = useState<BodyState[]>(defaultBodies);
  const [world, setWorld] = useState<WorldState>(initialWorld);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(PRESETS[0].id);
  const [manualPanZoom, setManualPanZoom] = useState<boolean>(false);
  const [historyMetrics, setHistoryMetrics] = useState<SimulationHistoryMetrics>({
    count: 0,
    maxSteps: MAX_HISTORY_STEPS,
    estimatedBytes: 0,
  });
  const [stepAcceleration, setStepAcceleration] = useState<StepAccelerationState>(
    IDLE_STEP_ACCELERATION,
  );
  const {
    lockMode,
    setLockMode,
    showOriginMarker,
    setShowOriginMarker,
    showGrid,
    setShowGrid,
    showCenterOfMass,
    setShowCenterOfMass,
    panelExpanded,
    setPanelExpanded,
  } = useAppUiPreferences();
  const [diagnosticsInsetPx, setDiagnosticsInsetPx] = useState<number>(0);
  const [topOverlayInsetPx, setTopOverlayInsetPx] = useState<number>(0);
  const [canvasDiagnosticsOpen, setCanvasDiagnosticsOpen] = useState<boolean>(
    loadCanvasDiagnosticsOpenState,
  );
  const [baselineDiagnostics, setBaselineDiagnostics] = useState<DiagnosticsSnapshot>(() =>
    diagnosticsSnapshot(initialWorld().bodies, defaultParams()),
  );
  const [publishedDiagnostics, setPublishedDiagnostics] = useState<PublishedDiagnostics>(() => ({
    world,
    params,
    snapshot: diagnosticsSnapshot(world.bodies, params),
  }));
  const runningPublishIntervalMs =
    1000 /
    (canvasDiagnosticsOpen ? PUBLISH_HZ_DIAGNOSTICS_OPEN : PUBLISH_HZ_DIAGNOSTICS_CLOSED);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const topOverlayContainerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number | null>(null);
  const accumulatorRef = useRef(0);
  const cameraRef = useRef(initialCamera);
  const trailDerivationCacheRef = useRef<TrailDerivationCache | null>(null);
  const forceFastZoomInFramesRef = useRef(FAST_REFRAME_FRAMES);
  const simStepCounterRef = useRef(0);
  const historyRef = useRef<SimulationHistory>(createSimulationHistory(MAX_HISTORY_STEPS));
  const nextHistoryMetricsPublishAtRef = useRef(0);
  const pendingHistoryMetricsRef = useRef<SimulationHistoryMetrics | null>(null);
  const pendingHistoryMetricsCountRef = useRef<number | undefined>(undefined);
  const historyMetricsFlushTimeoutRef = useRef<number | null>(null);
  const diagnosticsFlushTimeoutRef = useRef<number | null>(null);
  const nextDiagnosticsPublishAtRef = useRef(0);
  const pendingDiagnosticsRef = useRef<PublishedDiagnostics | null>(null);
  const previousDiagnosticsOpenRef = useRef(canvasDiagnosticsOpen);
  const scheduleFastReframe = () => {
    forceFastZoomInFramesRef.current = FAST_REFRAME_FRAMES;
  };
  const { worldRef, paramsRef, manualPanZoomRef, setManualMode } = useAppRuntimeState({
    world,
    params,
    manualPanZoom,
    setManualPanZoom,
    onManualModeDisabled: scheduleFastReframe,
  });
  const viewport = useStageViewport({
    containerRef,
    canvasRef,
    bottomInsetPx: diagnosticsInsetPx,
  });
  const {
    hoverBody,
    hoverBodyIdRef,
    hoverLastUpdateTimeRef,
    clearHoverBody,
    updateBodyHoverTooltip,
    refreshHoverTooltipForBodyId,
  } = useHoverTooltipState({
    worldRef,
    paramsRef,
    cameraRef,
    viewport,
  });

  const publishHistoryMetrics = useStableCallback((
    metrics: SimulationHistoryMetrics,
    count: number,
    publishTime: number = performance.now(),
  ) => {
    nextHistoryMetricsPublishAtRef.current = publishTime + runningPublishIntervalMs;
    pendingHistoryMetricsRef.current = null;
    pendingHistoryMetricsCountRef.current = undefined;
    if (historyMetricsFlushTimeoutRef.current !== null) {
      window.clearTimeout(historyMetricsFlushTimeoutRef.current);
      historyMetricsFlushTimeoutRef.current = null;
    }
    setHistoryMetrics((prev) => {
      if (
        prev.count === count &&
        prev.maxSteps === metrics.maxSteps &&
        prev.estimatedBytes === metrics.estimatedBytes
      ) {
        perfMonitor.incrementCounter("history.metrics.publish.skipped");
        return prev;
      }
      perfMonitor.incrementCounter("history.metrics.publish.calls");
      return {
        count,
        maxSteps: metrics.maxSteps,
        estimatedBytes: metrics.estimatedBytes,
      };
    });
  });

  const flushPendingHistoryMetrics = useStableCallback(() => {
    historyMetricsFlushTimeoutRef.current = null;
    const pendingMetrics = pendingHistoryMetricsRef.current;
    if (!pendingMetrics) {
      return;
    }
    const now = performance.now();
    if (now < nextHistoryMetricsPublishAtRef.current) {
      const waitMs = Math.max(0, nextHistoryMetricsPublishAtRef.current - now);
      historyMetricsFlushTimeoutRef.current = window.setTimeout(() => {
        historyMetricsFlushTimeoutRef.current = null;
        const delayedPendingMetrics = pendingHistoryMetricsRef.current;
        if (!delayedPendingMetrics) {
          return;
        }
        const delayedNow = performance.now();
        const delayedCount = pendingHistoryMetricsCountRef.current ?? delayedPendingMetrics.count;
        publishHistoryMetrics(delayedPendingMetrics, delayedCount, delayedNow);
      }, waitMs);
      return;
    }
    const pendingCount = pendingHistoryMetricsCountRef.current ?? pendingMetrics.count;
    publishHistoryMetrics(pendingMetrics, pendingCount, now);
  });

  const publishDiagnostics = useStableCallback((
    next: PublishedDiagnostics,
    publishTime: number = performance.now(),
  ) => {
    nextDiagnosticsPublishAtRef.current = publishTime + RUNNING_DIAGNOSTICS_PUBLISH_INTERVAL_MS;
    pendingDiagnosticsRef.current = null;
    if (diagnosticsFlushTimeoutRef.current !== null) {
      window.clearTimeout(diagnosticsFlushTimeoutRef.current);
      diagnosticsFlushTimeoutRef.current = null;
    }
    perfMonitor.incrementCounter("diagnostics.publish.calls");
    setPublishedDiagnostics((prev) => {
      if (
        prev.world === next.world &&
        prev.params === next.params &&
        prev.snapshot === next.snapshot
      ) {
        return prev;
      }
      return next;
    });
  });

  const flushPendingDiagnostics = useStableCallback(() => {
    diagnosticsFlushTimeoutRef.current = null;
    const pending = pendingDiagnosticsRef.current;
    if (!pending) {
      return;
    }
    const now = performance.now();
    if (now < nextDiagnosticsPublishAtRef.current) {
      const waitMs = Math.max(0, nextDiagnosticsPublishAtRef.current - now);
      diagnosticsFlushTimeoutRef.current = window.setTimeout(() => {
        diagnosticsFlushTimeoutRef.current = null;
        const delayedPending = pendingDiagnosticsRef.current;
        if (!delayedPending) {
          return;
        }
        const delayedNow = performance.now();
        publishDiagnostics(delayedPending, delayedNow);
      }, waitMs);
      return;
    }
    publishDiagnostics(pending, now);
  });

  const syncPublishedDiagnostics = useStableCallback((forceImmediate: boolean = false) => {
    const next: PublishedDiagnostics = {
      world,
      params,
      snapshot: diagnosticsSnapshot(world.bodies, params),
    };
    const now = performance.now();
    const decision = decideDiagnosticsPublish({
      diagnosticsOpen: canvasDiagnosticsOpen,
      isRunning: world.isRunning,
      forceImmediate,
      now,
      nextPublishAt: nextDiagnosticsPublishAtRef.current,
    });

    if (decision.type === "skip") {
      return;
    }

    if (decision.type === "publish_now") {
      if (decision.reason === "paused_or_forced") {
        perfMonitor.incrementCounter("diagnostics.publish.immediate");
      }
      publishDiagnostics(next);
      return;
    }

    pendingDiagnosticsRef.current = next;
    if (diagnosticsFlushTimeoutRef.current !== null) {
      return;
    }
    perfMonitor.incrementCounter("diagnostics.publish.throttled");
    diagnosticsFlushTimeoutRef.current = window.setTimeout(flushPendingDiagnostics, decision.waitMs);
  });

  const syncHistoryMetrics = useStableCallback((nextCount?: number) => {
    const metrics = getSimulationHistoryMetrics(historyRef.current);
    const count = nextCount ?? metrics.count;
    pendingHistoryMetricsRef.current = metrics;
    pendingHistoryMetricsCountRef.current = count;
    const now = performance.now();
    if (
      now >= nextHistoryMetricsPublishAtRef.current &&
      historyMetricsFlushTimeoutRef.current === null
    ) {
      publishHistoryMetrics(metrics, count, now);
      return;
    }

    perfMonitor.incrementCounter("history.metrics.publish.throttled");
    if (historyMetricsFlushTimeoutRef.current !== null) {
      return;
    }
    const waitMs = Math.max(0, nextHistoryMetricsPublishAtRef.current - now);
    historyMetricsFlushTimeoutRef.current = window.setTimeout(flushPendingHistoryMetrics, waitMs);
  });

  useEffect(() => () => {
    if (historyMetricsFlushTimeoutRef.current !== null) {
      window.clearTimeout(historyMetricsFlushTimeoutRef.current);
      historyMetricsFlushTimeoutRef.current = null;
    }
    if (diagnosticsFlushTimeoutRef.current !== null) {
      window.clearTimeout(diagnosticsFlushTimeoutRef.current);
      diagnosticsFlushTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    const diagnosticsWasOpen = previousDiagnosticsOpenRef.current;
    const diagnosticsJustOpened = canvasDiagnosticsOpen && !diagnosticsWasOpen;
    previousDiagnosticsOpenRef.current = canvasDiagnosticsOpen;

    if (!canvasDiagnosticsOpen) {
      pendingDiagnosticsRef.current = null;
      if (diagnosticsFlushTimeoutRef.current !== null) {
        window.clearTimeout(diagnosticsFlushTimeoutRef.current);
        diagnosticsFlushTimeoutRef.current = null;
      }
      return;
    }

    syncPublishedDiagnostics(diagnosticsJustOpened || !world.isRunning);
  }, [canvasDiagnosticsOpen, params, syncPublishedDiagnostics, world]);

  const onHistoryMaxStepsChange = useStableCallback((nextMaxSteps: number) => {
    setHistoryMaxSteps(historyRef, clampHistoryMaxSteps(nextMaxSteps));
    syncHistoryMetrics();
  });
  const onDiagnosticsInsetChange = useStableCallback((nextHeight: number) => {
    const clampedHeight = Math.max(0, nextHeight);
    setDiagnosticsInsetPx((prev) => {
      const changed = prev !== clampedHeight;
      perfMonitor.incrementCounter(
        changed ? "layout.diagnosticsInset.changed" : "layout.diagnosticsInset.unchanged",
      );
      perfMonitor.recordGauge("layout.diagnosticsInset.value", clampedHeight);
      return changed ? clampedHeight : prev;
    });
  });
  const onTopOverlayInsetChange = useStableCallback((nextHeight: number) => {
    const clampedHeight = Math.max(0, nextHeight);
    setTopOverlayInsetPx((prev) => (prev === clampedHeight ? prev : clampedHeight));
  });
  const onProfileRender: ProfilerOnRenderCallback = (id, phase, actualDuration, baseDuration) => {
    perfMonitor.recordReactRender(id, actualDuration, baseDuration);
    perfMonitor.incrementCounter(`react.render.${id}.${phase}`);
  };

  useAppPersistence({
    params,
    panelExpanded,
    lockMode,
    showOriginMarker,
    showGrid,
    showCenterOfMass,
    userPresets,
  });

  const allPresets = useMemo(() => [...PRESETS, ...userPresets], [userPresets]);
  const defaultPresetIds = useMemo(() => PRESETS.map((preset) => preset.id), []);
  const {
    saveProfileDraft,
    editProfileDraft,
    onOpenSaveProfile,
    onSaveProfileFieldChange,
    onCancelSaveProfile,
    onConfirmSaveProfile,
    onDeleteUserPreset,
    onEditUserPreset,
    onEditProfileFieldChange,
    onCancelEditProfile,
    onConfirmEditProfile,
  } = useUserPresetCommands({
    userPresets,
    setUserPresets,
    allPresets,
    selectedPresetId,
    setSelectedPresetId,
    defaultPresetId: PRESETS[0].id,
    draftBodies,
    getCurrentParams: () => paramsRef.current,
  });

  const onLockModeChange = (mode: LockMode) => {
    setManualMode(false);
    scheduleFastReframe();
    setLockMode(mode);
  };

  const onCycleLockMode = () => {
    onLockModeChange(lockMode === "none" ? "com" : lockMode === "com" ? "origin" : "none");
  };

  const adjustRateByFactor = (factor: number) => {
    const current = paramsRef.current.speed;
    const nextSpeed = adjustedSimulationSpeed(current, factor);
    if (nextSpeed === current) {
      return;
    }
    const next = { ...paramsRef.current, speed: nextSpeed };
    paramsRef.current = next;
    setParams(next);
  };

  const { requestRender } = useSimulationLoop({
    canvasRef,
    viewport,
    runtime: {
      isRunning: world.isRunning,
      lockMode,
      manualPanZoom,
      historyMaxSteps: historyMetrics.maxSteps,
      topOverlayInsetPx,
      showOriginMarker,
      showGrid,
      showCenterOfMass,
      reactWorldPublishIntervalMs: runningPublishIntervalMs,
    },
    refs: {
      worldRef,
      paramsRef,
      cameraRef,
      trailDerivationCacheRef,
      rafRef,
      lastTimeRef,
      accumulatorRef,
      forceFastZoomInFramesRef,
      simStepCounterRef,
      historyRef,
      onHistoryChanged: syncHistoryMetrics,
    },
    hover: {
      hoverBodyIdRef,
      hoverLastUpdateTimeRef,
      refreshHoverTooltipForBodyId,
    },
    setWorld,
  });
  const {
    onCanvasPointerDown,
    onCanvasPointerMove,
    onCanvasPointerUpOrCancel,
    onCanvasPointerLeave,
    onCanvasWheel,
    onCanvasDoubleClick,
  } = useCanvasCameraControls({
    cameraRef,
    viewport,
    manualPanZoomRef,
    setManualMode,
    onPointerHover: updateBodyHoverTooltip,
    onPointerHoverClear: clearHoverBody,
    onVisualChange: requestRender,
  });
  useEffect(() => {
    if (!world.isRunning) {
      requestRender();
    }
  }, [world, requestRender]);

  useEffect(() => {
    const element = topOverlayContainerRef.current;
    if (!element) {
      onTopOverlayInsetChange(0);
      return;
    }

    const emit = () => {
      onTopOverlayInsetChange(element.getBoundingClientRect().height + TOP_OVERLAY_LAYOUT_PADDING_PX);
    };
    emit();
    const observer = new ResizeObserver(() => emit());
    observer.observe(element);
    return () => observer.disconnect();
  }, [onTopOverlayInsetChange]);

  const {
    onBodyChange,
    onParamChange,
    onResetParams,
    onStartPause,
    onReset,
    onFrameAdvance,
    onMicroStep,
    onFrameRewind,
    onApplyPreset,
    onGenerateRandomStable,
    onGenerateRandomChaotic,
  } = useSimulationSession({
    session: {
      draftBodies,
      allPresets,
      selectedPresetId,
      bodyColors: BODY_COLORS,
    },
    runtimeRefs: {
      worldRef,
      paramsRef,
      accumulatorRef,
      lastTimeRef,
      simStepCounterRef,
      forceFastZoomInFramesRef,
      hoverLastUpdateTimeRef,
      historyRef,
    },
    stateSetters: {
      setWorld,
      setParams,
      setDraftBodies,
      setBaselineDiagnostics,
    },
    controls: {
      setManualMode,
      scheduleFastReframe,
      onHistoryChanged: syncHistoryMetrics,
    },
  });
  const canFrameRewind = historyMetrics.count > 0;

  useSimulationHotkeys({
    onEscape: () => setManualMode(false),
    onIncreaseRate: () => adjustRateByFactor(1.1),
    onDecreaseRate: () => adjustRateByFactor(1 / 1.1),
    onCycleLockMode,
    onTogglePause: onStartPause,
    onToggleGrid: () => setShowGrid((prev) => !prev),
    onToggleCenterOfMass: () => setShowCenterOfMass((prev) => !prev),
    onToggleOriginMarker: () => setShowOriginMarker((prev) => !prev),
    onFrameAdvance,
    onMicroStep,
    onFrameRewind,
    canFrameRewind,
    onStepAccelerationChange: setStepAcceleration,
  });

  const onTogglePanelExpanded = useStableCallback(() => {
    scheduleFastReframe();
    setPanelExpanded((prev) => !prev);
  });

  const diagnosticsWorld = canvasDiagnosticsOpen ? publishedDiagnostics.world : world;
  const diagnosticsParams = canvasDiagnosticsOpen ? publishedDiagnostics.params : params;
  const diagnostics = canvasDiagnosticsOpen ? publishedDiagnostics.snapshot : baselineDiagnostics;
  const accelerationActive = stepAcceleration.active;
  const accelerationBurst = stepAcceleration.active ? stepAcceleration.burst : 1;
  const accelerationDirection = stepAcceleration.active ? stepAcceleration.direction : null;
  const hudAccelerationBurst = canFrameRewind ? accelerationBurst : 1;
  const hudAccelerationDirection = canFrameRewind ? accelerationDirection : null;
  const {
    stageHudProps,
    stageControlsProps,
    diagnosticsProps,
  } = useAppViewModels({
    world,
    params,
    diagnosticsWorld,
    diagnosticsParams,
    panelExpanded,
    lockMode,
    manualPanZoom,
    bodyColors: BODY_COLORS,
    baselineDiagnostics,
    diagnostics,
    onStartPause,
    onReset,
    onFrameAdvance,
    onMicroStep,
    onFrameRewind,
    canFrameRewind,
    accelerationActive,
    accelerationBurst: hudAccelerationBurst,
    accelerationDirection: hudAccelerationDirection,
    historySnapshotCount: historyMetrics.count,
    historyMaxSteps: historyMetrics.maxSteps,
    historyEstimatedBytes: historyMetrics.estimatedBytes,
    onStepAccelerationChange: setStepAcceleration,
    onTogglePanelExpanded,
    onVisibleHeightChange: onDiagnosticsInsetChange,
    diagnosticsOpen: canvasDiagnosticsOpen,
    onDiagnosticsOpenChange: setCanvasDiagnosticsOpen,
  });
  const selectedPresetIbcDirty = selectedUserPresetIbcDirty({
    selectedPresetId,
    userPresets,
    draftBodies,
  });
  const onBodyChangeControlPanel = useStableCallback(onBodyChange);
  const onParamChangeControlPanel = useStableCallback(onParamChange);
  const onHistoryMaxStepsChangeControlPanel = useStableCallback(onHistoryMaxStepsChange);
  const onLockModeChangeControlPanel = useStableCallback(onLockModeChange);
  const onResetParamsControlPanel = useStableCallback(onResetParams);
  const onPresetSelectControlPanel = useStableCallback(setSelectedPresetId);
  const onEditUserPresetControlPanel = useStableCallback(onEditUserPreset);
  const onDeleteUserPresetControlPanel = useStableCallback(onDeleteUserPreset);
  const onApplyPresetControlPanel = useStableCallback(onApplyPreset);
  const onSaveProfileControlPanel = useStableCallback(onOpenSaveProfile);
  const onGenerateRandomStableControlPanel = useStableCallback(onGenerateRandomStable);
  const onGenerateRandomChaoticControlPanel = useStableCallback(onGenerateRandomChaotic);
  return (
    <div className={`layout${panelExpanded ? "" : " panel-collapsed"}`}>
      <Profiler id="ControlPanel" onRender={onProfileRender}>
        <ControlPanel
          bodies={draftBodies}
          params={params}
          appVersion={APP_VERSION}
          presets={allPresets}
          selectedPresetId={selectedPresetId}
          defaultPresetIds={defaultPresetIds}
          selectedUserPresetIbcDirty={selectedPresetIbcDirty}
          lockMode={lockMode}
          manualPanZoom={manualPanZoom}
          showOriginMarker={showOriginMarker}
          showGrid={showGrid}
          showCenterOfMass={showCenterOfMass}
          historyMaxSteps={historyMetrics.maxSteps}
          historyDepthInputMin={HISTORY_DEPTH_INPUT_MIN}
          historyDepthInputMax={HISTORY_DEPTH_INPUT_MAX}
          onBodyChange={onBodyChangeControlPanel}
          onParamChange={onParamChangeControlPanel}
          onHistoryMaxStepsChange={onHistoryMaxStepsChangeControlPanel}
          onLockModeChange={onLockModeChangeControlPanel}
          onToggleManualPanZoom={setManualMode}
          onToggleShowOriginMarker={setShowOriginMarker}
          onToggleShowGrid={setShowGrid}
          onToggleShowCenterOfMass={setShowCenterOfMass}
          onResetParams={onResetParamsControlPanel}
          onPresetSelect={onPresetSelectControlPanel}
          onEditUserPreset={onEditUserPresetControlPanel}
          onDeleteUserPreset={onDeleteUserPresetControlPanel}
          onApplyPreset={onApplyPresetControlPanel}
          onSaveProfile={onSaveProfileControlPanel}
          onGenerateRandomStable={onGenerateRandomStableControlPanel}
          onGenerateRandomChaotic={onGenerateRandomChaoticControlPanel}
        />
      </Profiler>
      <main className="stage-wrap" ref={containerRef}>
        <div ref={topOverlayContainerRef} className="stage-top-overlays">
          <Profiler id="StageHud" onRender={onProfileRender}>
            <StageHud {...stageHudProps} />
          </Profiler>
          <Profiler id="StageControls" onRender={onProfileRender}>
            <StageControls {...stageControlsProps} />
          </Profiler>
        </div>
        <Profiler id="CanvasDiagnostics" onRender={onProfileRender}>
          <CanvasDiagnostics {...diagnosticsProps} />
        </Profiler>
        <canvas
          ref={canvasRef}
          className={`stage${manualPanZoom ? " stage-manual" : ""}`}
          style={{
            height: `calc(100% - ${Math.max(0, diagnosticsInsetPx)}px)`,
          }}
          onPointerDown={onCanvasPointerDown}
          onPointerMove={onCanvasPointerMove}
          onPointerUp={onCanvasPointerUpOrCancel}
          onPointerCancel={onCanvasPointerUpOrCancel}
          onPointerLeave={onCanvasPointerLeave}
          onWheel={onCanvasWheel}
          onDoubleClick={onCanvasDoubleClick}
        />
        <HoverTooltip
          hoverBody={hoverBody}
          viewportWidth={viewport.width}
          viewportHeight={viewport.height}
        />
      </main>
      <SaveProfileDialog
        draft={saveProfileDraft}
        onFieldChange={onSaveProfileFieldChange}
        onSave={onConfirmSaveProfile}
        onCancel={onCancelSaveProfile}
      />
      <EditProfileDialog
        draft={editProfileDraft}
        onFieldChange={onEditProfileFieldChange}
        onSave={onConfirmEditProfile}
        onCancel={onCancelEditProfile}
      />
    </div>
  );
}

export default App;
