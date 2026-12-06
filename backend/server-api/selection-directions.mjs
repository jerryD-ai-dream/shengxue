/**
 * 高一报告的“方向”：比学科门类细、比专业粗，由教育部《普通高等学校本科专业目录（2026年）》的专业类组成。
 * 每个方向标了相关的兴趣（孩子自评的 6 项）和高中选考科目——这是本产品的试用规则，不是测评，
 * 只用来回答“按孩子自己说的兴趣和各科表现，哪些方向值得先去了解”，并在报告和数据方法页公开。
 */
import { MAJOR_CLASS_GATE, MAJOR_NAME_CLASS, MAJOR_NAME_GATE } from './major-categories.mjs';

export const DIRECTIONS = [
  { id: 'clinical', name: '临床与口腔医学', classes: ['临床医学类', '口腔医学类', '基础医学类', '法医学类'], traits: ['I', 'S'], subjects: ['生物', '化学'] },
  { id: 'nursing', name: '护理与医学技术', classes: ['护理学类', '医学技术类'], traits: ['S', 'C'], subjects: ['生物'] },
  { id: 'pharm', name: '药学与中医药', classes: ['药学类', '中药学类', '中医学类', '中西医结合类'], traits: ['I', 'C'], subjects: ['化学', '生物'] },
  { id: 'health', name: '公共卫生与预防医学', classes: ['公共卫生与预防医学类'], traits: ['I', 'S'], subjects: ['生物'] },
  { id: 'psych', name: '心理学', classes: ['心理学类'], traits: ['S', 'I'], subjects: ['生物'] },
  { id: 'bio', name: '生物科学与生物工程', classes: ['生物科学类', '生物工程类', '生物医学工程类'], traits: ['I', 'R'], subjects: ['生物', '化学'] },
  { id: 'chem', name: '化学、化工与材料', classes: ['化学类', '化工与制药类', '材料类'], traits: ['I', 'R'], subjects: ['化学', '物理'] },
  { id: 'math', name: '数学与统计', classes: ['数学类', '统计学类'], traits: ['I', 'C'], subjects: ['物理'] },
  { id: 'physics', name: '物理、天文与力学', classes: ['物理学类', '天文学类', '力学类'], traits: ['I'], subjects: ['物理'] },
  { id: 'cs', name: '计算机与电子信息', classes: ['计算机类', '电子信息类'], traits: ['I', 'R'], subjects: ['物理'] },
  { id: 'electric', name: '电气、自动化与能源', classes: ['电气类', '自动化类', '能源动力类', '核工程类'], traits: ['R', 'I'], subjects: ['物理'] },
  { id: 'mech', name: '机械、航空航天与交通', classes: ['机械类', '仪器类', '航空航天类', '兵器类', '交通运输类', '海洋工程类'], traits: ['R', 'I'], subjects: ['物理'] },
  { id: 'civil', name: '土木、建筑与水利', classes: ['土木类', '建筑类', '水利类', '测绘类'], traits: ['R', 'C', 'A'], subjects: ['物理', '地理'] },
  { id: 'earth', name: '地理、地质与海洋', classes: ['地理科学类', '大气科学类', '海洋科学类', '地球物理学类', '地质学类', '地质类', '矿业类'], traits: ['I', 'R'], subjects: ['地理', '物理'] },
  { id: 'env', name: '环境、生态与安全', classes: ['环境科学与工程类', '自然保护与环境生态类', '安全科学与工程类'], traits: ['I', 'R'], subjects: ['化学', '生物', '地理'] },
  { id: 'agri', name: '农林与动物医学', classes: ['植物生产类', '动物生产类', '动物医学类', '林学类', '水产类', '草学类', '农业工程类', '林业工程类'], traits: ['R', 'I'], subjects: ['生物'] },
  { id: 'food', name: '食品、轻工与纺织', classes: ['食品科学与工程类', '轻工类', '纺织类'], traits: ['R', 'C'], subjects: ['化学', '生物'] },
  { id: 'econ', name: '经济与金融', classes: ['经济学类', '财政学类', '金融学类', '经济与贸易类'], traits: ['I', 'E', 'C'], subjects: ['政治'] },
  { id: 'biz', name: '工商管理与会计', classes: ['工商管理类', '管理科学与工程类', '工业工程类', '电子商务类', '物流管理与工程类', '旅游管理类', '农业经济管理类'], traits: ['E', 'C'], subjects: [] },
  { id: 'public', name: '公共管理与社会学', classes: ['公共管理类', '社会学类', '民族学类', '图书情报与档案管理类'], traits: ['S', 'E', 'C'], subjects: ['政治', '历史'] },
  { id: 'law', name: '法学与政治学', classes: ['法学类', '政治学类', '马克思主义理论类', '公安学类', '公安技术类'], traits: ['E', 'I', 'S'], subjects: ['政治', '历史'] },
  { id: 'edu', name: '教育与体育', classes: ['教育学类', '体育学类'], traits: ['S', 'E'], subjects: [] },
  { id: 'chinese', name: '中文与新闻传播', classes: ['中国语言文学类', '新闻传播学类'], traits: ['A', 'S'], subjects: ['历史', '政治'] },
  { id: 'lang', name: '外国语言', classes: ['外国语言文学类'], traits: ['A', 'S'], subjects: [] },
  { id: 'history', name: '历史与哲学', classes: ['历史学类', '哲学类'], traits: ['I', 'A'], subjects: ['历史', '政治'] },
  { id: 'art', name: '艺术与设计', classes: ['设计学类', '美术学类', '戏剧与影视学类', '音乐与舞蹈学类', '艺术学理论类'], traits: ['A'], subjects: [], note: '多数艺术类专业要参加艺术类专业考试' },
];
export const DIRECTION_BY_ID = Object.fromEntries(DIRECTIONS.map(item => [item.id, item]));
const CLASS_DIRECTION = Object.fromEntries(DIRECTIONS.flatMap(item => item.classes.map(cls => [cls, item.id])));

