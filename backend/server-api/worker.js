import { LookupInputError } from './requirement-lookup.mjs';
import { ReportInputError, generateReviewedReport, validateEvidenceRequest } from './ai-report.mjs';
import { buildServerEvidencePack, sanitizeFamilyProfile } from './evidence-repository.mjs';
import { admissionOpen, admissionMode, ADMISSION_PROVINCES } from './admission-analysis.mjs';
import { clearSessionCookie, createPdfLink, readCookie, verifyPdfLink, verifySession } from './session.mjs';
import { createSession, sessionCookie } from './session.mjs';
import { hasDownloadAccess, listOwnedReports, previewReport, readOwnedReport, reportStage, requireDownloadAccess, requireStageEntitlement, saveReport } from './report-access.mjs';
import { buildReportHtml, reportFileName } from './report-export.mjs';
import { adminResetPassword, bindContactPhone, changePassword, loginWithPassword, registerPasswordAccount, revokeSessions } from './password-auth.mjs';
import { bulkApprove, candidateSummary, drawSample, listSnapshots, pageCandidates, pendingCandidates, pendingPages, requireRole, reviewCandidate, reviewCandidates, sampleStatus } from './fact-review.mjs';
import { listEntitlements, listProducts, provinceOpenMin, publicFactCoverage } from './catalog.mjs';
import { listFeedback, markFeedbackDone, submitFeedback } from './feedback.mjs';
import { customerStats, listCustomers } from './admin-customers.mjs';
import { recalcReport } from './report-recalc.mjs';
import { createJob, failJob, findJobByRequest, finishJob, readJob, requireNoRunningJob } from './report-jobs.mjs';
import { issueCode, redeemCode, listCodes, revokeCode, sendCodeSms } from './redemption.mjs';
import { alipayConfigured, closeOrder, createPagePayment, isMobileAgent, handleNotify, queryLatestPendingOrder, queryOrder, queryRefund, refundOrder, safeReturnPath } from './alipay-webpay.mjs';
import { publicPaymentsEnabled } from './commerce-config.mjs';
import { buildOauthUrl, closeWechatOrder, createWechatOrder, finishOauth, handleWechatNotify, queryWechatOrder, queryWechatRefund, refundWechatOrder, wechatH5Enabled, wechatJsapiReady, wechatPayConfigured, wechatPayEnabled, wechatPayTestMode } from './wechatpay.mjs';
import { TEST_PRODUCT_ID, sellableProductIds } from './order-fulfillment.mjs';

/**
 * Cloudflare Worker-compatible API shell.
 * Bindings expected at deployment: DB plus the secret names in ../.env.example.
 * Payment and SMS actions deliberately remain unavailable until providers are
 * configured and their signed callbacks are implemented.
 */
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

const userFromSession = async (request, env) => {
  const session = await verifySession(readCookie(request, 'gaokao_session'), env.SESSION_SIGNING_SECRET);
  if (!session) throw new ReportInputError('AUTH_REQUIRED', '请先登录账户。');
  // 改密码 / 管理员重置 / 退出所有设备之后，之前签发的会话一律作废。
  if (env.DB?.prepare) {
    const row = (await env.DB.prepare('SELECT sessions_valid_after FROM users WHERE id = ? LIMIT 1').bind(session.uid).all()).results?.[0];
    if (!row) throw new ReportInputError('AUTH_REQUIRED', '登录会话已失效，请重新登录。');
    if (row.sessions_valid_after && session.iat * 1000 < Date.parse(row.sessions_valid_after)) throw new ReportInputError('AUTH_REQUIRED', '密码已修改或已在其他设备退出，请重新登录。');
  }
  return session.uid;
};
const paymentError = error => {
  if (!(error instanceof ReportInputError)) console.error('[payment-error]', error);
  return json({ error: error.code || 'PAYMENT_FAILED', message: error instanceof ReportInputError ? error.message : '支付服务暂不可用。' }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'ACCESS_DENIED' ? 403 : error.code === 'PAYMENT_NOT_CONFIGURED' ? 503 : error.code === 'PAYMENT_UPSTREAM_FAILED' ? 502 : 422);
};
const isAdmin = async (db, userId) => { try { await requireRole(db, userId, 'admin'); return true; } catch { return false; } };
const wechatOff = () => json({ error: 'WECHATPAY_DISABLED', message: '网站当前未开放微信支付，可以使用兑换码开通。' }, 503);
// 付款页地址：只回到购买页本身，带上产品和付款后要回去的站内页面。
const checkoutPath = (productId, next) => `checkout.html?product=${encodeURIComponent(String(productId || ''))}${safeReturnPath(next) ? `&next=${encodeURIComponent(safeReturnPath(next))}` : ''}`;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
// 只有业务层主动抛出的 ReportInputError 文案可以给用户看；数据库或运行时异常的原文
// （可能含 SQL、表名、文件路径）只留在服务端日志里。
const publicMessage = (error, fallback) => {
  if (error instanceof ReportInputError) return error.message;
  console.error('[api-error]', error);
  return fallback;
};
// PDF 由部署环境提供（deploy/report-pdf.mjs，在单独线程里生成）。缓存键不含导出时间，内容没变就不重算。
const reportPdf = (env, report) => {
  if (typeof env.RENDER_REPORT_PDF !== 'function') throw new Error('RENDER_REPORT_PDF 未配置');
  return env.RENDER_REPORT_PDF(report.id + JSON.stringify(report.report), buildReportHtml(report, { pdf: true }), { title: reportFileName(report, 'pdf').replace(/\.pdf$/, ''), footerText: `升学有据 · 报告编号 ${report.id.slice(0, 8)}` });
};
const sameOrigin = (request, url) => request.headers.get('origin') === url.origin;

