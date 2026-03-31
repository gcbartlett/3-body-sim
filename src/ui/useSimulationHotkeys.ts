import { useEffect, useEffectEvent, useRef } from "react";
import {
  HOLD_ACCELERATION_TICK_MS,
  HOLD_REPEAT_DELAY_MS,
  IDLE_STEP_ACCELERATION,
  MICRO_STEP_REPEAT_INTERVAL_MS,
  repeatBurstForHoldDuration,
  type StepAccelerationDirection,
  type StepAccelerationState,
} from "./stepAcceleration";

type UseSimulationHotkeysParams = {
  onEscape: () => void;
  onIncreaseRate: () => void;
  onDecreaseRate: () => void;
  onCycleLockMode: () => void;
  onTogglePause: () => void;
  onToggleGrid: () => void;
  onToggleCenterOfMass: () => void;
  onToggleOriginMarker: () => void;
  onFrameAdvance: () => void;
  onMicroStep: () => void;
  onFrameRewind: () => void;
  canFrameRewind: boolean;
  onStepAccelerationChange?: (next: StepAccelerationState) => void;
};

type KeyboardHotkeyEvent = Pick<KeyboardEvent, "key" | "code" | "repeat">;

const isNonRepeatingCodeHotkey = (
  e: Pick<KeyboardEvent, "code" | "repeat">,
  code: KeyboardEvent["code"],
): boolean => e.code === code && !e.repeat;

const isNonRepeatingLetterHotkey = (
  e: Pick<KeyboardEvent, "key" | "repeat">,
  letter: string,
): boolean => e.key.toLowerCase() === letter && !e.repeat;

export const shouldTogglePauseFromHotkey = (
  e: Pick<KeyboardEvent, "code" | "repeat">,
): boolean => isNonRepeatingCodeHotkey(e, "Space");

export const shouldCycleLockModeFromHotkey = (
  e: Pick<KeyboardEvent, "key" | "repeat">,
): boolean => isNonRepeatingLetterHotkey(e, "l");

export const shouldToggleGridFromHotkey = (
  e: Pick<KeyboardEvent, "key" | "repeat">,
): boolean => isNonRepeatingLetterHotkey(e, "g");

export const shouldToggleCenterOfMassFromHotkey = (
  e: Pick<KeyboardEvent, "key" | "repeat">,
): boolean => isNonRepeatingLetterHotkey(e, "c");

export const shouldToggleOriginMarkerFromHotkey = (
  e: Pick<KeyboardEvent, "key" | "repeat">,
): boolean => isNonRepeatingLetterHotkey(e, "o");

export const shouldIncreaseRateFromHotkey = (e: KeyboardHotkeyEvent): boolean =>
  e.key === "+" || e.key === "=" || e.code === "NumpadAdd";

export const shouldDecreaseRateFromHotkey = (e: KeyboardHotkeyEvent): boolean =>
  e.key === "-" || e.key === "_" || e.code === "NumpadSubtract";

export const shouldFrameAdvanceFromHotkey = (e: KeyboardHotkeyEvent): boolean =>
  e.key === "ArrowRight";

export const shouldFrameRewindFromHotkey = (e: KeyboardHotkeyEvent): boolean =>
  e.key === "ArrowLeft";

export const shouldMicroStepFromHotkey = (
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "repeat">,
): boolean => e.key === "ArrowRight" && e.ctrlKey && !e.metaKey && !e.altKey;

export const shouldStopMicroStepHoldOnKeyUp = (
  e: Pick<KeyboardEvent, "key">,
): boolean => e.key === "ArrowRight" || e.key === "Control";

type HotkeyHandlers = Omit<UseSimulationHotkeysParams, "canFrameRewind">;

type FrameRewindBurstInput = {
  repeat: boolean;
  holdDurationMs: number;
};

export const frameRewindBurstForHold = ({ repeat, holdDurationMs }: FrameRewindBurstInput): number => {
  if (!repeat) {
    return 1;
  }
  return repeatBurstForHoldDuration(holdDurationMs);
};

type DispatchSimulationHotkeyOptions = {
  canFrameRewind: boolean;
  frameAdvanceBurst?: number;
  frameRewindBurst?: number;
};

export const dispatchSimulationHotkeyAction = (
  e: Pick<KeyboardEvent, "key" | "code" | "repeat" | "preventDefault">,
  handlers: HotkeyHandlers,
  { canFrameRewind, frameAdvanceBurst = 1, frameRewindBurst = 1 }: DispatchSimulationHotkeyOptions,
): void => {
  if (shouldIncreaseRateFromHotkey(e)) {
    e.preventDefault();
    handlers.onIncreaseRate();
    return;
  }
  if (shouldDecreaseRateFromHotkey(e)) {
    e.preventDefault();
    handlers.onDecreaseRate();
    return;
  }
  if (shouldCycleLockModeFromHotkey(e)) {
    e.preventDefault();
    handlers.onCycleLockMode();
    return;
  }
  if (shouldTogglePauseFromHotkey(e)) {
    e.preventDefault();
    handlers.onTogglePause();
    return;
  }
  if (shouldToggleGridFromHotkey(e)) {
    e.preventDefault();
    handlers.onToggleGrid();
    return;
  }
  if (shouldToggleCenterOfMassFromHotkey(e)) {
    e.preventDefault();
    handlers.onToggleCenterOfMass();
    return;
  }
  if (shouldToggleOriginMarkerFromHotkey(e)) {
    e.preventDefault();
    handlers.onToggleOriginMarker();
    return;
  }
  if (shouldFrameAdvanceFromHotkey(e)) {
    e.preventDefault();
    for (let i = 0; i < frameAdvanceBurst; ++i) {
      handlers.onFrameAdvance();
    }
    return;
  }
  if (canFrameRewind && shouldFrameRewindFromHotkey(e)) {
    e.preventDefault();
    for (let i = 0; i < frameRewindBurst; ++i) {
      handlers.onFrameRewind();
    }
  }
};

