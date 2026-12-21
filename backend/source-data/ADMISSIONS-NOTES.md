# 历史投档数据（投档最低分/最低位次）入库说明（2026-12-04，沙箱）

范围：北京、山东、浙江、河南、广东、河北、江苏、四川的本科批（普通类）官方投档表。先做 2026，再补 2025。
全部只写入沙箱 `backend/data/sandbox.db`，没有动任何正式库，没有发布、没有推送。

## 结果一览

| 省份 | 年份 | 官方表 | 条数 | 启用 | 待人工 | 快照标签 |
|---|---|---|---|---|---|---|
| 北京 BJ | 2026 | 本科普通批录取投档线（PDF，院校专业组，最低分＋同分排序项，无位次） | 1,597 | 1,597 | 0 | `BJ-2026-admissions` |
| 北京 BJ | 2025 | 同上 | 1,397 | 1,397 | 0 | `BJ-2025-admissions` |
| 山东 SD | 2026 | 普通类常规批第1次志愿投档情况表（xls，院校+专业，只有最低位次） | 23,853 | 23,852 | 1 | `SD-2026-admissions` |
| 山东 SD | 2025 | 同上（2025 版有投档计划数，无选考科目列） | 21,381 | 21,380 | 1 | `SD-2025-admissions` |
| 浙江 ZJ | 2026 | 普通类第一段平行投档分数线表（xls，院校+专业，计划数、分数线、位次） | 18,543 | 17,403 | 1,140 | `ZJ-2026-admissions` |
| 浙江 ZJ | 2025 | **未入库**（见“没做的和原因”） | — | — | — | — |
| 广东 GD | 2026 | 本科普通类（历史）/（物理）投档情况（PDF，院校专业组，计划数、投档人数、最低分、最低排位） | 6,047 | 6,043 | 4 | `GD-2026-admissions` |
| 广东 GD | 2025 | 同上 | 5,140 | 5,137 | 3 | `GD-2025-admissions` |
| 河北 HE | 2026 | 本科批-历史/物理科目组合平行志愿投档情况统计（xlsx，院校+专业，最低分＋同分排序项，无位次） | 27,844 | 27,283 | 561 | `HE-2026-admissions` |
| 河北 HE | 2025 | 同上 | 26,151 | 25,845 | 306 | `HE-2025-admissions` |
| 江苏 JS | 2026 | 普通类本科批次平行志愿投档线（历史/物理等科目类）（PDF，院校专业组，最低分＋同分排序项，无位次） | 5,103 | 5,103 | 0 | `JS-2026-admissions` |
| 江苏 JS | 2025 | 同上 | 4,306 | 4,306 | 0 | `JS-2025-admissions` |
| 辽宁 LN | 2026 | 普通类本科批历史/物理学科类投档最低分（xlsx，院校+专业，最低分＋同分排序项，无位次、无选考要求；2026-12-07 补入，见审计报告二之二十二） | 15,014 | 15,014 | 0 | `LN-2026-admissions` |
| 辽宁 LN | 2025 | 同上（原件是加密工作簿，方法 A 读 Excel 另存的解密副本） | 14,440 | 14,440 | 0 | `LN-2025-admissions` |
| 福建 FJ | 2026 | 普通类本科批常规志愿院校专业组投档最低分（物理、历史科目组；官网 zip 内扫描 PDF，没有文字层；只有最低分，无位次；2026-12-07 补入，见审计报告二之二十三） | 4,588 | 4,396 | 189（另 3 条重复，启用时驳回） | `FJ-2026-admissions` |
| 黑龙江 HL | 2026 | 本科批平行志愿投档分数线（物理类、历史类各一份 xlsx，院校专业组，最低分，无位次，带选考要求；2026-12-07 补入，见审计报告二之二十四） | 4,803 | 4,702 | 101 | `HL-2026-admissions` |
| 黑龙江 HL | 2025 | 同上 | 4,047 | 4,007 | 40 | `HL-2025-admissions` |
| 湖南 HN | 2026 | 本科批（普通类）第一次投档分数线（官网 zip 内一份 xlsx，院校专业组，最低分，无位次；2025 没有官方一分一段表，只做 2026） | 6,624 | 6,253 | 371 | `HN-2026-admissions` |
| 内蒙古 NM | 2026 | 本科批第一次投档最高分最低分（查询页数据文件 td.json，院校专业组，最低分＋同分排序项，无位次；专项类 294 行不入库） | 4,939 | 4,939 | 0 | `NM-2026-admissions` |
| 内蒙古 NM | 2025 | 同上（专项类 227 行不入库） | 3,749 | 3,749 | 0 | `NM-2025-admissions` |
| 广西 GX | 2026 | 本科普通批院校专业组投档最低分数线（物理、历史各一个公告网页，最低分，无位次；2025 官网没找到） | 6,051 | 5,858 | 193 | `GX-2026-admissions` |
| 重庆 CQ | 2026 | 普通高校招生信息表本科批平行志愿（物理、历史各一份 PDF，院校＋专业，最低分＋同分排序项，无位次） | 16,529 | 16,529 | 0 | `CQ-2026-admissions` |
| 重庆 CQ | 2025 | 同上 | 15,488 | 15,487 | 1 | `CQ-2025-admissions` |
| 海南 HI | 2026 | 本科普通批（含少数民族班）平行志愿院校专业组投档最低分（xls，综合改革不分科，最低分，无位次，带选考要求编码；2025 一分一段表是图片，只做 2026） | 2,958 | 2,958 | 0 | `HI-2026-admissions` |
| 安徽 AH | 2026 | 普通本科批院校投档最低分及名次（物理 17 张、历史 7 张长图，院校专业组，最低分＋官方名次＋投档人数，带选考要求；图片只能 OCR，核对方法见审计报告二之二十四；2025 也只有图片，没做） | 6,026 | 5,596 | 430 | `AH-2026-admissions` |
| 湖北 HB | 2026 | 本科普通批录取院校平行志愿投档最低分（首选物理、首选历史各一份 PDF，湖北省招办发布在湖北省教育厅网站；院校专业组，最低分＋同分排序项，无位次，带再选科目要求；2025 只有图片，没做；2026-12-20 补入，见审计报告二之二十五） | 5,358 | 5,331 | 27 | `HB-2026-admissions` |
| 贵州 GZ | 2026 | 普通类本科批投档情况（首选物理、首选历史各一份 PDF，院校＋专业，最低分＋官方最低位次＋投档数，按招考类型分行；2026-12-20 补入） | 25,128 | 24,859 | 269 | `GZ-2026-admissions` |
| 贵州 GZ | 2025 | 同上（多一列计划数） | 24,643 | 24,406 | 237 | `GZ-2025-admissions` |
| 山西 SX | 2026 | 普通本科批院校专业组投档最低分（物理类、历史类各一份 PDF，最低分＋同分排序成绩，无位次、无选考要求；2026-12-20 补入） | 6,302 | 6,239 | 63 | `SX-2026-admissions` |
| 山西 SX | 2025 | 同上 | 5,188 | 5,125 | 63 | `SX-2025-admissions` |
| 河南 HA | — | **没有官方公开表，跳过** | — | — | — | — |
| 四川 SC | — | **没有官方公开表，跳过** | — | — | — | — |