// 进程内的按 IP 限流：用于注册/登录这类不需要登录态的接口。注册要做 21 万次 PBKDF2，
// 不限流的话很容易被批量请求拖垮 CPU，也会产生大量垃圾账号。单机 Node 部署下足够；
// 若改为多实例部署，需要换成数据库或 KV 计数。
const ipBuckets = new Map();
function ipRateLimited(request, scope, limit, windowMs) {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || 'unknown';
  const key = `${scope}:${ip}`;
  const nowMs = Date.now();
  const bucket = ipBuckets.get(key);
  if (!bucket || nowMs - bucket.start >= windowMs) {
    ipBuckets.set(key, { start: nowMs, count: 1 });
    if (ipBuckets.size > 10_000) for (const [k, v] of ipBuckets) if (nowMs - v.start >= windowMs) ipBuckets.delete(k);
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}

// 报告份数（每份要调用两次大模型，控制成本）。只有成功保存的报告才计数，生成失败、复核不通过的不算。
//   未开通（高一免费预览）：每个账号总共 REPORTS_FREE_TOTAL_LIMIT 份（默认 1），每 24 小时 REPORTS_FREE_DAILY_LIMIT 份（默认 1）。
//   已开通：本期服务开通后总共 REPORTS_PAID_TOTAL_LIMIT 份（默认 5），每 24 小时 REPORTS_DAILY_LIMIT 份（默认 2）。开通前生成的免费预览不算在内。
// 填 0 表示不限。返回这次生成之后还剩几份（不限时为 null）。
const limitOf = (value, fallback) => { const n = Number(value ?? fallback); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
// 高一和高三分开计数：高一的免费预览不占高三的份数，反过来也一样。
async function countGenerated(db, userId, since, stage) {
  const like = stage === 'selection' ? '%"productId":"selection%' : '%"productId":"admission%';
  const used = await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE user_id = ? AND event_type = 'report_generated' AND created_at > ? AND metadata_json LIKE ?").bind(userId, since, like).all();
  return Number(used.results?.[0]?.n || 0);
}
async function requireReportQuota(db, userId, env, entitlement = null, stage = 'selection') {
  const free = !entitlement;
  const total = free ? limitOf(env.REPORTS_FREE_TOTAL_LIMIT, 1) : limitOf(env.REPORTS_PAID_TOTAL_LIMIT, 5);
  const daily = free ? limitOf(env.REPORTS_FREE_DAILY_LIMIT, 1) : limitOf(env.REPORTS_DAILY_LIMIT, 2);
  let remaining = null;
  if (total) {
    const since = free ? '' : String(entitlement.starts_at || '');
    const used = await countGenerated(db, userId, since, stage);
    if (used >= total) throw new ReportInputError('REPORT_QUOTA_USED', free
      ? `免费预览每个账号可以生成 ${total} 份，已经用过了。已生成的报告可在“我的账号”查看；开通完整版后，服务期内还可以再生成 ${limitOf(env.REPORTS_PAID_TOTAL_LIMIT, 5) || '多'} 份，${stage === 'selection' ? '对比不同组合' : '出分后用真实位次再算一次'}。`
      : `本期服务可以生成 ${total} 份报告，已经用完。已生成的报告都可以在“我的账号”查看和下载。`);
    remaining = total - used - 1;
  }
  if (daily && await countGenerated(db, userId, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), stage) >= daily) {
    throw new ReportInputError('REPORT_RATE_LIMITED', `24 小时内最多生成 ${daily} 份报告，请明天再试。已生成的报告可在“我的账号”查看。`);
  }
  return remaining;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/api/payments/alipay/notify') {
      try {
        const form = await request.formData();
        const params = Object.fromEntries(form.entries());
        return new Response(await handleNotify(env.DB, env, params), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
      } catch { return new Response('fail', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } }); }
    }
    if (request.method === 'GET' && url.pathname === '/api/payments/alipay/return') {
      const orderId = url.searchParams.get('order');
      let message = '正在确认支付结果。';
      let paid = false;
      if (!orderId) message = '未识别支付订单。请返回“我的账号”查看订单权益。';
      else {
        try {
          const result = await queryOrder(env.DB, env, await userFromSession(request, env), orderId);
          paid = Boolean(result.paid);
          message = paid ? '支付已确认，权益已开通。' : `支付状态：${result.status || '处理中'}。请勿重复付款，可稍后在“我的账号”重新查询。`;
        } catch (error) {
          message = error.code === 'AUTH_REQUIRED' ? '请使用下单账户登录后，在“我的账号”查看订单状态。' : '支付状态暂未确认。请勿重复付款，可稍后在“我的账号”重新查询。';
        }
      }
      // 付款成功后直接把家长送到账户中心的权益区，少点一次「返回」再找入口。
      const back = safeReturnPath(url.searchParams.get('next'));
      const cta = paid
        ? `<a class="cta" href="/${back ? escapeHtml(back) : 'account.html#entitlements'}">${back ? '回到报告，下载完整版 →' : '立即查看并下载资料 →'}</a><p class="hint">资料是单个 HTML 文件，手机上直接能看；需要 PDF 时用浏览器「打印 → 另存为 PDF」。</p>`
        : '';
      return new Response(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>支付结果确认｜升学有据</title>
<style>body{margin:0;padding:56px 20px;background:#f5f6f8;color:#1b2330;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}main{max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e6ec;border-radius:14px;padding:32px 28px;text-align:center}.k{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#5b6b82;margin:0 0 12px}h1{font-size:20px;line-height:1.5;margin:0 0 22px;font-weight:600}.cta{display:inline-block;background:#1f6feb;color:#fff;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:600}.hint{color:#77869c;font-size:13px;margin:14px 0 0}.sub{display:inline-block;margin-top:18px;color:#5b6b82;font-size:14px}a.sub{text-decoration:none}a.sub:hover{text-decoration:underline}</style></head>
<body><main><p class="k">支付结果</p><h1>${escapeHtml(message)}</h1>${cta}<a class="sub" href="/account.html">返回我的账号</a></main></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/alipay/page') {
      if (!publicPaymentsEnabled(env)) return json({ error: 'PAYMENTS_DISABLED', message: '网站当前未开放在线支付，请使用已有兑换码开通权益。' }, 503);
      if (request.headers.get('origin') !== url.origin) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        const input = await request.json();
        // 页面说明是不是手机；没说时按 User-Agent 判断。
        const mobile = typeof input.mobile === 'boolean' ? input.mobile : isMobileAgent(request.headers.get('user-agent'));
        const payment = await createPagePayment(env.DB, env, userId, input.productId, input.next, { mobile });
        return new Response(payment.paymentHtml, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
      } catch (error) { return paymentError(error); }
    }
    if (request.method === 'GET' && /^\/api\/payments\/alipay\/orders\/[^/]+$/.test(url.pathname)) {
      try {
        const result = await queryOrder(env.DB, env, await userFromSession(request, env), decodeURIComponent(url.pathname.split('/').at(-1)));
        return json({ ok: true, ...result });
      }
      catch (error) { return paymentError(error); }
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/alipay/orders/refresh-latest') {
      if (request.headers.get('origin') !== url.origin) return json({ message: '请从本站提交。' }, 403);
      try { return json({ ok: true, ...(await queryLatestPendingOrder(env.DB, env, await userFromSession(request, env))) }); }
      catch (error) { return paymentError(error); }
    }
    if (request.method === 'POST' && /^\/api\/payments\/alipay\/orders\/[^/]+\/close$/.test(url.pathname)) {
      if (request.headers.get('origin') !== url.origin) return json({ message: '请从本站提交。' }, 403);
      try {
        const result = await closeOrder(env.DB, env, await userFromSession(request, env), decodeURIComponent(url.pathname.split('/')[5]));
        return json({ ok: true, ...result });
      }
      catch (error) { return paymentError(error); }
    }
    if (request.method === 'POST' && /^\/api\/admin\/payments\/alipay\/orders\/[^/]+\/refund$/.test(url.pathname)) {
      if (request.headers.get('origin') !== url.origin) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'admin');
        return json({ ok: true, ...(await refundOrder(env.DB, env, decodeURIComponent(url.pathname.split('/')[6]))) });
      } catch (error) { return paymentError(error); }
    }
    if (request.method === 'GET' && /^\/api\/admin\/payments\/alipay\/orders\/[^/]+\/refund$/.test(url.pathname)) {
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'admin');
        return json({ ok: true, ...(await queryRefund(env.DB, env, decodeURIComponent(url.pathname.split('/')[6]))) });
      } catch (error) { return paymentError(error); }
    }
    // ---------- 微信支付（商户号直连） ----------
    // 回调：微信服务器直接 POST，不带登录态。必须先读原文验签，再解密；处理成功回 204，失败回 4xx/5xx 让微信重试。
    if (request.method === 'POST' && url.pathname === '/api/payments/wechat/notify') {
      const fail = (status, message) => json({ code: 'FAIL', message }, status);
      try {
        const raw = await request.text();
        if (raw.length > 64 * 1024) return fail(413, '通知内容过大');
        await handleWechatNotify(env.DB, env, request.headers, raw);
        return new Response(null, { status: 204 });
      } catch (error) {
        console.error('[wechatpay] notify rejected:', error?.code || error?.message);
        return fail(error?.code === 'PAYMENT_SIGNATURE_INVALID' ? 401 : error?.code === 'PAYMENT_NOTIFY_INVALID' ? 400 : 500, '失败');
      }
    }
    // 创建订单：{ productId, mode: native | jsapi | h5 }。
    if (request.method === 'POST' && url.pathname === '/api/payments/wechat/orders') {
      if (!wechatPayEnabled(env) && !wechatPayTestMode(env)) return wechatOff();
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      if (ipRateLimited(request, 'wechat-order', 30, 10 * 60 * 1000)) return json({ error: 'RATE_LIMIT', message: '下单太频繁，请稍后再试。' }, 429);
      let input = {};
      try {
        const userId = await userFromSession(request, env);
        const admin = await isAdmin(env.DB, userId);
        // 测试模式：只有管理员能下单。
        if (!wechatPayEnabled(env) && !admin) return wechatOff();
        input = await request.json().catch(() => ({}));
        const order = await createWechatOrder(env.DB, env, userId, input.productId, String(input.mode || ''), { clientIp: request.headers.get('x-real-ip') || '', admin });
        return json({ ok: true, ...order });
      } catch (error) {
        if (error.code === 'WECHAT_OPENID_REQUIRED') {
          try { return json({ error: error.code, message: error.message, oauthUrl: `/api/payments/wechat/oauth?product=${encodeURIComponent(String(input.productId || ''))}${safeReturnPath(input.next) ? `&next=${encodeURIComponent(safeReturnPath(input.next))}` : ''}` }, 409); }
          catch (inner) { return paymentError(inner); }
        }
        return paymentError(error);
      }
    }
    // 订单状态查询：付款页轮询用；未付时会去微信查一次，查到已付就开通。
    if (request.method === 'GET' && /^\/api\/payments\/wechat\/orders\/[^/]+$/.test(url.pathname)) {
      try { return json({ ok: true, ...(await queryWechatOrder(env.DB, env, await userFromSession(request, env), decodeURIComponent(url.pathname.split('/').at(-1)))) }); }
      catch (error) { return paymentError(error); }
    }
    if (request.method === 'POST' && /^\/api\/payments\/wechat\/orders\/[^/]+\/close$/.test(url.pathname)) {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try { return json({ ok: true, ...(await closeWechatOrder(env.DB, env, await userFromSession(request, env), decodeURIComponent(url.pathname.split('/')[5]))) }); }
      catch (error) { return paymentError(error); }
    }
    // 微信里付款前取 openid：跳到微信网页授权（静默，不弹确认），回来后存下 openid 再回到购买页。
    if (request.method === 'GET' && url.pathname === '/api/payments/wechat/oauth') {
      const product = url.searchParams.get('product') || '';
      const back = checkoutPath(product, url.searchParams.get('next'));
      try {
        if (!wechatPayEnabled(env) && !wechatPayTestMode(env)) throw new ReportInputError('WECHATPAY_DISABLED', '网站当前未开放微信支付。');
        const userId = await userFromSession(request, env);
        return new Response(null, { status: 302, headers: { location: buildOauthUrl(env, userId, back), 'cache-control': 'no-store' } });
      } catch (error) {
        if (error.code === 'AUTH_REQUIRED') return new Response(null, { status: 302, headers: { location: `/auth.html?next=${encodeURIComponent(back)}` } });
        return new Response(null, { status: 302, headers: { location: `/${back}&wx=fail` } });
      }
    }
    if (request.method === 'GET' && url.pathname === '/api/payments/wechat/oauth/callback') {
      try {
        const userId = await userFromSession(request, env);
        const back = await finishOauth(env.DB, env, userId, url.searchParams.get('code'), url.searchParams.get('state'));
        const target = /^checkout\.html\?product=[\w-]+(&next=[^&#]*)?$/.test(back) ? back : 'checkout.html';
        return new Response(null, { status: 302, headers: { location: `/${target}${target.includes('?') ? '&' : '?'}wx=ready`, 'cache-control': 'no-store' } });
      } catch (error) {
        return new Response(null, { status: 302, headers: { location: error.code === 'AUTH_REQUIRED' ? '/auth.html?next=checkout.html' : '/checkout.html?wx=fail' } });
      }
    }
    if (/^\/api\/admin\/payments\/wechat\/orders\/[^/]+\/refund$/.test(url.pathname) && ['GET', 'POST'].includes(request.method)) {
      if (request.method === 'POST' && !sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'admin');
        const orderId = decodeURIComponent(url.pathname.split('/')[6]);
        return json({ ok: true, ...(request.method === 'POST' ? await refundWechatOrder(env.DB, env, orderId) : await queryWechatRefund(env.DB, env, orderId)) });
      } catch (error) { return paymentError(error); }
    }
    if(request.method==='GET' && (url.pathname==='/api/download-access'||/^\/api\/reports\/[^/]+\/download$/.test(url.pathname))){
      try{
        const userId=await userFromSession(request,env);
        if(url.pathname==='/api/download-access'){
          await requireDownloadAccess(env.DB,userId,url.searchParams.get('stage'),url.searchParams.get('province'));
          return json({ok:true});
        }
        const report=await readOwnedReport(env.DB,userId,url.pathname.split('/')[3]);
        await requireDownloadAccess(env.DB,userId,report.derived.productId==='selection-starter-19-9'?'selection':'admission',report.provinceCode);
        // 交付「自包含 HTML 单文件」而非 JSON：家长双击就能看，也能自己打印成 PDF。
        // filename 走 RFC 5987，避免中文文件名在不同浏览器下变成乱码。
        // 记录下载：退款规则是「付款后 7 天内未下载可退」，处理退款时要能查到是否下载过。
        await env.DB.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at) VALUES (?, ?, 'report_downloaded', 'report', ?, '{}', ?)`)
          .bind(crypto.randomUUID(),userId,report.id,new Date().toISOString()).run();
        const fileName=reportFileName(report);
        return new Response(buildReportHtml(report),{headers:{'content-type':'text/html; charset=utf-8','content-disposition':`attachment; filename="report-${report.id}.html"; filename*=UTF-8''${encodeURIComponent(fileName)}`,'cache-control':'no-store'}});
      }catch(error){return json({error:error.code||'DOWNLOAD_FAILED',message:error instanceof ReportInputError?error.message:'资料下载暂不可用。'},error.code==='AUTH_REQUIRED'?401:error.code==='ENTITLEMENT_REQUIRED'?403:422);}
    }
    // 下载 PDF 第一步：检查权限、生成好 PDF、记一次下载，返回 10 分钟内有效的链接。
    if (request.method === 'POST' && /^\/api\/reports\/[^/]+\/pdf-link$/.test(url.pathname)) {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      if (ipRateLimited(request, 'pdf-link', 30, 10 * 60 * 1000)) return json({ error: 'PDF_RATE_LIMITED', message: '下载过于频繁，请 10 分钟后再试。' }, 429);
      try {
        const userId = await userFromSession(request, env);
        const report = await readOwnedReport(env.DB, userId, url.pathname.split('/')[3]);
        await requireDownloadAccess(env.DB, userId, reportStage(report), report.provinceCode);
        await reportPdf(env, report);
        await env.DB.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at) VALUES (?, ?, 'report_downloaded', 'report', ?, '{"format":"pdf"}', ?)`)
          .bind(crypto.randomUUID(), userId, report.id, new Date().toISOString()).run();
        return json({ ok: true, url: `/api/report-files/${await createPdfLink({ userId, reportId: report.id }, env.SESSION_SIGNING_SECRET)}`, fileName: reportFileName(report, 'pdf') });
      } catch (error) {
        if (!(error instanceof ReportInputError)) console.error('[report-pdf]', error);
        return json({ error: error.code || 'PDF_FAILED', message: error instanceof ReportInputError ? error.message : 'PDF 暂时没有生成成功，请稍后再试。' }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'ENTITLEMENT_REQUIRED' ? 403 : error instanceof ReportInputError ? 422 : 503);
      }
    }
    // 第二步：凭链接取文件，不看登录状态（微信会转到没有登录的浏览器里下载）。地址不能以 .pdf 结尾，否则会被 Nginx 当成静态文件。
    if (['GET', 'HEAD'].includes(request.method) && url.pathname.startsWith('/api/report-files/')) {
      if (ipRateLimited(request, 'pdf-file', 120, 10 * 60 * 1000)) return new Response('下载过于频繁，请 10 分钟后再试。', { status: 429, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      const link = await verifyPdfLink(url.pathname.slice('/api/report-files/'.length), env.SESSION_SIGNING_SECRET);
      const notice = (text, status) => new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>升学有据</title><body style="font:17px/1.8 sans-serif;padding:32px 20px;max-width:520px;margin:auto"><p>${text}</p><p><a href="/account.html">去我的账号</a></p></body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
      if (!link) return notice('这个下载链接已经过期。请回到报告页，再点一次“下载 PDF”。', 410);
      try {
        const report = await readOwnedReport(env.DB, link.uid, link.rid);
        await requireDownloadAccess(env.DB, link.uid, reportStage(report), report.provinceCode);
        const file = await reportPdf(env, report);
        // 苹果手机的微信不能存文件，但能直接打开 PDF，所以用 inline；其他情况都按下载处理。
        const agent = request.headers.get('user-agent') || '';
        const inline = /MicroMessenger/i.test(agent) && /iPhone|iPad|iPod|Macintosh/i.test(agent);
        return new Response(request.method === 'HEAD' ? null : file, { headers: { 'content-type': 'application/pdf', 'content-length': String(file.byteLength), 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="report-${report.id.slice(0, 8)}.pdf"; filename*=UTF-8''${encodeURIComponent(reportFileName(report, 'pdf'))}`, 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } });
      } catch (error) {
        if (!(error instanceof ReportInputError)) console.error('[report-pdf]', error);
        return notice(error instanceof ReportInputError ? escapeHtml(error.message) : 'PDF 暂时没有生成成功，请回到报告页再试一次。', error instanceof ReportInputError ? 403 : 503);
      }
    }
    if((request.method==='GET' && url.pathname==='/api/admin/redemption-codes') || (request.method==='POST' && ['/api/redeem','/api/admin/redemption-codes','/api/admin/redemption-codes/revoke','/api/admin/redemption-codes/send-sms'].includes(url.pathname))){
      if(request.method==='POST' && request.headers.get('origin')!==url.origin)return json({message:'请从本站提交。'},403);
      try {
        const userId=await userFromSession(request,env);
        if(request.method==='GET')return json({ok:true,...await listCodes(env.DB,userId,url.searchParams.get('state')||'all',Number(url.searchParams.get('page')||1))});
        const input=await request.json();
        if(url.pathname.endsWith('/send-sms'))return json({ok:true,...await sendCodeSms(env.DB,userId,env,input)});
        const result=url.pathname==='/api/redeem'?await redeemCode(env.DB,userId,input.code):url.pathname.endsWith('/revoke')?await revokeCode(env.DB,userId,input.id,input.reason):await issueCode(env.DB,userId,input.productId);
        return json({ok:true,...result});
      }catch(error){return json({error:error.code||'REDEMPTION_FAILED',message:error instanceof ReportInputError?error.message:'兑换服务暂不可用。'},error.code==='AUTH_REQUIRED'?401:error.code==='ACCESS_DENIED'?403:error.code==='RATE_LIMIT'?429:422);}
    }
    if (request.method === 'GET' && url.pathname === '/api/health') {
      const smsConfigured = Boolean(env.ALIYUN_ACCESS_KEY_ID && env.ALIYUN_ACCESS_KEY_SECRET && env.ALIYUN_SMS_SIGN_NAME && env.ALIYUN_SMS_TEMPLATE_CODE && env.SMS_CODE_PEPPER && env.SESSION_SIGNING_SECRET?.length >= 32);
      return json({ ok: true, service: 'gaokao-api', smsLoginEnabled: false, smsConfigured, redemptionSmsConfigured: Boolean(env.ALIYUN_ACCESS_KEY_ID && env.ALIYUN_ACCESS_KEY_SECRET && env.ALIYUN_SMS_SIGN_NAME && env.ALIYUN_SMS_REDEMPTION_TEMPLATE_CODE), paymentConfigured: await alipayConfigured(env), publicPaymentsEnabled: publicPaymentsEnabled(env), wechatPayConfigured: wechatPayConfigured(env), wechatPayMode: wechatPayEnabled(env) ? 'on' : wechatPayTestMode(env) ? 'test' : 'off', wechatJsapiReady: wechatJsapiReady(env) });
    }
    if (request.method === 'GET' && url.pathname === '/api/products') {
      try {
        const paymentConfigured = await alipayConfigured(env);
        const paymentCheckoutEnabled = paymentConfigured && publicPaymentsEnabled(env);
        // 测试模式下，只有登录的管理员看得到微信支付和 1 分钱测试商品。
        let admin = false;
        if (wechatPayTestMode(env)) { try { admin = await isAdmin(env.DB, await userFromSession(request, env)); } catch { admin = false; } }
        const wechatCheckoutEnabled = (wechatPayEnabled(env) || admin) && wechatPayConfigured(env);
        const onSale = sellableProductIds(env);
        const products = (await listProducts(env.DB, paymentCheckoutEnabled)).map(product => ({ ...product, onSale: onSale.has(product.id) }));
        if (admin) products.push({ id: TEST_PRODUCT_ID, name: '微信支付接通测试', tier: 'free', stage: 'test', currency: 'CNY', checkoutAvailable: true, priceCents: 1, durationDays: null, description: '只用来确认微信支付已接通，不开通任何服务。', onSale: true });
        return json({ ok: true, products, paymentConfigured, paymentCheckoutEnabled, wechatCheckoutEnabled, wechatJsapiEnabled: wechatCheckoutEnabled && wechatJsapiReady(env), wechatH5Enabled: wechatCheckoutEnabled && wechatH5Enabled(env) });
      } catch (error) { return json({ error: error.code || 'PRODUCTS_UNAVAILABLE', message: publicMessage(error, '产品服务暂不可用。') }, 503); }
    }
    if (request.method === 'GET' && url.pathname === '/api/data-coverage') {
      try { return json({ ok: true, coverage: await publicFactCoverage(env.DB, env) }); }
      catch (error) { return json({ error: error.code || 'COVERAGE_UNAVAILABLE', message: publicMessage(error, '数据覆盖状态暂不可用。') }, 503); }
    }
    // 免费选科要求查询：不登录、不调用 AI。由部署环境在单独线程里查（deploy/requirement-lookup.mjs）。
    if (request.method === 'GET' && url.pathname === '/api/requirements') {
      if (ipRateLimited(request, 'requirements', 120, 10 * 60 * 1000)) return json({ error: 'LOOKUP_RATE_LIMITED', message: '查询太频繁，请 10 分钟后再试。' }, 429);
      try {
        const get = key => url.searchParams.get(key) || '';
        return json({ ok: true, result: await env.LOOKUP_REQUIREMENTS({ province: get('province'), by: get('by'), combo: get('combo'), q: get('q') }) });
      } catch (error) {
        if (error instanceof LookupInputError) return json({ error: 'LOOKUP_INPUT', message: error.message }, 422);
        return json({ error: 'LOOKUP_UNAVAILABLE', message: '查询暂时不可用，请稍后再试。' }, 503);
      }
    }
    if (request.method === 'POST' && url.pathname === '/api/feedback') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      if (ipRateLimited(request, 'feedback', 10, 60 * 60 * 1000)) return json({ error: 'FEEDBACK_RATE_LIMITED', message: '提交过于频繁，请一小时后再试。' }, 429);
      try {
        const input = await request.json().catch(() => ({}));
        let userId = null;
        try { userId = await userFromSession(request, env); } catch {}
        return json({ ok: true, ...(await submitFeedback(env.DB, userId, input)) });
      } catch (error) { return json({ error: error.code || 'FEEDBACK_FAILED', message: publicMessage(error, '提交失败，请稍后再试。') }, error instanceof ReportInputError ? 422 : 503); }
    }
    if ((request.method === 'GET' && url.pathname === '/api/admin/feedback') || (request.method === 'POST' && url.pathname === '/api/admin/feedback/done')) {
      if (request.method === 'POST' && !sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'admin');
        if (request.method === 'POST') return json({ ok: true, ...(await markFeedbackDone(env.DB, (await request.json().catch(() => ({}))).id)) });
        return json({ ok: true, items: await listFeedback(env.DB, { status: url.searchParams.get('status') || 'new' }) });
      } catch (error) { return json({ error: error.code || 'FEEDBACK_UNAVAILABLE', message: publicMessage(error, '无法读取反馈。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 503); }
    }
    if (request.method === 'GET' && url.pathname === '/api/admin/customers') {
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'admin');
        const exporting = url.searchParams.get('export') === '1';
        const result = await listCustomers(env.DB, { q: url.searchParams.get('q'), page: url.searchParams.get('page'), pageSize: exporting ? 5000 : 50 });
        // 客户手机号是个人信息：导出整表时留一条审计记录。
        if (exporting) await env.DB.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at) VALUES (?, ?, 'customers_exported', 'user', NULL, ?, ?)`)
          .bind(crypto.randomUUID(), userId, JSON.stringify({ rows: result.items.length, q: url.searchParams.get('q') || '' }), new Date().toISOString()).run();
        return json({ ok: true, stats: exporting ? undefined : await customerStats(env.DB), ...result });
      } catch (error) { return json({ error: error.code || 'CUSTOMERS_UNAVAILABLE', message: publicMessage(error, '无法读取客户列表。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 503); }
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/send-code') {
      return json({ error: 'SMS_LOGIN_DISABLED', message: '本站已改用账户名和密码登录，不发送登录验证码。' }, 410);
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/register') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      if (ipRateLimited(request, 'register', 10, 60 * 60 * 1000)) return json({ error: 'REGISTER_RATE_LIMITED', message: '注册过于频繁，请一小时后再试。' }, 429);
      try {
        const input = await request.json().catch(() => ({}));
        const account = await registerPasswordAccount(env.DB, input);
        const token = await createSession(account.userId, env.SESSION_SIGNING_SECRET);
        return new Response(JSON.stringify({ ok: true, loginName: account.loginName, hasContactPhone: account.hasContactPhone }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': sessionCookie(token, url.protocol === 'https:') } });
      } catch (error) { return json({ error: error.code || 'REGISTER_FAILED', message: publicMessage(error, '注册失败，请稍后再试。') }, error.code === 'DATABASE_NOT_CONFIGURED' ? 503 : error instanceof ReportInputError ? 422 : 500); }
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/login') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      // 按账户名的锁定挡不住“一个常见密码试遍很多账户名”，这里再按 IP 兜一层。
      if (ipRateLimited(request, 'login', 30, 15 * 60 * 1000)) return json({ error: 'LOGIN_RATE_LIMITED', message: '登录尝试过多，请 15 分钟后再试。' }, 429);
      try {
        const input = await request.json().catch(() => ({}));
        const account = await loginWithPassword(env.DB, input);
        const token = await createSession(account.userId, env.SESSION_SIGNING_SECRET);
        return new Response(JSON.stringify({ ok: true, loginName: account.loginName, hasContactPhone: account.hasContactPhone }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': sessionCookie(token, url.protocol === 'https:') } });
      } catch (error) { return json({ error: error.code || 'LOGIN_FAILED', message: publicMessage(error, '登录失败，请稍后再试。') }, error.code === 'LOGIN_RATE_LIMITED' ? 429 : error.code === 'DATABASE_NOT_CONFIGURED' ? 503 : error instanceof ReportInputError ? 422 : 500); }
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/bind-phone') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        const input = await request.json().catch(() => ({}));
        const bound = await bindContactPhone(env.DB, userId, input.contactPhone);
        return json({ ok: true, contactPhoneMasked: bound.masked });
      } catch (error) {
        const code = error.code || 'BIND_PHONE_FAILED';
        return json({ error: code, message: publicMessage(error, '保存失败，请稍后再试。') }, code === 'AUTH_REQUIRED' ? 401 : code === 'DATABASE_NOT_CONFIGURED' ? 503 : 422);
      }
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/verify-code') {
      return json({ error: 'SMS_LOGIN_DISABLED', message: '本站已改用账户名和密码登录，不发送登录验证码。' }, 410);
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      return new Response(null, { status: 204, headers: { 'set-cookie': clearSessionCookie(url.protocol === 'https:'), 'cache-control': 'no-store' } });
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/logout-all') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        await revokeSessions(env.DB, await userFromSession(request, env));
        return new Response(null, { status: 204, headers: { 'set-cookie': clearSessionCookie(url.protocol === 'https:'), 'cache-control': 'no-store' } });
      } catch (error) { return json({ error: error.code || 'LOGOUT_FAILED', message: publicMessage(error, '操作失败，请稍后再试。') }, error.code === 'AUTH_REQUIRED' ? 401 : 503); }
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/password') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      if (ipRateLimited(request, 'password', 10, 15 * 60 * 1000)) return json({ error: 'PASSWORD_RATE_LIMITED', message: '尝试过多，请 15 分钟后再试。' }, 429);
      try {
        const userId = await userFromSession(request, env);
        await changePassword(env.DB, userId, await request.json().catch(() => ({})));
        // 当前设备换发新会话，保持登录；其他设备上的旧会话随之失效。
        const token = await createSession(userId, env.SESSION_SIGNING_SECRET);
        return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': sessionCookie(token, url.protocol === 'https:') } });
      } catch (error) { return json({ error: error.code || 'PASSWORD_CHANGE_FAILED', message: publicMessage(error, '修改失败，请稍后再试。') }, error.code === 'AUTH_REQUIRED' ? 401 : error instanceof ReportInputError ? 422 : 503); }
    }
    if (request.method === 'POST' && url.pathname === '/api/admin/users/reset-password') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        const adminId = await userFromSession(request, env);
        await requireRole(env.DB, adminId, 'admin');
        const result = await adminResetPassword(env.DB, (await request.json().catch(() => ({}))).loginName);
        await env.DB.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at) VALUES (?, ?, 'password_reset_by_admin', 'user', ?, '{}', ?)`)
          .bind(crypto.randomUUID(), adminId, result.loginName, new Date().toISOString()).run();
        return json({ ok: true, ...result });
      } catch (error) { return json({ error: error.code || 'RESET_FAILED', message: publicMessage(error, '重置失败。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : error instanceof ReportInputError ? 422 : 503); }
    }
    if (request.method === 'GET' && url.pathname === '/api/me') {
      try {
        const userId = await userFromSession(request, env);
        if (!env.DB?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '账户数据库尚未连接。');
        const result = await env.DB.prepare('SELECT phone, phone_verified_at, login_name, contact_phone FROM users WHERE id = ? LIMIT 1').bind(userId).all();
        const user = result?.results?.[0];
        if (!user) throw new ReportInputError('AUTH_REQUIRED', '登录会话已失效，请重新登录。');
        const contact = String(user.contact_phone || '');
        const roles = ((await env.DB.prepare('SELECT role FROM user_roles WHERE user_id = ?').bind(userId).all()).results || []).map(row => row.role);
        return json({ ok: true, user: { roles, loginName: user.login_name || null, phoneLast4: user.login_name ? null : String(user.phone).slice(-4), contactPhoneMasked: contact ? `${contact.slice(0, 3)}****${contact.slice(-4)}` : null, verifiedAt: user.phone_verified_at } });
      } catch (error) { return json({ error: error.code || 'AUTH_REQUIRED', message: publicMessage(error, '请先登录。') }, error.code === 'DATABASE_NOT_CONFIGURED' ? 503 : 401); }
    }
    if (request.method === 'GET' && url.pathname === '/api/entitlements') {
      try {
        const userId = await userFromSession(request, env);
        return json({ ok: true, entitlements: await listEntitlements(env.DB, userId) });
      } catch (error) { return json({ error: error.code || 'AUTH_REQUIRED', message: publicMessage(error, '请先登录。') }, error.code === 'DATABASE_NOT_CONFIGURED' ? 503 : 401); }
    }
    if (request.method === 'POST' && url.pathname === '/api/orders') {
      return json({ error: 'PAYMENT_NOT_CONFIGURED', message: '请使用支付宝网页支付接口创建订单。' }, 503);
    }
    if (request.method === 'GET' && /^\/api\/reports\/jobs\/[^/]+$/.test(url.pathname)) {
      try {
        const userId = await userFromSession(request, env);
        const job = await readJob(env.DB, userId, decodeURIComponent(url.pathname.split('/').at(-1)));
        if (job.status === 'running') return json({ ok: true, status: 'running' });
        if (job.status === 'failed') return json({ ok: true, status: 'failed', error: job.error_code, message: job.error_message });
        // 完成时按「现在」的权益决定给完整版还是预览版：用户可能在等待期间已经付款或兑换。
        const saved = await readOwnedReport(env.DB, userId, job.report_id);
        const stage = reportStage(saved);
        const unlocked = await hasDownloadAccess(env.DB, userId, stage, saved.provinceCode);
        return json({ ok: true, status: 'done', reportId: saved.id, stage, unlocked, report: unlocked ? saved.report : previewReport(saved.report) });
      } catch (error) { return json({ error: error.code || 'JOB_UNAVAILABLE', message: publicMessage(error, '无法读取生成进度。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'JOB_NOT_FOUND' ? 404 : 503); }
    }
    if (request.method === 'GET' && url.pathname === '/api/reports') {
      try {
        const userId = await userFromSession(request, env);
        return json({ ok: true, reports: await listOwnedReports(env.DB, userId, url.searchParams.get('limit')) });
      } catch (error) { return json({ error: error.code || 'REPORTS_UNAVAILABLE', message: publicMessage(error, '无法读取报告列表。') }, error.code === 'AUTH_REQUIRED' ? 401 : 503); }
    }
    if (request.method === 'GET' && /^\/api\/reports\/[^/]+$/.test(url.pathname)) {
      try {
        const userId = await userFromSession(request, env);
        const report = await readOwnedReport(env.DB, userId, url.pathname.split('/').at(-1));
        const stage = reportStage(report);
        const unlocked = await hasDownloadAccess(env.DB, userId, stage, report.provinceCode);
        return json({ ok: true, report: unlocked ? { ...report, stage, unlocked } : { ...report, stage, unlocked, report: previewReport(report.report) } });
      } catch (error) { return json({ error: error.code || 'REPORT_NOT_FOUND', message: publicMessage(error, '无法读取报告。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'DATABASE_NOT_CONFIGURED' ? 503 : 404); }
    }
    // 高一：只按新条件重算表格，不调用大模型、不计报告份数（见 report-recalc.mjs）。
    if (request.method === 'POST' && /^\/api\/reports\/[^/]+\/recalc$/.test(url.pathname)) {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        const input = await request.json().catch(() => { throw new ReportInputError('INVALID_BODY', '请求格式不正确。'); });
        const result = await recalcReport(env.DB, userId, decodeURIComponent(url.pathname.split('/')[3]), input?.selection, env);
        const unlocked = await hasDownloadAccess(env.DB, userId, 'selection', result.provinceCode);
        return json({ ok: true, reportId: result.id, stage: 'selection', unlocked, report: unlocked ? result.report : previewReport(result.report) });
      } catch (error) {
        const status = { AUTH_REQUIRED: 401, REPORT_NOT_FOUND: 404, REPORT_RATE_LIMITED: 429 }[error.code] || (error instanceof ReportInputError ? 422 : 500);
        if (status === 500) console.error('[report-recalc]', error);
        return json({ error: error.code || 'RECALC_FAILED', message: publicMessage(error, '重算失败，请稍后再试。') }, status);
      }
    }
    if (request.method === 'GET' && url.pathname === '/api/internal/fact-candidates') {
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'fact_reviewer');
        return json({ ok: true, items: await pendingCandidates(env.DB, {
          province: url.searchParams.get('province'),
          factType: url.searchParams.get('factType'),
          limit: url.searchParams.get('limit')
        }) });
      } catch (error) { return json({ error: error.code || 'REVIEW_QUEUE_FAILED', message: publicMessage(error, '无法读取审核队列。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 422); }
    }
    if (request.method === 'GET' && url.pathname === '/api/internal/fact-candidates/summary') {
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'fact_reviewer');
        return json({ ok: true, ...(await candidateSummary(env.DB)) });
      } catch (error) { return json({ error: error.code || 'REVIEW_SUMMARY_FAILED', message: publicMessage(error, '无法读取审核进度。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 422); }
    }
    // 按页审核：页列表、某页全部候选、整页提交。
    if (request.method === 'GET' && (url.pathname === '/api/internal/fact-candidates/pages' || url.pathname === '/api/internal/fact-candidates/page')) {
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'fact_reviewer');
        if (url.pathname.endsWith('/pages')) return json({ ok: true, pages: await pendingPages(env.DB, { province: url.searchParams.get('province'), keyword: url.searchParams.get('keyword') }) });
        return json({ ok: true, items: await pageCandidates(env.DB, { snapshotId: url.searchParams.get('snapshot'), page: url.searchParams.get('page') }) });
      } catch (error) { return json({ error: error.code || 'REVIEW_QUEUE_FAILED', message: publicMessage(error, '无法读取审核队列。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 422); }
    }
    // 随机抽查 + 批量通过
    if (request.method === 'GET' && (url.pathname === '/api/internal/fact-candidates/snapshots' || url.pathname === '/api/internal/fact-candidates/sample')) {
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'fact_reviewer');
        if (url.pathname.endsWith('/snapshots')) return json({ ok: true, snapshots: await listSnapshots(env.DB) });
        return json({ ok: true, sample: await sampleStatus(env.DB, { snapshotId: url.searchParams.get('snapshot') }) });
      } catch (error) { return json({ error: error.code || 'REVIEW_QUEUE_FAILED', message: publicMessage(error, '无法读取抽查进度。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 422); }
    }
    if (request.method === 'POST' && (url.pathname === '/api/internal/fact-candidates/sample' || url.pathname === '/api/internal/fact-candidates/bulk-approve')) {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'fact_reviewer');
        const input = await request.json().catch(() => ({}));
        if (url.pathname.endsWith('/sample')) return json({ ok: true, sample: await drawSample(env.DB, { snapshotId: input.snapshotId, userId }) });
        return json({ ok: true, result: await bulkApprove(env.DB, { snapshotId: input.snapshotId, userId, input }) });
      } catch (error) { return json({ error: error.code || 'FACT_REVIEW_FAILED', message: publicMessage(error, '操作失败。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 422); }
    }
    if (request.method === 'POST' && url.pathname === '/api/internal/fact-candidates/review-batch') {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'fact_reviewer');
        const input = await request.json().catch(() => ({}));
        return json({ ok: true, result: await reviewCandidates(env.DB, { ids: input.ids, reviewerId: userId, input }) });
      } catch (error) { return json({ error: error.code || 'FACT_REVIEW_FAILED', message: publicMessage(error, '无法提交审核结果。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 422); }
    }
    if (request.method === 'POST' && /^\/api\/internal\/fact-candidates\/[^/]+\/review$/.test(url.pathname)) {
      if (!sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      try {
        const userId = await userFromSession(request, env);
        await requireRole(env.DB, userId, 'fact_reviewer');
        const candidateId = decodeURIComponent(url.pathname.split('/')[4]);
        const input = await request.json().catch(() => ({}));
        return json({ ok: true, result: await reviewCandidate(env.DB, { candidateId, reviewerId: userId, input }) });
      } catch (error) { return json({ error: error.code || 'FACT_REVIEW_FAILED', message: publicMessage(error, '无法提交审核结果。') }, error.code === 'AUTH_REQUIRED' ? 401 : error.code === 'REVIEWER_REQUIRED' ? 403 : 422); }
    }
    if (request.method === 'POST' && (url.pathname === '/api/reports/generate' || url.pathname === '/api/internal/reports/quality-check')) {
      // /generate accepts only a family profile; facts are fetched from D1.
      // The separately named internal route permits a synthetic evidence pack
      // solely for controlled model-quality checks.
      if (env.REPORTS_ENABLED !== 'true') {
        return json({ error: 'REPORTS_NOT_ENABLED', message: 'AI 报告服务尚未开放。' }, 503);
      }
      const internalQualityCheck = url.pathname === '/api/internal/reports/quality-check';
      if (!internalQualityCheck && !sameOrigin(request, url)) return json({ message: '请从本站提交。' }, 403);
      if (internalQualityCheck && (!env.REPORTS_INTERNAL_TEST_TOKEN || request.headers.get('x-report-test-token') !== env.REPORTS_INTERNAL_TEST_TOKEN)) {
        return json({ error: 'REPORT_AUTH_REQUIRED', message: '报告服务需要已验证的访问权限。' }, 401);
      }
      try {
        const input = await request.json().catch(() => { throw new ReportInputError('INVALID_BODY', '报告请求格式不正确。'); });
        const userId = internalQualityCheck ? null : await userFromSession(request, env);
        const profile = sanitizeFamilyProfile(input.profile);
        let reportProductId = input.productId;
        let unlocked = true;
        let remaining = null;
        if (!internalQualityCheck) {
          const verified=await env.DB.prepare('SELECT id FROM users WHERE id=? AND (phone_verified_at IS NOT NULL OR password_hash IS NOT NULL)').bind(userId).all();
          if(!verified.results?.length)throw new ReportInputError('AUTH_REQUIRED','请先登录有效账户。');
          // 本省还没有人工核验过的选科要求时，报告只会是一堆「待核验」，不生成，也就不会让家长为空报告付费。
          if (profile.stage === 'selection') {
            const covered = await env.DB.prepare(`SELECT SUM(c.verified_count) AS n FROM official_fact_counts c JOIN official_fact_snapshots s ON s.id = c.snapshot_id
              WHERE s.status = 'published' AND c.fact_type = 'program_requirement'
                AND (c.province_code = ? OR c.province_code = 'ALL') AND c.stage IN ('selection', 'all')`).bind(profile.provinceCode).all();
            if (Number(covered.results?.[0]?.n || 0) < provinceOpenMin(env)) throw new ReportInputError('PROVINCE_NOT_COVERED', '你所在省份的选科要求还在核验中，暂时不能生成报告。可以先登记，开通时第一时间通知你。');
          }
          // 高三只在接好数据（投档表 + 一分一段表）的省份开放；要有位次或分数和三门选考科目，程序才能分档。
          if (profile.stage === 'admission') {
            if (!admissionOpen(profile.provinceCode)) throw new ReportInputError('PROVINCE_NOT_COVERED', `高三志愿报告已开通${Object.values(ADMISSION_PROVINCES).map(p => p.name).join('、')}，你所在省份的投档数据还在核对中。可以先登记，开通时第一时间通知你。`);
            if (!profile.admission?.score && !profile.admission?.rank) throw new ReportInputError('INVALID_PROFILE', '请填写分数或位次（模考的也可以）。');
            if (profile.admission.subjects.length !== 3) throw new ReportInputError('INVALID_PROFILE', admissionMode(profile.provinceCode) === '312' ? '请选好三门选考科目（物理和历史必须选一门，也只能选一门）。' : '请选好三门选考科目。');
          }
          // 高一、高三都可以免费生成，网页上看预览，付款下载后解锁完整版。
          let entitlement = null;
          try { entitlement = await requireStageEntitlement(env.DB, userId, profile.stage, profile.provinceCode); }
          catch (error) { if (error.code !== 'ENTITLEMENT_REQUIRED') throw error; }
          reportProductId = entitlement ? entitlement.productId : profile.stage === 'selection' ? 'selection-starter-19-9' : 'admission-199';
          unlocked = Boolean(entitlement);
          remaining = await requireReportQuota(env.DB, userId, env, entitlement, profile.stage);
        }
        if (internalQualityCheck) {
          // 内部质量检查仍是同步接口：只给受控脚本用，不面向家长。
          const reportRequest = validateEvidenceRequest(input);
          const { report, quality, provenance } = await generateReviewedReport(env, reportRequest);
          if (!quality.pass) return json({ error: 'REPORT_QUALITY_BLOCKED', message: '报告复核未通过，已停止展示。请补充资料或稍后重试。', issues: quality.issues }, 422);
          return json({ ok: true, reportId: null, reportRequestId: reportRequest.reportRequestId, report, quality: { reviewed: true, issues: quality.issues }, provenance });
        }
        // 面向家长的生成改为异步：上面的登录、省份、权益、额度检查都已同步做完，
        // 这里建一个任务立刻返回，模型调用在后台进行，浏览器用 /api/reports/jobs/:id 轮询。
        const requestId = typeof input.reportRequestId === 'string' && input.reportRequestId.trim() ? input.reportRequestId.trim().slice(0, 120) : crypto.randomUUID();
        const existing = await findJobByRequest(env.DB, userId, requestId);
        if (existing) return json({ ok: true, jobId: existing.id, status: 'running' }, 202);
        await requireNoRunningJob(env.DB, userId);
        const jobId = await createJob(env.DB, { userId, requestId, stage: profile.stage, unlocked });
        const task = (async () => {
          try {
            const evidencePack = await buildServerEvidencePack(env.DB, profile);
            const reportRequest = validateEvidenceRequest({ productId: reportProductId, reportRequestId: requestId, profile: { ...profile, ...evidencePack.profileNotes }, evidencePack });
            const { report, quality, provenance } = await generateReviewedReport(env, reportRequest);
            if (!quality.pass) { await failJob(env.DB, jobId, 'REPORT_QUALITY_BLOCKED', '报告复核未通过，已停止展示。请补充资料或稍后重试，这次不计入额度。'); return; }
            // 高一的组合表、门类表、目标逐条、历年投档是程序算的，原样存进报告，由页面直接画表（不经过 AI 改写）。
            if (evidencePack.analysis) report.analysis = evidencePack.analysis;
            const reportId = await saveReport(env.DB, { userId, provinceCode: profile.provinceCode, factSnapshotVersion: evidencePack.snapshotVersions.join(','), productId: reportRequest.productId, input: reportRequest.profile, report, quality, provenance });
            await finishJob(env.DB, jobId, reportId);
          } catch (error) {
            if (!(error instanceof ReportInputError)) console.error('[report-job]', jobId, error);
            await failJob(env.DB, jobId, error.code || 'REPORT_GENERATION_FAILED', error instanceof ReportInputError ? error.message : '报告生成失败，请稍后重试。这次不计入额度。').catch(() => {});
          }
        })();
        if (ctx?.waitUntil) ctx.waitUntil(task);
        return json({ ok: true, jobId, status: 'running', remaining }, 202);
      } catch (error) {
        if (error instanceof ReportInputError) {
          const status = { AUTH_REQUIRED: 401, ENTITLEMENT_REQUIRED: 403, REPORT_RATE_LIMITED: 429, REPORT_QUOTA_USED: 429, REPORT_IN_PROGRESS: 409, AI_NOT_CONFIGURED: 503, MODEL_TIMEOUT: 504, MODEL_NETWORK_ERROR: 502, MODEL_UPSTREAM_ERROR: 502 };
          return json({ error: error.code, message: error.message, ...(error.jobId ? { jobId: error.jobId } : {}) }, status[error.code] || 422);
        }
        console.error('[report-generate]', error);
        return json({ error: 'REPORT_GENERATION_FAILED', message: '报告生成失败，请稍后重试。' }, 500);
      }
    }
    return json({ error: 'NOT_FOUND' }, 404);
  },
};
