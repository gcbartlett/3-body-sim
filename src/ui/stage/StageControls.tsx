import { memo, useEffect, useRef, type PointerEvent } from "react";
import {
  HOLD_ACCELERATION_TICK_MS,
  HOLD_REPEAT_DELAY_MS,
  IDLE_STEP_ACCELERATION,
  MICRO_STEP_REPEAT_INTERVAL_MS,
  repeatBurstForHoldDuration,
  type StepAccelerationDirection,
  type StepAccelerationState,
} from "../stepAcceleration";
import { useStableCallback } from "../useStableCallback";

type StageControlsProps = {
  runButtonLabel: string;
  runButtonTooltip: string;
  onStartPause: () => void;
  onReset: () => void;
  onFrameAdvance: () => void;
  onMicroStep: () => void;
  onFrameRewind: () => void;
  canFrameRewind: boolean;
  historySnapshotCount: number;
  historyMaxSteps: number;
  historyEstimatedBytes: number;
  onStepAccelerationChange?: (next: StepAccelerationState) => void;
  ejectedBodyId: string | null;
  latestEjectedLabel: string | null;
  dissolutionJustDetected: boolean;
};

type HoldStopReason = "pointer-up" | "pointer-leave" | "pointer-cancel" | "cleanup";

const FRAME_REWIND_BUTTON_TOOLTIP =
  "Rewind simulation to the previous frame boundary.\n" +
  "Hold to accelerate.\n" +
  "Hotkey: Left Arrow.";
const FRAME_ADVANCE_BUTTON_TOOLTIP =
  "Advance simulation to the next frame boundary.\n" +
  "Hold to accelerate.\n" +
  "Hotkey: Right Arrow.";
const MICRO_STEP_BUTTON_TOOLTIP =
  "Advance simulation by one micro-step.\n" + "Hold to repeat.\n" + "Hotkey: Ctrl + Right Arrow.";

export const burstCountForPointerHold = (holdDurationMs: number): number =>
  repeatBurstForHoldDuration(holdDurationMs);

export const shouldKeepClickSuppressionAfterStop = (reason: HoldStopReason): boolean =>
  reason === "pointer-up";

export const blurStageControlButtonOnPointerUp = (
  event: Pick<PointerEvent<HTMLButtonElement>, "currentTarget">,
): void => {
  event.currentTarget.blur();
};

