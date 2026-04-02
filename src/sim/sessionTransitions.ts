import type { Dispatch, RefObject, SetStateAction } from "react";
import { evaluateEjection } from "./ejection";
import { velocityVerletStep } from "./integrators";
import { effectiveSimulationDt } from "./simulationTick";
import {
  captureSnapshot,
  clearHistory,
  getHistorySnapshotCount,
  popSnapshot,
  pushSnapshot,
  restoreSnapshot,
  type SimulationHistory,
} from "./simulationHistory";
import type { BodyState, DiagnosticsSnapshot, SimParams, WorldState } from "./types";
import { createStoppedWorld } from "./worldState";

type DiagnosticsComputer = (bodies: BodyState[], params: SimParams) => DiagnosticsSnapshot;
const REW_DEBUG_STORAGE_KEY = "threeBodyDebugRewind";
const REWIND_TIME_EPSILON = 1e-12;
const didNotRewindElapsedTime = (beforeElapsedTime: number, restoredElapsedTime: number): boolean =>
  restoredElapsedTime >= beforeElapsedTime - REWIND_TIME_EPSILON;

const isRewindDebugEnabled = (): boolean => {
  if (typeof window === "undefined") {
    return false;
  }
  return window.localStorage.getItem(REW_DEBUG_STORAGE_KEY) === "1";
};

const logRewindDiagnostics = (payload: Record<string, unknown>): void => {
  if (!isRewindDebugEnabled()) {
    return;
  }
  console.info("[rew.debug]", payload);
};

const logRewindWarning = (payload: Record<string, unknown>): void => {
  console.warn("[rew.warn]", payload);
};

export type NewInitialStateTransition = {
  nextWorld: WorldState;
  baselineDiagnostics: DiagnosticsSnapshot;
};

export const buildNewInitialStateTransition = (
  nextBodies: BodyState[],
  nextParams: SimParams,
  computeDiagnostics: DiagnosticsComputer,
): NewInitialStateTransition => {
  const nextWorld = createStoppedWorld(nextBodies);
  return {
    nextWorld,
    baselineDiagnostics: computeDiagnostics(nextWorld.bodies, nextParams),
  };
};

export type NewInitialStateTransitionDeps = {
  worldRef: RefObject<WorldState>;
  accumulatorRef: RefObject<number>;
  lastTimeRef: RefObject<number | null>;
  simStepCounterRef: RefObject<number>;
  historyRef: RefObject<SimulationHistory>;
  microStepAccumulatorSimSecRef: RefObject<number>;
  onHistoryChanged?: (depth: number) => void;
  setWorld: Dispatch<SetStateAction<WorldState>>;
  setBaselineDiagnostics: Dispatch<SetStateAction<DiagnosticsSnapshot>>;
};

export const applyNewInitialStateTransition = (
  deps: NewInitialStateTransitionDeps,
  nextBodies: BodyState[],
  nextParams: SimParams,
  computeDiagnostics: DiagnosticsComputer,
): void => {
  const transition = buildNewInitialStateTransition(nextBodies, nextParams, computeDiagnostics);
  deps.worldRef.current = transition.nextWorld;
  deps.setWorld(transition.nextWorld);
  deps.setBaselineDiagnostics(transition.baselineDiagnostics);
  deps.accumulatorRef.current = 0;
  deps.lastTimeRef.current = null;
  deps.simStepCounterRef.current = 0;
  deps.microStepAccumulatorSimSecRef.current = 0;
  clearHistory(deps.historyRef);
  deps.onHistoryChanged?.(getHistorySnapshotCount(deps.historyRef.current));
};

export type StartPauseTransition = {
  nextWorld: WorldState;
  baselineDiagnostics: DiagnosticsSnapshot | null;
};

