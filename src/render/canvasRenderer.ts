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

export const fadeAndPruneTrails = (
  trails: TrailMap,
  trailFade: number,
  maxTrailPointsPerBody?: number,
): TrailMap => {
  const gamma = Math.max(0.2, 1 + trailFade * 20);
  const result: TrailMap = {};

  for (const [id, points] of Object.entries(trails)) {
    const capacity = Math.max(1, Math.floor(maxTrailPointsPerBody ?? points.length ?? 1));
    const nextPoints: TrailPoint[] = [];
    if (points.length === 1) {
      nextPoints.push({ ...points[0], life: 1 });
    } else {
      const denominator = Math.max(1, capacity - 1);
      const progressOffset = Math.max(0, capacity - points.length);
      for (let i = 0; i < points.length; ++i) {
        const progress = Math.max(0, Math.min(1, (progressOffset + i) / denominator));
        const life = Math.pow(progress, gamma);
        nextPoints.push({ ...points[i], life });
      }
    }
    if (nextPoints.length > 0) {
      result[id] = nextPoints;
    }
  }

  return result;
};
