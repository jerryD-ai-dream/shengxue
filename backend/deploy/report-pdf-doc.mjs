/**
 * 把 server-api/report-export.mjs 生成的报告 HTML 转成 pdfmake 的文档定义。
 * 直接读那份 HTML，PDF 和网页版下载的内容就始终一致，不用维护两份排版。
 * 只认报告里用到的标签；遇到没见过的标签按普通文字处理，不丢内容。
 */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
const decode = text => text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name) => ENTITIES[name]);

function parse(html) {
  const start = html.indexOf('<main');
  const body = html.slice(start < 0 ? 0 : start, html.lastIndexOf('</main>') < 0 ? undefined : html.lastIndexOf('</main>'));
  const root = { tag: 'root', kids: [] };
  const stack = [root];
  for (const [, close, tag, attrs, text] of body.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g)) {
    const top = stack[stack.length - 1];
    if (text !== undefined) { top.kids.push(decode(text)); continue; }
    if (close) { const at = stack.findLastIndex(node => node.tag === tag); if (at > 0) stack.length = at; continue; }
    const node = { tag, cls: (attrs.match(/class="([^"]*)"/) || [])[1] || '', href: decode((attrs.match(/href="([^"]*)"/) || [])[1] || ''), kids: [] };
    top.kids.push(node);
    if (tag !== 'br') stack.push(node);
  }
  return root;
}

const INLINE = new Set(['strong', 'a', 'span', 'br', 'small', 'em', 'b']);
const TEXT_STYLE = {
  brand: { fontSize: 9, color: '#5b6b82', margin: [0, 0, 0, 6] },
  meta: { fontSize: 9, color: '#5b6b82', margin: [0, 0, 0, 12] },
  muted: { fontSize: 9, color: '#66758b', margin: [0, 0, 0, 6] },
  disclaimer: { fontSize: 9, color: '#5b6b82', margin: [0, 14, 0, 0] },
};
const HEADINGS = { h1: { fontSize: 19, margin: [0, 0, 0, 4] }, h2: { fontSize: 14, margin: [0, 14, 0, 6] }, h3: { fontSize: 11.5, margin: [0, 9, 0, 4] } };
// 左边一道色条的方框（摘要、提示、重点）。
const box = (stack, { fill, bar, margin = [0, 0, 0, 12], pad = 8, whole = true }) => ({
  table: { widths: ['*'], body: [[{ stack, fillColor: fill }]] }, unbreakable: whole, margin,
  layout: { hLineWidth: () => 0, vLineWidth: i => i === 0 ? 2.5 : 0, vLineColor: () => bar, paddingLeft: () => pad + 2, paddingRight: () => pad, paddingTop: () => pad - 1, paddingBottom: () => pad - 1 },
});

