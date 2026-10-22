/// <reference lib="webworker" />
/** Processing worker: all heavy work runs here so the UI never freezes. */
import { simulate } from '@cbfix/core';
import type { RequestMap, WorkerRequest, WorkerResponse } from './worker-protocol.ts';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

type Handlers = {
  [K in keyof RequestMap]: (params: RequestMap[K]['params']) => RequestMap[K]['result'];
};

const handlers: Handlers = {
  simulateViews({ image, views, severity }) {
    return { views: views.map((v) => simulate(image, v, severity)) };
  },
};

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    const handler = handlers[req.method] as (p: unknown) => unknown;
    const result = handler(req.params);
    const transfer = collectBuffers(result);
    ctx.postMessage({ type: 'result', id: req.id, result } satisfies WorkerResponse, transfer);
  } catch (e) {
    ctx.postMessage({
      type: 'error',
      id: req.id,
      message: e instanceof Error ? e.message : String(e),
    } satisfies WorkerResponse);
  }
};

/** Find image buffers in a result so they can be transferred instead of copied. */
function collectBuffers(
  value: unknown,
  out: Transferable[] = [],
  seen = new Set<ArrayBuffer>(),
): Transferable[] {
  if (value instanceof Uint8ClampedArray || value instanceof Uint8Array) {
    const buf = value.buffer as ArrayBuffer;
    if (!seen.has(buf) && value.byteOffset === 0 && value.byteLength === buf.byteLength) {
      seen.add(buf);
      out.push(buf);
    }
  } else if (Array.isArray(value)) {
    for (const v of value) collectBuffers(v, out, seen);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectBuffers(v, out, seen);
  }
  return out;
}
