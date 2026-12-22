import { ReportInputError } from './ai-report.mjs';

const PRODUCT_DETAILS = {
  'selection-starter-19-9': '高一选科通道核验、画像复评、待核验清单与云端报告保存。',
  'admission-99': '当前目标的事实核验、缺口清单与一份可追溯 AI 报告。',
  'admission-199': '在核验基础上增加多目标对比与家庭约束梳理。',
  'admission-399': '在基础版基础上增加多轮情景复评与完整证据台账。',
};

const rows = async (db, sql, values = []) => {
  if (!db?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '产品与权益数据库尚未连接。');
  const result = await db.prepare(sql).bind(...values).all();
  return Array.isArray(result?.results) ? result.results : [];
};

export async function listProducts(db, paymentCheckoutEnabled) {
  const products = await rows(db, `SELECT id, name, tier, price_cents, currency, active, duration_days
    FROM products WHERE active = 1 ORDER BY price_cents ASC, id ASC`);
  // 价格只在下载/开通弹窗里展示给家长，但必须在付款前就明确告知，所以这里始终返回价格与服务期。
  return products.map(product => ({
    id: product.id,
    name: product.name,
    tier: product.tier,
    stage: product.id.startsWith('selection') ? 'selection' : 'admission',
    currency: product.currency,
    checkoutAvailable: paymentCheckoutEnabled,
    priceCents: product.price_cents,
    durationDays: product.duration_days ?? null,
    description: PRODUCT_DETAILS[product.id] || '以已审核官方事实为基础生成可追溯报告。',
  }));
}

export async function listEntitlements(db, userId, now = new Date().toISOString()) {
  const entitlements = await rows(db, `SELECT e.id, e.product_id, e.province_code, e.status, e.starts_at, e.ends_at, p.name AS product_name
    FROM entitlements e JOIN products p ON p.id = e.product_id
    WHERE e.user_id = ? AND e.status = 'active' AND e.starts_at <= ?
      AND (e.ends_at IS NULL OR e.ends_at > ?)
    ORDER BY e.created_at DESC`, [userId, now, now]);
  return entitlements.map(item => ({
    id: item.id,
    productId: item.product_id,
    productName: item.product_name,
    provinceCode: item.province_code,
    startsAt: item.starts_at,
    endsAt: item.ends_at,
  }));
}

// 一个省至少要有这么多条人工核验过的选科要求才“开通”高一报告，
// 避免审核刚开始、只通过了几页时，家长就拿到一份几乎全是“待核验”的报告。部署时可用环境变量调整。
export const provinceOpenMin = env => Math.max(1, Math.floor(Number(env?.PROVINCE_OPEN_MIN_REQUIREMENTS)) || 1000);

// 条数读汇总表 official_fact_counts（触发器自动更新，见 drizzle/0022），不要直接统计 official_facts：
// 那张表有一百多万行，统计一次要十几秒，期间整个网站都没法响应。
export async function publicFactCoverage(db, env) {
  const minimum = provinceOpenMin(env);
  const facts = await rows(db, `SELECT n.province_code, n.stage, SUM(n.verified_count) AS count,
      SUM(CASE WHEN n.fact_type = 'program_requirement' THEN n.verified_count ELSE 0 END) AS requirements
    FROM official_fact_counts n JOIN official_fact_snapshots s ON n.snapshot_id = s.id
    WHERE n.verified_count > 0 AND s.status = 'published'
    GROUP BY n.province_code, n.stage ORDER BY n.province_code, n.stage`);
  const snapshots = await rows(db, `SELECT version, status, imported_at
    FROM official_fact_snapshots WHERE status = 'published' ORDER BY imported_at DESC LIMIT 10`);
  const byProvince = {};
  for (const fact of facts) {
    if (!byProvince[fact.province_code]) byProvince[fact.province_code] = { selection: 0, admission: 0, all: 0, selectionRequirements: 0 };
    byProvince[fact.province_code][fact.stage] = Number(fact.count);
    // 高一报告能否生成，只看本省已核验的「专业选科要求」条数（政策规则不够写报告）。
    if (fact.stage === 'selection' || fact.stage === 'all') byProvince[fact.province_code].selectionRequirements += Number(fact.requirements) || 0;
  }
  for (const item of Object.values(byProvince)) item.selectionOpen = item.selectionRequirements >= minimum;
  return { byProvince, selectionOpenMinimum: minimum, publishedSnapshots: snapshots.map(item => ({ version: item.version, importedAt: item.imported_at })) };
}