export const buildStartPauseTransition = (
  currentWorld: WorldState,
  params: SimParams,
  computeDiagnostics: DiagnosticsComputer,
): StartPauseTransition => {
  let nextWorld: WorldState = { ...currentWorld, isRunning: !currentWorld.isRunning };
  const baselineDiagnostics =
    !currentWorld.isRunning && currentWorld.elapsedTime === 0
      ? computeDiagnostics(currentWorld.bodies, params)
      : null;

  if (!currentWorld.isRunning && currentWorld.ejectedBodyId) {
    nextWorld = { ...nextWorld, ejectedBodyId: null };
  }
  if (!currentWorld.isRunning && currentWorld.dissolutionJustDetected) {
    nextWorld = { ...nextWorld, dissolutionJustDetected: false };
  }

  return { nextWorld, baselineDiagnostics };
};

export type StartPauseTransitionDeps = {
  worldRef: RefObject<WorldState>;
  paramsRef: RefObject<SimParams>;
  lastTimeRef: RefObject<number | null>;
  setWorld: Dispatch<SetStateAction<WorldState>>;
  setBaselineDiagnostics: Dispatch<SetStateAction<DiagnosticsSnapshot>>;
};

export const runStartPauseTransition = (
  deps: StartPauseTransitionDeps,
  computeDiagnostics: DiagnosticsComputer,
): void => {
  const transition = buildStartPauseTransition(
    deps.worldRef.current,
    deps.paramsRef.current,
    computeDiagnostics,
  );
  if (transition.baselineDiagnostics) {
    deps.setBaselineDiagnostics(transition.baselineDiagnostics);
  }
  deps.lastTimeRef.current = null;
  deps.worldRef.current = transition.nextWorld;
  deps.setWorld(transition.nextWorld);
};

export const buildSingleStepTransition = (
  currentWorld: WorldState,
  params: SimParams,
  applyDissolutionProgress: (world: WorldState, stepParams: SimParams, dt: number) => WorldState,
): WorldState => {
  const stepDt = effectiveSimulationDt(params);
  const stepParams = { ...params, dt: stepDt };
  const steppedBodies = velocityVerletStep(currentWorld.bodies, stepParams);
  let nextWorld: WorldState = {
    ...currentWorld,
    bodies: steppedBodies,
    elapsedTime: currentWorld.elapsedTime + stepDt,
    isRunning: false,
  };
  const ejection = evaluateEjection(nextWorld, stepParams);
  nextWorld = {
    ...nextWorld,
    ejectionCounterById: ejection.ejectionCounterById,
    ejectedBodyId: ejection.ejectedBodyId,
    ejectedBodyIds: ejection.ejectedBodyIds,
    isRunning: false,
  };
  return applyDissolutionProgress(nextWorld, stepParams, stepDt);
};

export type SingleStepTransitionDeps = {
  worldRef: RefObject<WorldState>;
  paramsRef: RefObject<SimParams>;
  simStepCounterRef: RefObject<number>;
  setWorld: Dispatch<SetStateAction<WorldState>>;
};

export const runSingleStepTransition = (
  deps: SingleStepTransitionDeps,
  applyDissolutionProgress: (world: WorldState, stepParams: SimParams, dt: number) => WorldState,
): void => {
  const nextWorld = buildSingleStepTransition(
    deps.worldRef.current,
    deps.paramsRef.current,
    applyDissolutionProgress,
  );
  deps.worldRef.current = nextWorld;
  ++deps.simStepCounterRef.current;
  deps.setWorld(nextWorld);
};

export type SingleStepWithHistoryTransitionDeps = SingleStepTransitionDeps & {
  accumulatorRef: RefObject<number>;
  simStepCounterRef: RefObject<number>;
  forceFastZoomInFramesRef: RefObject<number>;
  historyRef: RefObject<SimulationHistory>;
  microStepAccumulatorSimSecRef: RefObject<number>;
  frameQuantumSimSec: number;
  onHistoryChanged?: (depth: number) => void;
};

const MIN_FRAME_QUANTUM_SIM_SEC = 1e-9;

export const normalizeMicroStepAccumulator = (
  accumulatorSimSec: number,
  frameQuantumSimSec: number,
): number => {
  if (frameQuantumSimSec <= MIN_FRAME_QUANTUM_SIM_SEC) {
    return 0;
  }
  const normalized = accumulatorSimSec % frameQuantumSimSec;
  return normalized < 0 ? normalized + frameQuantumSimSec : normalized;
};

