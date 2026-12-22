// 购买页：选产品 → 同意协议 → 微信支付 → 查单确认 → 开通。
// 电脑：Native 扫码；微信里：JSAPI 直接弹出付款框（先静默取 openid）；手机浏览器：H5（开通后才用）。
// 是否到账只以服务器查单结果为准，页面本身不开通任何东西。
(() => {
  const ORDER = ['selection-starter-19-9', 'admission-199', 'admission-399', 'paytest-1fen'];
  const INCLUDES = {
    'paytest-1fen': ['只用来确认微信支付已接通，不开通任何服务', '付款后可在后台退款'],
    'selection-starter-19-9': ['完整版报告：全部发现、行动清单和待核验项', '下载 PDF 报告', '服务期内可再生成 5 份 AI 报告（每天最多 2 份）；只改组合、方向时重算表格不计份数'],
    'admission-199': ['完整版志愿报告与证据台账', '多目标对比、家庭约束梳理', '下载 PDF 报告'],
    'admission-399': ['基础版全部内容', '多轮情景复评', '完整证据台账下载'],
  };
  const params = new URLSearchParams(location.search);
  const ua = navigator.userAgent;
  const inWeChat = /MicroMessenger/i.test(ua);
  const mobile = /Mobile|Android|iPhone|iPad|iPod|HarmonyOS/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const nextRaw = params.get('next') || '';
  const next = /^(report-view\.html\?id=[0-9a-f-]{36}|planning\.html\?stage=(selection|admission)|family\.html\?stage=(selection|admission))$/.test(nextRaw) ? nextRaw : '';
  const app = document.getElementById('app');
  const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  const yuan = cents => (Number(cents) / 100).toFixed(Number(cents) % 100 ? (Number(cents) % 10 ? 2 : 1) : 0);
  const term = days => !days ? '' : days >= 360 ? `${Math.round(days / 365)} 年` : `${Math.round(days / 30.5)} 个月`;
  const day = iso => iso ? new Date(iso).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric' }) : '';
  const selfUrl = productId => `checkout.html?product=${encodeURIComponent(productId)}${next ? '&next=' + encodeURIComponent(next) : ''}`;
  const CONSENT_KEY = 'checkout-consent';

  let state = { products: [], owned: new Map(), info: {}, productId: params.get('product') || '' };
  let pollTimer = null;

  async function getJson(url, init) {
    const response = await fetch(url, init);
    const data = await response.json().catch(() => ({}));
    return { response, data };
  }

  async function load() {
    const [products, ents] = await Promise.all([getJson('/api/products'), getJson('/api/entitlements')]);
    if (ents.response.status === 401) { location.replace('auth.html?next=' + encodeURIComponent(selfUrl(state.productId || 'selection-starter-19-9'))); return false; }
    if (!products.response.ok) throw Error(products.data.message || '服务信息暂时读不到，请稍后再试。');
    state.info = products.data;
    state.products = ORDER.map(id => (products.data.products || []).find(p => p.id === id)).filter(Boolean);
    for (const e of ents.data.entitlements || []) {
      const prev = state.owned.get(e.productId);
      if (!prev || (e.endsAt || '9') > (prev.endsAt || '9')) state.owned.set(e.productId, e);
    }
    const sellable = state.products.filter(p => p.onSale);
    if (!state.products.some(p => p.id === state.productId && p.onSale)) state.productId = sellable[0]?.id || '';
    return true;
  }

  // 当前环境用哪种微信支付；返回 null 时给出提示。
  function payMode() {
    const info = state.info;
    if (!info.wechatCheckoutEnabled) return { mode: null, hint: '在线支付暂未开放，可以使用兑换码开通。' };
    if (inWeChat) return info.wechatJsapiEnabled ? { mode: 'jsapi' } : { mode: null, hint: '微信里暂时不能直接付款。请用电脑打开本页，用微信扫码付款。' };
    if (mobile) return info.wechatH5Enabled ? { mode: 'h5' } : { mode: null, hint: '手机浏览器里暂时不能用微信付款。请把本页链接发到微信里打开再付款，或用电脑打开本页扫码。', steps: true };
    return { mode: 'native' };
  }

  function productCard(p) {
    const owned = state.owned.get(p.id);
    const off = !p.onSale;
    return `<label class="opt${off ? ' off' : ''}"><input type="radio" name="product" value="${esc(p.id)}"${p.id === state.productId ? ' checked' : ''}${off ? ' disabled' : ''}>
      <span><b>${esc(p.name)}${off ? '<span class="tag">内测中，暂不开卖</span>' : ''}</b><ul>${(INCLUDES[p.id] || [p.description]).map(item => `<li>${esc(item)}</li>`).join('')}</ul>
      ${owned ? `<p class="owned">你已开通${owned.endsAt ? '，到 ' + esc(day(owned.endsAt)) : ''}。再次购买会另开一期，服务期和份数从付款时重新计算。</p>` : ''}</span>
      <span class="price"><strong>¥${esc(yuan(p.priceCents))}</strong><small>${term(p.durationDays) ? '服务期 ' + esc(term(p.durationDays)) : '一次开通'}</small></span></label>`;
  }

  function renderChoose(message = '') {
    stopPolling();
    const { mode, hint, steps } = payMode();
    const groups = [['高一选科', state.products.filter(p => p.stage === 'selection')], ['高三志愿', state.products.filter(p => p.stage === 'admission')], ['支付接通测试（仅管理员可见）', state.products.filter(p => p.stage === 'test')]].filter(([, list]) => list.length);
    const consent = sessionStorage.getItem(CONSENT_KEY) === '1';
    const current = state.products.find(p => p.id === state.productId);
    app.innerHTML = `<div class="card">
      ${groups.map(([title, list]) => `<p class="group">${title}</p><div class="opts" role="radiogroup" aria-label="${title}">${list.map(productCard).join('')}</div>`).join('')}
      ${steps && current ? `<button class="pay" type="button" id="copy">复制链接，去微信付款 ¥${esc(yuan(current.priceCents))}</button>
      <ol class="steps" id="steps" tabindex="-1"><li>点上面的按钮，复制付款链接。</li><li>打开微信，把链接发给“文件传输助手”。</li><li>在微信里点开这个链接，登录同一个账号后付款。</li></ol>` : hint ? `<div class="hint-box">${esc(hint)}</div>` : ''}
      ${steps ? '' : `<label class="agree"><input type="checkbox" id="agree"${consent ? ' checked' : ''}><span>我已阅读并同意<a href="terms.html" target="_blank" rel="noopener">《用户服务协议》</a>：一次性付费、不自动续费；付款后 7 天内未下载完整报告可全额退款。</span></label>
      <button class="pay" type="button" id="pay"${mode && current ? '' : ' disabled'}>${current ? `微信支付 ¥${esc(yuan(current.priceCents))}` : '暂无可购买的服务'}</button>`}
      <p class="msg" id="msg" role="status" aria-live="polite">${esc(message)}</p>
      <p class="note">价格以本页为准，付款由微信支付完成，网站不保存你的支付信息。</p>
      <div class="row"><a href="redeem.html?stage=${current?.stage === 'admission' ? 'admission' : 'selection'}${next ? '&next=' + encodeURIComponent(next) : ''}">我有兑换码</a><a href="${esc(next || 'account.html')}">返回</a></div>
    </div>`;
    app.querySelectorAll('input[name="product"]').forEach(input => input.addEventListener('change', () => { state.productId = input.value; history.replaceState(null, '', selfUrl(state.productId)); renderChoose(); }));
    app.querySelector('#agree')?.addEventListener('change', event => sessionStorage.setItem(CONSENT_KEY, event.target.checked ? '1' : '0'));
    app.querySelector('#copy')?.addEventListener('click', async () => {
      const link = new URL(selfUrl(state.productId), location.href).href;
      try {
        await navigator.clipboard.writeText(link);
        app.querySelector('#copy').textContent = '链接已复制，请打开微信';
        app.querySelector('#steps').classList.add('on');
      } catch {
        const box = document.createElement('input'); box.readOnly = true; box.value = link; box.className = 'link';
        app.querySelector('#msg').replaceChildren('没能自动复制，请长按复制下面的链接：', box); box.select();
      }
    });
    app.querySelector('#pay')?.addEventListener('click', () => startPay(mode));
  }

  async function startPay(mode, auto = false) {
    const msg = app.querySelector('#msg');
    const button = app.querySelector('#pay');
    if (!app.querySelector('#agree')?.checked) { msg.textContent = '请先阅读并勾选同意《用户服务协议》。'; return; }
    button.disabled = true; msg.textContent = ''; button.textContent = '正在创建订单…';
    try {
      const { response, data } = await getJson('/api/payments/wechat/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId: state.productId, mode, next }) });
      if (response.status === 401) { location.assign('auth.html?next=' + encodeURIComponent(selfUrl(state.productId))); return; }
      if (response.status === 409 && data.oauthUrl && !auto) { button.textContent = '正在确认微信身份…'; location.assign(data.oauthUrl); return; }
      if (!response.ok) throw Error(data.message || '下单没有成功，请稍后再试。');
      if (mode === 'native') return showQr(data);
      if (mode === 'h5') {
        const back = new URL(`${selfUrl(state.productId)}&order=${encodeURIComponent(data.orderId)}`, location.href).href;
        location.assign(`${data.h5Url}${data.h5Url.includes('?') ? '&' : '?'}redirect_url=${encodeURIComponent(back)}`);
        return;
      }
      return invokeJsapi(data);
    } catch (error) {
      renderChoose(error.message);
    }
  }

  function showQr(order) {
    let svg = '';
    try { svg = window.qrSvg(order.codeUrl); } catch { svg = ''; }
    app.innerHTML = `<div class="card qr">
      <p class="group">微信扫码付款</p>
      <p><b>${esc(order.productName)}</b></p>
      <p class="amount">¥${esc(yuan(order.amountCents))}</p>
      <div class="code">${svg || '<p class="muted">二维码生成失败，请刷新重试。</p>'}</div>
      <p>请用手机微信“扫一扫”付款</p>
      <p class="muted" id="wait">付款后本页会自动确认，请不要关闭。二维码 30 分钟内有效。</p>
      <p class="msg" id="msg" role="status" aria-live="polite"></p>
      <button type="button" class="ghost" id="paid">我已付款</button><button type="button" class="ghost" id="cancel">换一个服务 / 取消</button>
    </div>`;
    app.querySelector('#paid').onclick = () => checkOrder(order.orderId, true);
    app.querySelector('#cancel').onclick = async () => {
      stopPolling();
      await fetch(`/api/payments/wechat/orders/${encodeURIComponent(order.orderId)}/close`, { method: 'POST' }).catch(() => {});
      renderChoose();
    };
    startPolling(order.orderId, Date.parse(order.expiresAt) || Date.now() + 30 * 60000);
  }

  function invokeJsapi(order) {
    const call = () => window.WeixinJSBridge.invoke('getBrandWCPayRequest', order.jsapi, result => {
      const text = result?.err_msg || '';
      if (/:ok$/.test(text)) { renderWaiting(order.orderId); return; }
      // 用户取消或失败：这笔订单不会扣款，关掉它，回到选择页。
      fetch(`/api/payments/wechat/orders/${encodeURIComponent(order.orderId)}/close`, { method: 'POST' }).catch(() => {});
      renderChoose(/cancel/.test(text) ? '已取消付款。' : '付款没有完成，请重试。');
    });
    if (window.WeixinJSBridge) call();
    else document.addEventListener('WeixinJSBridgeReady', call, { once: true });
  }

  function renderWaiting(orderId) {
    app.innerHTML = `<div class="card done"><h2 style="color:#1b2330">正在确认付款结果…</h2><p class="muted">一般几秒钟内完成，请不要重复付款。</p><p class="msg" id="msg" role="status" aria-live="polite"></p><button type="button" class="ghost" id="paid">刷新结果</button></div>`;
    app.querySelector('#paid').onclick = () => checkOrder(orderId, true);
    startPolling(orderId, Date.now() + 10 * 60000);
  }

  function startPolling(orderId, until) {
    stopPolling();
    const tick = async () => {
      if (Date.now() > until) { stopPolling(); const msg = app.querySelector('#msg'); if (msg) msg.textContent = '订单已超时。如果已经付款，请点“我已付款”或到“我的账号”查看；没有付款可以返回重新下单。'; return; }
      if (await checkOrder(orderId, false)) return;
      pollTimer = setTimeout(tick, document.hidden ? 6000 : 3000);
    };
    pollTimer = setTimeout(tick, 2500);
  }
  function stopPolling() { if (pollTimer) clearTimeout(pollTimer); pollTimer = null; }

  async function checkOrder(orderId, manual) {
    const msg = app.querySelector('#msg');
    try {
      const { response, data } = await getJson(`/api/payments/wechat/orders/${encodeURIComponent(orderId)}`);
      if (!response.ok) throw Error(data.message || '支付状态暂时无法确认。');
      if (data.paid) { stopPolling(); await renderDone(); return true; }
      if (data.status === 'closed') { stopPolling(); renderChoose('这笔订单已关闭，没有扣款。可以重新下单。'); return true; }
      if (manual && msg) msg.textContent = '还没有收到付款结果。如果已经付款，请稍等几秒再点一次。';
    } catch (error) { if (manual && msg) msg.textContent = error.message; }
    return false;
  }

  async function renderDone() {
    stopPolling();
    sessionStorage.removeItem(CONSENT_KEY);
    const { data } = await getJson('/api/entitlements').catch(() => ({ data: {} }));
    const ent = (data.entitlements || []).filter(e => e.productId === state.productId).sort((a, b) => String(b.endsAt).localeCompare(String(a.endsAt)))[0];
    const product = state.products.find(p => p.id === state.productId);
    // 1 分钱接通测试不开通任何服务，单独提示。
    if (state.productId === 'paytest-1fen') {
      app.innerHTML = `<div class="card done"><p class="group">付款成功</p><h2>测试付款成功</h2><p class="muted">微信支付已接通。这笔测试不开通任何服务。</p><a class="cta" href="account.html">去我的账号 →</a></div>`;
      return;
    }
    app.innerHTML = `<div class="card done">
      <p class="group">付款成功</p>
      <h2>已开通「${esc(ent?.productName || product?.name || '所购服务')}」</h2>
      <p class="muted">${ent?.endsAt ? '服务期到 ' + esc(day(ent.endsAt)) + '。' : ''}在“我的账号”里可以随时查看。</p>
      <a class="cta" href="${esc(next || 'account.html#entitlements')}">${next ? inWeChat && next.startsWith('report-view') ? '查看完整报告 →' : '回到报告，下载完整版 →' : '去我的账号 →'}</a>
    </div>`;
  }

  (async () => {
    try {
      if (!(await load())) return;
      const order = params.get('order');
      const wx = params.get('wx');
      if (order) { history.replaceState(null, '', selfUrl(state.productId)); renderWaiting(order); return; }
      if (wx === 'fail') { history.replaceState(null, '', selfUrl(state.productId)); renderChoose('微信身份确认没有成功，请再点一次付款。'); return; }
      renderChoose();
      // 从微信授权回来：之前已勾选同意，直接接着付款。
      if (wx === 'ready') {
        history.replaceState(null, '', selfUrl(state.productId));
        if (sessionStorage.getItem(CONSENT_KEY) === '1' && payMode().mode === 'jsapi') startPay('jsapi', true);
      }
    } catch (error) {
      app.innerHTML = `<div class="card"><p class="msg">${esc(error.message || '页面加载失败，请刷新重试。')}</p></div>`;
    }
  })();
})();
