import { ReportInputError } from './ai-report.mjs';
import { sendAliyunVerificationSms } from './aliyun-sms.mjs';

export async function sendCodeSms(db,userId,env,{id,code,phone},fetcher){
 await requireUser(db,userId,true);
 if(!env.ALIYUN_ACCESS_KEY_ID||!env.ALIYUN_ACCESS_KEY_SECRET||!env.ALIYUN_SMS_SIGN_NAME||!env.ALIYUN_SMS_REDEMPTION_TEMPLATE_CODE)throw new ReportInputError('SMS_NOT_CONFIGURED','兑换码短信模板尚未配置，未发送短信。');
 if(typeof phone!=='string'||!/^1[3-9]\d{9}$/.test(phone)||typeof code!=='string')throw new ReportInputError('INVALID_PHONE','请填写客户真实手机号。');
 const found=await db.prepare('SELECT id FROM redemption_codes WHERE id=? AND code_hash=? AND revoked_at IS NULL AND redeemed_by IS NULL').bind(id,await hashCode(code)).all();
 if(!found.results.length)throw new ReportInputError('INVALID_CODE','该兑换码不可发送。');
 const now=new Date().toISOString();
 const claimed=await db.prepare("INSERT INTO redemption_sms(code_id,phone_last4,status,created_at,updated_at) VALUES(?,?,'sending',?,?) ON CONFLICT(code_id) DO NOTHING").bind(id,phone.slice(-4),now,now).run();
 if(!claimed.meta?.changes)throw new ReportInputError('SMS_ALREADY_REQUESTED','此码已提交短信发送。请核对发送记录，避免重复发送。');
 let sent;
 try{sent=await sendAliyunVerificationSms({accessKeyId:env.ALIYUN_ACCESS_KEY_ID,accessKeySecret:env.ALIYUN_ACCESS_KEY_SECRET,signName:env.ALIYUN_SMS_SIGN_NAME,templateCode:env.ALIYUN_SMS_REDEMPTION_TEMPLATE_CODE},phone,code,fetcher);}
 catch{
  await db.prepare("UPDATE redemption_sms SET status='unknown',updated_at=? WHERE code_id=?").bind(new Date().toISOString(),id).run();
  throw new ReportInputError('SMS_DELIVERY_UNKNOWN','短信未确认受理，请在阿里云核查记录；系统不会自动重复发送。');
 }
 await db.prepare("UPDATE redemption_sms SET status='accepted',request_id=?,updated_at=? WHERE code_id=?").bind(sent.requestId,new Date().toISOString(),id).run();
 return {accepted:true,message:'短信服务商已受理，实际送达请查看阿里云发送记录。'};
}
export async function hashCode(code) {
 const data=new TextEncoder().encode(String(code).replace(/[\s-]/g,'').toUpperCase());
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function requireUser(db,userId,admin=false){
 if(!db?.prepare)throw new ReportInputError('DATABASE_NOT_CONFIGURED','账户数据库未连接。');
 const sql=admin?"SELECT u.id FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.id=? AND r.role='admin' AND (u.phone_verified_at IS NOT NULL OR u.password_hash IS NOT NULL)":"SELECT id FROM users WHERE id=? AND (phone_verified_at IS NOT NULL OR password_hash IS NOT NULL)";
 if(!(await db.prepare(sql).bind(userId).all()).results?.length)throw new ReportInputError('ACCESS_DENIED',admin?'仅管理员可管理兑换码。':'请先验证手机号。');
}
export async function listCodes(db,userId,state='all',page=1){
 await requireUser(db,userId,true);
 if(!['all','unused','used','revoked'].includes(state)||!Number.isSafeInteger(page)||page<1||page>100000)throw new ReportInputError('INVALID_FILTER','列表筛选参数无效。');
 const filter={all:'1=1',unused:'c.revoked_at IS NULL AND c.redeemed_by IS NULL',used:'c.revoked_at IS NULL AND c.redeemed_by IS NOT NULL',revoked:'c.revoked_at IS NOT NULL'}[state];
 const rows=await db.prepare(`SELECT c.id,c.product_id AS productId,c.created_at AS createdAt,c.redeemed_at AS redeemedAt,c.revoked_at AS revokedAt,c.revoke_reason AS revokeReason,
 -- 密码账户的 users.phone 是内部占位 account:<uuid>，取尾 4 位会得到 UUID 碎片；优先用联系手机号。
 CASE WHEN u.contact_phone IS NOT NULL AND u.contact_phone<>'' THEN substr(u.contact_phone,-4) WHEN u.phone NOT LIKE 'account:%' THEN substr(u.phone,-4) END AS phoneLast4,u.login_name AS loginName,
 CASE WHEN c.revoked_at IS NOT NULL THEN 'revoked' WHEN c.redeemed_by IS NOT NULL THEN 'used' ELSE 'unused' END AS state
 FROM redemption_codes c LEFT JOIN users u ON u.id=c.redeemed_by WHERE ${filter} ORDER BY c.created_at DESC,c.id DESC LIMIT 51 OFFSET ?`).bind((page-1)*50).all();
 return {items:rows.results.slice(0,50),hasMore:rows.results.length>50,page};
}
export async function revokeCode(db,userId,id,reason){
 await requireUser(db,userId,true);
 if(typeof id!=='string'||typeof reason!=='string'||!reason.trim()||reason.trim().length>200)throw new ReportInputError('INVALID_REVOCATION','请填写 1–200 字的作废原因。');
 const changed=await db.prepare('UPDATE redemption_codes SET revoked_at=?,revoked_by=?,revoke_reason=? WHERE id=? AND revoked_at IS NULL').bind(new Date().toISOString(),userId,reason.trim(),id).run();
 if(!changed.meta?.changes)throw new ReportInputError('CODE_UNAVAILABLE','兑换码不存在或已作废，请刷新列表。');
 return {revoked:true};
}
export async function issueCode(db,userId,productId){
 await requireUser(db,userId,true);
 if(!(await db.prepare('SELECT id FROM products WHERE id=? AND active=1').bind(productId).all()).results?.length)throw new ReportInputError('INVALID_PRODUCT','请选择有效产品。');
 const code='GK-'+[...crypto.getRandomValues(new Uint8Array(20))].map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase();
 const id=crypto.randomUUID(),now=new Date().toISOString();
 await db.prepare('INSERT INTO redemption_codes(id,code_hash,product_id,created_by,created_at) VALUES(?,?,?,?,?)').bind(id,await hashCode(code),productId,userId,now).run();
 return {id,code,productId,expiresAt:null};
}
export async function redeemCode(db,userId,code){
 await requireUser(db,userId);
 const window=Math.floor(Date.now()/60000);
 const limited=await db.prepare(`INSERT INTO redemption_attempts(user_id,window_start,attempts) VALUES(?,?,1)
 ON CONFLICT(user_id) DO UPDATE SET window_start=excluded.window_start,attempts=CASE WHEN window_start=excluded.window_start THEN attempts+1 ELSE 1 END
 RETURNING attempts`).bind(userId,window).all();
 if(limited.results[0].attempts>10)throw new ReportInputError('RATE_LIMIT','操作频繁，请一分钟后重试。');
 if(typeof code!=='string'||!/^GK[0-9A-F]{40}$/.test(code.replace(/[\s-]/g,'').toUpperCase()))throw new ReportInputError('INVALID_CODE','兑换码无效或已使用。');
 const changed=await db.prepare(`UPDATE redemption_codes SET redeemed_by=?,redeemed_at=? WHERE code_hash=? AND redeemed_by IS NULL AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM products WHERE products.id=redemption_codes.product_id AND active=1)`).bind(userId,new Date().toISOString(),await hashCode(code)).run();
 if(!changed.meta?.changes)throw new ReportInputError('INVALID_CODE','兑换码无效或已使用。');
 return {redeemed:true,expiresAt:null};
}
