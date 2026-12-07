// 下载时弹出的开通窗口。价格只在这里出现：网页其他地方都不写价格，
// 但付款前必须让家长看清「多少钱、管多久、包含什么」，再交给支付宝。
(() => {
  const STAGE_PRODUCTS = { selection: ['selection-starter-19-9'], admission: ['admission-199', 'admission-399'] };
  const INCLUDES = {
    'selection-starter-19-9': ['完整版报告：全部发现、行动清单和待核验项', '下载 HTML 文件，可打印成 PDF', '服务期内可再生成 5 份 AI 报告（每天最多 2 份）；只改组合、方向时重算表格不计份数'],
    'admission-199': ['完整版志愿报告与证据台账', '多目标对比、家庭约束梳理', '下载 HTML 文件，可打印成 PDF'],
    'admission-399': ['基础版全部内容', '多轮情景复评', '完整证据台账下载'],
  };
  const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
  const yuan = cents => (Number(cents) / 100).toFixed(Number(cents) % 100 ? (Number(cents) % 10 ? 2 : 1) : 0);
  const term = days => !days ? '' : days >= 360 ? `${Math.round(days / 365)} 年` : `${Math.round(days / 30.5)} 个月`;

  const css = `
.pm{border:0;padding:0;border-radius:18px;width:min(440px,calc(100vw - 32px));color:#141a24;box-shadow:0 30px 80px rgba(10,20,40,.28);font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.pm::backdrop{background:rgba(12,18,30,.55)}
.pm-in{padding:28px 26px 22px}
.pm-k{margin:0 0 6px;font-size:13px;letter-spacing:.12em;color:#5b6b82}
.pm h2{margin:0 0 16px;font-size:22px;line-height:1.35;font-weight:800}
.pm-opts{display:grid;gap:10px;margin:0 0 16px}
.pm-opt{display:flex;gap:12px;align-items:flex-start;border:2px solid #e2e6ec;border-radius:12px;padding:14px;cursor:pointer}
.pm-opt:has(input:checked){border-color:#1f6feb;background:#f3f7ff}
.pm-opt input{margin-top:6px;accent-color:#1f6feb}
.pm-opt b{display:block;font-size:16px}
.pm-price{margin-left:auto;text-align:right;white-space:nowrap}
.pm-price strong{display:block;font-size:26px;line-height:1.1;font-weight:800;color:#d4380d}
.pm-price small{color:#5b6b82;font-size:13px}
.pm ul{margin:6px 0 0;padding-left:18px;color:#3a475a;font-size:14px}
.pm-pay{display:block;width:100%;border:0;border-radius:12px;padding:14px;background:#1677ff;color:#fff;font:inherit;font-weight:700;font-size:17px;cursor:pointer}
.pm-pay:disabled{background:#9db8e0;cursor:not-allowed}
.pm-wx{background:#07c160}
.pm-note{margin:10px 0 0;font-size:13px;color:#5b6b82;text-align:center;line-height:1.7}.pm-note a{color:#1f6feb}
.pm-msg{margin:10px 0 0;font-size:14px;color:#b42318;text-align:center}
.pm-row{display:flex;justify-content:space-between;margin-top:14px;font-size:14px}
.pm-row a,.pm-row button{color:#1f6feb;background:none;border:0;padding:0;font:inherit;cursor:pointer;text-decoration:none}
.pm-x{position:absolute;top:12px;right:14px;border:0;background:none;font-size:24px;line-height:1;color:#8a96a8;cursor:pointer}`;

  let dialog;
  function ensure() {
    if (dialog) return dialog;
    const style = document.createElement('style'); style.textContent = css; document.head.append(style);
    dialog = document.createElement('dialog'); dialog.className = 'pm'; dialog.setAttribute('aria-labelledby', 'pm-title');
    document.body.append(dialog);
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    return dialog;
  }

  // 微信内置浏览器打不开支付宝收银台，先提示到系统浏览器里打开。
  const inWeChat = /MicroMessenger/i.test(navigator.userAgent);
  async function pay(productId, next, button, message) {
    if (inWeChat) { message.textContent = '微信里打不开支付宝。请点右上角“…”，选“在浏览器中打开”，登录后再点下载付款。'; return; }
    button.disabled = true; message.textContent = ''; button.textContent = '正在打开支付宝…';
    try {
      const response = await fetch('/api/payments/alipay/page', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId, next, mobile: /Mobile|Android|iPhone|iPad|iPod|HarmonyOS|MicroMessenger/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)) }) });
      if (response.status === 401) { location.assign('auth.html?next=' + encodeURIComponent(next || location.pathname.slice(1) + location.search)); return; }
      const type = response.headers.get('content-type') || '';
      if (!response.ok || !type.includes('text/html')) {
        const body = await response.json().catch(() => ({}));
        throw Error(body.message || '暂时无法发起支付，请稍后重试。');
      }
      const holder = document.createElement('div'); holder.hidden = true; holder.innerHTML = await response.text();
      document.body.append(holder);
      const form = holder.querySelector('form');
      if (!form) throw Error('支付页面未能打开，请稍后重试。');
      form.submit();
    } catch (error) {
      message.textContent = error.message; button.disabled = false; button.textContent = '使用支付宝支付';
    }
  }

  window.openPayModal = async ({ stage = 'selection', next = '', title = '下载完整报告' } = {}) => {
    const box = ensure();
    box.innerHTML = '<div class="pm-in"><p class="pm-k">正在读取开通信息…</p></div>';
    if (!box.open) box.showModal();
    let data;
    try {
      const response = await fetch('/api/products');
      data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.message || '开通信息暂不可用。');
    } catch (error) {
      box.innerHTML = `<div class="pm-in"><button class="pm-x" type="button" aria-label="关闭">×</button><h2 id="pm-title">${esc(title)}</h2><p class="pm-msg">${esc(error.message)}</p></div>`;
      box.querySelector('.pm-x').onclick = () => box.close();
      return;
    }
    const wanted = STAGE_PRODUCTS[stage] || STAGE_PRODUCTS.selection;
    const products = wanted.map(id => (data.products || []).find(p => p.id === id)).filter(Boolean);
    // 高三还在内测时不开卖：照样列出来，但不能选。
    const sellable = products.filter(p => p.onSale !== false);
    const alipay = Boolean(data.paymentCheckoutEnabled) && sellable.length > 0;
    const wechat = Boolean(data.wechatCheckoutEnabled) && sellable.length > 0;
    const online = alipay || wechat;
    box.innerHTML = `<div class="pm-in" style="position:relative">
      <button class="pm-x" type="button" aria-label="关闭">×</button>
      <p class="pm-k">${stage === 'selection' ? '高一选科' : '高三志愿'} · 开通后即可下载</p>
      <h2 id="pm-title">${esc(title)}</h2>
      <div class="pm-opts" role="radiogroup" aria-label="选择服务">
        ${products.map(p => `<label class="pm-opt"${p.onSale === false ? ' style="opacity:.6;cursor:not-allowed"' : ''}><input type="radio" name="pm-product" value="${esc(p.id)}"${p.id === sellable[0]?.id ? ' checked' : ''}${p.onSale === false ? ' disabled' : ''}>
          <span><b>${esc(p.name)}${p.onSale === false ? '（内测中，暂不开卖）' : ''}</b><ul>${(INCLUDES[p.id] || [p.description]).map(item => `<li>${esc(item)}</li>`).join('')}</ul></span>
          <span class="pm-price"><strong>¥${esc(yuan(p.priceCents))}</strong><small>${term(p.durationDays) ? '服务期 ' + esc(term(p.durationDays)) : '一次开通'}</small></span></label>`).join('')}
      </div>
      ${wechat ? '<button class="pm-pay pm-wx" type="button">微信支付</button>' : ''}
      ${alipay ? `<button class="pm-pay pm-ali" type="button"${wechat ? ' style="margin-top:10px;background:#fff;color:#1677ff;border:1px solid #1677ff"' : ''}>使用支付宝支付</button>` : ''}
      ${online ? '' : '<button class="pm-pay" type="button" disabled>在线支付即将开放</button>'}
      <p class="pm-msg" role="status" aria-live="polite"></p>
      <p class="pm-note">${online ? '价格以本页为准；付款后回到本页即可下载。<br>一次性付费，不自动续费；付款后 7 天内未下载可全额退款。<br>付款即表示同意<a href="terms.html" target="_blank" rel="noopener">《用户服务协议》</a>。' : '暂未开放在线支付，可使用兑换码开通。'}</p>
      <div class="pm-row"><a href="redeem.html?stage=${esc(stage)}${next ? '&next=' + encodeURIComponent(next) : ''}">我有兑换码</a><button type="button" class="pm-close">稍后再说</button></div>
    </div>`;
    if (products.length === 1) box.querySelector('.pm-opt input').hidden = true;
    box.querySelector('.pm-x').onclick = box.querySelector('.pm-close').onclick = () => box.close();
    const message = box.querySelector('.pm-msg');
    const chosen = () => box.querySelector('input[name="pm-product"]:checked')?.value;
    // 微信支付在单独的购买页完成（扫码、微信内付款、查单都在那里）。
    const wx = box.querySelector('.pm-wx');
    if (wx) wx.onclick = () => { if (chosen()) location.assign(`checkout.html?product=${encodeURIComponent(chosen())}${next ? '&next=' + encodeURIComponent(next) : ''}`); };
    const ali = box.querySelector('.pm-ali');
    if (ali) ali.onclick = () => pay(chosen(), next, ali, message);
  };
})();