export const useSimulationHotkeys = ({
  onEscape,
  onIncreaseRate,
  onDecreaseRate,
  onCycleLockMode,
  onTogglePause,
  onToggleGrid,
  onToggleCenterOfMass,
  onToggleOriginMarker,
  onFrameAdvance,
  onMicroStep,
  onFrameRewind,
  canFrameRewind,
  onStepAccelerationChange,
}: UseSimulationHotkeysParams) => {
  const holdStartedAtRef = useRef<number | null>(null);
  const holdIntervalIdRef = useRef<number | null>(null);
  const activeDirectionRef = useRef<StepAccelerationDirection | null>(null);
  const microStepHoldDelayTimeoutIdRef = useRef<number | null>(null);
  const microStepHoldIntervalIdRef = useRef<number | null>(null);
  const microStepHoldActiveRef = useRef(false);

  const runBurstStep = useEffectEvent((direction: StepAccelerationDirection, burst: number) => {
    if (direction === "forward") {
      for (let i = 0; i < burst; ++i) {
        onFrameAdvance();
      }
      return;
    }
    for (let i = 0; i < burst; ++i) {
      onFrameRewind();
    }
  });

  const emitAcceleration = useEffectEvent((next: StepAccelerationState) => {
    onStepAccelerationChange?.(next);
  });

  const stopStepHold = useEffectEvent(() => {
    if (holdIntervalIdRef.current !== null) {
      window.clearInterval(holdIntervalIdRef.current);
      holdIntervalIdRef.current = null;
    }
    holdStartedAtRef.current = null;
    activeDirectionRef.current = null;
    emitAcceleration(IDLE_STEP_ACCELERATION);
  });

  const stopMicroStepHold = useEffectEvent(() => {
    if (microStepHoldDelayTimeoutIdRef.current !== null) {
      window.clearTimeout(microStepHoldDelayTimeoutIdRef.current);
      microStepHoldDelayTimeoutIdRef.current = null;
    }
    if (microStepHoldIntervalIdRef.current !== null) {
      window.clearInterval(microStepHoldIntervalIdRef.current);
      microStepHoldIntervalIdRef.current = null;
    }
    microStepHoldActiveRef.current = false;
  });

  const startMicroStepHold = useEffectEvent(() => {
    if (microStepHoldActiveRef.current) {
      return;
    }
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
  });

  const startStepHold = useEffectEvent((direction: StepAccelerationDirection) => {
    if (direction === "backward" && !canFrameRewind) {
      return;
    }
    if (activeDirectionRef.current === direction) {
      return;
    }

    stopStepHold();
    activeDirectionRef.current = direction;
    holdStartedAtRef.current = performance.now();
    runBurstStep(direction, 1);
    emitAcceleration({
      source: "keyboard",
      direction,
      burst: 1,
      active: true,
    });

    holdIntervalIdRef.current = window.setInterval(() => {
      if (activeDirectionRef.current !== direction || holdStartedAtRef.current === null) {
        return;
      }
      if (direction === "backward" && !canFrameRewind) {
        stopStepHold();
        return;
      }
      const holdDurationMs = Math.max(0, performance.now() - holdStartedAtRef.current);
      const burst = repeatBurstForHoldDuration(holdDurationMs);
      if (burst === 0) {
        return;
      }
      runBurstStep(direction, burst);
      emitAcceleration({
        source: "keyboard",
        direction,
        burst,
        active: true,
      });
    }, HOLD_ACCELERATION_TICK_MS);
  });

  const onKeyDownEvent = useEffectEvent((e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const isEditable =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      Boolean(target?.isContentEditable);
    const isInteractive = Boolean(
      target?.closest("button, a[href], [role='button'], [role='link']"),
    );
    if (isEditable || isInteractive) {
      return;
    }

    if (shouldMicroStepFromHotkey(e)) {
      e.preventDefault();
      stopStepHold();
      startMicroStepHold();
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) {
      return;
    }

    if (e.key === "Escape") {
      stopStepHold();
      stopMicroStepHold();
      onEscape();
      return;
    }
    if (shouldFrameAdvanceFromHotkey(e)) {
      e.preventDefault();
      startStepHold("forward");
      return;
    }

    if (shouldFrameRewindFromHotkey(e)) {
      e.preventDefault();
      startStepHold("backward");
      return;
    }

    dispatchSimulationHotkeyAction(
      e,
      {
        onEscape,
        onIncreaseRate,
        onDecreaseRate,
        onCycleLockMode,
        onTogglePause,
        onToggleGrid,
        onToggleCenterOfMass,
        onToggleOriginMarker,
        onFrameAdvance,
        onMicroStep,
        onFrameRewind,
      },
      {
        canFrameRewind,
      },
    );
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => onKeyDownEvent(e);
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" && activeDirectionRef.current === "forward") {
        stopStepHold();
      }
      if (shouldStopMicroStepHoldOnKeyUp(e)) {
        stopMicroStepHold();
      }
      if (e.key === "ArrowLeft" && activeDirectionRef.current === "backward") {
        stopStepHold();
      }
    };
    const onWindowBlur = () => {
      stopStepHold();
      stopMicroStepHold();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onWindowBlur);
      stopStepHold();
      stopMicroStepHold();
    };
  }, []);
};
