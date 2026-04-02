import { useCallback, useEffect, useEffectEvent, useRef, type RefObject } from "react";
import { type Camera } from "./camera";
import {
  captureSnapshot,
  getHistorySnapshotCount,
  pushSnapshot,
  type SimulationHistory,
} from "./simulationHistory";
import {
  runSimulationFrame,
  type SimulationFrameResult,
  type TrailDerivationCache,
} from "./simulationFrame";
import type { LockMode, SimParams, WorldState } from "./types";
import { perfMonitor } from "../perf/perfMonitor";

const DEFAULT_REACT_WORLD_PUBLISH_HZ = 15;
const DEFAULT_REACT_WORLD_PUBLISH_INTERVAL_MS = 1000 / DEFAULT_REACT_WORLD_PUBLISH_HZ;
const STEP_TIME_INVARIANT_EPSILON = 1e-12;

const logStepTimeInvariantWarning = (payload: Record<string, unknown>): void => {
  console.warn("[sim.warn]", payload);
};

type Viewport = {
  width: number;
  height: number;
};

type UseSimulationLoopArgs = {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  viewport: Viewport;
  runtime: {
    isRunning: boolean;
    lockMode: LockMode;
    manualPanZoom: boolean;
    historyMaxSteps: number;
    topOverlayInsetPx: number;
    showOriginMarker: boolean;
    showGrid: boolean;
    showCenterOfMass: boolean;
    reactWorldPublishIntervalMs?: number;
  };
  refs: {
    worldRef: RefObject<WorldState>;
    paramsRef: RefObject<SimParams>;
    cameraRef: RefObject<Camera>;
    trailDerivationCacheRef: RefObject<TrailDerivationCache | null>;
    rafRef: RefObject<number | null>;
    lastTimeRef: RefObject<number | null>;
    accumulatorRef: RefObject<number>;
    forceFastZoomInFramesRef: RefObject<number>;
    simStepCounterRef: RefObject<number>;
    historyRef: RefObject<SimulationHistory>;
    onHistoryChanged?: (depth: number) => void;
  };
  hover: {
    hoverBodyIdRef: RefObject<string | null>;
    hoverLastUpdateTimeRef: RefObject<number>;
    refreshHoverTooltipForBodyId: (bodyId: string) => void;
  };
  setWorld: (world: WorldState) => void;
};

type ApplySimulationFrameResultArgs = {
  frameTime: number;
  currentWorld: WorldState;
  frameResult: SimulationFrameResult;
  reactWorldPublishIntervalMs?: number;
  refs: {
    accumulatorRef: RefObject<number>;
    simStepCounterRef: RefObject<number>;
    cameraRef: RefObject<Camera>;
    trailDerivationCacheRef: RefObject<TrailDerivationCache | null>;
    forceFastZoomInFramesRef: RefObject<number>;
    hoverLastUpdateTimeRef: RefObject<number>;
    worldRef: RefObject<WorldState>;
    lastWorldPublishTimeRef: RefObject<number>;
    historyRef: RefObject<SimulationHistory>;
    onHistoryChanged?: (depth: number) => void;
  };
  setWorld: (world: WorldState) => void;
};

export const applySimulationFrameResult = ({
  frameTime,
  currentWorld,
  frameResult,
  reactWorldPublishIntervalMs = DEFAULT_REACT_WORLD_PUBLISH_INTERVAL_MS,
  refs: {
    accumulatorRef,
    simStepCounterRef,
    cameraRef,
    trailDerivationCacheRef,
    forceFastZoomInFramesRef,
    hoverLastUpdateTimeRef,
    worldRef,
    lastWorldPublishTimeRef,
    historyRef,
    onHistoryChanged,
  },
  setWorld,
}: ApplySimulationFrameResultArgs): void => {
  // Discard results from a frame computed against an outdated world snapshot.
  if (worldRef.current !== currentWorld) {
    return;
  }

  if (frameResult.stepsAdvanced > 0) {
    const elapsedDelta = frameResult.nextWorld.elapsedTime - currentWorld.elapsedTime;
    const stepDelta = frameResult.nextSimStepCounter - simStepCounterRef.current;
    if (Math.abs(elapsedDelta) <= STEP_TIME_INVARIANT_EPSILON) {
      logStepTimeInvariantWarning({
        event: "sim.frame_step_without_elapsed_delta",
        stepsAdvanced: frameResult.stepsAdvanced,
        stepDelta,
        elapsedDelta,
        simStepBefore: simStepCounterRef.current,
        simStepAfter: frameResult.nextSimStepCounter,
        elapsedBefore: currentWorld.elapsedTime,
        elapsedAfter: frameResult.nextWorld.elapsedTime,
        currentWorldRunning: currentWorld.isRunning,
        nextWorldRunning: frameResult.nextWorld.isRunning,
      });
    }
    perfMonitor.measure("history.captureAndPush", () => {
      pushSnapshot(
        historyRef,
        captureSnapshot({
          world: currentWorld,
          accumulator: accumulatorRef.current,
          simStepCounter: simStepCounterRef.current,
          forceFastZoomInFrames: forceFastZoomInFramesRef.current,
        }),
      );
    });
    onHistoryChanged?.(getHistorySnapshotCount(historyRef.current));
    perfMonitor.incrementCounter("history.onHistoryChanged.calls");
  }
  accumulatorRef.current = frameResult.nextAccumulator;
  simStepCounterRef.current = frameResult.nextSimStepCounter;
  cameraRef.current = frameResult.nextCamera;
  trailDerivationCacheRef.current = frameResult.nextTrailDerivationCache;
  forceFastZoomInFramesRef.current = frameResult.nextForceFastZoomInFrames;
  hoverLastUpdateTimeRef.current = frameResult.nextHoverLastUpdateTime;
  if (frameResult.worldChanged) {
    const nextWorld = frameResult.nextWorld;
    worldRef.current = nextWorld;
    const runStateChanged = currentWorld.isRunning !== nextWorld.isRunning;
    const publishDue = frameTime - lastWorldPublishTimeRef.current >= reactWorldPublishIntervalMs;
    const shouldPublish = runStateChanged || !nextWorld.isRunning || publishDue;
    if (shouldPublish) {
      setWorld(nextWorld);
      lastWorldPublishTimeRef.current = frameTime;
      perfMonitor.incrementCounter("react.worldPublish.calls");
    } else {
      perfMonitor.incrementCounter("react.worldPublish.throttled");
    }
  }
};

