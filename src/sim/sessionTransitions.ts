import type { Dispatch, RefObject, SetStateAction } from "react";
// noinspection ES6PreferShortImport
import { fadeAndPruneTrails, type TrailMap } from "../render/canvasRenderer";
import { evaluateEjection } from "./ejection";
import { velocityVerletStep } from "./integrators";
import { effectiveSimulationDt } from "./simulationTick";
import {
  captureSnapshot,
  clearHistory,
  deriveTrailsFromHistory,
  getHistorySnapshotCount,
  popSnapshot,
  pushSnapshot,
  restoreSnapshot,
  type SimulationHistory,
} from "./simulationHistory";
import { appendTrailPointsWithLimit } from "./simulationPolicies";
import type { BodyState, DiagnosticsSnapshot, SimParams, WorldState } from "./types";
import { createStoppedWorld } from "./worldState";

type DiagnosticsComputer = (bodies: BodyState[], params: SimParams) => DiagnosticsSnapshot;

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
  trailsRef: RefObject<TrailMap>;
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
  deps.trailsRef.current = {};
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
  trailsRef: RefObject<TrailMap>;
  simStepCounterRef: RefObject<number>;
  maxTrailPointsPerBody: number;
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
  const sampledTrails = appendTrailPointsWithLimit(
    deps.trailsRef.current,
    nextWorld.bodies,
    deps.maxTrailPointsPerBody,
  );
  deps.trailsRef.current = fadeAndPruneTrails(
    sampledTrails,
    deps.paramsRef.current.trailFade,
    deps.maxTrailPointsPerBody,
  );
};

export type SingleStepWithHistoryTransitionDeps = Omit<SingleStepTransitionDeps, "maxTrailPointsPerBody"> & {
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
      {
        ...deps,
        maxTrailPointsPerBody: deps.historyRef.current.maxSteps,
      },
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

  runSingleStepTransition(
    {
      ...deps,
      maxTrailPointsPerBody: deps.historyRef.current.maxSteps,
    },
    applyDissolutionProgress,
  );
  deps.microStepAccumulatorSimSecRef.current = normalizeMicroStepAccumulator(
    normalizedAccumulator + stepSimSec,
    frameQuantumSimSec,
  );
};

export type FrameRewindTransitionDeps = {
  worldRef: RefObject<WorldState>;
  paramsRef: RefObject<SimParams>;
  accumulatorRef: RefObject<number>;
  simStepCounterRef: RefObject<number>;
  forceFastZoomInFramesRef: RefObject<number>;
  trailsRef: RefObject<TrailMap>;
  lastTimeRef: RefObject<number | null>;
  hoverLastUpdateTimeRef: RefObject<number>;
  historyRef: RefObject<SimulationHistory>;
  microStepAccumulatorSimSecRef: RefObject<number>;
  onHistoryChanged?: (depth: number) => void;
  setWorld: Dispatch<SetStateAction<WorldState>>;
};

export const runFrameRewindTransition = (deps: FrameRewindTransitionDeps): boolean => {
  const snapshot = popSnapshot(deps.historyRef);
  if (!snapshot) {
    return false;
  }
  deps.onHistoryChanged?.(getHistorySnapshotCount(deps.historyRef.current));

  const restored = restoreSnapshot({ snapshot });
  deps.worldRef.current = restored.world;
  deps.accumulatorRef.current = restored.accumulator;
  deps.simStepCounterRef.current = restored.simStepCounter;
  deps.forceFastZoomInFramesRef.current = restored.forceFastZoomInFrames;
  deps.microStepAccumulatorSimSecRef.current = restored.microStepAccumulatorSimSec;
  deps.trailsRef.current = fadeAndPruneTrails(
    deriveTrailsFromHistory(deps.historyRef.current, restored.world),
    deps.paramsRef.current.trailFade,
    deps.historyRef.current.maxSteps,
  );
  deps.lastTimeRef.current = null;
  deps.hoverLastUpdateTimeRef.current = 0;
  deps.setWorld(restored.world);
  return true;
};
