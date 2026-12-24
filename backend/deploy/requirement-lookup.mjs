/**
 * 免费选科要求查询服务，由 server.mjs 挂到 env.LOOKUP_REQUIREMENTS。
 * 只开一个线程，最多记住 2 个省（服务器内存不大）；10 分钟没人查就关掉线程，内存还给系统。
 */
import { Worker } from 'node:worker_threads';
import { LookupInputError } from '../server-api/requirement-lookup.mjs';

const CACHE_MAX = 2, PENDING_MAX = 20, TIMEOUT_MS = 30_000, IDLE_MS = 10 * 60 * 1000;

export function createRequirementLookup(dbPath) {
  let worker = null, nextId = 0, idle = null;
  const pending = new Map();
  const stop = (target, reason) => {
    if (worker !== target) return;
    worker = null; clearTimeout(idle);
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error(reason)); }
    pending.clear();
    target.terminate();
  };
  const start = () => {
    const thread = new Worker(new URL('./requirement-lookup-worker.mjs', import.meta.url), { workerData: { dbPath, cacheMax: CACHE_MAX }, resourceLimits: { maxOldGenerationSizeMb: 384 } });
    thread.on('message', ({ id, result, input, message }) => {
      const item = pending.get(id);
      if (!item) return;
      pending.delete(id); clearTimeout(item.timer);
      if (result) item.resolve(result); else item.reject(input ? new LookupInputError(message) : new Error(message));
    });
    thread.on('error', error => stop(thread, '查询线程出错：' + error.message));
    thread.on('exit', code => stop(thread, '查询线程退出：' + code));
    thread.unref();
    return thread;
  };
  return query => new Promise((resolve, reject) => {
    if (pending.size >= PENDING_MAX) { reject(new Error('查询排队已满')); return; }
    worker ||= start();
    const thread = worker, id = ++nextId;
    clearTimeout(idle);
    idle = setTimeout(() => stop(thread, '空闲关闭'), IDLE_MS); idle.unref();
    pending.set(id, { resolve, reject, timer: setTimeout(() => stop(thread, '查询超时'), TIMEOUT_MS) });
    thread.postMessage({ id, query });
  });
}