const formatEstimatedMemory = (bytes: number): string => {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const BackIcon = () => (
  <svg className="stage-control-svg" viewBox="0 0 24 24" aria-hidden="true">
    <line x1="6.1" y1="5.2" x2="6.1" y2="18.8" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
    <polygon points="18.2,4.4 7.2,12 18.2,19.6" fill="currentColor" />
  </svg>
);

const StepIcon = () => (
  <svg className="stage-control-svg" viewBox="0 0 24 24" aria-hidden="true">
    <polygon points="5.8,4.4 16.8,12 5.8,19.6" fill="currentColor" />
    <line x1="17.9" y1="5.2" x2="17.9" y2="18.8" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
  </svg>
);

const MicroStepIcon = () => (
  <svg className="stage-control-svg" viewBox="0 0 24 24" aria-hidden="true">
    <polygon points="10,6 18,12 10,18" fill="currentColor" />
    <line x1="6" y1="5.5" x2="6" y2="18.5" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
  </svg>
);

const PlayIcon = () => (
  <svg className="stage-control-svg" viewBox="0 0 24 24" aria-hidden="true">
    <polygon points="6.3,4.2 19.7,12 6.3,19.8" fill="currentColor" />
  </svg>
);

const PauseIcon = () => (
  <svg className="stage-control-svg" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="6" y="4.4" width="5.1" height="15.2" fill="currentColor" />
    <rect x="12.9" y="4.4" width="5.1" height="15.2" fill="currentColor" />
  </svg>
);

const ResetIcon = () => (
  <svg className="stage-control-svg" viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M20 4v5h-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M20 9a8 8 0 1 0 1.2 5.2"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

type StageControlButtonsProps = Pick<
  StageControlsProps,
  | "runButtonLabel"
  | "runButtonTooltip"
  | "onStartPause"
  | "onReset"
  | "onFrameAdvance"
  | "onMicroStep"
  | "onFrameRewind"
  | "canFrameRewind"
  | "onStepAccelerationChange"
>;

const StageControlButtons = memo(function StageControlButtonsComponent({
  runButtonLabel,
  runButtonTooltip,
  onStartPause,
  onReset,
  onFrameAdvance,
  onMicroStep,
  onFrameRewind,
  canFrameRewind,
  onStepAccelerationChange,
}: StageControlButtonsProps) {
  const holdIntervalIdRef = useRef<number | null>(null);
  const holdStartedAtRef = useRef<number | null>(null);
  const holdActionRef = useRef<(() => void) | null>(null);
  const holdRequiresBackGuardRef = useRef(false);
  const microStepHoldDelayTimeoutIdRef = useRef<number | null>(null);
  const microStepHoldIntervalIdRef = useRef<number | null>(null);
  const microStepHoldActiveRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const canFrameRewindRef = useRef(canFrameRewind);

  useEffect(() => {
    canFrameRewindRef.current = canFrameRewind;
  }, [canFrameRewind]);

  const stopHold = (reason: HoldStopReason) => {
    if (holdIntervalIdRef.current !== null) {
      window.clearInterval(holdIntervalIdRef.current);
      holdIntervalIdRef.current = null;
    }
    holdStartedAtRef.current = null;
    holdActionRef.current = null;
    holdRequiresBackGuardRef.current = false;
    if (!shouldKeepClickSuppressionAfterStop(reason)) {
      suppressNextClickRef.current = false;
    }
    onStepAccelerationChange?.(IDLE_STEP_ACCELERATION);
  };

  const stopMicroStepHold = (reason: HoldStopReason) => {
    if (microStepHoldDelayTimeoutIdRef.current !== null) {
      window.clearTimeout(microStepHoldDelayTimeoutIdRef.current);
      microStepHoldDelayTimeoutIdRef.current = null;
    }
    if (microStepHoldIntervalIdRef.current !== null) {
      window.clearInterval(microStepHoldIntervalIdRef.current);
      microStepHoldIntervalIdRef.current = null;
    }
    microStepHoldActiveRef.current = false;
    if (!shouldKeepClickSuppressionAfterStop(reason)) {
      suppressNextClickRef.current = false;
    }
  };

  useEffect(
    () => () => {
      if (holdIntervalIdRef.current !== null) {
        window.clearInterval(holdIntervalIdRef.current);
        holdIntervalIdRef.current = null;
      }
      holdStartedAtRef.current = null;
      holdActionRef.current = null;
      holdRequiresBackGuardRef.current = false;
      if (microStepHoldDelayTimeoutIdRef.current !== null) {
        window.clearTimeout(microStepHoldDelayTimeoutIdRef.current);
        microStepHoldDelayTimeoutIdRef.current = null;
      }
      if (microStepHoldIntervalIdRef.current !== null) {
        window.clearInterval(microStepHoldIntervalIdRef.current);
        microStepHoldIntervalIdRef.current = null;
      }
      microStepHoldActiveRef.current = false;
      suppressNextClickRef.current = false;
      onStepAccelerationChange?.(IDLE_STEP_ACCELERATION);
    },
    [onStepAccelerationChange],
  );

  const runBurstAction = (action: () => void, burstCount: number) => {
    for (let i = 0; i < burstCount; ++i) {
      action();
    }
  };

  const startHold = (action: () => void, direction: StepAccelerationDirection) => {
    const requiresBackGuard = direction === "backward";
    if (requiresBackGuard && !canFrameRewindRef.current) {
      return;
    }

    stopHold("cleanup");
    stopMicroStepHold("cleanup");
    suppressNextClickRef.current = true;
    holdStartedAtRef.current = performance.now();
    holdActionRef.current = action;
    holdRequiresBackGuardRef.current = requiresBackGuard;
    runBurstAction(action, 1);
    onStepAccelerationChange?.({
      source: "pointer",
      direction,
      burst: 1,
      active: true,
    });

    holdIntervalIdRef.current = window.setInterval(() => {
      const activeAction = holdActionRef.current;
      if (!activeAction || holdStartedAtRef.current === null) {
        return;
      }
      if (holdRequiresBackGuardRef.current && !canFrameRewindRef.current) {
        stopHold("cleanup");
        return;
      }
      const holdDurationMs = Math.max(0, performance.now() - holdStartedAtRef.current);
      const burst = burstCountForPointerHold(holdDurationMs);
      if (burst === 0) {
        return;
      }
      runBurstAction(activeAction, burst);
      onStepAccelerationChange?.({
        source: "pointer",
        direction,
        burst,
        active: true,
      });
    }, HOLD_ACCELERATION_TICK_MS);
  };

  const startMicroStepHold = () => {
    if (microStepHoldActiveRef.current) {
      return;
    }
    stopHold("cleanup");
    stopMicroStepHold("cleanup");
    suppressNextClickRef.current = true;
    microStepHoldActiveRef.current = true;
    onMicroStep();
    microStepHoldDelayTimeoutIdRef.current = window.setTimeout(() => {
      microStepHoldDelayTimeoutIdRef.current = null;
      if (!microStepHoldActiveRef.current) {
        return;
      }
      onMicroStep();
      microStepHoldIntervalIdRef.current = window.setInterval(() => {
        if (!microStepHoldActiveRef.current) {
          return;
        }
        onMicroStep();
      }, MICRO_STEP_REPEAT_INTERVAL_MS);
    }, HOLD_REPEAT_DELAY_MS);
  };

  const handleFrameRewindClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    onFrameRewind();
  };

  const handleFrameAdvanceClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    onFrameAdvance();
  };

  const handleMicroStepClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    onMicroStep();
  };

  const handlePointerDownFrameRewind = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return;
    }
    startHold(onFrameRewind, "backward");
  };

  const handlePointerDownFrameAdvance = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return;
    }
    startHold(onFrameAdvance, "forward");
  };

  const handlePointerDownMicroStep = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return;
    }
    startMicroStepHold();
  };

  const runIcon = runButtonLabel === "Pause" ? <PauseIcon /> : <PlayIcon />;
  const runLabel = runButtonLabel.toUpperCase();

  return (
    <div className="button-row">
      <button
        onClick={handleFrameRewindClick}
        onPointerDown={handlePointerDownFrameRewind}
        onPointerUp={(event) => {
          stopHold("pointer-up");
          blurStageControlButtonOnPointerUp(event);
        }}
        onPointerLeave={() => stopHold("pointer-leave")}
        onPointerCancel={() => stopHold("pointer-cancel")}
        disabled={!canFrameRewind}
        title={FRAME_REWIND_BUTTON_TOOLTIP}
      >
        <span className="stage-control-icon">
          <BackIcon />
        </span>
        <span className="stage-control-label">REW</span>
      </button>
      <button
        onClick={onStartPause}
        onPointerUp={blurStageControlButtonOnPointerUp}
        title={runButtonTooltip}
      >
        <span className="stage-control-icon">{runIcon}</span>
        <span className="stage-control-label">{runLabel}</span>
      </button>
      <button
        onClick={handleFrameAdvanceClick}
        onPointerDown={handlePointerDownFrameAdvance}
        onPointerUp={(event) => {
          stopHold("pointer-up");
          blurStageControlButtonOnPointerUp(event);
        }}
        onPointerLeave={() => stopHold("pointer-leave")}
        onPointerCancel={() => stopHold("pointer-cancel")}
        title={FRAME_ADVANCE_BUTTON_TOOLTIP}
      >
        <span className="stage-control-icon">
          <StepIcon />
        </span>
        <span className="stage-control-label">FWD</span>
      </button>
      <button
        onClick={handleMicroStepClick}
        onPointerDown={handlePointerDownMicroStep}
        onPointerUp={(event) => {
          stopMicroStepHold("pointer-up");
          blurStageControlButtonOnPointerUp(event);
        }}
        onPointerLeave={() => stopMicroStepHold("pointer-leave")}
        onPointerCancel={() => stopMicroStepHold("pointer-cancel")}
        title={MICRO_STEP_BUTTON_TOOLTIP}
      >
        <span className="stage-control-icon">
          <MicroStepIcon />
        </span>
        <span className="stage-control-label">STEP</span>
      </button>
      <button
        onClick={onReset}
        onPointerUp={blurStageControlButtonOnPointerUp}
        title="Reset to current initial conditions and clear rewind history."
      >
        <span className="stage-control-icon">
          <ResetIcon />
        </span>
        <span className="stage-control-label">RESET</span>
      </button>
    </div>
  );
});
StageControlButtons.displayName = "StageControlButtons";

