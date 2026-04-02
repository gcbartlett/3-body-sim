import { evaluateEjection } from "./ejection";
import { velocityVerletStep } from "./integrators";
import type { SimParams, WorldState } from "./types";

const BASE_MAX_STEPS = 12;
const MAX_DT_SCALE = 6;
const SPEED_DT_LOG_MULTIPLIER = 2.3;
const SPEED_LOG_BASELINE = 1;
const MAX_STEPS_PER_FRAME_CAP = 240;
const STEP_TIME_INVARIANT_EPSILON = 1e-12;

type AdvanceWorldStepArgs = {
  currentWorld: WorldState;
  currentParams: SimParams;
  dtReal: number;
  accumulator: number;
  simStepCounter: number;
  applyDissolutionProgress: (world: WorldState, params: SimParams, dt: number) => WorldState;
};

export type AdvanceWorldStepResult = {
  nextWorld: WorldState;
  nextAccumulator: number;
  nextSimStepCounter: number;
  stepsAdvanced: number;
  worldChanged: boolean;
};

const logStepTimeInvariantWarning = (payload: Record<string, unknown>): void => {
  console.warn("[sim.warn]", payload);
};

const computeSteppingPolicy = (params: SimParams) => {
  const rate = params.speed;
  const dtScale =
    rate <= 1
      ? 1
      : Math.min(
          MAX_DT_SCALE,
          1 + Math.log10(Math.max(SPEED_LOG_BASELINE, rate)) * SPEED_DT_LOG_MULTIPLIER,
        );
  const effectiveDt = params.dt * dtScale;
  const maxStepsThisFrame = Math.max(
    BASE_MAX_STEPS,
    Math.min(MAX_STEPS_PER_FRAME_CAP, Math.floor(BASE_MAX_STEPS + 20 * Math.sqrt(rate))),
  );
  return { rate, effectiveDt, maxStepsThisFrame };
};

export const effectiveSimulationDt = (params: SimParams): number =>
  computeSteppingPolicy(params).effectiveDt;

export const advanceRunningWorldStep = ({
  currentWorld,
  currentParams,
  dtReal,
  accumulator,
  simStepCounter,
  applyDissolutionProgress,
}: AdvanceWorldStepArgs): AdvanceWorldStepResult => {
  if (!currentWorld.isRunning) {
    return {
      nextWorld: currentWorld,
      nextAccumulator: accumulator,
      nextSimStepCounter: simStepCounter,
      stepsAdvanced: 0,
      worldChanged: false,
    };
  }

  const policy = computeSteppingPolicy(currentParams);
  if (policy.effectiveDt <= STEP_TIME_INVARIANT_EPSILON) {
    logStepTimeInvariantWarning({
      event: "sim.non_positive_effective_dt",
      effectiveDt: policy.effectiveDt,
      paramsDt: currentParams.dt,
      paramsSpeed: currentParams.speed,
      accumulator,
      dtReal,
      simStepCounter,
    });
  }
  const stepParams = { ...currentParams, dt: policy.effectiveDt };

  let nextWorld = currentWorld;
  let nextAccumulator = accumulator + dtReal * policy.rate;
  let nextSimStepCounter = simStepCounter;
  let stepCount = 0;

  while (nextAccumulator >= policy.effectiveDt && stepCount < policy.maxStepsThisFrame) {
    const steppedBodies = velocityVerletStep(nextWorld.bodies, stepParams);
    ++nextSimStepCounter;
    const nextElapsedTime = nextWorld.elapsedTime + policy.effectiveDt;

    nextWorld = {
      ...nextWorld,
      bodies: steppedBodies,
      elapsedTime: nextElapsedTime,
    };
    const ejection = evaluateEjection(nextWorld, stepParams);
    nextWorld = {
      ...nextWorld,
      ejectionCounterById: ejection.ejectionCounterById,
      ejectedBodyId: ejection.ejectedBodyId,
      ejectedBodyIds: ejection.ejectedBodyIds,
      isRunning: ejection.isRunning,
    };
    nextWorld = applyDissolutionProgress(nextWorld, stepParams, policy.effectiveDt);
    nextAccumulator -= policy.effectiveDt;
    ++stepCount;
    if (!nextWorld.isRunning) {
      break;
    }
  }

  if (stepCount > 0) {
    const elapsedDelta = nextWorld.elapsedTime - currentWorld.elapsedTime;
    if (Math.abs(elapsedDelta) <= STEP_TIME_INVARIANT_EPSILON) {
      logStepTimeInvariantWarning({
        event: "sim.step_advanced_without_time_delta",
        effectiveDt: policy.effectiveDt,
        paramsDt: currentParams.dt,
        paramsSpeed: currentParams.speed,
        accumulatorBefore: accumulator,
        accumulatorAfter: nextAccumulator,
        dtReal,
        stepCount,
        simStepBefore: simStepCounter,
        simStepAfter: nextSimStepCounter,
        elapsedBefore: currentWorld.elapsedTime,
        elapsedAfter: nextWorld.elapsedTime,
      });
    }
  }

  const maxBacklog = policy.effectiveDt * policy.maxStepsThisFrame;
  if (nextAccumulator > maxBacklog) {
    nextAccumulator = maxBacklog;
  }

  return {
    nextWorld,
    nextAccumulator,
    nextSimStepCounter,
    stepsAdvanced: stepCount,
    worldChanged: nextWorld !== currentWorld,
  };
};
