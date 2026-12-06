// Generate public examples exclusively from the fictional profiles defined here.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createD1 } from '../deploy/d1-shim.mjs';
import { buildServerEvidencePack, sanitizeFamilyProfile } from '../server-api/evidence-repository.mjs';
import { generateReviewedReport, validateEvidenceRequest } from '../server-api/ai-report.mjs';

const output = path.resolve(process.argv[2] || 'public/legacy/data/family-examples');
const db = createD1(process.env.DB_PATH || 'data/app.db');
const admission = {
  stage: 'admission', provinceCode: 'JS', examYear: 2027, workCity: '青岛',
  targets: ['电气', '机电'], studentSummary: '喜欢修电器和动手排查故障，物理实验有兴趣。担心长期夜班。',
  constraints: ['家庭希望尽量控制读书开支，希望毕业后能自立。', '家长偏好稳定，孩子希望能自己选择工作日常。']
};
const examples = {
  work: { ...admission, studyPlan: '本科毕业后直接工作' },
  study: { ...admission, studyPlan: '愿意先读研，再找工作' },
  subjects: { stage: 'selection', provinceCode: 'BJ', examYear: 2027, targets: ['北京交通大学：应用物理学'],
    studentSummary: '孩子喜欢物理实验和地理，最近三次化学表现波动。学校通知可能开物化生、物生地，最终开班还要确认。',
    constraints: ['希望保留应用物理学方向，也想控制化学的学习负担。'] }
};
await mkdir(output, { recursive: true });
try {
  const entries = Object.entries(examples).filter(([name]) => !process.argv[3] || process.argv[3] === name);
  if (!entries.length) throw Error('未知样例');
  const results = await Promise.allSettled(entries.map(async ([name, raw]) => {
    const profile = sanitizeFamilyProfile(raw);
    const evidencePack = await buildServerEvidencePack(db, profile);
    const request = validateEvidenceRequest({ profile, evidencePack, productId: profile.stage === 'selection' ? 'selection-starter-19-9' : 'admission-199' });
    const { report, quality, provenance } = await generateReviewedReport(process.env, request);
    if (!quality.pass) throw Error('质检未通过');
    const destination = path.join(output, name + '.json');
    const temporary = destination + '.' + process.pid + '.tmp';
    await writeFile(temporary, JSON.stringify({ profile, report, model: provenance.primaryModel, reviewed: true, generatedAt: new Date().toISOString() }, null, 2));
    await rename(temporary, destination);
    console.log(name + ': generated and reviewed');
  }));
  results.forEach((item, index) => {
    if (item.status === 'rejected') {
      console.error(entries[index][0], item.reason.code || 'FAILED', item.reason.message);
      process.exitCode = 1;
    }
  });
} finally { db.close(); }
