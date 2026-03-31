import type { Dispatch, RefObject, SetStateAction } from "react";
// noinspection ES6PreferShortImport
import { fadeAndPruneTrails, type TrailMap } from "../render/canvasRenderer";
import { evaluateEjection } from "./ejection";
import { velocityVerletStep } from "./integrators";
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
  const steppedBodies = velocityVerletStep(currentWorld.bodies, params);
  let nextWorld: WorldState = {
    ...currentWorld,
    bodies: steppedBodies,
    elapsedTime: currentWorld.elapsedTime + params.dt,
    isRunning: false,
  };
  const ejection = evaluateEjection(nextWorld, params);
  nextWorld = {
    ...nextWorld,
    ejectionCounterById: ejection.ejectionCounterById,
    ejectedBodyId: ejection.ejectedBodyId,
    ejectedBodyIds: ejection.ejectedBodyIds,
    isRunning: false,
  };
  return applyDissolutionProgress(nextWorld, params, params.dt);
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
  deps.trailsRef.current = fadeAndPruneTrails(sampledTrails, deps.paramsRef.current.trailFade);
};

export type SingleStepWithHistoryTransitionDeps = SingleStepTransitionDeps & {
  accumulatorRef: RefObject<number>;
  simStepCounterRef: RefObject<number>;
  forceFastZoomInFramesRef: RefObject<number>;
  historyRef: RefObject<SimulationHistory>;
  onHistoryChanged?: (depth: number) => void;
};

export const runSingleStepWithHistoryTransition = (
  deps: SingleStepWithHistoryTransitionDeps,
  applyDissolutionProgress: (world: WorldState, stepParams: SimParams, dt: number) => WorldState,
): void => {
  pushSnapshot(
    deps.historyRef,
    captureSnapshot({
      world: deps.worldRef.current,
      accumulator: deps.accumulatorRef.current,
      simStepCounter: deps.simStepCounterRef.current,
      forceFastZoomInFrames: deps.forceFastZoomInFramesRef.current,
    }),
  );
  deps.onHistoryChanged?.(getHistorySnapshotCount(deps.historyRef.current));
  runSingleStepTransition(
    {
      ...deps,
      maxTrailPointsPerBody: deps.historyRef.current.maxSteps,
    },
    applyDissolutionProgress,
  );
};

export type StepBackTransitionDeps = {
  worldRef: RefObject<WorldState>;
  paramsRef: RefObject<SimParams>;
  accumulatorRef: RefObject<number>;
  simStepCounterRef: RefObject<number>;
  forceFastZoomInFramesRef: RefObject<number>;
  trailsRef: RefObject<TrailMap>;
  lastTimeRef: RefObject<number | null>;
  hoverLastUpdateTimeRef: RefObject<number>;
  historyRef: RefObject<SimulationHistory>;
  onHistoryChanged?: (depth: number) => void;
  setWorld: Dispatch<SetStateAction<WorldState>>;
};

export const runStepBackTransition = (deps: StepBackTransitionDeps): boolean => {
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
  deps.trailsRef.current = fadeAndPruneTrails(
    deriveTrailsFromHistory(deps.historyRef.current, restored.world),
    deps.paramsRef.current.trailFade,
  );
  deps.lastTimeRef.current = null;
  deps.hoverLastUpdateTimeRef.current = 0;
  deps.setWorld(restored.world);
  return true;
};