// 孩子将来更看重什么（最多选 3 项）。只作为 AI 解读和家长沟通的依据，不参与排序。
export const VALUES = { interest: '做自己感兴趣的事', stable: '工作稳定', income: '收入高', help: '能帮助别人', near: '离家近', city: '去大城市发展', balance: '不想长期加班熬夜', study: '愿意读研深造' };

// ---------- 专业 → 专业类 → 方向 ----------
const memo = new Map();
const catalogueNames = Object.keys(MAJOR_NAME_CLASS).filter(name => name.length >= 3).sort((a, b) => b.length - a.length);
export function classOf(programName) {
  const key = String(programName || '');
  if (memo.has(key)) return memo.get(key);
  const name = key.replace(/[（(][^）)]*[）)]/g, '').replace(/[（(].*$/, '').replace(/\s+/g, '');
  const cls = MAJOR_NAME_CLASS[name] || (MAJOR_CLASS_GATE[name] ? name : null) || MAJOR_NAME_CLASS[catalogueNames.find(item => name.startsWith(item))] || null;
  memo.set(key, cls);
  return cls;
}
export const directionOf = programName => CLASS_DIRECTION[classOf(programName)] || null;
export const gatesOfDirection = id => [...new Set((DIRECTION_BY_ID[id]?.classes || []).map(cls => MAJOR_CLASS_GATE[cls]).filter(Boolean))];
// 只为 selfcheck：方向里写的专业类必须都在目录里。
export const unknownDirectionClasses = () => DIRECTIONS.flatMap(item => item.classes.filter(cls => !MAJOR_CLASS_GATE[cls]));
export const catalogueSize = () => Object.keys(MAJOR_NAME_GATE).length;

// ---------- 方向匹配 ----------
// 兴趣匹配：方向相关兴趣的自评平均（1–5 分换算到 0–1）；学科匹配：方向相关选考科目的“年级位置 70% + 喜欢程度 30%”平均。
// 两项都有就各占一半，只有一项就用那一项；都没有就不算匹配度（只列孩子和家长自己选的方向）。
export function scoreDirections({ traits, subjectFit, pool }) {
  return DIRECTIONS.map(direction => {
    const traitValues = direction.traits.filter(key => traits[key]).map(key => ({ key, value: traits[key] }));
    const subjectValues = direction.subjects.filter(subject => pool.includes(subject) && subjectFit[subject] !== null && subjectFit[subject] !== undefined).map(subject => ({ subject, value: subjectFit[subject] }));
    const interest = traitValues.length ? traitValues.reduce((sum, item) => sum + (item.value - 1) / 4, 0) / traitValues.length : null;
    const subject = subjectValues.length ? subjectValues.reduce((sum, item) => sum + item.value, 0) / subjectValues.length : null;
    const parts = [interest, subject].filter(value => value !== null);
    return { id: direction.id, name: direction.name, interest: interest === null ? null : Math.round(interest * 100) / 100, subject: subject === null ? null : Math.round(subject * 100) / 100,
      fit: parts.length ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length * 100) / 100 : null, traitValues, subjectValues };
  });
}