export const shouldScheduleNextTick = ({
  isRunning,
  manualPanZoom,
  forceFastZoomInFrames,
}: {
  isRunning: boolean;
  manualPanZoom: boolean;
  forceFastZoomInFrames: number;
}): boolean => isRunning || (!manualPanZoom && forceFastZoomInFrames > 0);

type UseSimulationLoopResult = {
  requestRender: () => void;
};

export const useSimulationLoop = ({
  canvasRef,
  viewport,
  runtime: {
    isRunning,
    lockMode,
    manualPanZoom,
    historyMaxSteps,
    topOverlayInsetPx,
    showOriginMarker,
    showGrid,
    showCenterOfMass,
    reactWorldPublishIntervalMs,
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
    onHistoryChanged,
  },
  hover: { hoverBodyIdRef, hoverLastUpdateTimeRef, refreshHoverTooltipForBodyId },
  setWorld,
}: UseSimulationLoopArgs): UseSimulationLoopResult => {
  const tickRef = useRef((time: number) => {
    void time;
  });
  const lastWorldPublishTimeRef = useRef(-Infinity);

  const scheduleFrame = useCallback(() => {
    if (rafRef.current !== null) {
      return;
    }
    rafRef.current = requestAnimationFrame((time) => tickRef.current(time));
  }, [rafRef]);

  const requestRender = useCallback(() => {
    perfMonitor.incrementCounter("raf.requestRender.calls");
    scheduleFrame();
  }, [scheduleFrame]);

  const onHoverRefreshEvent = useEffectEvent((bodyId: string) => {
    refreshHoverTooltipForBodyId(bodyId);
  });

  useEffect(() => {
    // noinspection UnnecessaryLocalVariableJS
    const tick = (time: number) => {
      rafRef.current = null;
      const frameStart = performance.now();
      const canvas = canvasRef.current;
      if (!canvas) {
        perfMonitor.incrementCounter("raf.skip.noCanvas");
        scheduleFrame();
        return;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        perfMonitor.incrementCounter("raf.skip.noContext");
        scheduleFrame();
        return;
      }

      const currentWorld = worldRef.current;
      const currentParams = paramsRef.current;
      const previous = lastTimeRef.current ?? time;
      const dtReal = (time - previous) / 1000;
      lastTimeRef.current = time;

      const frameResult = runSimulationFrame({
        ctx,
        time,
        dtReal,
        viewport,
        runtime: {
          lockMode,
          manualPanZoom,
          maxTrailPointsPerBody: historyMaxSteps,
          topOverlayInsetPx,
          showOriginMarker,
          showGrid,
          showCenterOfMass,
        },
        frameState: {
          world: currentWorld,
          params: currentParams,
          camera: cameraRef.current,
          history: historyRef.current,
          trailDerivationCache: trailDerivationCacheRef.current,
          accumulator: accumulatorRef.current,
          simStepCounter: simStepCounterRef.current,
          forceFastZoomInFrames: forceFastZoomInFramesRef.current,
        },
        hover: {
          hoverBodyId: hoverBodyIdRef.current,
          hoverLastUpdateTime: hoverLastUpdateTimeRef.current,
          onHoverRefresh: onHoverRefreshEvent,
        },
      });
      applySimulationFrameResult({
        frameTime: time,
        currentWorld,
        frameResult,
        reactWorldPublishIntervalMs,
        refs: {
          accumulatorRef,
          simStepCounterRef,
          cameraRef,
          trailDerivationCacheRef,
          forceFastZoomInFramesRef,
          hoverLastUpdateTimeRef,
          worldRef,
          lastWorldPublishTimeRef,
          historyRef,
          onHistoryChanged,
        },
        setWorld,
      });
      perfMonitor.recordDuration("raf.tick.total", performance.now() - frameStart);
      perfMonitor.incrementCounter("raf.tick.calls");

      const shouldContinueWhilePaused = shouldScheduleNextTick({
        isRunning: worldRef.current.isRunning,
        manualPanZoom,
        forceFastZoomInFrames: forceFastZoomInFramesRef.current,
      });
      if (shouldContinueWhilePaused) {
        scheduleFrame();
      } else {
        perfMonitor.incrementCounter("raf.tick.idleStops");
      }
    };

    tickRef.current = tick;
    scheduleFrame();
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- RefObject params are stable identities; effect should react only to runtime flags/viewport/setWorld.
  }, [
    lockMode,
    manualPanZoom,
    historyMaxSteps,
    reactWorldPublishIntervalMs,
    showCenterOfMass,
    showGrid,
    showOriginMarker,
    topOverlayInsetPx,
    isRunning,
    viewport,
    setWorld,
  ]);

  return {
    requestRender,
  };
};
