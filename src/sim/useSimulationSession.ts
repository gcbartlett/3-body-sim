import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
// noinspection ES6PreferShortImport
import type { TrailMap } from "../render/canvasRenderer";
import type { SimulationHistory } from "./simulationHistory";
import { applyDissolutionProgress, diagnosticsSnapshot } from "./simulationPolicies";
import {
  applyNewInitialStateTransition,
  runFrameAdvanceWithHistoryTransition,
  runFrameRewindTransition,
  runMicroStepWithHistoryTransition,
  runStartPauseTransition,
} from "./sessionTransitions";
import type { BodyState, DiagnosticsSnapshot, PresetProfile, SimParams, WorldState } from "./types";
import { useDraftEditPolicy, type DraftEditPolicyHandlers } from "./useDraftEditPolicy";
import { useSessionPresetCommands } from "./useSessionPresetCommands";
import { effectiveSimulationDt } from "./simulationTick";
import { perfMonitor } from "../perf/perfMonitor";

const DEFAULT_REFRESH_RATE_HZ = 60;
const MIN_REFRESH_RATE_HZ = 24;
const MAX_REFRESH_RATE_HZ = 240;
const REFRESH_RATE_SAMPLE_COUNT = 20;
const MIN_FRAME_QUANTUM_SIM_SEC = 1e-9;

const clampRefreshRateHz = (refreshRateHz: number): number =>
  Math.max(MIN_REFRESH_RATE_HZ, Math.min(MAX_REFRESH_RATE_HZ, refreshRateHz));

const frameQuantumSimSecFromPolicy = (params: SimParams, refreshRateHz: number): number => {
  const stepDt = effectiveSimulationDt(params);
  const wallFrameQuantum = Math.max(0, params.speed) / clampRefreshRateHz(refreshRateHz);
  return Math.max(MIN_FRAME_QUANTUM_SIM_SEC, stepDt, wallFrameQuantum);
};

type UseSimulationSessionArgs = {
  session: {
    draftBodies: BodyState[];
    allPresets: PresetProfile[];
    selectedPresetId: string;
    bodyColors: readonly string[];
  };
  runtimeRefs: {
    worldRef: RefObject<WorldState>;
    paramsRef: RefObject<SimParams>;
    trailsRef: RefObject<TrailMap>;
    accumulatorRef: RefObject<number>;
    lastTimeRef: RefObject<number | null>;
    simStepCounterRef: RefObject<number>;
    forceFastZoomInFramesRef: RefObject<number>;
    hoverLastUpdateTimeRef: RefObject<number>;
    historyRef: RefObject<SimulationHistory>;
  };
  stateSetters: {
    setWorld: Dispatch<SetStateAction<WorldState>>;
    setParams: Dispatch<SetStateAction<SimParams>>;
    setDraftBodies: Dispatch<SetStateAction<BodyState[]>>;
    setBaselineDiagnostics: Dispatch<SetStateAction<DiagnosticsSnapshot>>;
  };
  controls: {
    setManualMode: (enabled: boolean) => void;
    scheduleFastReframe: () => void;
    onHistoryChanged?: (depth: number) => void;
  };
};

type SimulationSessionHandlers = DraftEditPolicyHandlers & {
  onStartPause: () => void;
  onReset: () => void;
  onFrameAdvance: () => void;
  onMicroStep: () => void;
  onFrameRewind: () => void;
  onApplyPreset: () => void;
  onGenerateRandomStable: () => void;
  onGenerateRandomChaotic: () => void;
};

