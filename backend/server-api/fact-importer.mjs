/**
 * Converts versioned local data packages into staging candidates. Candidates
 * retain the exact source locator but cannot be used by AI until a reviewer
 * promotes them into official_facts with human_verified status.
 */
import { createHash } from 'node:crypto';

const compact = value => JSON.stringify(value);
const sha256 = value => createHash('sha256').update(value).digest('hex');

const PROVINCE_NAMES = { BJ: '北京', TJ: '天津', HE: '河北', SX: '山西', NM: '内蒙古', LN: '辽宁', JL: '吉林', HL: '黑龙江', SH: '上海', JS: '江苏', ZJ: '浙江', AH: '安徽', FJ: '福建', JX: '江西', SD: '山东', HA: '河南', HB: '湖北', HN: '湖南', GD: '广东', GX: '广西', HI: '海南', CQ: '重庆', SC: '四川', GZ: '贵州', YN: '云南', XZ: '西藏', SN: '陕西', GS: '甘肃', QH: '青海', NX: '宁夏', XJ: '新疆' };

// yearLabel 例如“2027年及以后”：写进事实原文，报告按考生届别筛选时才能匹配（见 evidence-repository 的届别过滤）。
const requirementClaim = (row, yearLabel) => {
  if (!yearLabel) return `${row.institution.name}的${row.program.name}在${row.province}${row.year}选考要求为：${row.originalRequirement}。`;
  const code = row.program.code ? `（专业代码${row.program.code}）` : '';
  return `${row.institution.name}的${row.program.name}${code}：${PROVINCE_NAMES[row.province] || row.province}${yearLabel}高考的选考科目要求为“${row.originalRequirement}”。`;
};
// 官方投档表（带批次、投档最低分）的历史记录：原文写明省份、年份、批次、科类、院校、专业组/专业和分数位次，
// 报告检索靠院校名、专业名命中原文（见 evidence-repository）。旧格式的记录仍走下面的写法。
const admissionScoreClaim = row => {
  const s = row.scope, inst = row.institution, prog = row.program || {}, adm = row.admission;
  const province = s.provinceName || PROVINCE_NAMES[s.provinceCode] || s.provinceCode;
  const track = s.track && s.track !== '综合' ? `${s.track}` : '';
  const instText = `${inst.name}${inst.code ? `（院校代号${inst.code}）` : ''}`;
  let progText = '';
  if (s.unit === '院校专业组') progText = `${prog.code || ''}专业组${prog.requirement ? `（选考要求：${prog.requirement}）` : ''}`;
  else if (prog.name) progText = `${prog.name}${prog.code ? `（专业代号${prog.code}）` : ''}`;
  const parts = [adm.minScore != null ? `投档最低分${adm.minScore}分` : '官方表未列投档最低分'];
  parts.push(adm.minRank != null ? `最低位次${adm.minRank}` : '官方表未列最低位次');
  if (adm.planCount != null) parts.push(`投档计划数${adm.planCount}`);
  if (adm.otherRequirement) parts.push(`其他要求：${adm.otherRequirement}`);
  return `${province}${s.year}年${s.batch}${track ? `（${track}）` : ''}${/投档$/.test(s.batch) ? '' : '投档'}情况：${instText}${progText ? ' ' + progText : ''}，${parts.join('，')}。`;
};
const admissionClaim = row => {
  if (row.scope?.batch && row.admission && 'minScore' in row.admission) return admissionScoreClaim(row);
  const name = row.institution.institutionName || row.institution.name;
  const program = row.program.programName || row.program.name;
  const plan = row.admission.planCount ?? row.admission.admitted;
  return `${name}的${program}在${row.scope.provinceCode}${row.scope.year}历史记录中，计划/录取人数为${plan ?? '未载明'}，最低位次为${row.admission.minRank ?? '未载明'}。`;
};

