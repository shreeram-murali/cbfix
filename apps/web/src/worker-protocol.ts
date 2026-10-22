/** Messages between the UI thread and the processing worker. */
import type { RasterImage, ViewType } from '@cbfix/core';

export interface RequestMap {
  /** Simulate every view of an image. */
  simulateViews: {
    params: { image: RasterImage; views: ViewType[]; severity: number };
    result: { views: RasterImage[] };
  };
}

export type Method = keyof RequestMap;

export type WorkerRequest = {
  [K in Method]: { id: number; method: K; params: RequestMap[K]['params'] };
}[Method];

export type WorkerResponse =
  | { type: 'result'; id: number; result: unknown }
  | { type: 'error'; id: number; message: string }
  | { type: 'progress'; fraction: number; label: string };
