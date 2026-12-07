const $ = selector => document.querySelector(selector);
const status = $('#bind-status');
const nextCandidate = new URLSearchParams(location.search).get('next');
// 与 auth.js 保持同一份白名单，避免出现开放式跳转。
const safeNext = nextCandidate && (/^(planning|redeem)\.html\?stage=(selection|admission)(&admin=1)?$/.test(nextCandidate) || /^family\.html\?stage=(selection|admission)$/.test(nextCandidate) || /^report-view\.html\?id=[0-9a-f-]{36}$/.test(nextCandidate) || /^checkout\.html\?product=[\w-]+(&next=[^&#]*)?$/.test(nextCandidate) || nextCandidate === 'review.html') ? nextCandidate : null;
const target = safeNext || 'account.html';

// 没有会话就不要让用户白填一遍，直接送回登录页并带回跳地址。
fetch('/api/me', { headers: { accept: 'application/json' } })
  .then(response => { if (!response.ok) location.replace(`auth.html?next=${encodeURIComponent(target)}`); })
  .catch(() => {});

$('#bind-form').onsubmit = async event => {
  event.preventDefault();
  const contactPhone = $('#phone').value.trim();
  if (!contactPhone) { status.textContent = '请填写手机号，用于订单通知与售后联系。'; return; }
  if (!/^1[3-9]\d{9}$/.test(contactPhone)) { status.textContent = '请填写 11 位中国大陆手机号。'; return; }
  status.textContent = '正在保存…';
  try {
    const response = await fetch('/api/auth/bind-phone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contactPhone }) });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.message || '保存失败，请稍后再试。');
    status.textContent = `已保存 ${data.contactPhoneMasked || ''}，正在继续…`;
    location.assign(target);
  } catch (error) { status.textContent = error.message || '保存失败，请稍后再试。'; }
};
