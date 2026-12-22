/**
 * 报告 PDF 生成服务，由 server.mjs 挂到 env.RENDER_REPORT_PDF。
 * 一次只生成一份（服务器内存不大），其余排队；刚生成过的留 10 分钟，微信和浏览器重复请求时不用重算。
 */
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';

const KEEP_MS = 10 * 60 * 1000, KEEP_MAX = 12, QUEUE_MAX = 8, TIMEOUT_MS = 45_000;

function renderOnce(html, options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./report-pdf-worker.mjs', import.meta.url), { workerData: { html, options }, resourceLimits: { maxOldGenerationSizeMb: 384 } });
    const timer = setTimeout(() => { worker.terminate(); reject(new Error('PDF 生成超时')); }, TIMEOUT_MS);
    const done = (fn, value) => { clearTimeout(timer); fn(value); };
    worker.once('message', data => { done(resolve, data); worker.terminate(); });
    worker.once('error', error => done(reject, error));
    worker.once('exit', code => done(reject, new Error('PDF 线程提前退出：' + code)));
  });
}

export function createReportPdfRenderer({ render = renderOnce } = {}) {
  const cache = new Map();
  let tail = Promise.resolve(), waiting = 0;
  // key 由报告内容决定（不含导出时间），报告重算过就会重新生成。
  return function renderReportPdf(key, html, options = {}) {
    const id = createHash('sha256').update(key).digest('hex');
    const now = Date.now();
    for (const [k, item] of cache) if (now - item.at > KEEP_MS) cache.delete(k);
    const hit = cache.get(id);
    if (hit) return hit.promise;
    if (waiting >= QUEUE_MAX) return Promise.reject(new Error('PDF 排队已满'));
    waiting += 1;
    const promise = tail.then(() => render(html, options)).finally(() => { waiting -= 1; });
    tail = promise.catch(() => {});
    cache.set(id, { at: now, promise });
    promise.catch(() => cache.delete(id));
    while (cache.size > KEEP_MAX) cache.delete(cache.keys().next().value);
    return promise;
  };
}
