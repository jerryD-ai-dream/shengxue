/**
 * 给账户授予角色（在服务器上运行，网站里没有授权入口，避免被越权调用）。
 *
 * 用法：node --experimental-sqlite deploy/grant-role.mjs <db> <登录名> <fact_reviewer|admin> [--revoke]
 *   fact_reviewer：可以进入审核台（review.html）审核官方事实
 *   admin：可以查看反馈与登记、重置用户密码、管理兑换码
 */
import { createD1 } from './d1-shim.mjs';

const [dbPath, loginName, role, flag] = process.argv.slice(2);
if (!dbPath || !loginName || !['fact_reviewer', 'admin'].includes(role)) {
  console.error('用法：grant-role.mjs <db> <登录名> <fact_reviewer|admin> [--revoke]');
  process.exit(1);
}
const db = createD1(dbPath);
const user = (await db.prepare('SELECT id FROM users WHERE login_name = ? LIMIT 1').bind(loginName).all()).results?.[0];
if (!user) { console.error('没有这个登录名：' + loginName); process.exit(1); }
if (flag === '--revoke') await db.prepare('DELETE FROM user_roles WHERE user_id = ? AND role = ?').bind(user.id, role).run();
else await db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role, granted_by, created_at) VALUES (?, ?, ?, ?)').bind(user.id, role, 'grant-role-cli', new Date().toISOString()).run();
const roles = (await db.prepare('SELECT role FROM user_roles WHERE user_id = ?').bind(user.id).all()).results.map(r => r.role);
console.log(`${loginName} 当前角色：${roles.join('、') || '无'}`);
db.close();
