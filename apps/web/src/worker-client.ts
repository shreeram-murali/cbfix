/** Promise-based RPC to the processing worker. */
import type { WorkerRequest, WorkerResponse, RequestMap } from './worker-protocol.ts';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
let progressListener: ((fraction: number, label: string) => void) | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    const msg = ev.data;
    if (msg.type === 'progress') {
      progressListener?.(msg.fraction, msg.label);
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.type === 'error') p.reject(new Error(msg.message));
    else p.resolve(msg.result);
  };
  worker.onerror = (ev) => {
    for (const p of pending.values()) p.reject(new Error(ev.message || 'worker error'));
    pending.clear();
  };
  return worker;
}

export function onProgress(listener: ((fraction: number, label: string) => void) | null): void {
  progressListener = listener;
}

export function call<K extends keyof RequestMap>(
  method: K,
  params: RequestMap[K]['params'],
  transfer: Transferable[] = [],
): Promise<RequestMap[K]['result']> {
  const id = nextId++;
  const w = getWorker();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    const req: WorkerRequest = { id, method, params } as WorkerRequest;
    w.postMessage(req, transfer);
  });
}