合计 141,362 条，启用 139,346 条，待人工 2,016 条，驳回 0 条（以上合计只含最早的 6 省；辽宁、福建见审计报告二之二十二、二十三）。
2026-12-07 补入的黑龙江、湖南、内蒙古、广西、重庆、海南 9 份快照：共 65,188 条，启用 64,482 条，待人工 706 条（705 条是官方表最低分为空：控制线上无投档考生／生源不足／无出档考生；1 条是重庆 2025 两种方法读数不同）。安徽 2026：6,026 条，启用 5,596 条，待人工 430 条（OCR 读法没有一致结果或名称核对不过，见审计报告）。快照版本号都是 `<标签>@2026-12-04`。
`GET /api/data-coverage` 的 admission 计数：BJ 2,994、SD 45,232、ZJ 17,403、GD 11,180、HE 53,128、JS 9,409。

**两种方法之间没有任何一行不一致。** 所有“待人工”都是官方表本身没有给出可用数值的行：
- 山东 2 条：清华大学某专业的最低位次原文是“前50名”（2026 `SD-2026-cgp1-A003-04`、2025 `SD-2025-cgp1-A003-1C`），不是整数，没有自动启用。
- 浙江 1,140 条：位次为空。官方表注明“位次栏目为空的，表示该学校专业本轮投档人数未满”，这些行的分数线都是 494（一段线），不是真正的录取最低分，需要人工决定怎么写或不入库。
- 广东 7 条：最低分、最低排位都是“-”（投档人数为 0）。
- 河北 867 条：投档最低分为空。官方表说明“投档最低分栏为空的，系控制线上无合格生源，投档数量为0”。

## 数据从哪来（全部是省级考试院官网，没有用任何第三方网站的数据）

每个文件的公告页、文件 URL、发布单位、发布日期、字节数、SHA-256 都记在 `backend/source-data/raw-admissions/<省份>/SOURCES.json`，原件保存在同一目录。

- **北京**（北京教育考试院）
  - 2026：公告 https://www.bjeea.cn/html/gkgz/tzgg/2026/0720/88283.html ，2026-07-20，`BJ-2026-bkptp-toudang.pdf`，52 页，SHA-256 `d21ccada…288d62`
  - 2025：公告 https://www.bjeea.cn/html/gkgz/tzgg/2025/0720/87252.html ，2025-07-20，`BJ-2025-bkptp-toudang.pdf`，46 页，SHA-256 `4d2fe5ba…61c277`
- **山东**（山东省教育招生考试院）
  - 2026：公告 https://www.sdzk.cn/NewsInfo.aspx?NewsID=7312 ，2026-07-19，`SD-2026-ptl-cgp-1-toudang.xls`，SHA-256 `1f7914e7…195fdb`
  - 2025：公告 https://www.sdzk.cn/NewsInfo.aspx?NewsID=6996 ，2025-07-19，`SD-2025-ptl-cgp-1-toudang.xls`，SHA-256 `9fdc37c9…0c87f1`
- **浙江**（浙江省教育考试院）
  - 2026：公告 https://www.zjzs.net/art/2026/7/21/art_155_12551.html ，2026-07-21，`ZJ-2026-ptl-1d-toudang.xls`，SHA-256 `0b51df83…7f45fd`
  - 2025：只下载了 `ZJ-2025-toudang-luqu.pdf`（公告 https://www.zjzs.net/art/2026/6/22/art_155_12417.html ，2026-06-22，SHA-256 `d4130977…56204e`），**没有提取**，见下文。
- **广东**（广东省教育考试院）
  - 2026：公告 https://eea.gd.gov.cn/ptgk/content/post_4926622.html ，2026-07-19，附件1（历史）`GD-2026-bk-pt-lishi.pdf` SHA-256 `fa53a0e4…805d36`、附件2（物理）`GD-2026-bk-pt-wuli.pdf` SHA-256 `1ff4ddc4…47020a`
  - 2025：公告 https://eea.gd.gov.cn/ptgk/content/post_4746781.html ，2025-07-19，`GD-2025-bk-pt-lishi.pdf` SHA-256 `ab814f4a…18df`、`GD-2025-bk-pt-wuli.pdf` SHA-256 `2852813a…daa7f0`
  - 只取普通类历史、物理两个附件；同一公告里的体育、艺术类附件没有入库。
