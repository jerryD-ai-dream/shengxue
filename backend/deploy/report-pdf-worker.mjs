// 在单独的线程里生成 PDF：排版要占一两秒 CPU，放在主线程会让整个网站停下来等。
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { buildDocDefinition } from './report-pdf-doc.mjs';

const require = createRequire(import.meta.url);
const pdfmake = require('pdfmake');
const fontkit = createRequire(require.resolve('pdfmake'))('fontkit');
const FONTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts');
const files = { normal: path.join(FONTS, 'NotoSansSC-Regular.ttf'), bold: path.join(FONTS, 'NotoSansSC-Bold.ttf') };
const faces = { normal: fontkit.openSync(files.normal), bold: fontkit.openSync(files.bold) };

pdfmake.setFonts({ NotoSansSC: files });
pdfmake.setUrlAccessPolicy?.(() => false); // 报告里没有图片，不允许生成时去读任何网址
pdfmake.setLocalAccessPolicy?.(file => file === files.normal || file === files.bold);
const doc = buildDocDefinition(workerData.html, { ...workerData.options, hasGlyph: (char, bold) => (bold ? faces.bold : faces.normal).hasGlyphForCodePoint(char.codePointAt(0)) });
const buffer = await pdfmake.createPdf(doc).getBuffer();
parentPort.postMessage(new Uint8Array(buffer));
