import { describe, expect, it, vi } from "vitest";
import {
  dispatchSimulationHotkeyAction,
  frameRewindBurstForHold,
  shouldDecreaseRateFromHotkey,
  shouldCycleLockModeFromHotkey,
  shouldFrameAdvanceFromHotkey,
  shouldFrameRewindFromHotkey,
  shouldIncreaseRateFromHotkey,
  shouldMicroStepFromHotkey,
  shouldStopMicroStepHoldOnKeyUp,
  shouldToggleCenterOfMassFromHotkey,
  shouldToggleGridFromHotkey,
  shouldToggleOriginMarkerFromHotkey,
  shouldTogglePauseFromHotkey,
} from "~/src/ui/useSimulationHotkeys";
import {
  HOLD_REPEAT_DELAY_MS,
  MICRO_STEP_REPEAT_HZ,
  MICRO_STEP_REPEAT_INTERVAL_MS,
  repeatBurstForHoldDuration,
} from "~/src/ui/stepAcceleration";

describe("useSimulationHotkeys predicates", () => {
  it("treats Space and letter toggles as non-repeating hotkeys", () => {
    expect(shouldTogglePauseFromHotkey({ code: "Space", repeat: false })).toBe(true);
    expect(shouldTogglePauseFromHotkey({ code: "Space", repeat: true })).toBe(false);

    expect(shouldCycleLockModeFromHotkey({ key: "l", repeat: false })).toBe(true);
    expect(shouldCycleLockModeFromHotkey({ key: "L", repeat: false })).toBe(true);
    expect(shouldCycleLockModeFromHotkey({ key: "l", repeat: true })).toBe(false);

    expect(shouldToggleGridFromHotkey({ key: "g", repeat: false })).toBe(true);
    expect(shouldToggleGridFromHotkey({ key: "G", repeat: false })).toBe(true);
    expect(shouldToggleGridFromHotkey({ key: "g", repeat: true })).toBe(false);

    expect(shouldToggleCenterOfMassFromHotkey({ key: "c", repeat: false })).toBe(true);
    expect(shouldToggleCenterOfMassFromHotkey({ key: "C", repeat: false })).toBe(true);
    expect(shouldToggleCenterOfMassFromHotkey({ key: "c", repeat: true })).toBe(false);

    expect(shouldToggleOriginMarkerFromHotkey({ key: "o", repeat: false })).toBe(true);
    expect(shouldToggleOriginMarkerFromHotkey({ key: "O", repeat: false })).toBe(true);
    expect(shouldToggleOriginMarkerFromHotkey({ key: "o", repeat: true })).toBe(false);
  });

  it("allows repeat for +, -, and arrow-step hotkeys", () => {
    expect(shouldIncreaseRateFromHotkey({ key: "+", code: "Equal", repeat: false })).toBe(true);
    expect(shouldIncreaseRateFromHotkey({ key: "+", code: "Equal", repeat: true })).toBe(true);
    expect(shouldIncreaseRateFromHotkey({ key: "=", code: "Equal", repeat: true })).toBe(true);
    expect(shouldIncreaseRateFromHotkey({ key: "", code: "NumpadAdd", repeat: true })).toBe(true);

    expect(shouldDecreaseRateFromHotkey({ key: "-", code: "Minus", repeat: false })).toBe(true);
    expect(shouldDecreaseRateFromHotkey({ key: "-", code: "Minus", repeat: true })).toBe(true);
    expect(shouldDecreaseRateFromHotkey({ key: "_", code: "Minus", repeat: true })).toBe(true);
    expect(shouldDecreaseRateFromHotkey({ key: "", code: "NumpadSubtract", repeat: true })).toBe(true);

    expect(shouldFrameAdvanceFromHotkey({ key: "ArrowRight", code: "ArrowRight", repeat: false })).toBe(true);
    expect(shouldFrameAdvanceFromHotkey({ key: "ArrowRight", code: "ArrowRight", repeat: true })).toBe(true);
    expect(shouldFrameRewindFromHotkey({ key: "ArrowLeft", code: "ArrowLeft", repeat: false })).toBe(true);
    expect(shouldFrameRewindFromHotkey({ key: "ArrowLeft", code: "ArrowLeft", repeat: true })).toBe(true);
  });
});

