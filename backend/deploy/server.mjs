/**
 * 把 Cloudflare Worker 的 fetch 入口包成 Node HTTP 服务。
 *
 * - 请求：Node IncomingMessage → 标准 Request（body 用 Readable.toWeb 直通，支持 formData 解析）
 * - 响应：标准 Response → Node ServerResponse（保持状态码、多值 set-cookie、流式 body）
 * - 静态文件：本地没有 Nginx 时由本进程兜底，生产环境交给 Nginx，命中不到才回落
 *
 * 启动：node --experimental-sqlite deploy/server.mjs
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createD1 } from './d1-shim.mjs';
import { createReportPdfRenderer } from './report-pdf.mjs';
import { createRequirementLookup } from './requirement-lookup.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

/* ---------------------------------------------------------------- 环境变量 */

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const env = { ...loadEnvFile(path.join(ROOT, '.env')), ...process.env };

/* ---------------------------------------------------------------- 数据库 */

const DB_PATH = path.resolve(ROOT, env.DB_PATH || 'data/app.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
env.DB = createD1(DB_PATH);
env.RENDER_REPORT_PDF = createReportPdfRenderer();
env.LOOKUP_REQUIREMENTS = createRequirementLookup(DB_PATH);

/* ---------------------------------------------------------------- 沙箱联调扩展点
 * 仅本地联调用：SANDBOX_DEMO_MODULE 指向的模块在启动时合并进 env（可以注入函数型绑定，
 * 例如 ALIPAY_SDK_FACTORY），并接管 /sandbox/* 前缀的演示路由。
 * 生产环境不设置该变量，这一段完全不执行，不影响任何线上行为。 */
let sandboxRoutes = null;
if (env.SANDBOX_DEMO_MODULE) {
  const mod = await import(pathToFileURL(path.resolve(ROOT, env.SANDBOX_DEMO_MODULE)).href);
  Object.assign(env, mod.env || {});
  if (typeof mod.handleRequest === 'function') sandboxRoutes = mod.handleRequest;
  console.log(`[sandbox] 演示模块已加载：${env.SANDBOX_DEMO_MODULE}`);
}

/* ---------------------------------------------------------------- Worker */

const workerEntry = path.join(ROOT, 'server-api', 'worker.js');
if (!fs.existsSync(workerEntry)) {
  console.error(`[fatal] 找不到 Worker 入口：${workerEntry}`);
  process.exit(1);
}
const worker = (await import(pathToFileURL(workerEntry).href)).default;
if (!worker || typeof worker.fetch !== 'function') {
  console.error('[fatal] worker.js 没有导出 default.fetch');
  process.exit(1);
}

/* ---------------------------------------------------------------- 静态兜底 */

const STATIC_DIR = path.resolve(ROOT, env.STATIC_DIR || 'public/legacy');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveStatic(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const relative = decoded.replace(/^\/+/, '');
  const target = path.resolve(STATIC_DIR, relative);
  if (target !== STATIC_DIR && !target.startsWith(STATIC_DIR + path.sep)) return null;
  try {
    const stat = fs.statSync(target);
    if (stat.isFile()) return target;
    if (stat.isDirectory()) {
      const indexFile = path.join(target, 'index.html');
      if (fs.existsSync(indexFile)) return indexFile;
    }
  } catch {
    return null;
  }
  return null;
}

function serveStatic(req, res, pathname) {
  const file = resolveStatic(pathname);
  if (!file) return false;
  const stat = fs.statSync(file);
  res.statusCode = 200;
  res.setHeader('content-type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  res.setHeader('content-length', stat.size);
  res.setHeader('cache-control', ext_isCacheable(file) ? 'public, max-age=300' : 'no-cache');
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  fs.createReadStream(file).pipe(res);
  return true;
}

function ext_isCacheable(file) {
  const ext = path.extname(file).toLowerCase();
  return ['.css', '.js', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.woff2', '.ico', '.pdf'].includes(ext);
}

/* ---------------------------------------------------------------- 请求转换 */

// 只信任来自本机的反向代理（Nginx 与本进程同机，且本进程默认只监听 127.0.0.1）。
// 不处理 X-Forwarded-Proto 的话，启用 HTTPS 后 worker 看到的 url.origin 仍是 http://，
// 与浏览器发来的 Origin: https://… 不一致，所有写接口都会被同源校验拒绝（403），
// 会话 cookie 也不会带 Secure。
const isLoopback = address => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String(address || ''));

async function toFetchRequest(req) {
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const protocol = isLoopback(req.socket?.remoteAddress) && ['http', 'https'].includes(forwardedProto) ? forwardedProto : 'http';
  const url = new URL(req.url || '/', `${protocol}://${host}`);

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) value.forEach(item => headers.append(key, item));
    else headers.set(key, value);
  }
  // 限流用的客户端 IP：只有本机 Nginx 传来的 X-Real-IP 可信，其余一律用 TCP 对端地址覆盖。
  if (!isLoopback(req.socket?.remoteAddress) || !headers.get('x-real-ip')) {
    headers.set('x-real-ip', String(req.socket?.remoteAddress || ''));
  }

  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = Readable.toWeb(req);
    init.duplex = 'half';
  }
  return new Request(url, init);
}

async function writeFetchResponse(response, res) {
  res.statusCode = response.status;
  for (const [key, value] of response.headers) {
    if (key.toLowerCase() === 'set-cookie') continue;
    res.setHeader(key, value);
  }
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  if (cookies.length) res.setHeader('set-cookie', cookies);

  if (!response.body) {
    res.end();
    return;
  }
  if (res.req?.method === 'HEAD') {
    res.end();
    return;
  }
  Readable.fromWeb(response.body).pipe(res);
}

/* ---------------------------------------------------------------- 服务 */

const PORT = Number(env.PORT || 8787);
const HOST = env.HOST || '127.0.0.1';

const server = http.createServer(async (req, res) => {
  try {
    const pathname = (req.url || '/').split('?')[0];

    // 沙箱演示路由优先接管（仅 SANDBOX_DEMO_MODULE 启用时存在）
    if (sandboxRoutes && pathname.startsWith('/sandbox') && await sandboxRoutes(req, res, { env, pathname })) return;

    // 静态资源优先（生产环境 Nginx 会先接管，这里只是兜底与本地开发）
    const isApi = pathname.startsWith('/api/');
    if (!isApi && (req.method === 'GET' || req.method === 'HEAD')) {
      if (serveStatic(req, res, pathname)) return;
      // 页面不存在时给一个能回到首页的 404 页，而不是一段 JSON。
      const notFoundPage = path.join(STATIC_DIR, '404.html');
      if (!pathname.startsWith('/sandbox') && fs.existsSync(notFoundPage)) {
        res.statusCode = 404;
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.setHeader('cache-control', 'no-cache');
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(notFoundPage).pipe(res);
        return;
      }
    }

    const request = await toFetchRequest(req);
    const response = await worker.fetch(request, env, {
      waitUntil: promise => Promise.resolve(promise).catch(() => {}),
      passThroughOnException: () => {},
    });
    await writeFetchResponse(response, res);
  } catch (error) {
    console.error('[request-error]', req.method, req.url, error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json; charset=utf-8');
    }
    // 内部异常细节（SQL、文件路径等）只写日志，不回给浏览器。
    res.end(JSON.stringify({ error: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[ready] http://${HOST}:${PORT}`);
  console.log(`[ready] DB      ${DB_PATH}`);
  console.log(`[ready] STATIC  ${STATIC_DIR}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`[exit] ${signal}`);
    server.close(() => {
      try { env.DB.close(); } catch { /* ignore */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