- **河北**（河北省教育考试院，附件在 file.hebeea.edu.cn）
  - 2026：公告 https://www.hebeea.edu.cn/c/2026-07-22/493236.html ，2026-07-22，`HE-2026-bk-lishi.xlsx` SHA-256 `501bbd49…6400635e`、`HE-2026-bk-wuli.xlsx` SHA-256 `ddb4f93b…3e06e5`。页面上现在挂的附件链接日期是 2026/09/09；页面里还有一个未标题的旧链接（2026/07/22 的 27221.xlsx），下载比对后与现在的历史类文件逐字节相同（同一 SHA-256），已删除，不重复入库。
  - 2025：公告 https://www.hebeea.edu.cn/c/2025-07-23/489213.html ，2025-07-23，`HE-2025-bk-lishi.xlsx` SHA-256 `f3365f7d…918f`、`HE-2025-bk-wuli.xlsx` SHA-256 `0a2a6402…527207`
- **江苏**（江苏省教育考试院）
  - 2026：历史 https://www.jseea.cn/webfile/index/index_zkxx/2026-07-18/7484047541940523008.html 、物理 https://www.jseea.cn/webfile/index/index_zkxx/2026-07-18/7484048378054053888.html ，2026-07-18，`JS-2026-bk-lishi.pdf` SHA-256 `4d2d6c10…9f0d6a`、`JS-2026-bk-wuli.pdf` SHA-256 `854096b1…4757ae`
  - 2025：历史 https://www.jseea.cn/webfile/index/index_zkxx/2025-07-18/7351781284785426432.html 、物理 …/7351781448019349504.html ，2025-07-18，`JS-2025-bk-lishi.pdf` SHA-256 `44c98521…5ac95`、`JS-2025-bk-wuli.pdf` SHA-256 `a48cefe2…d87dd559`

- **辽宁**（辽宁省招生考试办公室）
  - 2026：公告 https://www.lnzsks.com/newsinfo/IMS_20260721_46231_UeWXLvA8x6.htm ，2026-07-21，`LN-2026-bk-lishi.xlsx` SHA-256 `a816ae1b…5e6d4e`、`LN-2026-bk-wuli.xlsx` SHA-256 `6fc525da…8d572c`
  - 2025：公告 https://www.lnzsks.com/newsinfo/IMS_20250720_45051_8gfnOHDWBK.htm ，2025-07-20，`LN-2025-bk-lishi.xlsx` SHA-256 `726c803d…30b8f2`、`LN-2025-bk-wuli.xlsx` SHA-256 `74a4f899…7fcdf2`
- **福建**（福建省教育考试院 eeafj.cn）
  - 2026 投档：物理 https://www.eeafj.cn/gkptgkgsgg/20260725/14750.html 、历史 …/20260725/14749.html ，2026-07-25，`FJ-2026-bk-wuli.zip` SHA-256 `23f25c83…8d69ca`、`FJ-2026-bk-lishi.zip` SHA-256 `ade85101…f04c9e`（zip 内各一份扫描 PDF，117 页 / 48 页）
  - 2026 一分一段（成绩分布，各 4 张图）：物理 https://www.eeafj.cn/gkptgkgsgg/20260625/14699.html 、历史 …/20260625/14698.html ，2026-06-25
  - 2026 本科批控制线（用于拦下低于控制线的读数）：https://www.eeafj.cn/gkptgkgsgg/20260624/14697.html ，2026-06-24
  - 2025 投档表官网只有图片版，没有接入，福建报告没有上一年对照
- **安徽**（安徽省教育招生考试院 ahzsks.cn）
  - 2026 投档（图片）：物理 https://www.ahzsks.cn/ggl/9112.htm （17 张）、历史 https://www.ahzsks.cn/ggl/9111.htm （7 张），2026-07-24；每张图的网址和 SHA-256 在 `raw-admissions/AH/SOURCES.json`
  - 2026 一分一段：《安徽省2026年普通高等学校招生统一考试考生成绩分档表（含加分）》https://www.ahzsks.cn/pic/file/20260625/20260625153758_335.pdf （公告页 https://www.ahzsks.cn/ggl/8996.htm），2026-06-25，`AH-2026-yifenyiduan.pdf` SHA-256 `a11a2b14…630a2b0f`
  - 2025 投档表也只有图片（ggl/8466、8467），没做，安徽报告没有上一年对照