describe("dispatchSimulationHotkeyAction", () => {
  const createHandlers = () => ({
    onEscape: vi.fn(),
    onIncreaseRate: vi.fn(),
    onDecreaseRate: vi.fn(),
    onCycleLockMode: vi.fn(),
    onTogglePause: vi.fn(),
    onToggleGrid: vi.fn(),
    onToggleCenterOfMass: vi.fn(),
    onToggleOriginMarker: vi.fn(),
    onFrameAdvance: vi.fn(),
    onMicroStep: vi.fn(),
    onFrameRewind: vi.fn(),
  });

  it("dispatches ArrowLeft to onFrameRewind when canFrameRewind is true", () => {
    const handlers = createHandlers();
    const preventDefault = vi.fn();

    dispatchSimulationHotkeyAction(
      { key: "ArrowLeft", code: "ArrowLeft", repeat: false, preventDefault },
      handlers,
      { canFrameRewind: true, frameRewindBurst: 1 },
    );

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(handlers.onFrameRewind).toHaveBeenCalledTimes(1);
    expect(handlers.onTogglePause).not.toHaveBeenCalled();
  });

  it("does not dispatch ArrowLeft when canFrameRewind is false", () => {
    const handlers = createHandlers();
    const preventDefault = vi.fn();

    dispatchSimulationHotkeyAction(
      { key: "ArrowLeft", code: "ArrowLeft", repeat: false, preventDefault },
      handlers,
      { canFrameRewind: false, frameRewindBurst: 1 },
    );

    expect(preventDefault).not.toHaveBeenCalled();
    expect(handlers.onFrameRewind).not.toHaveBeenCalled();
    expect(handlers.onTogglePause).not.toHaveBeenCalled();
  });

  it("keeps running-state hotkey path atomic by invoking frame-rewind, not pause", () => {
    const handlers = createHandlers();
    const preventDefault = vi.fn();

    dispatchSimulationHotkeyAction(
      { key: "ArrowLeft", code: "ArrowLeft", repeat: true, preventDefault },
      handlers,
      { canFrameRewind: true, frameRewindBurst: 4 },
    );

    expect(handlers.onFrameRewind).toHaveBeenCalledTimes(4);
    expect(handlers.onTogglePause).not.toHaveBeenCalled();
  });

  it("dispatches ArrowRight burst count using the same acceleration profile", () => {
    const handlers = createHandlers();
    const preventDefault = vi.fn();

    dispatchSimulationHotkeyAction(
      { key: "ArrowRight", code: "ArrowRight", repeat: true, preventDefault },
      handlers,
      { canFrameRewind: true, frameAdvanceBurst: 4, frameRewindBurst: 1 },
    );

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(handlers.onFrameAdvance).toHaveBeenCalledTimes(4);
    expect(handlers.onFrameRewind).not.toHaveBeenCalled();
  });
});

describe("frameRewindBurstForHold", () => {
  it("escalates burst size as hold duration increases", () => {
    expect(frameRewindBurstForHold({ repeat: false, holdDurationMs: 0 })).toBe(1);
    expect(frameRewindBurstForHold({ repeat: true, holdDurationMs: 100 })).toBe(0);
    expect(frameRewindBurstForHold({ repeat: true, holdDurationMs: 500 })).toBe(1);
    expect(frameRewindBurstForHold({ repeat: true, holdDurationMs: 1000 })).toBe(1);
    expect(frameRewindBurstForHold({ repeat: true, holdDurationMs: 1600 })).toBe(2);
    expect(frameRewindBurstForHold({ repeat: true, holdDurationMs: 2600 })).toBe(4);
    expect(frameRewindBurstForHold({ repeat: true, holdDurationMs: 3600 })).toBe(8);
    expect(frameRewindBurstForHold({ repeat: true, holdDurationMs: 4800 })).toBe(16);
    expect(frameRewindBurstForHold({ repeat: true, holdDurationMs: 5800 })).toBe(32);
  });
});

describe("shouldMicroStepFromHotkey", () => {
  it("matches Ctrl+RightArrow only without meta/alt modifiers", () => {
    expect(shouldMicroStepFromHotkey({ key: "ArrowRight", ctrlKey: true, metaKey: false, altKey: false, repeat: false })).toBe(true);
    expect(shouldMicroStepFromHotkey({ key: "ArrowRight", ctrlKey: false, metaKey: false, altKey: false, repeat: false })).toBe(false);
    expect(shouldMicroStepFromHotkey({ key: "ArrowRight", ctrlKey: true, metaKey: true, altKey: false, repeat: false })).toBe(false);
    expect(shouldMicroStepFromHotkey({ key: "ArrowRight", ctrlKey: true, metaKey: false, altKey: true, repeat: false })).toBe(false);
  });

  it("allows keyboard auto-repeat for Ctrl+RightArrow", () => {
    expect(shouldMicroStepFromHotkey({ key: "ArrowRight", ctrlKey: true, metaKey: false, altKey: false, repeat: false })).toBe(true);
    expect(shouldMicroStepFromHotkey({ key: "ArrowRight", ctrlKey: true, metaKey: false, altKey: false, repeat: true })).toBe(true);
  });
});

describe("micro-step repeat policy", () => {
  it("uses a fixed internal 5Hz repeat interval", () => {
    expect(MICRO_STEP_REPEAT_HZ).toBe(5);
    expect(MICRO_STEP_REPEAT_INTERVAL_MS).toBe(200);
  });
});

describe("shouldStopMicroStepHoldOnKeyUp", () => {
  it("stops micro-step hold on ArrowRight or Control keyup", () => {
    expect(shouldStopMicroStepHoldOnKeyUp({ key: "ArrowRight" })).toBe(true);
    expect(shouldStopMicroStepHoldOnKeyUp({ key: "Control" })).toBe(true);
    expect(shouldStopMicroStepHoldOnKeyUp({ key: "ArrowLeft" })).toBe(false);
  });
});

describe("repeatBurstForHoldDuration", () => {
  it("uses HOLD_REPEAT_DELAY_MS as the no-repeat boundary", () => {
    expect(repeatBurstForHoldDuration(HOLD_REPEAT_DELAY_MS - 1)).toBe(0);
    expect(repeatBurstForHoldDuration(HOLD_REPEAT_DELAY_MS)).toBe(1);
    expect(repeatBurstForHoldDuration(HOLD_REPEAT_DELAY_MS + 1)).toBe(1);
  });
});
