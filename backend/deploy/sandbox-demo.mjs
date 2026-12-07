/**
 * 支付宝沙箱联调演示（仅本地，生产环境永远不会加载）。
 *
 * 通过 deploy/server.mjs 的 SANDBOX_DEMO_MODULE 扩展点启用：
 *   SANDBOX_DEMO_MODULE=deploy/sandbox-demo.mjs node --experimental-sqlite deploy/server.mjs
 *
 * 工作方式：
 * - 启动时生成一对一次性 RSA 密钥，注入 ALIPAY_SANDBOX_* 环境变量，并设置
 *   ALIPAY_USE_SANDBOX=true、PAYMENTS_ENABLED=true（只影响本进程）。
 * - ALIPAY_SDK_FACTORY 换成模拟网关：pageExec 返回跳往本机「模拟收银台」的表单，
 *   exec 按内存里的订单状态回答 trade.query / close / refund。
 * - checkNotifySignV2 委托给真实的 alipay-sdk 实例 —— 验签走的是生产同款代码路径，
 *   模拟回调则用配对私钥按 alipay 的排序规则签名，链路完整、不简化。
 *
 * 演示链路：/sandbox/ 创建测试账号 → 下单 → 模拟收银台付款 → POST 验签回调 →
 * 权益开通 → 支付结果页 → 账户中心 → 下载自包含 HTML 报告。
 */

import crypto from 'node:crypto';
import { AlipaySdk } from 'alipay-sdk';
import { saveReport } from '../server-api/report-access.mjs';
import { verifySession } from '../server-api/session.mjs';
import { handleWechatSandbox, wechatEnv } from './wechat-sandbox.mjs';

const PORT = Number(process.env.PORT || 8795);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const APP_ID = 'sandbox-demo-9021000000000000';
const DEMO_PASSWORD = 'SandboxDemo#2026';

/* ---------------------------------------------------------------- 密钥与验签 */

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});

// 真实 SDK 实例只用来验签：checkNotifySignV2 与生产是同一段代码。
const verifier = new AlipaySdk({ appId: APP_ID, privateKey, alipayPublicKey: publicKey, signType: 'RSA2', keyType: 'PKCS1' });

// 与 alipay-sdk notifyRSACheck 的签名串规则一致：去掉 sign、保留 sign_type、按 key 排序、k=v 用 & 连接。
function signNotifyParams(params) {
  const content = Object.keys(params).filter(key => key !== 'sign').sort().map(key => `${key}=${params[key]}`).join('&');
  return crypto.sign('RSA-SHA256', Buffer.from(content), privateKey).toString('base64');
}

/* ---------------------------------------------------------------- 模拟网关 */

// outTradeNo -> { orderId, returnUrl, totalAmount, subject, status, tradeNo }
const trades = new Map();