- **黑龙江（黑龙江省招生考试院 lzk.hl.cn）**
  - 黑龙江省2026年普通高校招生本科批平行志愿投档分数线（物理类）：https://www.lzk.hl.cn/gkpd/gkxx/202607/W020260721663157107902.xlsx （公告页 https://www.lzk.hl.cn/gkpd/gkxx/202607/t20260721_19918.htm），2026-07-21，`HL-2026-bk-wuli.xlsx` SHA-256 `3230ff4f…35c46c`
  - 黑龙江省2026年普通高校招生本科批平行志愿投档分数线（历史类）：https://www.lzk.hl.cn/gkpd/gkxx/202607/W020260721663157267054.xlsx （公告页 https://www.lzk.hl.cn/gkpd/gkxx/202607/t20260721_19918.htm），2026-07-21，`HL-2026-bk-lishi.xlsx` SHA-256 `799c4848…aafe8f`
  - 黑龙江省2025年普通高校招生本科批平行志愿投档分数线（物理类）：https://www.lzk.hl.cn/gkpd/cjfb/202507/W020250722634336753055.xlsx （公告页 https://www.lzk.hl.cn/gkpd/cjfb/202507/t20250722_19499.htm），2025-07-22，`HL-2025-bk-wuli.xlsx` SHA-256 `3f43ab1d…b51210`
  - 黑龙江省2025年普通高校招生本科批平行志愿投档分数线（历史类）：https://www.lzk.hl.cn/gkpd/cjfb/202507/W020250722634336754138.xlsx （公告页 https://www.lzk.hl.cn/gkpd/cjfb/202507/t20250722_19499.htm），2025-07-22，`HL-2025-bk-lishi.xlsx` SHA-256 `a2a52323…0bd0f0`
  - 黑龙江省2026年普通高考历史类文化课一分段统计表：https://www.lzk.hl.cn/gkpd/gkxx/202606/W020260624618521321776.xls （公告页 https://www.lzk.hl.cn/gkpd/gkxx/202606/t20260624_19820.htm），2026-06-24，`HL-2026-yifenyiduan-lishi.xls` SHA-256 `86e82cb1…6617a1`
  - 黑龙江省2026年普通高考物理类文化课一分段统计表：https://www.lzk.hl.cn/gkpd/gkxx/202606/W020260624618521422685.xls （公告页 https://www.lzk.hl.cn/gkpd/gkxx/202606/t20260624_19820.htm），2026-06-24，`HL-2026-yifenyiduan-wuli.xls` SHA-256 `ace16956…cb1b3f`
  - 黑龙江省2025年普通高考历史类文化课一分段统计表：https://www.lzk.hl.cn/gkpd/gkxx/202506/W020250624501230928960.xls （公告页 https://www.lzk.hl.cn/gkpd/gkxx/202506/t20250624_19420.htm），2025-06-24，`HL-2025-yifenyiduan-lishi.xls` SHA-256 `8498d743…62ba13`
  - 黑龙江省2025年普通高考物理类文化课一分段统计表：https://www.lzk.hl.cn/gkpd/gkxx/202506/W020250624501230928278.xls （公告页 https://www.lzk.hl.cn/gkpd/gkxx/202506/t20250624_19420.htm），2025-06-24，`HL-2025-yifenyiduan-wuli.xls` SHA-256 `e273386a…50d1a9`
- **湖南（湖南省教育考试院 hneeb.cn；一分一段表在湖南省教育厅网站的考试院栏目）**
  - 湖南省2026年普通高校招生本科批(普通类)第一次投档分数线：https://www.hneeb.cn/hnxxg/741/742/2026071901.zip （公告页 https://jyt.hunan.gov.cn/jyt/sjyt/hnsjyksy/web/ksyzkzx/202607/t20260719_34029635.html），2026-07-19，`HN-2026-bk-toudang.zip` SHA-256 `50c775af…8b4a00`
  - 湖南省2026年普通高考档分1分段统计表（历史科目组合）：https://jyt.hunan.gov.cn/jyt/sjyt/hnsjyksy/web/ksyzkzx/202606/t20260625_34013108.html，2026-06-25，`HN-2026-yifenyiduan-lishi.html` SHA-256 `93e8d4dd…9f93b5`
  - 湖南省2026年普通高考档分1分段统计表（物理科目组合）：https://jyt.hunan.gov.cn/jyt/sjyt/hnsjyksy/web/ksyzkzx/202606/t20260625_34013125.html，2026-06-25，`HN-2026-yifenyiduan-wuli.html` SHA-256 `437d0e92…c09fdd`
- **内蒙古（内蒙古自治区教育招生考试中心 nm.zsks.cn）**
  - 2026年普通高考本科批第一次投档最高分最低分：https://www.nm.zsks.cn/26gktdlq/zdxtdzgdf_bkp_1/data/td.json （公告页 https://www.nm.zsks.cn/26gktdlq/zdxtdzgdf_bkp_1/tj/tdzgzdf.html），2026-08-10，`NM-2026-bkp-1-td.json` SHA-256 `d0fb132f…62fb79`
  - 2025年普通高考本科批第一次投档最高分最低分：https://www.nm.zsks.cn/25gktdlq/zdxtdzgdf-bk-wl-qcsj-1/data/td.json （公告页 https://www.nm.zsks.cn/25gktdlq/zdxtdzgdf-bk-wl-qcsj-1/tj/tdzgzdf.html），2025-08-11，`NM-2025-bkp-1-td.json` SHA-256 `3d416937…433e9d`
  - 2026年内蒙古普通高校招生考试各分数段人数统计表-物理类：https://www.nm.zsks.cn/fzlm/26gktj/202606/t20260624_46462.html，2026-06-24，`NM-2026-yifenyiduan-wuli.html` SHA-256 `fe27c708…1e1954`
  - 2026年内蒙古普通高校招生考试各分数段人数统计表-历史类：https://www.nm.zsks.cn/fzlm/26gktj/202606/t20260624_46464.html，2026-06-24，`NM-2026-yifenyiduan-lishi.html` SHA-256 `9479d472…820ac1`
  - 2025年内蒙古普通高校招生考试各分数段人数统计表-物理类：https://www.nm.zsks.cn/fzlm/25gktj/202506/t20250624_45794.html，2025-06-24，`NM-2025-yifenyiduan-wuli.html` SHA-256 `294882ae…4ea568`
  - 2025年内蒙古普通高校招生考试各分数段人数统计表-历史类：https://www.nm.zsks.cn/fzlm/25gktj/202506/t20250624_45796.html，2025-06-24，`NM-2025-yifenyiduan-lishi.html` SHA-256 `8261a212…21b30c`
