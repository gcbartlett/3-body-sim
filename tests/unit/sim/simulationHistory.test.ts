import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_HISTORY_STEPS,
  MIN_HISTORY_STEPS,
  clampHistoryMaxSteps,
  captureSnapshot,
  clearHistory,
  cloneWorldState,
  createSimulationHistory,
  deriveTrailsFromHistory,
  getHistorySnapshots,
  getSimulationHistoryMetrics,
  popSnapshot,
  pushSnapshot,
  restoreSnapshot,
  setHistoryMaxSteps,
  type SimulationHistory,
  type SimulationSnapshot,
} from "~/src/sim/simulationHistory";
import type { WorldState } from "~/src/sim/types";

const makeWorld = (): WorldState => ({
  bodies: [
    {
      id: "a",
      mass: 1,
      position: { x: 1, y: 2 },
      velocity: { x: 3, y: 4 },
      color: "#f00",
    },
    {
      id: "b",
      mass: 2,
      position: { x: -1, y: -2 },
      velocity: { x: -3, y: -4 },
      color: "#0f0",
    },
  ],
  elapsedTime: 12.5,
  isRunning: true,
  ejectionCounterById: { a: 3 },
  ejectedBodyId: "a",
  ejectedBodyIds: ["a"],
  dissolutionCounterSec: 2.25,
  dissolutionDetected: true,
  dissolutionJustDetected: false,
});

const makeSnapshot = (id: string): SimulationSnapshot =>
  captureSnapshot({
    world: {
      ...makeWorld(),
      ejectedBodyId: id,
      ejectedBodyIds: [id],
    },
    accumulator: id.length,
    simStepCounter: id.length * 10,
    forceFastZoomInFrames: id.length * 2,
  });

describe("cloneWorldState", () => {
  it("deep-clones bodies and mutable collections without aliasing references", () => {
    const world = makeWorld();
    const cloned = cloneWorldState(world);

    expect(cloned).toEqual(world);
    expect(cloned).not.toBe(world);
    expect(cloned.bodies).not.toBe(world.bodies);
    expect(cloned.bodies[0]).not.toBe(world.bodies[0]);
    expect(cloned.bodies[0].position).not.toBe(world.bodies[0].position);
    expect(cloned.bodies[0].velocity).not.toBe(world.bodies[0].velocity);
    expect(cloned.ejectionCounterById).not.toBe(world.ejectionCounterById);
    expect(cloned.ejectedBodyIds).not.toBe(world.ejectedBodyIds);

    world.bodies[0].position.x = 999;
    world.ejectionCounterById.a = 999;
    world.ejectedBodyIds.push("b");

    expect(cloned.bodies[0].position.x).toBe(1);
    expect(cloned.ejectionCounterById.a).toBe(3);
    expect(cloned.ejectedBodyIds).toEqual(["a"]);
  });
});

describe("captureSnapshot", () => {
  it("captures a deep-cloned world with scalar simulation metadata", () => {
    const world = makeWorld();
    const snapshot = captureSnapshot({
      world,
      accumulator: 0.75,
      simStepCounter: 25,
      forceFastZoomInFrames: 8,
    });

    expect(snapshot.world).toEqual(world);
    expect(snapshot.world).not.toBe(world);
    expect(snapshot.accumulator).toBe(0.75);
    expect(snapshot.simStepCounter).toBe(25);
    expect(snapshot.forceFastZoomInFrames).toBe(8);
    expect(snapshot.microStepAccumulatorSimSec).toBe(0);

    world.bodies[0].velocity.y = 123;
    expect(snapshot.world.bodies[0].velocity.y).toBe(4);
  });

  it("does not include trail payload in snapshots", () => {
    const snapshot = captureSnapshot({
      world: makeWorld(),
      accumulator: 0,
      simStepCounter: 0,
      forceFastZoomInFrames: 0,
    });
    expect("trails" in snapshot).toBe(false);
  });
});