const gateway = {
  // 注意：真 SDK 的 pageExec 是同步返回 HTML 字符串（调用方不 await 结果本身），
  // 这里必须保持同步，不能写成 async —— 否则返回 Promise 会被「invalid payment form」拦下。
  pageExec(method, httpMethod, options) {
    const biz = options.bizContent;
    const orderId = new URL(options.returnUrl).searchParams.get('order');
    trades.set(biz.out_trade_no, {
      orderId, returnUrl: options.returnUrl, method,
      totalAmount: String(biz.total_amount), subject: biz.subject,
      status: 'WAIT_BUYER_PAY', tradeNo: null,
    });
    const inputs = Object.entries({ out_trade_no: biz.out_trade_no, total_amount: String(biz.total_amount), subject: biz.subject, method, product_code: biz.product_code, quit_url: biz.quit_url || '' })
      .map(([key, value]) => `<input type="hidden" name="${key}" value="${value}">`).join('');
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>正在跳转收银台…</title></head><body><form id="f" method="POST" action="${ORIGIN}/sandbox/cashier">${inputs}</form><script>document.getElementById('f').submit()</script></body></html>`;
  },
  async exec(method, args) {
    const biz = args?.bizContent || {};
    if (method === 'alipay.trade.query') {
      const trade = trades.get(biz.out_trade_no);
      if (!trade) return { code: '40004', msg: '沙箱已重启，订单状态丢失，请回到演示页重新下单。' };
      return { code: '10000', outTradeNo: biz.out_trade_no, totalAmount: trade.totalAmount, tradeStatus: trade.status, tradeNo: trade.tradeNo || '' };
    }
    if (method === 'alipay.trade.close') {
      const trade = trades.get(biz.out_trade_no);
      if (trade && trade.status === 'WAIT_BUYER_PAY') trade.status = 'TRADE_CLOSED';
      return { code: '10000' };
    }
    if (method === 'alipay.trade.refund') {
      const trade = trades.get(biz.out_trade_no);
      if (trade) trade.status = 'TRADE_CLOSED';
      return { code: '10000', fundChange: 'Y', tradeNo: trade?.tradeNo || 'SANDBOX-REFUND' };
    }
    if (method === 'alipay.trade.fastpay.refund.query') {
      return { code: '10000', refundStatus: 'REFUND_SUCCESS' };
    }
    throw new Error(`sandbox-demo 不支持的方法：${method}`);
  },
  checkNotifySignV2(params) { return verifier.checkNotifySignV2(params); },
};

/* ---------------------------------------------------------------- env 注入 */

export const env = {
  ALIPAY_USE_SANDBOX: 'true',
  ALIPAY_SANDBOX_APP_ID: APP_ID,
  ALIPAY_SANDBOX_APP_PRIVATE_KEY_B64: Buffer.from(privateKey, 'utf8').toString('base64'),
  ALIPAY_SANDBOX_PUBLIC_KEY_B64: Buffer.from(publicKey, 'utf8').toString('base64'),
  APP_ORIGIN: ORIGIN,
  PAYMENTS_ENABLED: 'true',
  SESSION_SIGNING_SECRET: 'sandbox-demo-session-secret-0123456789',
  ALIPAY_SDK_FACTORY: () => gateway,
  // 微信支付模拟器（见 wechat-sandbox.mjs）
  ...wechatEnv,
};

console.log(`[sandbox] 演示入口 http://127.0.0.1:${PORT}/sandbox/`);

/* ---------------------------------------------------------------- 工具 */

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
// 注意：这里必须返回 true（表示「已处理」），返回 res.end() 的返回值会被 server.mjs
// 当成真值再次写响应，导致 ERR_HTTP_HEADERS_SENT 崩进程。
const html = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(body); return true; };
const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
const readBody = req => new Promise((resolve, reject) => { let data = ''; req.on('data', chunk => { data += chunk; }); req.on('end', () => resolve(data)); req.on('error', reject); });

const PAGE_STYLE = `body{margin:0;padding:40px 20px 64px;background:#f5f6f8;color:#1b2330;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
main{max-width:640px;margin:0 auto}
.card{background:#fff;border:1px solid #e2e6ec;border-radius:14px;padding:24px 26px;margin:0 0 16px}
.k{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#5b6b82;margin:0 0 8px}
h1{font-size:22px;margin:0 0 6px}
p{margin:8px 0}
.muted{color:#77869c;font-size:14px}
.step{display:flex;gap:10px;align-items:baseline}
.num{display:inline-flex;flex:none;width:24px;height:24px;border-radius:50%;background:#1f6feb;color:#fff;align-items:center;justify-content:center;font-size:13px;font-weight:700}
button{background:#1677ff;color:#fff;border:0;border-radius:10px;padding:11px 18px;font-size:15px;font-weight:600;cursor:pointer}
button:disabled{background:#9db8e0;cursor:default}
button.ghost{background:#fff;color:#1677ff;border:1px solid #1677ff}
.product{display:flex;justify-content:space-between;align-items:center;gap:12px;border:1px solid #e2e6ec;border-radius:10px;padding:12px 14px;margin:8px 0;background:#fbfcfd}
.product strong{display:block}
.price{font-size:18px;font-weight:700;color:#c2410c;white-space:nowrap}
.ok{color:#15803d}
.err{color:#b91c1c}
.status{min-height:22px;font-size:14px}
li{margin:4px 0}`;

/* ---------------------------------------------------------------- 演示首页 */

const LANDING = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>沙箱联调演示｜升学有据</title><style>${PAGE_STYLE}</style></head>
<body><main>
<div class="card"><p class="k">本地演示 · 不产生真实扣款</p><h1>支付链路沙箱联调</h1>
<p class="muted">这一页走完整链路：创建测试账号 → 下单 → 模拟收银台付款 → 验签回调 → 自动开通权益 → 下载 HTML 报告。回调验签用的是 alipay-sdk 生产同款代码，只是「支付宝服务器」由本进程扮演。</p></div>

<div class="card"><div class="step"><span class="num">1</span><strong>创建测试账号</strong></div>
<p class="muted">自动注册一个专用账号（手机号必填、含密码），并预置一份演示报告，供付款后下载验证。</p>
<p><button id="setup">创建测试账号</button> <span id="setup-status" class="status"></span></p></div>

<div class="card"><div class="step"><span class="num">2</span><strong>选产品下单</strong></div>
<p class="muted">下单后会自动跳到模拟收银台，点「确认付款」即可。</p>
<div id="products"><p class="muted">先完成第 1 步。</p></div></div>

<div class="card"><div class="step"><span class="num">3</span><strong>付款后会发生什么</strong></div>
<ul class="muted">
<li>回调 POST 到 /api/payments/alipay/notify，验签通过后订单转为 paid</li>
<li>entitlements 表自动插入权益（INSERT OR IGNORE，重试不会重复开通）</li>
<li>支付结果页出现「立即查看并下载资料」，进入账户中心即可下载</li>
</ul></div>
</main>
<script>
const $=s=>document.querySelector(s);
let account=null;
$('#setup').onclick=async()=>{
  const btn=$('#setup'),st=$('#setup-status');
  btn.disabled=true;st.className='status';st.textContent='正在创建…';
  try{
    const name='sdemo'+Math.random().toString(36).slice(2,8);
    const phone='139'+String(Math.floor(10000000+Math.random()*89999999));
    const r=await fetch('/api/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({loginName:name,password:'${DEMO_PASSWORD}',consent:true,contactPhone:phone})});
    const data=await r.json();
    if(!r.ok)throw new Error(data.message||'注册失败');
    account=name;
    const seed=await fetch('/sandbox/seed-report',{method:'POST'});
    if(!seed.ok)throw new Error('演示报告预置失败');
    st.className='status ok';st.textContent='已创建 '+name+'（密码 ${DEMO_PASSWORD}），演示报告已就绪';
    await loadProducts();
  }catch(e){st.className='status err';st.textContent=e.message;}
  btn.disabled=false;
};
async function loadProducts(){
  const box=$('#products');
  const data=await fetch('/api/products').then(r=>r.json());
  if(!data.paymentCheckoutEnabled){box.innerHTML='<p class="err">支付开关未打开：PAYMENTS_ENABLED / 沙箱配置缺失。</p>';return;}
  box.innerHTML=data.products.map(p=>'<div class="product"><div><strong>'+p.name+'</strong><span class="muted">'+p.description+'</span></div><div class="price">¥'+(p.priceCents/100).toFixed(2)+'<br></div><button data-id="'+p.id+'" onclick="buy(this)">下单</button></div>').join('');
}
async function buy(btn){
  btn.disabled=true;btn.textContent='正在创建订单…';
  try{
    const r=await fetch('/api/payments/alipay/page',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({productId:btn.dataset.id})});
    const text=await r.text();
    if(!r.ok){let msg=text;try{msg=JSON.parse(text).message}catch{}throw new Error(msg);}
    const doc=new DOMParser().parseFromString(text,'text/html');
    const form=doc.querySelector('form');
    if(!form)throw new Error('未拿到支付表单');
    const f=document.createElement('form');f.method='POST';f.action=form.action;
    form.querySelectorAll('input').forEach(i=>{const x=document.createElement('input');x.type='hidden';x.name=i.name;x.value=i.value;f.appendChild(x);});
    document.body.appendChild(f);f.submit();
  }catch(e){btn.disabled=false;btn.textContent='下单';alert(e.message);}
}
</script></body></html>`;

/* ---------------------------------------------------------------- 模拟收银台 */

function cashierPage(trade) {
  const paid = trade.status === 'TRADE_SUCCESS';
  const body = paid
    ? `<p class="muted">这笔订单已支付。点下方按钮返回支付结果页（回调与查询都是幂等的，重复进入不会重复开通）。</p><form method="POST" action="/sandbox/cashier/pay"><input type="hidden" name="out_trade_no" value="${esc(trade.outTradeNo)}"><button>返回支付结果页</button></form>`
    : `<p style="font-size:30px;font-weight:700;margin:14px 0">¥${esc(trade.totalAmount)}</p>
<p class="muted">商品：${esc(trade.subject)} · 订单号 ${esc(trade.outTradeNo)}</p>
<form method="POST" action="/sandbox/cashier/pay"><input type="hidden" name="out_trade_no" value="${esc(trade.outTradeNo)}"><button>确认付款（模拟）</button></form>
<p class="muted" style="margin-top:14px">这一步模拟的是买家在支付宝完成付款。点击后将构造与生产同格式的验签回调 POST 到本站，再带着浏览器回到支付结果页。</p>
<p><a class="muted" href="/sandbox/">取消并返回演示页</a></p>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>模拟收银台｜升学有据沙箱</title><style>${PAGE_STYLE}</style></head>
<body><main><div class="card"><p class="k">模拟收银台 · 本地环境</p><h1>支付宝付款（沙箱演示）</h1>${body}</div></main></body></html>`;
}

/* ---------------------------------------------------------------- 报告预置 */

async function seedReport(req, res, env) {
  const cookie = /(?:^|;\s*)gaokao_session=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const session = await verifySession(cookie, env.SESSION_SIGNING_SECRET);
  if (!session?.uid) return json(res, { error: 'AUTH_REQUIRED', message: '请先创建测试账号。' }, 401);
  const id = await saveReport(env.DB, {
    userId: session.uid, provinceCode: 'SD',
    factSnapshotVersion: 'sandbox-demo-snapshot-v1', productId: 'selection-starter-19-9',
    input: { stage: 'selection', note: '沙箱联调演示输入' },
    report: {
      summary: '演示报告（沙箱数据）：基于山东省 2025 年部分高校专业录取数据的样例分析，用于验证「付款 → 开通 → 下载」链路，内容非真实结论。',
      findings: [
        { title: '样例发现一：位次与专业门槛的对照', analysis: '演示数据展示如何把考生位次与目标专业近年录取位次放在同一张表里对照，正式报告中这里会是逐条核验过的分析。', evidenceIds: ['SD-2026-demo-001', 'SD-2027-demo-002'] },
        { title: '样例发现二：选科要求的核验', analysis: '演示数据展示如何标注目标专业的选科要求与考生的实际组合是否匹配。', evidenceIds: ['SD-2027-demo-003'] },
      ],
      actions: [
        { priority: '高', action: '演示行动项：正式报告会在这一节给出分优先级的填报建议与核验清单。' },
        { priority: '中', action: '演示行动项：打开官方招生章程逐项核对演示中标注的待核验字段。' },
      ],
      unknowns: ['演示待核验项：招生计划数以当年官方公布为准。'],
      disclaimer: '本报告由 AI 辅助生成，仅供参考；为沙箱联调演示数据，不构成任何填报建议。',
    },
    quality: 'demo',
    provenance: { primaryModel: 'sandbox-demo', promptVersion: 'sandbox-demo-v1', factIds: ['SD-2026-demo-001', 'SD-2027-demo-002', 'SD-2027-demo-003'] },
  });
  return json(res, { ok: true, reportId: id });
}

/* ---------------------------------------------------------------- 路由 */

export async function handleRequest(req, res, ctx) {
  const url = new URL(req.url, ORIGIN);
  const pathname = url.pathname;
  if (pathname.startsWith('/sandbox/wechat/') && await handleWechatSandbox(req, res, url)) return true;

  if (req.method === 'GET' && (pathname === '/sandbox' || pathname === '/sandbox/')) {
    html(res, LANDING);
    return true;
  }
  if (req.method === 'GET' && pathname === '/sandbox/cashier') {
    res.writeHead(302, { location: '/sandbox/' });
    res.end();
    return true;
  }
  if (req.method === 'POST' && pathname === '/sandbox/cashier') {
    const form = new URLSearchParams(await readBody(req));
    const trade = trades.get(form.get('out_trade_no') || '');
    if (!trade) { html(res, `<main><div class="card"><h1>找不到这笔订单</h1><p class="muted">沙箱服务重启过，内存里的订单状态丢了。<a href="/sandbox/">回演示页重新下单</a>即可。</p></div></main>`, 404); return true; }
    html(res, cashierPage({ ...trade, outTradeNo: form.get('out_trade_no') }));
    return true;
  }
  if (req.method === 'POST' && pathname === '/sandbox/cashier/pay') {
    const form = new URLSearchParams(await readBody(req));
    const outTradeNo = form.get('out_trade_no') || '';
    const trade = trades.get(outTradeNo);
    if (!trade) { html(res, '<main><div class="card"><h1>找不到这笔订单</h1><p class="muted">沙箱服务重启过，请<a href="/sandbox/">回演示页重新下单</a>。</p></div></main>', 404); return true; }
    if (trade.status !== 'TRADE_SUCCESS') {
      trade.status = 'TRADE_SUCCESS';
      trade.tradeNo = `SANDBOX${Date.now()}`;
    }
    // 构造与生产同格式的异步通知，签名后 POST 给真实的 notify 路由。
    const notify = {
      app_id: APP_ID,
      out_trade_no: outTradeNo,
      total_amount: trade.totalAmount,
      trade_status: 'TRADE_SUCCESS',
      trade_no: trade.tradeNo,
      notify_id: `sandbox-${crypto.randomUUID()}`,
      sign_type: 'RSA2',
    };
    notify.sign = signNotifyParams(notify);
    const response = await fetch(`${ORIGIN}/api/payments/alipay/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(notify).toString(),
    });
    const text = (await response.text()).trim();
    if (text !== 'success') {
      html(res, `<main><div class="card"><h1>回调未通过</h1><p class="err">notify 返回：${esc(text)}</p><p class="muted">通常是验签或订单匹配失败。检查点：APP_ID 是否一致、total_amount 是否与下单金额一致、服务是否重启导致订单丢失。</p></div></main>`, 500);
      return true;
    }
    res.writeHead(302, { location: trade.returnUrl });
    res.end();
    return true;
  }
  if (req.method === 'POST' && pathname === '/sandbox/seed-report') {
    try { return await seedReport(req, res, ctx.env); }
    catch (error) { return json(res, { error: 'SEED_FAILED', message: String(error?.message || error) }, 500); }
  }
  return false;
}
