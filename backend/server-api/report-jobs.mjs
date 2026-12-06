import { ReportInputError } from './ai-report.mjs';

// 进程重启等原因会让「生成中」的任务没人接着做；超过这个时间还没结束，就判定为中断。
const STALE_MS = 6 * 60 * 1000;
const now = () => new Date().toISOString();

// 同一个账户同时只跑一份，避免连点「生成」把免费额度和模型费用一起烧掉。
export async function requireNoRunningJob(db, userId) {
  const since = new Date(Date.now() - STALE_MS).toISOString();
  const running = (await db.prepare("SELECT id FROM report_jobs WHERE user_id = ? AND status = 'running' AND updated_at > ? LIMIT 1").bind(userId, since).all()).results?.[0];
  if (running) {
    const error = new ReportInputError('REPORT_IN_PROGRESS', '上一份报告还在生成，请等它完成后再提交。');
    error.jobId = running.id;
    throw error;
  }
}

// 同一个 reportRequestId 重复提交（比如网络重试）时返回原任务，不重复生成。
export async function findJobByRequest(db, userId, requestId) {
  if (!requestId) return null;
  return (await db.prepare('SELECT id FROM report_jobs WHERE user_id = ? AND request_id = ? LIMIT 1').bind(userId, requestId).all()).results?.[0] || null;
}

export async function createJob(db, { userId, requestId, stage, unlocked }) {
  const id = crypto.randomUUID();
  const at = now();
  await db.prepare(`INSERT INTO report_jobs (id, user_id, request_id, stage, unlocked, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'running', ?, ?)`).bind(id, userId, requestId, stage, unlocked ? 1 : 0, at, at).run();
  return id;
}

export async function finishJob(db, id, reportId) {
  await db.prepare("UPDATE report_jobs SET status = 'done', report_id = ?, updated_at = ? WHERE id = ?").bind(reportId, now(), id).run();
}

export async function failJob(db, id, code, message) {
  await db.prepare("UPDATE report_jobs SET status = 'failed', error_code = ?, error_message = ?, updated_at = ? WHERE id = ? AND status = 'running'")
    .bind(code, message, now(), id).run();
}

export async function readJob(db, userId, id) {
  const job = (await db.prepare('SELECT id, stage, unlocked, status, report_id, error_code, error_message, updated_at FROM report_jobs WHERE id = ? AND user_id = ? LIMIT 1').bind(id, userId).all()).results?.[0];
  if (!job) throw new ReportInputError('JOB_NOT_FOUND', '没有找到这个生成任务。');
  if (job.status === 'running' && Date.now() - Date.parse(job.updated_at) > STALE_MS) {
    await failJob(db, job.id, 'REPORT_INTERRUPTED', '生成过程被中断了，请重新提交。这次不计入额度。');
    return { ...job, status: 'failed', error_code: 'REPORT_INTERRUPTED', error_message: '生成过程被中断了，请重新提交。这次不计入额度。' };
  }
  return job;
}