const boundaryCrossingsForMicroStep = (
  accumulatorSimSec: number,
  stepSimSec: number,
  frameQuantumSimSec: number,
): number => {
  if (frameQuantumSimSec <= MIN_FRAME_QUANTUM_SIM_SEC) {
    return 0;
  }
  const sum = accumulatorSimSec + Math.max(0, stepSimSec);
  return Math.floor(sum / frameQuantumSimSec);
};

export const runFrameAdvanceWithHistoryTransition = (
  deps: SingleStepWithHistoryTransitionDeps,
  applyDissolutionProgress: (world: WorldState, stepParams: SimParams, dt: number) => WorldState,
): void => {
  const frameQuantumSimSec = Math.max(MIN_FRAME_QUANTUM_SIM_SEC, deps.frameQuantumSimSec);
  const normalizedAccumulator = normalizeMicroStepAccumulator(
    deps.microStepAccumulatorSimSecRef.current,
    frameQuantumSimSec,
  );
  deps.microStepAccumulatorSimSecRef.current = normalizedAccumulator;

  pushSnapshot(
    deps.historyRef,
    captureSnapshot({
      world: deps.worldRef.current,
      accumulator: deps.accumulatorRef.current,
      simStepCounter: deps.simStepCounterRef.current,
      forceFastZoomInFrames: deps.forceFastZoomInFramesRef.current,
      microStepAccumulatorSimSec: normalizedAccumulator,
    }),
  );
  deps.onHistoryChanged?.(getHistorySnapshotCount(deps.historyRef.current));

  const remainingToBoundary = frameQuantumSimSec - normalizedAccumulator;
  const targetAdvanceSimSec =
    remainingToBoundary > MIN_FRAME_QUANTUM_SIM_SEC ? remainingToBoundary : frameQuantumSimSec;

  let advancedSimSec = 0;
  let safetyCounter = 0;
  while (advancedSimSec + MIN_FRAME_QUANTUM_SIM_SEC < targetAdvanceSimSec && safetyCounter < 5000) {
    const stepSimSec = effectiveSimulationDt(deps.paramsRef.current);
    if (stepSimSec <= MIN_FRAME_QUANTUM_SIM_SEC) {
      break;
    }
    runSingleStepTransition(
      deps,
      applyDissolutionProgress,
    );
    advancedSimSec += stepSimSec;
    ++safetyCounter;
  }

  deps.microStepAccumulatorSimSecRef.current = normalizeMicroStepAccumulator(
    normalizedAccumulator + advancedSimSec,
    frameQuantumSimSec,
  );
};

export const runMicroStepWithHistoryTransition = (
  deps: SingleStepWithHistoryTransitionDeps,
  applyDissolutionProgress: (world: WorldState, stepParams: SimParams, dt: number) => WorldState,
): void => {
  const frameQuantumSimSec = Math.max(MIN_FRAME_QUANTUM_SIM_SEC, deps.frameQuantumSimSec);
  const normalizedAccumulator = normalizeMicroStepAccumulator(
    deps.microStepAccumulatorSimSecRef.current,
    frameQuantumSimSec,
  );
  const stepSimSec = effectiveSimulationDt(deps.paramsRef.current);
  const boundaryCrossings = boundaryCrossingsForMicroStep(
    normalizedAccumulator,
    stepSimSec,
    frameQuantumSimSec,
  );

  if (boundaryCrossings > 0) {
    const snapshot = captureSnapshot({
      world: deps.worldRef.current,
      accumulator: deps.accumulatorRef.current,
      simStepCounter: deps.simStepCounterRef.current,
      forceFastZoomInFrames: deps.forceFastZoomInFramesRef.current,
      microStepAccumulatorSimSec: normalizedAccumulator,
    });
    for (let i = 0; i < boundaryCrossings; ++i) {
      pushSnapshot(deps.historyRef, snapshot);
    }
    deps.onHistoryChanged?.(getHistorySnapshotCount(deps.historyRef.current));
  }

  runSingleStepTransition(deps, applyDissolutionProgress);
  deps.microStepAccumulatorSimSecRef.current = normalizeMicroStepAccumulator(
    normalizedAccumulator + stepSimSec,
    frameQuantumSimSec,
  );
};

