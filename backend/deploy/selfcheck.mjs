/**
 * 本地全链路自检（需配合 deploy/sandbox-demo.mjs 启动的沙箱服务）。
 *
 *   DB_PATH=data/sandbox.db PORT=8795 SANDBOX_DEMO_MODULE=deploy/sandbox-demo.mjs \
 *     node --experimental-sqlite deploy/server.mjs
 *   node deploy/selfcheck.mjs            # 默认 http://127.0.0.1:8795
 *
 * 覆盖：注册（手机号必填）→ 预置报告 → 下单 → 模拟收银台付款 → 验签回调 →
 *      权益开通 → 账户中心可见 → 下载自包含 HTML。
 * 生产环境不要跑：它会真的建账号、真的写订单（虽然是沙箱网关）。
 */

const BASE = process.env.BASE || 'http://127.0.0.1:8795';
const PASSWORD = 'Selfcheck#2026';
let cookie = '';
let pass = 0;
let fail = 0;

function ok(name, detail = '') {
  pass += 1;
  console.log(`  \x1b[32m✓\x1b[0m ${name}${detail ? `  \x1b[90m${detail}\x1b[0m` : ''}`);
}
function bad(name, detail = '') {
  fail += 1;
  console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? `  \x1b[31m${detail}\x1b[0m` : ''}`);
}
function check(cond, name, detail = '') {
  if (cond) ok(name, detail); else bad(name, detail);
}

async function call(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (cookie) headers.cookie = cookie;
  // worker.js 对写操作做同源校验（浏览器会自动带 Origin，脚本必须自己补）
  if (options.json !== undefined || (options.method && options.method !== 'GET')) headers.origin = BASE;
  if (options.json !== undefined) {
    headers['content-type'] = 'application/json';
    options.body = JSON.stringify(options.json);
    options.method = options.method || 'POST';
  }
  const response = await fetch(BASE + path, { ...options, headers, redirect: 'manual' });
  const setCookie = response.headers.getSetCookie?.() || [];
  for (const item of setCookie) {
    const pair = item.split(';')[0];
    if (pair.startsWith('gaokao_session=')) cookie = pair;
  }
  return response;
}

const rand = () => Math.random().toString(36).slice(2, 8);

async function main() {
  console.log(`\n\x1b[1m沙箱全链路自检\x1b[0m  ${BASE}\n`);

  /* 1. 注册：手机号必填 */
  console.log('\x1b[1m[1] 注册与手机号校验\x1b[0m');
  let res = await call('/api/auth/register', { json: { loginName: `chk${rand()}`, password: PASSWORD, consent: true } });
  let body = await res.json().catch(() => ({}));
  check(res.status === 422 && body.error === 'CONTACT_PHONE_REQUIRED', '缺手机号被拦截', `${res.status} ${body.error || ''}`);

  res = await call('/api/auth/register', { json: { loginName: `chk${rand()}`, password: PASSWORD, consent: true, contactPhone: '12345' } });
  body = await res.json().catch(() => ({}));
  check(res.status === 422 && body.error === 'INVALID_CONTACT_PHONE', '手机号格式错误被拦截', `${res.status} ${body.error || ''}`);

  const loginName = `chk${rand()}`;
  const phone = `139${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  res = await call('/api/auth/register', { json: { loginName, password: PASSWORD, consent: true, contactPhone: phone } });
  body = await res.json().catch(() => ({}));
  check(res.ok && body.ok, '带手机号注册成功', `${loginName} / ${phone}`);
  check(body.hasContactPhone === true, '注册响应带 hasContactPhone=true');
  check(!!cookie, '会话 cookie 已下发');

  /* 2. 账户中心能读到手机号（脱敏） */
  console.log('\n\x1b[1m[2] 账户信息\x1b[0m');
  res = await call('/api/me');
  body = await res.json().catch(() => ({}));
  check(res.ok, '/api/me 可用', `${res.status}`);
  const masked = JSON.stringify(body);
  check(masked.includes('contactPhoneMasked'), '返回 contactPhoneMasked 字段');
  check(!masked.includes(phone), '接口不回传完整手机号');

  /* 3. 预置演示报告 */
  console.log('\n\x1b[1m[3] 预置报告\x1b[0m');
  res = await call('/sandbox/seed-report', { method: 'POST' });
  body = await res.json().catch(() => ({}));
  check(res.ok && body.ok, '演示报告已生成', `reportId=${body.reportId || ''}`);
  const reportId = body.reportId;

  /* 4. 下单 */
  console.log('\n\x1b[1m[4] 创建支付订单\x1b[0m');
  res = await call('/api/payments/alipay/page', { json: { productId: 'selection-starter-19-9' } });
  const formHtml = await res.text();
  check(res.ok, '下单接口返回 200', `${res.status}`);
  const action = /action="([^"]+)"/.exec(formHtml)?.[1] || '';
  const outTradeNo = /name="out_trade_no"\s+value="([^"]+)"/.exec(formHtml)?.[1] || '';
  check(!!outTradeNo, '拿到 out_trade_no', outTradeNo);
  check(action.includes('/sandbox/cashier'), '网关被沙箱接管', action.replace(BASE, ''));

  /* 5. 模拟付款 → 验签回调 */
  console.log('\n\x1b[1m[5] 模拟付款与回调验签\x1b[0m');
  res = await call('/sandbox/cashier/pay', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ out_trade_no: outTradeNo }).toString(),
  });
  const location = res.headers.get('location') || '';
  check(res.status === 302 && location.includes('/api/payments/alipay/return'), '回调验签通过并跳回结果页', `${res.status} → ${location.replace(BASE, '')}`);
  // 结果页会再查一次订单状态（queryOrder），确认已支付并给出下载入口。
  res = await call(location.replace(BASE, ''));
  const resultPage = await res.text();
  check(res.ok && resultPage.includes('支付已确认'), '支付结果页确认已付款');
  check(resultPage.includes('立即查看并下载资料'), '结果页出现下载入口');

  /* 6. 权益开通 */
  console.log('\n\x1b[1m[6] 权益与订单\x1b[0m');
  res = await call('/api/entitlements');
  body = await res.json().catch(() => ({}));
  const list = body.entitlements || [];
  check(res.ok && list.some(item => item.productId === 'selection-starter-19-9'), 'entitlements 已开通 selection-starter-19-9', `共 ${list.length} 条`);

  /* 7. 下载自包含 HTML */
  console.log('\n\x1b[1m[7] 下载报告\x1b[0m');
  res = await call(`/api/reports/${reportId}/download`);
  const contentType = res.headers.get('content-type') || '';
  const html = await res.text();
  check(res.ok, '下载接口 200', `${res.status}`);
  check(contentType.includes('text/html'), '返回 text/html', contentType);
  check(html.startsWith('<!doctype html>') || html.startsWith('<!DOCTYPE html>'), '是完整 HTML 文档', `${(html.length / 1024).toFixed(1)} KB`);
  check(html.includes('<style>') && !/<link[^>]+stylesheet/i.test(html), '样式内联、无外部依赖');
  check(html.includes('演示报告'), '报告正文已渲染');
  // PDF：登录后换取临时链接；链接本身不需要登录（微信会转到手机浏览器里下载）。
  res = await call(`/api/reports/${reportId}/pdf-link`, { method: 'POST' });
  body = await res.json().catch(() => ({}));
  check(res.ok && /^\/api\/report-files\//.test(body.url || ''), '拿到 PDF 临时下载链接', `${res.status}`);
  res = await fetch(BASE + body.url);
  const pdf = Buffer.from(await res.arrayBuffer());
  check(res.ok && res.headers.get('content-type') === 'application/pdf' && pdf.subarray(0, 5).toString() === '%PDF-', '不登录也能凭链接下载 PDF', `${(pdf.length / 1024).toFixed(0)} KB`);
  res = await fetch(BASE + body.url.slice(0, -2) + 'xx');
  check(res.status === 410, '改动过的链接不能下载', `${res.status}`);

  /* 8. 幂等：重复回调不重复开通 */
  console.log('\n\x1b[1m[8] 幂等性\x1b[0m');
  await call('/sandbox/cashier/pay', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ out_trade_no: outTradeNo }).toString(),
  });
  res = await call('/api/entitlements');
  body = await res.json().catch(() => ({}));
  const again = (body.entitlements || []).filter(item => item.productId === 'selection-starter-19-9');
  check(again.length === 1, '重复回调不产生重复权益', `${again.length} 条`);

  console.log(`\n\x1b[1m结果\x1b[0m  通过 ${pass} / 失败 ${fail}\n`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(error => {
  console.error('\x1b[31m自检异常：\x1b[0m', error);
  process.exit(1);
});