function candidateBase({ id, provinceCode, stage, factType, claim, source, snapshotVersion, payload, checkFlags }) {
  return {
    id: `${snapshotVersion}:${id}`,
    snapshotVersion,
    provinceCode,
    stage,
    factType,
    claim,
    sourceUrl: source.url || source.sourceUrl,
    sourcePublisher: source.publisher || source.sourcePublisher,
    sourceLocator: source.locator || (source.sourcePage ? `PDF第${source.sourcePage}页` : `原表第${source.sourceRow}行`),
    sourceCheckedAt: source.checkedAt || source.verifiedAt || null,
    sourceStatus: source.status || source.verificationStatus || 'machine_checked',
    sourcePage: Number.isInteger(source.sourcePage) ? source.sourcePage : null,
    checkFlags: checkFlags?.length ? checkFlags : null,
    contentSha256: sha256(compact(payload)),
    payload,
  };
}

/**
 * label：同一天导入多个省份时区分快照（如 SD-2027-requirements），省份之间的审核与发布互不影响。
 * yearLabel：适用届别的原文写法（如“2027年及以后”）。
 * checks：{ [recordId]: [机器二次核对发现的问题] }，审核台会标红提示。
 * extraPayload：附加到每条候选 payload 的字段（如审核用的官方 PDF 副本路径）。
 */
export function buildCandidateSnapshot({ requirements = [], admissions = [], version, label = '', yearLabel = '', checks = {}, extraPayload = null, manifestUrl = '' }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(version || '')) throw new Error('version must use YYYY-MM-DD');
  if (label && !/^[A-Za-z0-9-]{2,60}$/.test(label)) throw new Error('label may only contain letters, digits and -');
  const snapshotVersion = label ? `${label}@${version}` : version;
  const candidates = [];
  for (const row of requirements) {
    const payload = extraPayload ? { ...row, ...extraPayload } : row;
    candidates.push(candidateBase({ id: row.id, provinceCode: row.province, stage: 'selection', factType: 'program_requirement', claim: requirementClaim(row, yearLabel), source: row.source, snapshotVersion, payload, checkFlags: checks[row.id] }));
  }
  for (const row of admissions) candidates.push(candidateBase({ id: row.recordId, provinceCode: row.scope.provinceCode, stage: 'admission', factType: 'admission_history', claim: admissionClaim(row), source: row.source, snapshotVersion, payload: row, checkFlags: checks[row.recordId] }));
  return { version: snapshotVersion, manifestUrl, candidateCount: candidates.length, packageSha256: sha256(candidates.map(item => `${item.id}:${item.contentSha256}`).join('\n')), candidates };
}

export async function stageCandidates(db, snapshot, now = new Date().toISOString(), { batchSize = 50, onProgress } = {}) {
  if (!db?.prepare || !db?.batch) throw new Error('D1 database binding is required');
  const snapshotId = `snapshot:${snapshot.version}`;
  const statements = [db.prepare(`INSERT OR IGNORE INTO official_fact_snapshots (id, version, source_manifest_url, source_manifest_sha256, imported_at, imported_by, status)
    VALUES (?, ?, ?, ?, ?, ?, 'draft')`).bind(snapshotId, snapshot.version, snapshot.manifestUrl || 'local-versioned-package', snapshot.packageSha256, now, 'fact-importer')];
  for (const item of snapshot.candidates) statements.push(db.prepare(`INSERT OR IGNORE INTO official_fact_candidates
    (id, snapshot_id, province_code, stage, fact_type, claim, source_url, source_publisher, source_locator, source_checked_at, source_status, content_sha256, payload_json, review_status, created_at, source_page, check_flags)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`)
    .bind(item.id, snapshotId, item.provinceCode, item.stage, item.factType, item.claim, item.sourceUrl, item.sourcePublisher, item.sourceLocator, item.sourceCheckedAt, item.sourceStatus, item.contentSha256, compact(item.payload), now, item.sourcePage, item.checkFlags ? compact(item.checkFlags) : null));
  for (let offset = 0; offset < statements.length; offset += batchSize) {
    await db.batch(statements.slice(offset, offset + batchSize));
    onProgress?.(Math.min(offset + batchSize, statements.length) - 1, snapshot.candidates.length);
  }
  return { snapshotId, staged: snapshot.candidates.length };
}