- **广西（广西壮族自治区招生考试院 gxeea.cn）**
  - 2026年本科普通批院校专业组投档最低分数线（首选物理科目组）：https://www.gxeea.cn/view/content_624_33107.htm，2026-07-18，`GX-2026-bk-wuli.html` SHA-256 `b7b7f353…560820`
  - 2026年本科普通批院校专业组投档最低分数线（首选历史科目组）：https://www.gxeea.cn/view/content_624_33106.htm，2026-07-18，`GX-2026-bk-lishi.html` SHA-256 `41328e51…7042bf`
  - 2026年一分一档表：物理类一分一档表（总分=总成绩+全国性加分）：https://www.gxeea.cn/2026yfyd/yifenyidang/2026_yifenyidang_wuli_qg.html （公告页 https://www.gxeea.cn/view/content_722_32896.htm），2026-06-25，`GX-2026-yifenyiduan-wuli.html` SHA-256 `c93fa461…8467a6`
  - 2026年一分一档表：历史类一分一档表（总分=总成绩+全国性加分）：https://www.gxeea.cn/2026yfyd/yifenyidang/2026_yifenyidang_lishi_qg.html （公告页 https://www.gxeea.cn/view/content_722_32896.htm），2026-06-25，`GX-2026-yifenyiduan-lishi.html` SHA-256 `031575cd…c44a26`
- **重庆（重庆市教育考试院 cqksy.cn）**
  - 2026年重庆市普通高校招生信息表本科批-物理-平行志愿：https://www.cqksy.cn/uploadFile/infopub/202607/2079501355722481664.pdf?fileName=2026Bkp_WLl_Px0721.pdf （公告页 https://www.cqksy.cn/web/column/col1845729.html），2026-07-21，`CQ-2026-bk-wuli.pdf` SHA-256 `150987af…3ac4e3`
  - 2026年重庆市普通高校招生信息表本科批-历史-平行志愿：https://www.cqksy.cn/uploadFile/infopub/202607/2079501355588263936.pdf?fileName=2026Bkp_LSl_Px0721.pdf （公告页 https://www.cqksy.cn/web/column/col1845729.html），2026-07-21，`CQ-2026-bk-lishi.pdf` SHA-256 `09eadc84…4b31ee`
  - 2025年重庆市普通高校招生信息表本科批-物理-平行志愿：https://www.cqksy.cn/uploadFile/infopub/202507/1947199748985856000.pdf?fileName=2025xxb-Bkp_WLPx0721.pdf （公告页 https://www.cqksy.cn/web/column/col1845729.html），2025-07-21，`CQ-2025-bk-wuli.pdf` SHA-256 `a462efb6…c51f1e`
  - 2025年重庆市普通高校招生信息表本科批-历史-平行志愿：https://www.cqksy.cn/uploadFile/infopub/202507/1947199599647662080.pdf?fileName=2025xxb-Bkp_LSPx0721.pdf （公告页 https://www.cqksy.cn/web/column/col1845729.html），2025-07-21，`CQ-2025-bk-lishi.pdf` SHA-256 `cca12bee…495086`
  - 2026年物理类含加分一分段表[志愿填报]：https://www.cqksy.cn/uploadFile/infopub/2026/ptgk/yfd/lk.htm （公告页 https://www.cqksy.cn/uploadFile/infopub/2026/ptgk/yfd/fdb.htm），2026-06-24，`CQ-2026-yifenyiduan-wuli.html` SHA-256 `7d06ea15…5accb6`
  - 2026年历史类含加分一分段表[志愿填报]：https://www.cqksy.cn/uploadFile/infopub/2026/ptgk/yfd/wk.htm （公告页 https://www.cqksy.cn/uploadFile/infopub/2026/ptgk/yfd/fdb.htm），2026-06-24，`CQ-2026-yifenyiduan-lishi.html` SHA-256 `0e167e30…bded9f`
  - 2025年物理类含加分一分段表[志愿填报]：https://www.cqksy.cn/uploadFile/infopub/2025/pg/yfd/lk.htm （公告页 https://www.cqksy.cn/uploadFile/infopub/2025/pg/yfd/fdb.htm），2025-06-24，`CQ-2025-yifenyiduan-wuli.html` SHA-256 `a1a4fabc…43b205`
  - 2025年历史类含加分一分段表[志愿填报]：https://www.cqksy.cn/uploadFile/infopub/2025/pg/yfd/wk.htm （公告页 https://www.cqksy.cn/uploadFile/infopub/2025/pg/yfd/fdb.htm），2025-06-24，`CQ-2025-yifenyiduan-lishi.html` SHA-256 `c3651a99…e67491`
- **海南（海南省考试局 ea.hainan.gov.cn）**
  - 2026年海南省普通高校招生录取本科普通批(含少数民族班)平行志愿院校专业组投档最低分：https://ea.hainan.gov.cn/ywdt/ptgkyjszsb/202607/P020260723552145578469.xls （公告页 https://ea.hainan.gov.cn/ywdt/ptgkyjszsb/202607/t20260723_4116268.html），2026-07-23，`HI-2026-bk-toudang.xls` SHA-256 `5939d0eb…f94aa6`
  - 2026年海南省普通高考普通类考生成绩分布表：https://ea.hainan.gov.cn/ywdt/ptgkyjszsb/202606/P020260625627884748040.pdf （公告页 https://ea.hainan.gov.cn/ywdt/ptgkyjszsb/202606/t20260625_4099593.html），2026-06-25，`HI-2026-yifenyiduan.pdf` SHA-256 `9ee71c71…ca062c`

完整 URL 和完整哈希以 `SOURCES.json` 为准。上线前可以复核官网文件有没有变：
`node deploy/fetch-admission-source.mjs <省份> <文件URL> --page <公告页> --publisher <发布单位> --published <日期> --as <文件名> --verify`（一致返回 0，不一致返回 2；带 `--verify` 时不覆盖本地文件）。

## 机器比对怎么做的