/** hasGlyph(char, bold)：字体里有没有这个字。加粗字体缺字时用常规字体，都没有时显示 □，不会整份失败。 */
export function buildDocDefinition(html, { hasGlyph = () => true, footerText = '', title = '' } = {}) {
  const glyphRuns = run => {
    const out = [];
    for (const char of run.text) {
      const ok = char === '\n' || hasGlyph(char, Boolean(run.bold));
      const plain = !ok && run.bold && hasGlyph(char, false);
      const last = out[out.length - 1];
      const next = { ...run, text: ok || plain ? char : '□', ...(plain ? { bold: false } : {}) };
      if (last && Boolean(last.bold) === Boolean(next.bold)) last.text += next.text; else out.push(next);
    }
    return out;
  };
  const runs = (kids, style = {}) => kids.flatMap((kid, i) => {
    if (typeof kid === 'string') { const text = kid.replace(/\s*\n\s*/g, ''); return text ? glyphRuns({ ...style, text }) : []; }
    if (kid.tag === 'br') return [{ ...style, text: '\n' }];
    if (kid.tag === 'strong' || kid.tag === 'b') return runs(kid.kids, { ...style, bold: true, ...(kid.cls === 'low' ? { color: '#a3341f' } : {}) });
    if (kid.tag === 'a') return runs(kid.kids, { ...style, color: '#1f5fbf', ...(/^https?:\/\//.test(kid.href) ? { link: kid.href } : {}) });
    if (kid.tag === 'span') return [...(kids[i - 1]?.tag === 'span' ? [{ ...style, text: ' · ' }] : []), ...runs(kid.kids, style)];
    return runs(kid.kids, style);
  });
  const trimmed = list => { if (list[0]) list[0].text = list[0].text.replace(/^[ \t\n]+/, ''); return list.filter(run => run.text); };
  const paragraph = (kids, props = {}, style = {}) => { const text = trimmed(runs(kids, style)); return text.length ? [{ text, margin: [0, 0, 0, 6], ...props }] : []; };

  // 方框里可能是“加粗标题 + 直接的文字 + 段落”混排：连续的行内内容合成一段，strong 单独成行。
  const mixed = (kids, props = {}) => {
    const out = [];
    let line = [];
    const flush = () => { out.push(...paragraph(line, { margin: [0, 0, 0, 2], ...props })); line = []; };
    for (const kid of kids) {
      if (typeof kid === 'string' || (INLINE.has(kid.tag) && kid.tag !== 'strong' && kid.tag !== 'small')) { line.push(kid); continue; }
      flush();
      if (kid.tag === 'strong') out.push(...paragraph([kid], { margin: [0, 0, 0, 2], ...props }));
      else if (kid.tag === 'small') out.push(...paragraph(kid.kids, { fontSize: 8, color: '#77869c', margin: [0, 3, 0, 0] }));
      else out.push(...block(kid, props));
    }
    flush();
    return out;
  };

  const textOf = node => typeof node === 'string' ? node : node.kids.map(textOf).join('');
  const width = text => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e80 ? 1 : 0.55), 0);
  const table = node => {
    const inner = node.tag === 'table' ? node : node.kids.find(kid => kid.tag === 'table');
    const part = tag => (inner.kids.find(kid => kid.tag === tag)?.kids || []).filter(kid => kid.tag === 'tr').map(tr => tr.kids.filter(kid => kid.tag === 'th' || kid.tag === 'td'));
    const head = part('thead'), rows = part('tbody');
    const all = [...head, ...rows];
    if (!all.length) return [];
    const cols = Math.max(...all.map(row => row.length));
    // 列宽按内容长短分：短列（位次、比例）窄，长文字列宽；都有下限，数字尽量不折行。
    const weights = Array.from({ length: cols }, (_, i) => {
      const cells = all.map(row => row[i] ? width(textOf(row[i])) : 0);
      const longest = Math.max(...cells), mean = cells.reduce((a, b) => a + b, 0) / cells.length;
      return Math.max(3.2, Math.min(longest, 26) * 0.5 + Math.min(mean, 30) * 0.5) + 1.2;
    });
    const total = weights.reduce((a, b) => a + b, 0);
    const fontSize = cols > 7 ? 7.5 : cols > 5 ? 8 : 8.5;
    const cell = (kid, isHead, first) => ({ text: kid ? trimmed(runs(kid.kids, isHead || (first && !head.length) ? { bold: true } : {})) : '', ...(isHead ? { color: '#44536a', fillColor: '#f1f4f8' } : {}) });
    const fill = (row, isHead) => Array.from({ length: cols }, (_, i) => cell(row[i], isHead, i === 0));
    return [{
      table: { headerRows: head.length, dontBreakRows: true, ...(head.length ? { keepWithHeaderRows: 1 } : {}), widths: weights.map(w => `${(w / total * 100).toFixed(3)}%`), body: [...head.map(row => fill(row, true)), ...rows.map(row => fill(row, false))] },
      fontSize, lineHeight: 1.15, margin: [0, 2, 0, 9],
      layout: { hLineWidth: i => i === 0 ? 0 : 0.5, vLineWidth: () => 0, hLineColor: () => '#dde3ea', paddingLeft: () => 4, paddingRight: () => 4, paddingTop: () => 3, paddingBottom: () => 3 },
    }];
  };

  function block(node, props = {}) {
    if (typeof node === 'string') return node.trim() ? paragraph([node], props) : [];
    if (HEADINGS[node.tag]) return paragraph(node.kids, { ...HEADINGS[node.tag], headlineLevel: 1 }, { bold: true });
    if (node.tag === 'p' && node.cls === 'lead') return [box(paragraph(node.kids, { margin: 0 }), { fill: '#f4f7fb', bar: '#1f6feb' })];
    if (node.tag === 'p') return paragraph(node.kids, { ...(TEXT_STYLE[node.cls] || {}), ...props });
    if (node.tag === 'ul' || node.tag === 'ol') return [{ [node.tag]: node.kids.filter(kid => kid.tag === 'li').map(li => ({ text: trimmed(runs(li.kids)), margin: [0, 0, 0, 3] })), margin: [0, 0, 0, 8] }];
    if (node.tag === 'table' || node.cls === 'tbl') return table(node);
    if (node.cls === 'notice') return [box(mixed(node.kids, { fontSize: 9 }), { fill: '#fdf8ec', bar: '#e0b04a' })];
    if (node.cls === 'signals') return [box(mixed(node.kids), { fill: '#f6f4e9', bar: '#758665' })];
    if (node.cls === 'card') { const stack = mixed(node.kids); return [box(stack, { fill: '#f8fafc', bar: '#cfd8e3', margin: [0, 0, 0, 7], whole: width(textOf(node)) < 900 })]; }
    if (node.tag === 'footer') return paragraph(node.kids, { fontSize: 8, color: '#8894a6', margin: [0, 14, 0, 0] });
    return mixed(node.kids, props);
  }

  return {
    pageSize: 'A4', pageMargins: [42, 42, 42, 46],
    info: { title, author: '升学有据', subject: 'AI 辅助生成，仅供参考' },
    defaultStyle: { font: 'NotoSansSC', fontSize: 10, lineHeight: 1.3, color: '#1b2330' },
    content: parse(html).kids.flatMap(kid => block(kid)),
    footer: (page, pages) => ({ margin: [42, 14, 42, 0], fontSize: 8, color: '#8894a6', columns: [{ text: footerText }, { text: `第 ${page} / ${pages} 页`, alignment: 'right', width: 80 }] }),
    // 标题不单独留在页尾；标题下只剩一行说明、表格全在下一页时，也一起移到下一页。
    pageBreakBefore: (node, queries) => Boolean(node.headlineLevel) && (queries.getFollowingNodesOnPage().length === 0 || (queries.getFollowingNodesOnPage().length === 1 && queries.getNodesOnNextPage().length > 0)),
  };
}
