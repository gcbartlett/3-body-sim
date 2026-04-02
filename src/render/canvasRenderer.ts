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
): TrailPoint[] => {
  if (points.length === 0) {
    return [];
  }
  if (points.length === 1) {
    return [{ ...points[0], life: 1 }];
  }

  const latestSimTimeSec = points[points.length - 1].simTimeSec;
  const fadeRatePerSecond = Math.max(1e-4, trailFade * 20);
  const remapped: TrailPoint[] = new Array(points.length);
  for (let i = 0; i < points.length; ++i) {
    const ageSec = Math.max(0, latestSimTimeSec - points[i].simTimeSec);
    remapped[i] = { ...points[i], life: Math.exp(-fadeRatePerSecond * ageSec) };
  }
  return remapped;
};