export const useSimulationSession = ({
  session,
  runtimeRefs,
  stateSetters,
  controls,
}: UseSimulationSessionArgs): SimulationSessionHandlers => {
  const { draftBodies, allPresets, selectedPresetId, bodyColors } = session;
  const {
    worldRef,
    paramsRef,
    trailsRef,
    accumulatorRef,
    lastTimeRef,
    simStepCounterRef,
    forceFastZoomInFramesRef,
    hoverLastUpdateTimeRef,
    historyRef,
  } = runtimeRefs;
  const { setWorld, setParams, setDraftBodies, setBaselineDiagnostics } = stateSetters;
  const { setManualMode, scheduleFastReframe, onHistoryChanged } = controls;
  const refreshRateHzRef = useRef(DEFAULT_REFRESH_RATE_HZ);
  const microStepAccumulatorSimSecRef = useRef(0);

  useEffect(() => {
    let rafId = 0;
    let previousTime: number | null = null;
    let sampleCount = 0;
    let totalDeltaMs = 0;
    const sample = (time: number) => {
      if (previousTime !== null) {
        const deltaMs = time - previousTime;
        if (deltaMs > 0 && Number.isFinite(deltaMs)) {
          totalDeltaMs += deltaMs;
          ++sampleCount;
        }
      }
      previousTime = time;
      if (sampleCount >= REFRESH_RATE_SAMPLE_COUNT) {
        const averageDeltaMs =
          sampleCount > 0 ? totalDeltaMs / sampleCount : 1000 / DEFAULT_REFRESH_RATE_HZ;
        const measuredRefreshRateHz = averageDeltaMs > 0 ? 1000 / averageDeltaMs : DEFAULT_REFRESH_RATE_HZ;
        const detectedRefreshRateHz = clampRefreshRateHz(measuredRefreshRateHz);
        refreshRateHzRef.current = detectedRefreshRateHz;
        perfMonitor.recordGauge("sim.refreshRateHz.detected", detectedRefreshRateHz);
        console.info(
          `[sim] Detected display refresh rate: ${detectedRefreshRateHz.toFixed(2)} Hz`,
        );
        return;
      }
      rafId = window.requestAnimationFrame(sample);
    };
    rafId = window.requestAnimationFrame(sample);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  const { onBodyChange, onParamChange, onResetParams } = useDraftEditPolicy({
    worldRef,
    paramsRef,
    historyRef,
    onHistoryChanged,
    setWorld,
    setParams,
    setDraftBodies,
    setBaselineDiagnostics,
  });

  const newInitialStateDeps = {
    worldRef,
    trailsRef,
    accumulatorRef,
    lastTimeRef,
    simStepCounterRef,
    historyRef,
    microStepAccumulatorSimSecRef,
    onHistoryChanged,
    setWorld,
    setBaselineDiagnostics,
  };
  const startPauseDeps = {
    worldRef,
    paramsRef,
    lastTimeRef,
    setWorld,
    setBaselineDiagnostics,
  };
  const frameAdvanceDeps = {
    worldRef,
    paramsRef,
    trailsRef,
    maxTrailPointsPerBody: 1,
    accumulatorRef,
    simStepCounterRef,
    forceFastZoomInFramesRef,
    historyRef,
    microStepAccumulatorSimSecRef,
    onHistoryChanged,
    setWorld,
  };
  const frameRewindDeps = {
    worldRef,
    paramsRef,
    accumulatorRef,
    simStepCounterRef,
    forceFastZoomInFramesRef,
    trailsRef,
    lastTimeRef,
    hoverLastUpdateTimeRef,
    historyRef,
    microStepAccumulatorSimSecRef,
    onHistoryChanged,
    setWorld,
  };

  const frameQuantumSimSec = () =>
    frameQuantumSimSecFromPolicy(paramsRef.current, refreshRateHzRef.current);

  const onStartPause = () => {
    runStartPauseTransition(startPauseDeps, diagnosticsSnapshot);
    microStepAccumulatorSimSecRef.current = 0;
  };

  const onReset = () => {
    setManualMode(false);
    scheduleFastReframe();
    applyNewInitialStateTransition(newInitialStateDeps, draftBodies, paramsRef.current, diagnosticsSnapshot);
  };

  const onFrameAdvance = () => {
    runFrameAdvanceWithHistoryTransition(
      {
        ...frameAdvanceDeps,
        frameQuantumSimSec: frameQuantumSimSec(),
      },
      applyDissolutionProgress,
    );
  };

  const onMicroStep = () => {
    runMicroStepWithHistoryTransition(
      {
        ...frameAdvanceDeps,
        frameQuantumSimSec: frameQuantumSimSec(),
      },
      applyDissolutionProgress,
    );
  };

  const onFrameRewind = () => {
    runFrameRewindTransition(frameRewindDeps);
  };
  const { onApplyPreset, onGenerateRandomStable, onGenerateRandomChaotic } =
    useSessionPresetCommands({
      session: {
        allPresets,
        selectedPresetId,
        bodyColors,
      },
      refs: {
        paramsRef,
      },
      stateSetters: {
        setParams,
        setDraftBodies,
      },
      transitions: {
        newInitialStateDeps,
        scheduleFastReframe,
      },
    });

  return {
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
  };
};
