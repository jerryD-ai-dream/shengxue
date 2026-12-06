/**
 * 不依赖第三方库读取 xlsx：自己解析 zip 目录、用 zlib 解压、用正则解析表格 XML。
 * 和 deploy/xlsx-dump-dotnet.ps1（.NET 的 zip 与 XML 解析器）是两套互不相干的实现，两边结果逐格比对。
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('不是 zip 文件（找不到目录结尾）');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 目录损坏');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataStart, dataStart + size);
    files.set(name, () => (method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : (() => { throw new Error('不支持的压缩方式 ' + method); })()).toString('utf8'));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const decode = s => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) =>
  e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
// 只取正文 <t> 与富文本 <r><t>，去掉拼音注音 <rPh>。
const textOf = xml => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map(m => decode(m[1] || '')).join('');
const attr = (attrs, name) => (attrs.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1] || '';
const colIndex = ref => [...ref.replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export function readXlsx(path) {
  const files = unzip(fs.readFileSync(path));
  const get = name => files.get(name)?.();
  const shared = [...(get('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map(m => textOf(m[1] || ''));
  const rels = new Map([...get('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)\/?>/g)].map(m => [attr(m[1], 'Id'), attr(m[1], 'Target')]));
  const sheets = [];
  for (const m of get('xl/workbook.xml').matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const target = rels.get(attr(m[1], 'r:id'));
    const xml = get(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
    const rows = [];
    for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const cells = [];
      for (const c of (r[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const t = attr(c[1], 't'), body = c[2] || '';
        const v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        const value = t === 's' ? shared[Number(v)] : t === 'inlineStr' ? textOf((body.match(/<is>([\s\S]*?)<\/is>/) || [])[1] || '') : v != null ? decode(v) : '';
        cells[colIndex(attr(c[1], 'r'))] = value.replace(/[\t\r\n]/g, ' ');
      }
      rows.push({ r: Number(attr(r[1], 'r')), cells: Array.from(cells, x => x ?? '') });
    }
    sheets.push({ name: decode(attr(m[1], 'name')), rows, merged: (xml.match(/<mergeCell\b/g) || []).length });
  }
  return sheets;
}

// 与 .NET 导出相同的 TSV 写法：行号<TAB>各列。
export const toTsvLines = sheet => sheet.rows.map(row => row.r + '\t' + row.cells.join('\t'));
