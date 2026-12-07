const $ = selector => document.querySelector(selector);
const status = $('#auth-status');
const form = $('#auth-form');
let mode = 'login';
const nextCandidate = new URLSearchParams(location.search).get('next');
const safeNext = nextCandidate && (/^(planning|redeem)\.html\?stage=(selection|admission)(&admin=1)?$/.test(nextCandidate) || /^family\.html\?stage=(selection|admission)$/.test(nextCandidate) || /^report-view\.html\?id=[0-9a-f-]{36}$/.test(nextCandidate) || /^checkout\.html\?product=[\w-]+(&next=[^&#]*)?$/.test(nextCandidate) || nextCandidate === 'review.html') ? nextCandidate : null;
const requestedProduct = new URLSearchParams(location.search).get('product');
const productNames = {'selection-starter-19-9':'高一选科 AI 分析','admission-99':'高三志愿核验版','admission-199':'高三志愿基础版','admission-399':'高三志愿深度版'};

if (productNames[requestedProduct]) $('.auth-card h1').textContent = `登录后查看「${productNames[requestedProduct]}」`;
function setMode(nextMode) {
  mode = nextMode;
  $('#login-tab').classList.toggle('active', mode === 'login');
  $('#register-tab').classList.toggle('active', mode === 'register');
  $('#consent').closest('label').hidden = mode === 'login';
  $('#phone-field').hidden = mode === 'login';
  $('#phone-hint').hidden = mode === 'login';
  // 注册必填；登录模式下字段隐藏，必须同时取消 required，否则隐藏的必填项会阻断提交。
  $('#phone').required = mode === 'register';
  $('#password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('#submit').textContent = mode === 'login' ? '登录并进入账户中心' : '创建账户并进入账户中心';
  status.textContent = mode === 'login' ? '使用账户名和密码登录；无需短信验证码。' : '注册需填写手机号，仅用于订单与售后联系；不收集身份证或考生号。';
}
$('#login-tab').onclick = () => setMode('login');
$('#register-tab').onclick = () => setMode('register');
form.onsubmit = async event => {
  event.preventDefault();
  const loginName = $('#login-name').value;
  const password = $('#password').value;
  const consent = $('#consent').checked;
  const contactPhone = mode === 'register' ? $('#phone').value.trim() : '';
  if (mode === 'register' && !contactPhone) { status.textContent = '请填写手机号，用于订单通知与售后联系。'; return; }
  if (mode === 'register' && !/^1[3-9]\d{9}$/.test(contactPhone)) { status.textContent = '请填写 11 位中国大陆手机号。'; return; }
  if (mode === 'register' && !consent) { status.textContent = '注册前请先阅读并同意隐私与服务说明。'; return; }
  status.textContent = mode === 'login' ? '正在登录…' : '正在创建账户…';
  try {
    const response = await fetch(`/api/auth/${mode === 'login' ? 'login' : 'register'}`, { method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(mode === 'register' ? {loginName, password, consent, contactPhone} : {loginName, password, consent}) });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.message || '操作失败，请稍后再试。');
    status.textContent = '成功，正在进入账户中心…';
    const target = safeNext || `account.html${productNames[requestedProduct] ? `?product=${encodeURIComponent(requestedProduct)}` : ''}`;
    // 闸门：存量账号与后续微信扫码登录的账号可能没有手机号，
    // 先补一次再放行，避免出现只有 openid、联系不上的空账号。
    if (data.hasContactPhone === false) { location.assign(`bind-phone.html?next=${encodeURIComponent(target)}`); return; }
    location.assign(target);
  } catch (error) { status.textContent = error.message || '操作失败，请稍后再试。'; }
};
setMode('login');