export type FrameRewindTransitionDeps = {
  worldRef: RefObject<WorldState>;
  accumulatorRef: RefObject<number>;
  simStepCounterRef: RefObject<number>;
  forceFastZoomInFramesRef: RefObject<number>;
  lastTimeRef: RefObject<number | null>;
  hoverLastUpdateTimeRef: RefObject<number>;
  historyRef: RefObject<SimulationHistory>;
  microStepAccumulatorSimSecRef: RefObject<number>;
  onHistoryChanged?: (depth: number) => void;
  setWorld: Dispatch<SetStateAction<WorldState>>;
};

export const runFrameRewindTransition = (deps: FrameRewindTransitionDeps): boolean => {
  const beforeWorld = deps.worldRef.current;
  const beforeStep = deps.simStepCounterRef.current;
  const beforeElapsedTime = beforeWorld.elapsedTime;
  const beforeHistoryDepth = getHistorySnapshotCount(deps.historyRef.current);
  const currentSimStepCounter = deps.simStepCounterRef.current;
  let snapshot = popSnapshot(deps.historyRef);
  if (!snapshot) {
    logRewindDiagnostics({
      event: "rewind.no_snapshot",
      beforeStep,
      beforeElapsedTime: beforeWorld.elapsedTime,
      beforeHistoryDepth,
      afterHistoryDepth: beforeHistoryDepth,
    });
    return false;
  }

  let poppedCount = 1;
  let skippedBySameStep = 0;
  let skippedByElapsedTime = 0;
  let restored = restoreSnapshot({ snapshot });
  while (
    restored.simStepCounter === currentSimStepCounter ||
    didNotRewindElapsedTime(beforeElapsedTime, restored.world.elapsedTime)
  ) {
    if (restored.simStepCounter === currentSimStepCounter) {
      ++skippedBySameStep;
    }
    if (didNotRewindElapsedTime(beforeElapsedTime, restored.world.elapsedTime)) {
      ++skippedByElapsedTime;
    }
    const olderSnapshot = popSnapshot(deps.historyRef);
    if (!olderSnapshot) {
      break;
    }
    ++poppedCount;
    snapshot = olderSnapshot;
    restored = restoreSnapshot({ snapshot });
  }
  const afterHistoryDepth = getHistorySnapshotCount(deps.historyRef.current);
  deps.onHistoryChanged?.(getHistorySnapshotCount(deps.historyRef.current));

  deps.worldRef.current = restored.world;
  deps.accumulatorRef.current = restored.accumulator;
  deps.simStepCounterRef.current = restored.simStepCounter;
  deps.forceFastZoomInFramesRef.current = restored.forceFastZoomInFrames;
  deps.microStepAccumulatorSimSecRef.current = restored.microStepAccumulatorSimSec;
  deps.lastTimeRef.current = null;
  deps.hoverLastUpdateTimeRef.current = 0;
  deps.setWorld(restored.world);
  if (poppedCount > 1) {
    logRewindWarning({
      event: "rewind.skipped_snapshots",
      beforeStep,
      beforeElapsedTime,
      afterStep: restored.simStepCounter,
      afterElapsedTime: restored.world.elapsedTime,
      skippedCount: poppedCount - 1,
      skippedBySameStep,
      skippedByElapsedTime,
      beforeHistoryDepth,
      afterHistoryDepth,
    });
  }
  logRewindDiagnostics({
    event: "rewind.applied",
    beforeStep,
    afterStep: restored.simStepCounter,
    beforeElapsedTime,
    afterElapsedTime: restored.world.elapsedTime,
    poppedCount,
    beforeHistoryDepth,
    afterHistoryDepth,
    sameStep: beforeStep === restored.simStepCounter,
    sameElapsedTime: beforeElapsedTime === restored.world.elapsedTime,
    beforeRunning: beforeWorld.isRunning,
    afterRunning: restored.world.isRunning,
  });
  return true;
};
