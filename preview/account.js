const $=s=>document.querySelector(s);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtTime=value=>{const date=new Date(value);if(Number.isNaN(date.getTime()))return value;const pad=n=>String(n).padStart(2,'0');return `${date.getFullYear()}/${pad(date.getMonth()+1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;};
async function get(path){const response=await fetch('/api/'+path),data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.message||'读取失败');return data;}
async function load(){
 try{
  const me=await get('me');$('#account-status').textContent='已登录。已获取的资料可直接下载，下载的是单个 HTML 文件，手机上也能看。';$('#account-user').hidden=false;$('#account-user').textContent=me.user.loginName?`账户：${me.user.loginName}`:`已验证手机号尾号 ${me.user.phoneLast4}`;
  // 家里电脑常是几个人共用，必须能退出登录。
  $('#account-actions').hidden=false;
  // 管理员才看得到后台入口：反馈与登记、事实审核、兑换码。
  const roles=me.user.roles||[];
  if(roles.includes('admin')||roles.includes('fact_reviewer')){const box=document.createElement('p');box.className='admin-links';box.innerHTML=[roles.includes('admin')&&'<a href="admin.html">客户</a>',roles.includes('admin')&&'<a href="feedback-admin.html">反馈与登记</a>',(roles.includes('fact_reviewer')||roles.includes('admin'))&&'<a href="review.html">事实审核</a>',roles.includes('admin')&&'<a href="redeem.html?stage=selection&admin=1">兑换码管理</a>'].filter(Boolean).join(' · ');$('#account-actions').append(box);}
  $('#logout').onclick=async()=>{$('#logout').disabled=true;try{await fetch('/api/auth/logout',{method:'POST'});}finally{location.assign('index.html');}};
  $('#security').hidden=false;
  $('#logout-all').onclick=async()=>{if(!confirm('确定退出所有设备吗？包括当前这台。'))return;$('#logout-all').disabled=true;try{await fetch('/api/auth/logout-all',{method:'POST'});}finally{location.assign('auth.html');}};
  $('#password-form').onsubmit=async event=>{event.preventDefault();const form=event.target,status=$('#password-status'),values=Object.fromEntries(new FormData(form));
   if(values.newPassword!==values.confirm){status.textContent='两次输入的新密码不一样。';return;}
   form.querySelector('button').disabled=true;status.textContent='正在保存…';
   try{const response=await fetch('/api/auth/password',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({oldPassword:values.oldPassword,newPassword:values.newPassword})});const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.message||'修改失败，请稍后再试。');form.reset();status.textContent='密码已修改。其他设备需要用新密码重新登录。';}
   catch(error){status.textContent=error.message;}finally{form.querySelector('button').disabled=false;}};
  const [access,reports]=await Promise.all([get('entitlements'),get('reports')]);
  // 权益卡片必须能点进去，否则家长看到「资料下载」却没有入口。
  // 有对应产品的报告就直达最新一份，没有就引导去生成。
  $('#entitlements').innerHTML=access.entitlements.length?access.entitlements.map(x=>{const report=reports.reports.find(item=>item.productId===x.productId);const selection=x.productId==='selection-starter-19-9';return `<article class="report-card"><strong>${selection?'高一选科报告':'高三志愿报告'}</strong><p>${x.endsAt?'服务期至 '+esc(fmtTime(x.endsAt)):'持续有效，无到期日'}</p>${report?`<a href="report-view.html?id=${encodeURIComponent(report.id)}">查看并下载 →</a>`:`<a href="family.html?stage=${selection?'selection':'admission'}">去生成报告 →</a>`}</article>`;}).join(''):'<p>还没有开通。高一报告可以先免费生成预览版，需要完整版时在下载那一步开通。<a href="family.html?stage=selection">免费生成预览报告 →</a></p>';
  $('#reports').innerHTML=reports.reports.length?reports.reports.map(x=>`<article class="report-card"><strong>个人规划资料</strong><p>${esc(fmtTime(x.createdAt))}</p><a href="report-view.html?id=${encodeURIComponent(x.id)}">查看资料 →</a></article>`).join(''):'<p>暂无云端 AI 报告。本浏览器的规则整理资料请到规划工具查看。</p>';
 }catch(error){$('#account-status').textContent=error.message;$('#entitlements').innerHTML='<a href="auth.html">登录 / 注册 →</a>';$('#reports').textContent='登录后可查看云端报告。';}
}
load();
