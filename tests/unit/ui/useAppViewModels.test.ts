import { describe, expect, it, vi } from "vitest";
import { useAppViewModels } from "~/src/ui/useAppViewModels";
import type { DiagnosticsSnapshot, SimParams, WorldState } from "~/src/sim/types";

const makeWorld = (overrides: Partial<WorldState> = {}): WorldState => ({
  bodies: [
    {
      id: "a",
      mass: 1,
      position: { x: 0, y: 0 },
      velocity: { x: 0, y: 0 },
      color: "#f00",
    },
    {
      id: "b",
      mass: 1,
      position: { x: 1, y: 0 },
      velocity: { x: 0, y: 0 },
      color: "#0f0",
    },
  ],
  elapsedTime: 0,
  isRunning: false,
  ejectionCounterById: {},
  ejectedBodyId: null,
  ejectedBodyIds: [],
  dissolutionCounterSec: 0,
  dissolutionDetected: false,
  dissolutionJustDetected: false,
  ...overrides,
});

const makeParams = (): SimParams => ({
  G: 1,
  dt: 0.01,
  speed: 1,
  softening: 0.001,
  trailFade: 0.02,
});

const diagnostics: DiagnosticsSnapshot = {
  energy: 0,
  momentum: { x: 0, y: 0 },
};

describe("useAppViewModels", () => {
  it("forwards FrameRewind-control props from app wiring to StageControls", () => {
    const onFrameRewind = vi.fn();
    const result = useAppViewModels({
      world: makeWorld(),
      params: makeParams(),
      diagnosticsWorld: makeWorld(),
      diagnosticsParams: makeParams(),
      panelExpanded: true,
      lockMode: "none",
      manualPanZoom: false,
      bodyColors: ["#f00", "#0f0", "#00f"],
      baselineDiagnostics: diagnostics,
      diagnostics,
      onStartPause: vi.fn(),
      onReset: vi.fn(),
      onFrameAdvance: vi.fn(),
      onMicroStep: vi.fn(),
      onFrameRewind,
      canFrameRewind: true,
      accelerationActive: false,
      accelerationBurst: 1,
      accelerationDirection: null,
      historySnapshotCount: 3,
      historyMaxSteps: 300,
      historyEstimatedBytes: 12345,
      onTogglePanelExpanded: vi.fn(),
      onVisibleHeightChange: vi.fn(),
      diagnosticsOpen: true,
      onDiagnosticsOpenChange: vi.fn(),
    });

    expect(result.stageControlsProps.onFrameRewind).toBe(onFrameRewind);
    expect(result.stageControlsProps.canFrameRewind).toBe(true);
    expect(result.stageHudProps.accelerationBurst).toBe(1);
    expect(result.stageHudProps.accelerationDirection).toBeNull();
  });

  it("forwards disabled FrameRewind-control state when canFrameRewind is false", () => {
    const onFrameRewind = vi.fn();
    const result = useAppViewModels({
      world: makeWorld(),
      params: makeParams(),
      diagnosticsWorld: makeWorld(),
      diagnosticsParams: makeParams(),
      panelExpanded: true,
      lockMode: "none",
      manualPanZoom: false,
      bodyColors: ["#f00", "#0f0", "#00f"],
      baselineDiagnostics: diagnostics,
      diagnostics,
      onStartPause: vi.fn(),
      onReset: vi.fn(),
      onFrameAdvance: vi.fn(),
      onMicroStep: vi.fn(),
      onFrameRewind,
      canFrameRewind: false,
      accelerationActive: false,
      accelerationBurst: 1,
      accelerationDirection: null,
      historySnapshotCount: 0,
      historyMaxSteps: 300,
      historyEstimatedBytes: 0,
      onTogglePanelExpanded: vi.fn(),
      onVisibleHeightChange: vi.fn(),
      diagnosticsOpen: true,
      onDiagnosticsOpenChange: vi.fn(),
    });

    expect(result.stageControlsProps.onFrameRewind).toBe(onFrameRewind);
    expect(result.stageControlsProps.canFrameRewind).toBe(false);
  });

  it("skips heavy diagnostics vectors when diagnostics panel is closed", () => {
    const result = useAppViewModels({
      world: makeWorld(),
      params: makeParams(),
      diagnosticsWorld: makeWorld(),
      diagnosticsParams: makeParams(),
      panelExpanded: true,
      lockMode: "none",
      manualPanZoom: false,
      bodyColors: ["#f00", "#0f0", "#00f"],
      baselineDiagnostics: diagnostics,
      diagnostics,
      onStartPause: vi.fn(),
      onReset: vi.fn(),
      onFrameAdvance: vi.fn(),
      onMicroStep: vi.fn(),
      onFrameRewind: vi.fn(),
      canFrameRewind: false,
      accelerationActive: false,
      accelerationBurst: 1,
      accelerationDirection: null,
      historySnapshotCount: 0,
      historyMaxSteps: 300,
      historyEstimatedBytes: 0,
      onTogglePanelExpanded: vi.fn(),
      onVisibleHeightChange: vi.fn(),
      diagnosticsOpen: false,
      onDiagnosticsOpenChange: vi.fn(),
    });

    expect(result.diagnosticsProps.bodyVectors).toEqual([]);
    expect(result.diagnosticsProps.bodyEjectionStatuses).toEqual([]);
  });
});