每份表都用两种互不依赖的方法各读一遍，逐行逐字段比较，并要求行数一致；结果在 `backend/source-data/dualcheck-<省份>-<年份>-admissions.json`（`summary` 是行数和标记数，`issues` 是每条被标记记录的原因）。

- **xls/xlsx（山东、浙江、河北）**：方法 A 用 SheetJS 解析原件；方法 B 用本机 Excel 打开原件读出全部单元格（`deploy/xls-dump-excel.ps1`，读出的结果存为原件旁边的 `*.excel-dump.json`，没有 Excel 的机器也能复核）。两者逐个工作表、逐行、逐单元格比较。
  - 结果：所有数据行的单元格完全一致。河北两年各有 1 处差异，都在第 1 行大标题单元格里（换行符的写法不同），不是数据行。行数：山东 2026 两边都是 23,855 行（数据 23,853），2025 都是 21,383 行（数据 21,381）；浙江 2026 都是 18,546 行（数据 18,543）；河北 2026 都是 27,858 行（数据 27,844），2025 都是 26,165 行（数据 26,151）。
- **PDF（北京、广东、江苏）**：方法 A 只看文字坐标：以序号或院校代号作锚点切行，行内按字距切成文字块，再按表结构和表头文字的位置认领各列。方法 B 只看 PDF 里画出的表格线：横线切行、竖线切列，每个字按落在哪一格来归格。两种方法不共用任何切分参数。
  - 结果：两种方法的行数都相同，全部字段一致。北京 2026 共 52 页 1,597 行、2025 共 46 页 1,397 行，另外核对了序号 1…N 连续、没有缺号；广东 2026 历史 1,797 + 物理 4,250 行，2025 历史 1,637 + 物理 3,503 行；江苏 2026 历史 1,424 + 物理 3,679 行，2025 历史 1,290 + 物理 3,016 行。
- **2026-12-07 补入各省的来源格式**：黑龙江、湖南（zip 内工作簿）、海南的 xls/xlsx 同上，用 SheetJS 和 Excel 两种方式逐格比对；重庆 PDF 同上两种切表方法（先按文字旋转角度去掉斜水印）。内蒙古是官网查询页的数据文件 td.json：方法 A 用 JSON 解析，方法 B 不用解析器、按原文逐个找对象再用正则取值，对象个数和每个字段逐一比较。广西是公告网页里的表格：方法 A 按行切格，方法 B 不看行标记、把全文格子按顺序排开再按列数重新分组，逐格比较。结果都是行数相同、全部字段一致（重庆 2025 有 1 行例外，见上表）。
- **安徽（长图）**：没有文字层，只能 OCR，不是“两种独立方法读出完全一致”。中文、英文 OCR 各两种比例四份读法投票，名次再和官方一分一段表（另一份原件）逐行核对区间（5,897 行全部吻合），院校名称以教育部名单和本省选科要求名单核对，表格结构按行距和接缝核对。规则和残留风险见审计报告二之二十四。
- **其他自动检查**：同一院校＋专业（组）重复的会被标记为“重复”（这次没有出现）；分数和位次必须是整数；代号格式异常也会被标记。被标记的记录导入后留在待审核，`approve-machine-checked.mjs` 不会启用它们。
- **人工抽对**（不是逐条人工审核）：对照新闻里引用的几所学校核对过，数值一致。例如北京 2026 北京大学 688/680、清华大学 686/681；浙江 2026 北京大学理科试验班类 701 分、位次 73；江苏 2026 南京大学物理类 08–12 组 685/683/679/668/667。
- **启用方式**：按运营者对选科要求定下的做法，用 `approve-machine-checked.mjs` 直接启用机器比对全部通过的行，没有人工抽查。approve 脚本不带 `--method` 时，默认备注写的是选科要求 PDF 的核对方式。沙箱里启用时没有带 `--method`，事后用 `note-admission-approvals.mjs` 把备注改成了实际用的方法（上线时直接带 `--method` 即可，见上线步骤）。现在的备注：
  - xls：“机器比对通过（官方 xls 原件分别用 SheetJS 和 Excel 两种方式读取，逐行逐单元格一致，行数一致），未经人工抽查；由运营者决定直接启用。”
  - PDF：“机器比对通过（官方 PDF 用文字坐标和表格线两种独立方法切表，逐行逐字段一致，行数一致），未经人工抽查；由运营者决定直接启用。”
  - 备注仍以“机器比对通过”开头，审计日志里有 `fact_machine_approved`（`humanSampled: false`），原来的回滚方法照样能用。

## 报告里长什么样、检索有没有问题

事实原文（`fact-importer.mjs` 新增的 `admissionScoreClaim`）示例：
- “北京2026年本科普通批投档情况：北京大学（院校代号1021） 01专业组（选考要求：不限），投档最低分688分，官方表未列最低位次。”
- “山东2026年普通类常规批第1次志愿投档情况：山东大学（院校代号A422） 历史学类（专业代号02），官方表未列投档最低分，最低位次14465。”
- “广东2026年本科批次普通类（物理类）投档情况：华南理工大学（院校代号10561） 205专业组，投档最低分646分，最低位次4933，投档计划数426。”

官方表里没有的数字（北京、江苏、河北没有位次；山东没有分数）在原文里明确写“官方表未列”，不做换算或估算。

检索核对（`deploy/check-admission-retrieval.mjs`，直接调用报告用的 `buildServerEvidencePack`，高三阶段、按院校名做目标）：六个省都能检索到新事实。