type StageHistoryLiveProps = Pick<
  StageControlsProps,
  "historySnapshotCount" | "historyMaxSteps" | "historyEstimatedBytes"
>;

const StageHistoryLive = memo(function StageHistoryLiveComponent({
  historySnapshotCount,
  historyMaxSteps,
  historyEstimatedBytes,
}: StageHistoryLiveProps) {
  const historyFillRatio =
    historyMaxSteps > 0 ? Math.max(0, Math.min(1, historySnapshotCount / historyMaxSteps)) : 0;
  const historyFillPercent = `${historyFillRatio * 100}%`;

  return (
    <div className="stage-history-controls">
      <div
        className="stage-history-buffer"
        title={`History buffer usage: ${historySnapshotCount}/${historyMaxSteps} snapshots`}
      >
        <div className="stage-history-buffer-fill" style={{ width: historyFillPercent }} />
      </div>
      <p className="stage-history-metrics">
        {historySnapshotCount}/{historyMaxSteps} snapshots, ~{formatEstimatedMemory(historyEstimatedBytes)}
      </p>
    </div>
  );
});
StageHistoryLive.displayName = "StageHistoryLive";

type StageWarningsProps = Pick<
  StageControlsProps,
  "ejectedBodyId" | "latestEjectedLabel" | "dissolutionJustDetected"
