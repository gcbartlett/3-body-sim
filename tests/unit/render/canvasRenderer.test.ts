import { describe, expect, it } from "vitest";
import { fadeAndPruneTrails } from "~/src/render/canvasRenderer";
import type { TrailMap } from "~/src/render/layers/types";

describe("fadeAndPruneTrails", () => {
  it("recomputes life from trail age index so newest point stays brightest", () => {
    const trails: TrailMap = {
      a: [
        { x: 1, y: 2, life: 1 },
        { x: 2, y: 2, life: 1 },
        { x: 3, y: 2, life: 1 },
      ],
    };

    const result = fadeAndPruneTrails(trails, 0.05);

    expect(result.a[0].life).toBe(0);
    expect(result.a[1].life).toBeGreaterThan(0);
    expect(result.a[1].life).toBeLessThan(1);
    expect(result.a[2].life).toBe(1);
  });

  it("preserves all points and only remaps their life", () => {
    const trails: TrailMap = {
      a: [
        { x: 0, y: 0, life: 0.03 },
        { x: 1, y: 1, life: 0.02 },
      ],
    };

    const result = fadeAndPruneTrails(trails, 0.25);

    expect(result.a).toHaveLength(2);
    expect(result.a[0].life).toBe(0);
    expect(result.a[1].life).toBe(1);
  });

  it("uses configured trail capacity for life ramp when trail is not yet full", () => {
    const trails: TrailMap = {
      a: [
        { x: 0, y: 0, life: 1 },
        { x: 1, y: 0, life: 1 },
        { x: 2, y: 0, life: 1 },
      ],
    };

    const result = fadeAndPruneTrails(trails, 0, 11);

    expect(result.a[0].life).toBeCloseTo(0.8, 8);
    expect(result.a[1].life).toBeCloseTo(0.9, 8);
    expect(result.a[2].life).toBeCloseTo(1, 8);
  });

  it("returns empty map only for ids with no points", () => {
    const trails: TrailMap = {
      a: [],
      b: [{ x: 3, y: 4, life: 0.6 }],
    };

    const result = fadeAndPruneTrails(trails, 1.5);

    expect(result.a).toBeUndefined();
    expect(result.b).toHaveLength(1);
    expect(result.b[0].life).toBe(1);
  });

  it("returns new map and point objects without mutating input", () => {
    const trails: TrailMap = {
      a: [{ x: 1, y: 2, life: 0.9 }],
    };
    const originalPoint = trails.a[0];

    const result = fadeAndPruneTrails(trails, 0.1);

    expect(result).not.toBe(trails);
    expect(result.a).not.toBe(trails.a);
    expect(result.a[0]).not.toBe(originalPoint);
    expect(trails.a[0]).toEqual({ x: 1, y: 2, life: 0.9 });
    expect(result.a[0]).toEqual({ x: 1, y: 2, life: 1 });
  });
});
