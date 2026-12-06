const params=new URLSearchParams(location.search),admin=params.get('admin')==='1',stage=params.get('stage')==='selection'?'selection':'admission';
const status=document.querySelector('#status');
document.querySelector('#login').href='auth.html?next='+encodeURIComponent('redeem.html?stage='+stage+(admin?'&admin=1':''));
// 从下载弹窗点「我有兑换码」过来时，兑换成功后回到原来那份报告。
{const back=new URLSearchParams(location.search).get('next')||'';document.querySelector('#continue').href=/^report-view\.html\?id=[0-9a-f-]{36}$/.test(back)?back:'family.html?stage='+stage;}
if(admin){document.querySelector('#redeem-form').hidden=true;document.querySelector('#admin-form').hidden=false;document.querySelector('#title').textContent='管理员 · 生成兑换码';}
async function submit(form,url,payload){
 const button=form.querySelector('button');button.disabled=true;status.textContent='正在处理…';
 try{const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}),data=await response.json().catch(()=>({}));
 if(!response.ok){if(response.status===401)document.querySelector('#login').hidden=false;throw Error(data.message||'操作失败');}
 if(data.code){document.querySelector('#issued').value=data.code;status.textContent='已生成，请保存兑换码。';await loadCodes();}
 else{await checkAccess(true);}
 }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
}
document.querySelector('#redeem-form').onsubmit=e=>{e.preventDefault();submit(e.currentTarget,'/api/redeem',{code:document.querySelector('#code').value});};
document.querySelector('#admin-form').onsubmit=e=>{e.preventDefault();submit(e.currentTarget,'/api/admin/redemption-codes',{productId:document.querySelector('#product').value});};
async function checkAccess(justRedeemed=false){
 try{
 const response=await fetch('/api/entitlements');
 if(response.status===401){document.querySelector('#login').hidden=false;status.textContent='请先登录，再兑换资料下载权益。';return;}
 const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.message||'权益服务暂不可用。');
 const items=data.entitlements||[];
 const match=items.some(x=>!x.provinceCode&&(stage==='selection'?x.productId==='selection-starter-19-9':/^admission-(99|199|399)$/.test(x.productId)));
 document.querySelector('#continue').hidden=!match;
 if(match){status.textContent='当前账号已获取本阶段测评，可返回资料下载。';document.querySelector('#redeem-form').hidden=true;}
 else if(justRedeemed){status.textContent='兑换成功，但权益与当前测评阶段不一致，请到“我的账号”查看对应产品。';}
 else{status.textContent='请输入获得的资料下载兑换码。';}
 }catch(error){status.textContent=error.message;}
}
if(!admin)checkAccess();
let listPage=1;
let listBusy=false;
let listPanel;
if(admin){
 const batch=document.createElement('section');
 batch.innerHTML='<h2>批量生成并发送兑换码</h2><p>每行一个客户手机号，每次最多 20 个。按上方选择的资料类型生成，一位客户一个码。请先保存结果，避免刷新丢失未发送的完整码。</p><label>客户手机号<textarea id="sms-phones" rows="5" autocomplete="off"></textarea></label><button id="batch-sms" type="button" disabled>生成并发送短信</button><p id="sms-config" role="status">正在检查短信配置…</p><textarea id="batch-result" rows="8" readonly aria-label="批次结果"></textarea>';
 document.querySelector('main').append(batch);
 fetch('/api/health').then(r=>r.json()).then(data=>{document.querySelector('#batch-sms').disabled=!data.redemptionSmsConfigured;document.querySelector('#sms-config').textContent=data.redemptionSmsConfigured?'兑换码短信服务已配置。':'兑换码短信模板尚未配置，目前可使用上方单码生成功能。';}).catch(()=>{document.querySelector('#sms-config').textContent='无法确认短信配置，请稍后刷新。';});
 document.querySelector('#batch-sms').onclick=async()=>{
  const phones=[...new Set(document.querySelector('#sms-phones').value.split(/\s+/).filter(Boolean))],notice=document.querySelector('#sms-config');
  if(!phones.length||phones.length>20||phones.some(p=>!/^1[3-9]\d{9}$/.test(p))){notice.textContent='请填写 1–20 个有效手机号，每行一个。';return;}
  const button=document.querySelector('#batch-sms'),output=document.querySelector('#batch-result');button.disabled=true;output.value='';
  const productId=document.querySelector('#product').value;
  let completed=0;
  for(const phone of phones){
   let issued;
   try{
    notice.textContent=`正在处理 ${completed+1}/${phones.length}…`;
    const created=await fetch('/api/admin/redemption-codes',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({productId})});issued=await created.json().catch(()=>({}));
    if(!created.ok)throw Error(issued.message||'生成失败');
    output.value+=`尾号 ${phone.slice(-4)} · ${issued.code} · 已生成\n`;
    const sent=await fetch('/api/admin/redemption-codes/send-sms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:issued.id,code:issued.code,phone})}),result=await sent.json().catch(()=>({}));
    if(!sent.ok)throw Error(result.message||'短信发送未确认');
    output.value+=`尾号 ${phone.slice(-4)} · 服务商已受理（不等于已送达）\n`;completed++;
   }catch(error){output.value+=`尾号 ${phone.slice(-4)} · ${error.message}\n`;notice.textContent='批次已停止，请保存结果并核查发送状态；未自动重试。';await loadCodes();return;}
  }
  notice.textContent=`本批 ${completed} 条均已受理，请保存结果。刷新页面后可开始新批次。`;await loadCodes();
 };
 listPanel=document.createElement('section');
 listPanel.innerHTML='<h2>兑换码记录</h2><p>不设到期日。列表不展示完整兑换码；作废会同步停用该码获取的权益。</p><label>状态<select id="code-state"><option value="all">全部</option><option value="unused">未使用</option><option value="used">已使用</option><option value="revoked">已作废</option></select></label><button id="refresh-codes" type="button">刷新列表</button><p id="list-status" role="status"></p><div id="code-list"></div><button id="prev-codes" type="button">上一页</button> <button id="next-codes" type="button">下一页</button>';
 document.querySelector('main').append(listPanel);
 document.querySelector('#code-state').onchange=()=>{listPage=1;loadCodes();};
 document.querySelector('#refresh-codes').onclick=()=>loadCodes();
 document.querySelector('#prev-codes').onclick=()=>{listPage--;loadCodes();};
 document.querySelector('#next-codes').onclick=()=>{listPage++;loadCodes();};
 loadCodes();
}
async function loadCodes(){
 if(!listPanel||listBusy)return;
 listBusy=true;
 const message=document.querySelector('#list-status'),container=document.querySelector('#code-list');
 listPanel.querySelectorAll('button,select').forEach(x=>x.disabled=true);
 message.textContent='正在读取…';container.replaceChildren();
 try{
  const response=await fetch('/api/admin/redemption-codes?state='+document.querySelector('#code-state').value+'&page='+listPage),data=await response.json().catch(()=>({}));
  if(!response.ok){if(response.status===401)document.querySelector('#login').hidden=false;throw Error(data.message||'列表读取失败');}
  for(const item of data.items){
   const card=document.createElement('section'),description=document.createElement('p');
   const labels={unused:'未使用',used:'已使用',revoked:'已作废'};
   description.textContent=`${item.productId} · ${labels[item.state]} · 记录编号 ${item.id} · 创建 ${item.createdAt}${item.loginName?' · 使用账户 '+item.loginName:''}${item.phoneLast4?' · 手机尾号 '+item.phoneLast4:''}${item.revokeReason?' · 作废原因 '+item.revokeReason:''}`;
   description.style.overflowWrap='anywhere';card.append(description);
   if(item.state!=='revoked'){
    const button=document.createElement('button');button.type='button';button.textContent='作废';
    button.onclick=async()=>{
     const reason=prompt('请输入作废原因（1–200 字）。已使用的码作废后，对应权益将停用。');
     if(reason===null)return;
     if(!reason.trim()||reason.trim().length>200){message.textContent='请填写 1–200 字的作废原因。';return;}
     if(!confirm('确认作废此兑换码？此操作不可撤销。'))return;
     button.disabled=true;
     try{
      const result=await fetch('/api/admin/redemption-codes/revoke',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:item.id,reason})}),body=await result.json().catch(()=>({}));
      if(!result.ok)throw Error(body.message||'作废失败');
      await loadCodes();
     }catch(error){message.textContent=error.message;button.disabled=false;}
    };card.append(button);
   }
   container.append(card);
  }
  message.textContent=`第 ${listPage} 页 · 本页 ${data.items.length} 条`;
  document.querySelector('#prev-codes').disabled=listPage<=1;
  document.querySelector('#next-codes').disabled=!data.hasMore;
 }catch(error){message.textContent=error.message;}
 finally{listBusy=false;document.querySelector('#code-state').disabled=false;document.querySelector('#refresh-codes').disabled=false;}
}