**发现并修了一个问题**：同一省有 2025、2026 两年数据后，报告检索 SQL 按 `priority, id` 排序再截断到 240 条，最后只取 80 条。id 里 2025 排在 2026 前面，结果“山东大学”取到了 65 条 2025（2025 年山东大学一共就 65 条）、只有 15 条 2026，最新年份被挤掉了。改法见下文“改动的共享文件”。改完后（2026-12-04 复跑）：默认历史研究年份 2026，山东大学、河北大学各 80 条，全是 2026；把历史研究年份填 2025，山东大学 65 条 2025 排在前面，后面 15 条 2026；条数不多的目标两年都会出现，例如北京大学 2025 8 条 + 2026 8 条，中山大学 12 + 18 条，南京大学 4 + 8 条。

另外有一个**没有改的已有行为**，留给后续：检索是按原文里有没有目标词来命中的，目标里写宽泛的词（例如“计算机”）会命中全省几千条，排序靠后的院校就进不了前 80 条。这是原来的检索设计，不是这次加的过滤造成的，我没有动。

## 改动的共享文件（都是增量，选科要求路径没有改）

1. `backend/server-api/fact-importer.mjs`
   - 新增 `admissionScoreClaim`：记录带 `scope.batch`、`admission.minScore` 字段时（这次的新格式）用它写原文。旧格式的记录仍走原来的 `admissionClaim` 写法。
   - admissions 候选现在会带上 `checks[recordId]`（机器比对标记），以前 admissions 分支不接收 checks。`requirements` 分支一字未改。
2. `backend/server-api/evidence-repository.mjs`
   - SQL 的 ORDER BY 在 `f.priority ASC` 之后、`f.id ASC` 之前加了三个只对 `admission_history` 生效的排序键：非投档事实排在前面（它们之间的顺序和原来完全一样）；投档事实里，快照标签含家长填写的历史研究年份的排前面，其余按快照版本倒序（新年份在前）。
   - JS 排序在分数相同时加了同样的比较（`admissionYearOrder`，两条都是投档事实时才起作用，否则返回 0）。
   - 高一（selection）阶段的查询没有投档事实，排序结果和原来完全一样。
3. 没有改 `worker.js`、`catalog.mjs`。`/api/data-coverage` 本来就按 stage 统计，admission 计数直接就能显示。

新增的脚本（都在 `backend/deploy/`）：
- `fetch-admission-source.mjs`：从官方域名白名单下载原件，并记录来源和哈希；`--verify` 用来复核。
- `extract-admissions-bj.mjs`：北京 PDF。
- `extract-admissions-pdf.mjs`：广东、江苏 PDF，按年份有不同规则。
- `extract-admissions-xls.mjs`：山东、浙江、河北 xls/xlsx。
- `pdf-table-tools.mjs`：两种切表方法的公共函数。
- `xls-dump-excel.ps1`：用 Excel 读取原件，作为第二种方法。
- `import-admissions.mjs`：导入审核队列。比对结果里 `rowCountMatch` 不是 true 时拒绝导入；比对结果里的记录编号对不上数据包时也拒绝。
- `note-admission-approvals.mjs`：把审核备注改成实际用的方法。
- `rollback-admission-snapshot.mjs`：撤回一个投档快照。有人工审核结论或已经抽过随机抽查页的快照会拒绝撤回。
- `check-admission-retrieval.mjs`：检查高三报告能不能检索到这些事实。

提取脚本依赖本机的 pdfjs-dist 和 SheetJS（路径可以用环境变量 `PDFJS_PATH`、`SHEETJS_DIR` 指定）。上线只需要导入和启用两步，不需要在服务器上重新提取，也不需要 Excel。

## 没做的和原因

- **河南 HA（跳过）**：河南省教育考试院官网站内搜索“投档”“投档分数线”，最后一份公开的院校平行投档分数线是 2024 年本科一批、二批（旧文理科制度）。2025 年改为院校专业组以后，官网没有再发布全省投档线表，考生只能登录 pzwb.haeea.cn 查看自己填报的专业组。没有官方公开表，所以不入库，也没有用任何转载数据代替。官网首页有一道反爬虫的 JS 验证（返回 412），是用内置浏览器正常打开查的，没有绕过。
- **四川 SC（跳过）**：四川省教育考试院官网站内搜索“调档线”，本科只到 2024 年本科一批、二批。2026 年本科提前批 A 段、本科批次 B 段的投档新闻里都没有附表，阳光公示栏目里也没有。同样不入库。
- **浙江 2025（没提取）**：2025 年单独的“第一段平行投档分数线表”在官网栏目列表里已经找不到。官网 2026-06-22 发布了《浙江省普通高校招生投档及专业录取情况（2025）》，是一本 415 页的正式出版物 PDF（浙江摄影出版社，有 ISBN），排版是多栏混排，和投档表完全不同。原件已经下载、记了哈希（`ZJ-2025-toudang-luqu.pdf`），但这次没有为它写两种独立的提取方法，所以浙江 2025 没有入库。
- **2026-12-07 再查 14 省，7 省没能开通**（官网上没有可用的公开全表，没有用任何转载数据代替）：天津（投档表不公布高分段，只能在志愿辅助系统里查）、江西（只有缺额院校的部分投档表，用部分表会让人误以为其他学校没有投档线）、吉林（只有一分段表，没有投档表）、陕西（没有本科批投档表，只有征集志愿公告）、甘肃（官网没有；阳光高考平台的近年录取查询要考生身份证登录）、新疆（2026 年仍是文理分科，引擎不适用）、湖北（考试院网站 hbea.edu.cn 从这台机器一直连不上，没能核对原件，以后可以再做）。
- **2026-12-20 再查其余 16 省，开通 3 省**（湖北、贵州、山西，见审计报告二之二十五）。其余 13 省仍没有可用的官方公开全表，没有用任何转载数据代替：上海（官方表用院校简称，如“上海交大”“津医临床”，官方招生计划只能对上约 12%；专业组不写选考要求；580 分以上的组不列分数）、宁夏、云南、青海（只能考生本人登录查询）、西藏（官网打不开；2026 年仍是文史、理工分科）、河南、四川、天津、江西、吉林、陕西、甘肃、新疆（结论同 2026-12-07）。
- **只做一年的省**：湖南（2025 投档表有，但官网找不到 2025 一分一段表，没法折算位次）、海南（2025 一分一段表是 10 张图片，这次没有做 OCR 核对）、广西（2025 投档表官网没找到）。
- 各省都只做了本科（普通类）主批次：山东常规批第 1 次志愿、浙江第一段、北京本科普通批、广东本科批次、河北本科批、江苏本科批次。提前批、征集志愿、专科、艺体类都没有做。