>;

const StageWarnings = memo(function StageWarningsComponent({
  ejectedBodyId,
  latestEjectedLabel,
  dissolutionJustDetected,
}: StageWarningsProps) {
  return (
  <>
    {ejectedBodyId && (
      <p className="warning">
        Paused: {latestEjectedLabel ?? ejectedBodyId} newly ejected from system.
      </p>
    )}
    {dissolutionJustDetected && <p className="warning">Paused: system dissolved.</p>}
  </>
  );
});
StageWarnings.displayName = "StageWarnings";

const StageControlsComponent = ({
  runButtonLabel,
  runButtonTooltip,
  onStartPause,
  onReset,
  onFrameAdvance,
  onMicroStep,
  onFrameRewind,
  canFrameRewind,
  historySnapshotCount,
  historyMaxSteps,
  historyEstimatedBytes,
  onStepAccelerationChange,
  ejectedBodyId,
  latestEjectedLabel,
  dissolutionJustDetected,
}: StageControlsProps) => {
  const onStartPauseStable = useStableCallback(onStartPause);
  const onResetStable = useStableCallback(onReset);
  const onFrameAdvanceStable = useStableCallback(onFrameAdvance);
  const onMicroStepStable = useStableCallback(onMicroStep);
  const onFrameRewindStable = useStableCallback(onFrameRewind);

  return (
    <div className="stage-controls">
      <StageControlButtons
        runButtonLabel={runButtonLabel}
        runButtonTooltip={runButtonTooltip}
        onStartPause={onStartPauseStable}
        onReset={onResetStable}
        onFrameAdvance={onFrameAdvanceStable}
        onMicroStep={onMicroStepStable}
        onFrameRewind={onFrameRewindStable}
        canFrameRewind={canFrameRewind}
        onStepAccelerationChange={onStepAccelerationChange}
      />
      <StageHistoryLive
        historySnapshotCount={historySnapshotCount}
        historyMaxSteps={historyMaxSteps}
        historyEstimatedBytes={historyEstimatedBytes}
      />
      <StageWarnings
        ejectedBodyId={ejectedBodyId}
        latestEjectedLabel={latestEjectedLabel}
        dissolutionJustDetected={dissolutionJustDetected}
      />
    </div>
  );
};

export const StageControls = memo(StageControlsComponent);
StageControls.displayName = "StageControls";
