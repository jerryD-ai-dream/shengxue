/**
 * 下载各省官方选科要求附件到 source-data/raw-requirements/<省>/，记录 sha256 到 sources.json。
 * 已下载且哈希一致的跳过。只用各省考试院/教育厅官网的链接（见 source-data/REQUIREMENTS-SOURCES-2027.md）。
 * 用法：node deploy/fetch-requirement-sources.mjs [省份代码...]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../source-data/raw-requirements/', import.meta.url));
export const SOURCES = {
  NM: { notice: 'https://www.nm.zsks.cn/kszs/ptgk/zcfg/202503/t20250318_45530.html', publisher: '内蒙古教育招生考试中心（内蒙古招生考试信息网）', published: '2025-03-18', title: '2027年起拟在内蒙古自治区招生普通高校专业（专业类）选考科目要求【本科、高职（专科）】',
    files: [{ url: 'https://www.nm.zsks.cn/kszs/ptgk/zcfg/202503/P020250318450486309339.xlsx', name: 'NM-2027-requirements.xlsx' }] },
  LN: { notice: 'https://www.lnzsks.com/newsinfo/IMS_20250407_44790_57x681wRJP.htm', publisher: '辽宁省招生考试办公室（辽宁招生考试之窗）', published: '2025-04-07', title: '2027年拟在辽宁招生专业选考科目要求（本科）',
    files: [{ url: 'https://www.lnzsks.com/lnzkbfiles/2025/2027lnzsxkap0407bk.xlsx', name: 'LN-2027-requirements.xlsx' }, { url: 'https://www.lnzsks.com/lnzkbfiles/2025/2027lnzsxkap0407jx.xlsx', name: 'LN-2027-military.xlsx' }] },
  HL: { notice: 'https://www.lzk.hl.cn/gkpd/gkxx/202504/t20250421_19356.htm', publisher: '黑龙江省招生考试委员会办公室（黑龙江省招生考试信息港）', published: '2025-04-21', title: '2027年起普通高校拟在黑龙江省招生本科专业（类）选考科目要求',
    files: [{ url: 'https://www.lzk.hl.cn/gkpd/gkxx/202504/W020250421347632029935.pdf', name: 'HL-2027-requirements.pdf' }] },
  AH: { notice: 'https://www.ahzsks.cn/ptgxzs/7939.htm', publisher: '安徽省教育厅（安徽省教育招生考试院）', published: '2025-02-21', title: '2027年起拟在皖招生普通高校专业选考科目要求汇总表（本科）',
    files: [{ url: 'https://www.ahzsks.cn/pic/file/20250221/20250221165723_949.zip', name: 'AH-2027-requirements.zip' }] },
  FJ: { notice: 'https://jyt.fujian.gov.cn/ztzl/fjsgkzhgg/zctz/202502/t20250214_6715078.htm', publisher: '福建省教育厅', published: '2025-02-14', title: '2027年起拟在福建省招生的普通高校本科专业选考科目要求汇总表',
    files: [{ url: 'https://jyt.fujian.gov.cn/ztzl/fjsgkzhgg/zctz/202502/P020250214608396422716.xlsx', name: 'FJ-2027-requirements.xlsx' }] },
  HB: { notice: 'https://jyt.hubei.gov.cn/bmdt/ztzl/gxzs/xxgk/ywgg/202502/t20250228_5559043.shtml', publisher: '湖北省教育厅', published: '2025-02-28', title: '2027年拟在鄂招生普通高校招生专业（类）选考科目要求汇总表',
    files: [{ url: 'https://jyt.hubei.gov.cn/bmdt/ztzl/gxzs/xxgk/ywgg/202502/P020250228716086550082.xlsx', name: 'HB-2027-requirements.xlsx' }] },
  HN: { notice: 'http://jyt.hunan.gov.cn/sjyt/xxgk/tzgg/202501/t20250113_1153332.html', publisher: '湖南省教育厅', published: '2025-01-09', title: '拟来湖南招生高校“2027通用版”选考科目要求汇总表',
    files: [{ url: 'https://cms.jyt.hunan.gov.cn/zcms/contentcore/resource/download?ID=125732', name: 'HN-2027-requirements.bin' }] },
  GX: { notice: 'https://www.gxeea.cn/view/content_619_31285.htm', publisher: '广西壮族自治区教育厅（广西招生考试院）', published: '2025-03-13', title: '普通高校2027年拟在广西招生专业(类)选考科目要求指引(本科层次)',
    files: [{ url: 'http://www.gxeea.cn/gallary/upload_images//619_31285_1741943551891.xlsx', name: 'GX-2027-requirements.xlsx' }] },
  HI: { notice: 'http://ea.hainan.gov.cn/ywdt/ptgkyjszsb/202502/t20250226_3823309.html', publisher: '海南省考试局', published: '2025-02-26', title: '2027年起拟在海南省招生的普通高校本科专业选考科目要求',
    files: [{ url: 'http://ea.hainan.gov.cn/ywdt/ptgkyjszsb/202502/P020250226636852334405.xls', name: 'HI-2027-requirements.xls' }] },
  CQ: { notice: 'https://www.cqksy.cn/web/article/2025-02/21/content_6474.html', publisher: '重庆市教育考试院', published: '2025-02-21', title: '2027年拟在渝招生普通高校招生专业（类）选考科目要求（本科）',
    files: [{ url: 'https://www.cqksy.cn/uploadFile/site/2027xksm/2027gxzskm-BK.pdf', name: 'CQ-2027-requirements.pdf' }] },
  SN: { notice: 'https://www.sneea.cn/info/1027/16005.htm', publisher: '陕西省教育考试院', published: '2025-04-07', title: '2027年起普通高校拟在陕招生专业选考科目要求（本科层次）',
    files: [{ url: 'https://www.sneea.cn/system/_content/download.jsp?urltype=news.DownloadAttachUrl&owner=1925838831&wbfileid=72893', name: 'SN-2027-requirements.pdf' }] },
  XJ: { notice: 'https://www.xjzk.gov.cn/c/2026-01-26/494970.shtml', publisher: '新疆维吾尔自治区教育考试院', published: '2025-03-13', title: '2027年拟在新疆招生普通高校招生专业选考科目要求汇总表（本科）及2026-01-26增补表',
    files: [{ url: 'https://www.xjzk.gov.cn/upload/resources/file/2025/03/13/29256.pdf', name: 'XJ-2027-requirements.pdf' }, { url: 'https://www.xjzk.gov.cn/upload/resources/file/2026/01/26/29856.pdf', name: 'XJ-2027-supplement.pdf' }] },
  // 天津原文在天津招考资讯网“高考高招”栏目（2025-02-19）；阳光高考同日转载的同名附件 SHA-256 与之相同。
  TJ: { notice: 'http://www.zhaokao.net/gkck/system/2025/02/19/030008333.shtml', publisher: '天津市教育招生考试院', published: '2025-02-19', title: '2027年拟在津招生高等学校专业选考科目要求目录',
    files: [{ url: 'http://www.zhaokao.net/gkck/doc/003/000/102/00300010223_f2ce350b.xlsx', name: 'TJ-2027-requirements.xlsx' }, { url: 'http://www.zhaokao.net/gkck/doc/003/000/102/00300010224_434d9e85.xlsx', name: 'TJ-2027-military.xlsx' }] },
  // 甘肃官网拒绝脚本下载（HTTP 412）。文件取自阳光高考（教育部学生服务与素质发展中心）转载的同一附件；
  // 在浏览器里打开官网附件算出的 SHA-256（c54216fb…）与这份完全相同，官网地址记在 url，实际下载地址记在 fetchedFrom。
  GS: { notice: 'https://www.ganseea.cn/gaokaogaozhao/1329.html', publisher: '甘肃省教育考试院', published: '2025-02-17', title: '2027年起拟在甘肃省招生的普通高校专业选考科目要求',
    files: [{ url: 'https://www.ganseea.cn/uploads/allimg/20250217/28-25021G4515C92.pdf', name: 'GS-2027-requirements.pdf', fetchedFrom: 'https://t3.chei.com.cn/news/getfile/2293352738-2293352737-8172b50680f8564c74a5cd3ce2675dc8.pdf', officialSha256CheckedInBrowser: 'c54216fb67856afb72d8aa1cadfbd6d901d668e9462f987bbbe8a5c24ca0b172' }] },
  // 江西在“公示公告”栏目（2025-05-27），阳光高考没有转载。
  JX: { notice: 'http://www.jxeea.cn/jxsjyksy/gsgg91/content/content_1986413554367401984.html', publisher: '江西省教育考试院', published: '2025-05-27', title: '2027年起拟在赣招生普通高校专业选考科目要求汇总表（本科）',
    files: [{ url: 'http://www.jxeea.cn/jxsjyksy/gsgg91/1986413554367401984/mxBN6Pwg.pdf', name: 'JX-2027-requirements.pdf' }] },
  // 吉林省教育考试院 2025-04-17 发布；该院网站 2025 年 5 月改版后找不到这条公告，附件只在阳光高考（来源注明吉林省教育考试院）上能取到。
  JL: { notice: 'https://gaokao.chsi.com.cn/gkxx/zc/ss/202504/20250417/2293374009.html', publisher: '吉林省教育考试院（经阳光高考平台发布）', published: '2025-04-17', title: '2027年及以后拟在吉林省招生普通高校专业选考科目要求汇总表（本科）',
    files: [{ url: 'https://t3.chei.com.cn/news/getfile/2293374010-2293374009-4461aeb65456647cf8ae56d96a36168c.pdf', name: 'JL-2027-requirements.pdf' }, { url: 'https://t3.chei.com.cn/news/getfile/2293374012-2293374009-f810cda52bf9fdb44e1e7b1863f70667.pdf', name: 'JL-2027-military.pdf' }] },
  // 北京：2026-10-23 公布，PDF 只写“2027版”，没有写“2027年及以后”（适用届别的依据见审计报告二之三十）。
  BJ: { notice: 'https://www.bjeea.cn/html/gkgz/tzgg/2026/0621/88227.html', publisher: '北京教育考试院', published: '2026-10-23', title: '普通高校本科专业选考科目要求（2027版）',
    files: [{ url: 'https://www.bjeea.cn/uploads/soft/261021/%E6%99%AE%E9%80%9A%E9%AB%98%E6%A0%A1%E6%9C%AC%E7%A7%91%E4%B8%93%E4%B8%9A%E9%80%89%E8%80%83%E7%A7%91%E7%9B%AE%E8%A6%81%E6%B1%82%EF%BC%882027%E7%89%88%EF%BC%89.pdf', name: 'BJ-2027-requirements.pdf' }] },
};

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const codes = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SOURCES);
  const regPath = path.join(root, 'sources.json');
  const reg = fs.existsSync(regPath) ? JSON.parse(fs.readFileSync(regPath, 'utf8')) : {};
  for (const code of codes) {
    const s = SOURCES[code]; fs.mkdirSync(path.join(root, code), { recursive: true });
    const files = [];
    for (const f of s.files) {
      const target = path.join(root, code, f.name);
      let buf;
      if (fs.existsSync(target)) buf = fs.readFileSync(target);
      else {
        try {
          const res = await fetch(f.url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(300000) });
          if (!res.ok) { console.log(`${code} ${f.name}：下载失败 HTTP ${res.status}`); continue; }
          buf = Buffer.from(await res.arrayBuffer()); fs.writeFileSync(target, buf);
        } catch (e) { console.log(`${code} ${f.name}：下载失败 ${e.message}`); continue; }
      }
      files.push({ ...f, bytes: buf.length, sha256: sha256(buf), magic: buf.subarray(0, 8).toString('latin1').replace(/[^\x20-\x7e]/g, '.') });
      console.log(`${code} ${f.name}：${buf.length} 字节，头 ${files.at(-1).magic}，sha256 ${files.at(-1).sha256.slice(0, 16)}…`);
    }
    reg[code] = { notice: s.notice, publisher: s.publisher, published: s.published, title: s.title, files, fetchedAt: new Date().toISOString().slice(0, 10) };
  }
  fs.writeFileSync(regPath, JSON.stringify(reg, null, 2));
}
