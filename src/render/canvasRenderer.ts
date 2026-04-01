import type { Camera } from "../sim/camera";
import type { BodyState } from "../sim/types";
import { drawBodyLayer } from "./layers/bodyLayer";
import { drawGridLayer } from "./layers/gridLayer";
import { drawOverlayLayer } from "./layers/overlayLayer";
import { drawTrailLayer } from "./layers/trailLayer";
import type { RenderOptions, TrailMap, TrailPoint, Viewport } from "./layers/types";

export type { TrailMap, TrailPoint } from "./layers/types";

export const drawFrame = (
  ctx: CanvasRenderingContext2D,
  trails: TrailMap,
  bodies: BodyState[],
  camera: Camera,
  viewport: Viewport,
  options: RenderOptions,
): void => {
  ctx.clearRect(0, 0, viewport.width, viewport.height);
  if (options.showGrid) {
    drawGridLayer(ctx, camera, viewport);
  }
  drawTrailLayer(ctx, trails, bodies, camera, viewport);
  drawBodyLayer(ctx, bodies, camera, viewport);
  drawOverlayLayer(ctx, camera, viewport, options);
};

export const remapTrailPointLives = (
  points: TrailPoint[],
  trailFade: number,
  maxTrailPointsPerBody?: number,
): TrailPoint[] => {
  if (points.length === 0) {
    return [];
  }
  if (points.length === 1) {
    return [{ ...points[0], life: 1 }];
  }

  const gamma = Math.max(0.2, 1 + trailFade * 20);
  const capacity = Math.max(1, Math.floor(maxTrailPointsPerBody ?? points.length ?? 1));
  const denominator = Math.max(1, capacity - 1);
  const progressOffset = Math.max(0, capacity - points.length);
  const remapped: TrailPoint[] = new Array(points.length);
  for (let i = 0; i < points.length; ++i) {
    const progress = Math.max(0, Math.min(1, (progressOffset + i) / denominator));
    remapped[i] = { ...points[i], life: Math.pow(progress, gamma) };
  }
  return remapped;
};

export const fadeAndPruneTrails = (
  trails: TrailMap,
  trailFade: number,
  maxTrailPointsPerBody?: number,
): TrailMap => {
  const result: TrailMap = {};

  for (const [id, points] of Object.entries(trails)) {
    const nextPoints = remapTrailPointLives(points, trailFade, maxTrailPointsPerBody);
    if (nextPoints.length > 0) {
      result[id] = nextPoints;
    }
  }

  return result;
};