## 上线步骤（在服务器上，于 backend 目录执行）

1. 上传文件：`backend/source-data/admissions_*.json`、`backend/source-data/dualcheck-*-admissions.json`，以及新增和改动的代码：`deploy/import-admissions.mjs`、`deploy/note-admission-approvals.mjs`、`deploy/rollback-admission-snapshot.mjs`、`server-api/fact-importer.mjs`、`server-api/evidence-repository.mjs`。`source-data/raw-admissions/` 是原件和 Excel 读出结果，留作存档和复核，可以不上传。
2. 确认迁移已经执行到有 `check_flags` 列（0017 及以后）：`node --experimental-sqlite deploy/migrate.mjs <数据库>`
3. 导入（每省每年一个快照，可以重复执行，已有的会跳过）：
   ```
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_BJ_2026.json --label BJ-2026-admissions --checks source-data/dualcheck-BJ-2026-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_BJ_2025.json --label BJ-2025-admissions --checks source-data/dualcheck-BJ-2025-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_SD_2026.json --label SD-2026-admissions --checks source-data/dualcheck-SD-2026-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_SD_2025.json --label SD-2025-admissions --checks source-data/dualcheck-SD-2025-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_ZJ_2026.json --label ZJ-2026-admissions --checks source-data/dualcheck-ZJ-2026-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_GD_2026.json --label GD-2026-admissions --checks source-data/dualcheck-GD-2026-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_GD_2025.json --label GD-2025-admissions --checks source-data/dualcheck-GD-2025-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_HE_2026.json --label HE-2026-admissions --checks source-data/dualcheck-HE-2026-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_HE_2025.json --label HE-2025-admissions --checks source-data/dualcheck-HE-2025-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_JS_2026.json --label JS-2026-admissions --checks source-data/dualcheck-JS-2026-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_JS_2025.json --label JS-2025-admissions --checks source-data/dualcheck-JS-2025-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_LN_2026.json --label LN-2026-admissions --checks source-data/dualcheck-LN-2026-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_LN_2025.json --label LN-2025-admissions --checks source-data/dualcheck-LN-2025-admissions.json
   node --experimental-sqlite deploy/import-admissions.mjs <数据库> source-data/admissions_FJ_2026.json --label FJ-2026-admissions --checks source-data/dualcheck-FJ-2026-admissions.json
   ```
4. 启用机器比对通过的行（只动 pending 且没有标记的行），用 `--method` 直接写上实际的核对方法，分 PDF 和 xls 两组：
   ```
   node --experimental-sqlite deploy/approve-machine-checked.mjs <数据库> --label BJ-2026-admissions --label BJ-2025-admissions --label GD-2026-admissions --label GD-2025-admissions --label JS-2026-admissions --label JS-2025-admissions --by <你的登录名> --method "官方 PDF 用文字坐标和表格线两种独立方法切表，逐行逐字段一致，行数一致"
   node --experimental-sqlite deploy/approve-machine-checked.mjs <数据库> --label SD-2026-admissions --label SD-2025-admissions --label ZJ-2026-admissions --label HE-2026-admissions --label HE-2025-admissions --by <你的登录名> --method "官方 xls 原件分别用 SheetJS 和 Excel 两种方式读取，逐行逐单元格一致，行数一致"
   ```
5. （只在第 4 步忘了带 `--method` 时才需要）事后把审核备注改成实际方法：`node --experimental-sqlite deploy/note-admission-approvals.mjs <数据库> --label <快照标签> --method pdf|xls`（BJ、GD、JS 用 pdf；SD、ZJ、HE 用 xls）。
6. 部署新的 `server-api/evidence-repository.mjs` 并重启服务（只导数据不换代码也能检索到，但两年数据并存时旧年份会挤掉新年份）。
7. 核对：`GET /api/data-coverage` 的 admission 计数应该是 BJ 2,994、SD 45,232、ZJ 17,403、GD 11,180、HE 53,128、JS 9,409。另外可以跑 `node --experimental-sqlite deploy/check-admission-retrieval.mjs <数据库> SD 山东大学`。

**回滚**：`node --experimental-sqlite deploy/rollback-admission-snapshot.mjs <数据库> --label <快照标签> --by <登录名>`。它会删除该快照的事实、候选和快照本身，并在审计日志里加一条 `fact_snapshot_rolled_back`。快照里有人工审核结论时会拒绝执行。也可以像选科要求那样，只把 `review_note LIKE '机器比对通过%'` 的候选改回 pending，并删除对应的 `'reviewed:' || id` 事实。

## 沙箱验证

- 第二个服务（8796 端口，加载新代码，同一个 `sandbox.db`）上跑 `deploy/selfcheck.mjs`：通过 22 / 失败 0。原来的 8795 服务没有停，也没有重启；`/api/data-coverage` 在两个端口上的计数一致。
- 过程中有一次误把第二个服务启动到了默认的 `data/app.db`（没有设 `DB_PATH`）。它当场新建了一个 4 KB 的空库，我马上停掉服务并删除了这个空文件，没有碰任何已有的数据库。