describe("history helpers", () => {
  const makeHistoryRef = (maxSteps: number): { current: SimulationHistory } => ({
    current: createSimulationHistory(maxSteps),
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("pushes and pops in LIFO order", () => {
    const historyRef = makeHistoryRef(5);
    const first = makeSnapshot("first");
    const second = makeSnapshot("second");

    pushSnapshot(historyRef, first);
    pushSnapshot(historyRef, second);

    expect(popSnapshot(historyRef)).toBe(second);
    expect(popSnapshot(historyRef)).toBe(first);
    expect(popSnapshot(historyRef)).toBeNull();
  });

  it("evicts the oldest snapshot when capacity is exceeded", () => {
    const historyRef = makeHistoryRef(50);
    const snapshots = Array.from({ length: 51 }, (_, index) => makeSnapshot(`s${index}`));
    for (const snapshot of snapshots) {
      pushSnapshot(historyRef, snapshot);
    }

    expect(getHistorySnapshots(historyRef.current)).toHaveLength(50);
    expect(getHistorySnapshots(historyRef.current)[0]).toEqual(snapshots[1]);
    expect(getHistorySnapshots(historyRef.current)[49]).toEqual(snapshots[50]);
  });

  it("clears all stored snapshots", () => {
    const historyRef = makeHistoryRef(3);
    pushSnapshot(historyRef, makeSnapshot("one"));
    pushSnapshot(historyRef, makeSnapshot("two"));

    clearHistory(historyRef);

    expect(getHistorySnapshots(historyRef.current)).toEqual([]);
    expect(popSnapshot(historyRef)).toBeNull();
  });

  it("warns when a pushed snapshot duplicates latest step or elapsed time", () => {
    const historyRef = makeHistoryRef(5);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = captureSnapshot({
      world: { ...makeWorld(), elapsedTime: 1 },
      accumulator: 0,
      simStepCounter: 10,
      forceFastZoomInFrames: 0,
    });
    const duplicateElapsed = captureSnapshot({
      world: { ...makeWorld(), elapsedTime: 1 },
      accumulator: 1,
      simStepCounter: 11,
      forceFastZoomInFrames: 0,
    });

    pushSnapshot(historyRef, first);
    pushSnapshot(historyRef, duplicateElapsed);

    expect(warnSpy).toHaveBeenCalledWith(
      "[history.warn]",
      expect.objectContaining({
        event: "history.duplicate_snapshot_pushed",
        duplicateByStep: false,
        duplicateByElapsedTime: true,
        previousStep: 10,
        incomingStep: 11,
        previousElapsedTime: 1,
        incomingElapsedTime: 1,
      }),
    );
  });

  it("does not warn for non-duplicate latest snapshot metadata", () => {
    const historyRef = makeHistoryRef(5);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = captureSnapshot({
      world: { ...makeWorld(), elapsedTime: 1 },
      accumulator: 0,
      simStepCounter: 10,
      forceFastZoomInFrames: 0,
    });
    const second = captureSnapshot({
      world: { ...makeWorld(), elapsedTime: 1.01 },
      accumulator: 1,
      simStepCounter: 11,
      forceFastZoomInFrames: 0,
    });

    pushSnapshot(historyRef, first);
    pushSnapshot(historyRef, second);

    expect(warnSpy).not.toHaveBeenCalled();
  });
});

describe("restoreSnapshot", () => {
  it("returns restored world/scalars and enforces paused state", () => {
    const snapshot = captureSnapshot({
      world: {
        ...makeWorld(),
        isRunning: true,
      },
      accumulator: 1.25,
      simStepCounter: 40,
      forceFastZoomInFrames: 7,
    });
    const restored = restoreSnapshot({
      snapshot,
    });

    expect(restored.world).toEqual({ ...snapshot.world, isRunning: false });
    expect(restored.world.isRunning).toBe(false);
    expect(restored.accumulator).toBe(1.25);
    expect(restored.simStepCounter).toBe(40);
    expect(restored.forceFastZoomInFrames).toBe(7);
    expect(restored.microStepAccumulatorSimSec).toBe(0);
  });

  it("does not alias restored world to the stored snapshot and keeps snapshot unchanged", () => {
    const snapshot = makeSnapshot("snapshot");
    const originalSnapshotWorld = cloneWorldState(snapshot.world);
    const restored = restoreSnapshot({
      snapshot,
    });

    expect(restored.world).not.toBe(snapshot.world);
    expect(restored.world.bodies).not.toBe(snapshot.world.bodies);
    expect(restored.world.bodies[0]).not.toBe(snapshot.world.bodies[0]);

    restored.world.bodies[0].position.x = 1234;
    expect(snapshot.world.bodies[0].position.x).toBe(1);
    expect(snapshot.world).toEqual(originalSnapshotWorld);
  });
});

describe("deriveTrailsFromHistory", () => {
  it("derives trails from retained history and latest world", () => {
    const historyRef: { current: SimulationHistory } = {
      current: createSimulationHistory(300),
    };
    for (let i = 0; i < 610; ++i) {
      pushSnapshot(
        historyRef,
        captureSnapshot({
          world: {
            ...makeWorld(),
            bodies: makeWorld().bodies.map((body) => ({
              ...body,
              position: { x: body.position.x + i, y: body.position.y + i },
            })),
          },
          accumulator: i,
          simStepCounter: i,
          forceFastZoomInFrames: 0,
        }),
      );
    }
    const latestWorld: WorldState = {
      ...makeWorld(),
      bodies: makeWorld().bodies.map((body) => ({
        ...body,
        position: { x: body.position.x + 999, y: body.position.y + 999 },
      })),
    };

    const trails = deriveTrailsFromHistory(historyRef.current, latestWorld);
    expect(trails.a.length).toBeLessThanOrEqual(historyRef.current.maxSteps);
    expect(trails.b.length).toBeLessThanOrEqual(historyRef.current.maxSteps);
    expect(trails.a[trails.a.length - 1]).toEqual({
      x: latestWorld.bodies[0].position.x,
      y: latestWorld.bodies[0].position.y,
      life: 1,
      simTimeSec: latestWorld.elapsedTime,
    });
    expect(trails.b[trails.b.length - 1]).toEqual({
      x: latestWorld.bodies[1].position.x,
      y: latestWorld.bodies[1].position.y,
      life: 1,
      simTimeSec: latestWorld.elapsedTime,
    });
  });

  it("fades life by simulated age rather than index", () => {
    const historyRef: { current: SimulationHistory } = {
      current: createSimulationHistory(11),
    };
    for (let i = 0; i < 2; ++i) {
      pushSnapshot(
        historyRef,
        captureSnapshot({
          world: {
            ...makeWorld(),
            elapsedTime: i,
            bodies: makeWorld().bodies.map((body) => ({
              ...body,
              position: { x: body.position.x + i, y: body.position.y + i },
            })),
          },
          accumulator: i,
          simStepCounter: i,
          forceFastZoomInFrames: 0,
        }),
      );
    }
    const latestWorld: WorldState = {
      ...makeWorld(),
      elapsedTime: 2,
      bodies: makeWorld().bodies.map((body) => ({
        ...body,
        position: { x: body.position.x + 2, y: body.position.y + 2 },
      })),
    };

    const trails = deriveTrailsFromHistory(historyRef.current, latestWorld, 0.05, 11);
    expect(trails.a).toHaveLength(3);
    expect(trails.a[0].life).toBeCloseTo(Math.exp(-2), 8);
    expect(trails.a[1].life).toBeCloseTo(Math.exp(-1), 8);
    expect(trails.a[2].life).toBeCloseTo(1, 8);
  });
});

describe("history depth configuration and metrics", () => {
  it("clamps history depth to supported range", () => {
    expect(clampHistoryMaxSteps(-5)).toBe(MIN_HISTORY_STEPS);
    expect(clampHistoryMaxSteps(10_000)).toBe(MAX_HISTORY_STEPS);
    expect(clampHistoryMaxSteps(300)).toBe(300);
  });

  it("applies max-step changes immediately and trims oldest snapshots on shrink", () => {
    const snapshots = Array.from({ length: 80 }, (_, index) => makeSnapshot(`s${index}`));
    const expectedFirstRetainedId = snapshots[30].world.ejectedBodyId;
    const historyRef: { current: SimulationHistory } = {
      current: createSimulationHistory(300, snapshots),
    };

    setHistoryMaxSteps(historyRef, 50);
    expect(historyRef.current.maxSteps).toBe(50);
    expect(getHistorySnapshots(historyRef.current)).toHaveLength(50);
    expect(getHistorySnapshots(historyRef.current)[0].world.ejectedBodyId).toBe(expectedFirstRetainedId);

    setHistoryMaxSteps(historyRef, 2_000);
    expect(historyRef.current.maxSteps).toBe(2000);
    expect(getHistorySnapshots(historyRef.current)).toHaveLength(50);
  });

  it("keeps estimated bytes correct when trimming with uninitialized cached bytes", () => {
    const snapshots = Array.from({ length: 80 }, (_, index) => makeSnapshot(`s${index}`));
    const historyRef: { current: SimulationHistory } = {
      current: createSimulationHistory(300, snapshots),
    };

    setHistoryMaxSteps(historyRef, 50);

    const metrics = getSimulationHistoryMetrics(historyRef.current);
    expect(metrics.count).toBe(50);
    expect(metrics.estimatedBytes).toBeGreaterThan(0);
    expect(Number.isFinite(metrics.estimatedBytes)).toBe(true);
  });

  it("reports bounded history metrics with estimated bytes", () => {
    const metrics = getSimulationHistoryMetrics({
      ...createSimulationHistory(300, [makeSnapshot("alpha"), makeSnapshot("beta")]),
    });

    expect(metrics.count).toBe(2);
    expect(metrics.maxSteps).toBe(300);
    expect(metrics.estimatedBytes).toBeGreaterThan(0);
  });

  it("maintains estimated-byte metrics incrementally across mutations", () => {
    const historyRef: { current: SimulationHistory } = {
      current: createSimulationHistory(50),
    };
    const first = makeSnapshot("first");
    const second = makeSnapshot("second");
    const third = makeSnapshot("third");

    pushSnapshot(historyRef, first);
    const afterFirst = getSimulationHistoryMetrics(historyRef.current);
    pushSnapshot(historyRef, second);
    const afterSecond = getSimulationHistoryMetrics(historyRef.current);
    pushSnapshot(historyRef, third);
    const afterThird = getSimulationHistoryMetrics(historyRef.current);

    expect(afterFirst.count).toBe(1);
    expect(afterSecond.count).toBe(2);
    expect(afterThird.count).toBe(3);
    expect(afterSecond.estimatedBytes).toBeGreaterThan(afterFirst.estimatedBytes);
    expect(afterThird.estimatedBytes).toBeGreaterThan(0);

    popSnapshot(historyRef);
    const afterPop = getSimulationHistoryMetrics(historyRef.current);
    expect(afterPop.count).toBe(2);
    expect(afterPop.estimatedBytes).toBeLessThan(afterThird.estimatedBytes);
    popSnapshot(historyRef);
    popSnapshot(historyRef);
    const afterPopAll = getSimulationHistoryMetrics(historyRef.current);
    expect(afterPopAll.count).toBe(0);
    expect(afterPopAll.estimatedBytes).toBe(0);

    clearHistory(historyRef);
    const afterClear = getSimulationHistoryMetrics(historyRef.current);
    expect(afterClear.count).toBe(0);
    expect(afterClear.estimatedBytes).toBe(0);
  });
});
