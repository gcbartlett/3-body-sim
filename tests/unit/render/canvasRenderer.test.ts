import { describe, expect, it } from "vitest";
import { remapTrailPointLives } from "~/src/render/canvasRenderer";

describe("remapTrailPointLives", () => {
  it("returns empty for empty points", () => {
    expect(remapTrailPointLives([], 0.1)).toEqual([]);
  });

  it("keeps single point fully alive", () => {
    const result = remapTrailPointLives([{ x: 1, y: 2, life: 0.1, simTimeSec: 3 }], 0.1);
    expect(result[0].life).toBe(1);
  });

  it("uses age-based remap when simTimeSec is present", () => {
    const result = remapTrailPointLives(
      [
        { x: 0, y: 0, life: 1, simTimeSec: 0 },
        { x: 1, y: 0, life: 1, simTimeSec: 1 },
        { x: 2, y: 0, life: 1, simTimeSec: 2 },
      ],
      0.05,
    );

    expect(result[0].life).toBeCloseTo(Math.exp(-2), 8);
    expect(result[1].life).toBeCloseTo(Math.exp(-1), 8);
    expect(result[2].life).toBeCloseTo(1, 8);
  });

  it("returns new point objects without mutating input", () => {
    const points = [{ x: 1, y: 2, life: 0.9, simTimeSec: 3 }];
    const originalPoint = points[0];
    const result = remapTrailPointLives(points, 0.1);

    expect(result[0]).not.toBe(originalPoint);
    expect(points[0]).toEqual({ x: 1, y: 2, life: 0.9, simTimeSec: 3 });
  });
});
