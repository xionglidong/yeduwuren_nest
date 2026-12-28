import fs from 'fs';
import { fileURLToPath } from 'node:url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  PDFDocument, rgb, StandardFonts,
  pushGraphicsState, popGraphicsState,
  moveTo, lineTo, closePath, clip, endPath
} from 'pdf-lib';

/**
 * 上边界规避：若某行文字的基线紧贴在边界上方（边界在该基线之下 M pt 以内），
 * 该行字形会向下越过边界形成残影，故把边界压到该基线之下。
 * 注意：只按基线判断，不看字形盒——同一行内的向量箭头/分数线等高字形的盒子
 * 会高出边界，但它们属于本区域，不能据此外推。
 */
function snapTopByBaseline(items, yTop) {
  const M = 3;
  for (const it of items) {
    if (!it.str) continue;
    if (it.y > yTop && it.y < yTop + M) yTop = it.y - M;
  }
  return yTop;
}

/**
 * 计算相邻两个题号标记（同页、上/下相邻）之间的共享分割边界。
 * 边界须落在「下一题行内高字形（向量箭头、分数线等）之上」与「上一题末行字形之下」
 * 的空档中；两者冲突时（源 PDF 行距过紧、字形盒相接）取中间值，损失为亚像素级。
 * @param {Array} items - 该页全部文字项
 * @param {Object} upperM - 上方标记（含 y、height）
 * @param {Object} lowerM - 下方标记（含 y、height）
 * @returns {number} 边界 y 坐标（同时作为上题区域下边界与下题区域上边界）
 */
function boundaryBetween(items, upperM, lowerM) {
  // 下一题行内高字形：基线紧贴下一题基线上方一个行高以内的项
  const lineBand = lowerM.y + 1.3 * lowerM.height;
  let nextLineTop = lowerM.y + lowerM.height;
  for (const it of items) {
    if (!it.str) continue;
    if (it.y > lowerM.y + 0.5 && it.y < lineBand) {
      nextLineTop = Math.max(nextLineTop, it.y + it.height);
    }
  }

  // 上一题末行：基线位于两标记之间的最低一行，估计其字形底部
  let prevLineBottom = Infinity;
  for (const it of items) {
    if (!it.str) continue;
    if (it.y >= nextLineTop - 0.5 && it.y < upperM.y - 0.5) {
      prevLineBottom = Math.min(prevLineBottom, it.y - 0.2 * it.height);
    }
  }

  let boundary = nextLineTop + 2;
  if (prevLineBottom !== Infinity && boundary > prevLineBottom - 1) {
    boundary = (nextLineTop + prevLineBottom) / 2;
  }
  return boundary;
}

/**
 * 由排序后的标记点列表计算每个题目的裁剪区域。
 * 同页相邻标记共享同一条边界（上题下边界 == 下题上边界），
 * 保证源页面被不重不漏地切分，输出不会出现重叠或残影。
 */
function buildRegions(markers, pageItemsMap, lastPage, cutoff = 40) {
  const regions = [];
  const tops = []; // 每个标记区域的上边界，跨页续接时要用
  for (let i = 0; i < markers.length; i++) {
    const current = markers[i];
    const prev = markers[i - 1];
    const next = markers[i + 1];
    const items = pageItemsMap[current.page].items;

    // 上边界：与同页上一题共享；页内首题则用基线规避的默认 padding
    let yTop;
    if (prev && prev.page === current.page) {
      yTop = boundaryBetween(items, prev, current);
    } else {
      yTop = snapTopByBaseline(items, current.yTop);
    }

    // 下边界：与同页下一题共享；页内末题留页脚空白
    let yBottom;
    if (next && next.page === current.page) {
      yBottom = boundaryBetween(items, current, next);
    } else {
      yBottom = current.page === lastPage ? cutoff : 40;
    }

    tops[i] = yTop;
    regions.push({
      qNum: current.qNum,
      region: {
        page: current.page,
        x: 0,
        y: yBottom,
        w: current.pageWidth,
        h: yTop - yBottom,
        yTop
      }
    });
  }

  // 跨页续接：下一标记在更后的页面时，两标记之间的所有页面内容都属于本题
  const PAGE_TOP = 30;    // 页面上边距（假设无运行页眉）
  const PAGE_BOTTOM = 40; // 页面下边缘页脚留白
  for (let i = 0; i + 1 < markers.length; i++) {
    const current = markers[i];
    const next = markers[i + 1];
    if (next.page <= current.page) continue;

    // 中间隔着的整页
    for (let p = current.page + 1; p < next.page; p++) {
      const pg = pageItemsMap[p];
      if (pg.blank) continue;
      regions.push({
        qNum: current.qNum,
        region: {
          page: p, x: 0, y: PAGE_BOTTOM, w: pg.width,
          h: pg.height - PAGE_TOP - PAGE_BOTTOM,
          yTop: pg.height - PAGE_TOP
        }
      });
    }

    // 下一标记所在页、其区域上边界以上的续接内容（含图片/图形，文字项之外的内容
    // 无法检测，故以「上方存在文字」作为续接触发条件，顶到页面上边距）
    const pg = pageItemsMap[next.page];
    const nextTop = tops[i + 1];
    if (pg.items.some(it => it.str && it.y > nextTop + 2 && !/^[一二三四五六七八九十]+、.*题/.test(it.str))) {
      const yTop = pg.height - PAGE_TOP;
      regions.push({
        qNum: current.qNum,
        region: {
          page: next.page, x: 0, y: nextTop, w: pg.width,
          h: yTop - nextTop,
          yTop
        }
      });
    }
  }

  const last = markers.at(-1);
  if (last) {
    for (let p = last.page + 1; p <= lastPage; p++) {
      const pg = pageItemsMap[p];
      if (pg.blank) continue;
      const y = p === lastPage ? cutoff : PAGE_BOTTOM;
      regions.push({ qNum: last.qNum, region: { page: p, x: 0, y, w: pg.width,
        h: pg.height - PAGE_TOP - y, yTop: pg.height - PAGE_TOP } });
    }
  }
  return regions;
}

/**
 * 定位页内顶部的居中栏头区域（第 1 页标题、答案首页的「参考答案」等）。
 * 下边界 = 页内最高的一行左对齐正文（x < 100）的顶部；上边界 = 该下边界之上
 * 最高文字项的顶部（去掉页顶留白）。返回 { page, x, y, w, h, yTop } 裁剪区域。
 */
function findHeaderRegion(pageInfo) {
  const { width, height, items } = pageInfo;

  // 下边界：页内最高的一行左对齐正文
  let bottom = height - 40;
  for (const it of items) {
    if (!it.str) continue;
    if (it.x < 100) {
      bottom = it.y + it.height;
      break;
    }
  }

  // 上边界：bottom 之上（含）最高文字项的顶部，去掉页顶空白
  let top = bottom;
  for (const it of items) {
    if (!it.str) continue;
    if (it.y >= bottom) top = Math.max(top, it.y + it.height);
  }

  return { page: pageInfo.page, x: 0, y: bottom, w: width, h: top - bottom, yTop: top };
}

/**
 * 1. PDF 文字解析 & 2. 找到「题号」及其坐标 & 3. 建立题目索引
 * @param {string} pdfPath - 原始题目 PDF 文件路径
 * @returns {Promise<Object>} { questions, title, answerHeader }：题目索引及
 *   源 PDF 顶部栏头裁剪区域（标题、参考答案）。
 */
export async function buildQuestionIndex(pdfPath) {
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const task = pdfjsLib.getDocument({
    data,
    standardFontDataUrl: fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)),
    cMapUrl: fileURLToPath(new URL('../node_modules/pdfjs-dist/cmaps/', import.meta.url)),
    cMapPacked: true
  });
  const doc = await task.promise;

  const questionsMap = {}; // { qNum: { question: [ { page, x, y, w, h } ], answer: [ { page, x, y, w, h } ] } }

  // 遍历所有页面提取文字项
  const pageItemsMap = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();

    const items = textContent.items
      .map(it => ({
        str: it.str.trim(),
        rawStr: it.str,
        x: it.transform[4],
        y: it.transform[5],
        width: it.width || 10,
        height: it.height || 10
      }))
      .sort((a, b) => b.y - a.y); // 按 Y 轴坐标从上到下排序

    pageItemsMap[p] = {
      page: p,
      // 空白隔页没有内容流。保留只有图形的跨页内容。
      blank: !items.length && !(await page.getOperatorList()).fnArray.length,
      width: viewport.width,
      height: viewport.height,
      items
    };
  }

  const pages = doc.numPages;
  await task.destroy();
  const questionMarkers = [];
  const answerMarkers = [];
  let answerPage = pages + 1;
  let lastQuestionPage = pages;
  let cutoff = 40;
  for (let p = 1; p <= pages; p++) {
    const { items, width, height } = pageItemsMap[p];
    // 标题可能拆成多个文字块，也可能与最后一道题同页。
    const lines = [];
    for (const item of items) {
      if (!item.str) continue;
      if (!lines.length || Math.abs(lines.at(-1)[0].y - item.y) > 3) lines.push([]);
      lines.at(-1).push(item);
    }
    const heading = lines.find(line => {
      const text = line.sort((a, b) => a.x - b.x).map(it => it.str).join('').replace(/\s/g, '');
      return /参考答案(?:与解析|及解析|详解|及评分标准)?[：:]?$/.test(text);
    });
    let headingY = Infinity;
    if (heading && p < answerPage) {
      answerPage = p;
      headingY = Math.max(...heading.map(it => it.y + it.height)) + 3;
      const hasQuestionsAbove = items.some(it => it.str && it.y > headingY && it.y < height - 30);
      lastQuestionPage = hasQuestionsAbove ? p : p - 1;
      if (hasQuestionsAbove) cutoff = headingY;
    }
    for (const item of items) {
      if (item.x >= 100) continue;
      // Word 导出的 PDF 常把数字和中文句点放在不同字体的文字块中。
      // 只拼接同一基线且紧邻数字右侧的标点，避免将公式中的数字当成题号。
      let prefix = item.str;
      if (/^\d{1,3}$/.test(prefix)) {
        const end = item.x + item.width;
        const suffix = items.find(it => Math.abs(it.y - item.y) <= 2 &&
          Math.abs(it.x - end) <= 3 && /^[.．、]/.test(it.str));
        if (suffix) prefix += suffix.str;
      }
      const match = prefix.match(/^(\d{1,3})\s*[.．、]/);
      if (!match) continue;
      const qNum = Number(match[1]);
      if (!qNum) continue;
      const markers = p > answerPage || (p === answerPage && item.y < headingY) ? answerMarkers : questionMarkers;
      markers.push({ qNum, page: p, y: item.y, height: item.height, yTop: item.y + item.height + 6,
        pageWidth: width, pageHeight: height });
    }
  }

  // 排序标记点
  questionMarkers.sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    return b.yTop - a.yTop;
  });

  // 计算每道试题的坐标 (page, x, y, w, h)
  for (const { qNum, region } of buildRegions(questionMarkers, pageItemsMap, lastQuestionPage, cutoff)) {
    if (!questionsMap[qNum]) {
      questionsMap[qNum] = { question: [], answer: [] };
    }
    questionsMap[qNum].question.push(region);
  }

  answerMarkers.sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    return b.yTop - a.yTop;
  });

  for (const { qNum, region } of buildRegions(answerMarkers, pageItemsMap, pages)) {
    if (questionsMap[qNum]) {
      questionsMap[qNum].answer.push(region);
    }
  }

  // 源 PDF 顶部栏头：第 1 页居中标题、答案首页（自动识别）的「参考答案」栏头
  const title = pageItemsMap[1] ? findHeaderRegion(pageItemsMap[1]) : null;
  const answerHeader = pageItemsMap[answerPage] ? findHeaderRegion(pageItemsMap[answerPage]) : null;

  return { questions: questionsMap, title, answerHeader };
}

/**
 * 解析用户输入的题号字符串（如 "1, 3, 7-10, 12" -> [1, 3, 7, 8, 9, 10, 12]）
 * @param {string|Array<number>} input - 输入题号
 * @returns {Array<number>} 题号数组
 */
export function parseQuestionInput(input) {
  if (Array.isArray(input)) return input;
  const result = new Set();
  const parts = String(input).split(/[,，\s]+/);

  for (const part of parts) {
    if (!part) continue;
    if (part.includes('-') || part.includes('~')) {
      const [start, end] = part.split(/[-~]/).map(Number);
      if (!isNaN(start) && !isNaN(end)) {
        for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
          result.add(i);
        }
      }
    } else {
      const num = Number(part);
      if (!isNaN(num)) result.add(num);
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

/**
 * 裁剪题目区域 & 使用 pdf-lib 生成新 PDF
 * @param {string} sourcePdfPath - 原始 PDF 路径
 * @param {Object} questionIndex - 题目数据库索引
 * @param {Array<number>} targetQNums - 目标题号列表
 * @param {string} outputPath - 输出文件路径
 * @param {Object} [options] - 可选配置项 (includeAnswers, title)
 */
export async function generateNewPdf(sourcePdfPath, questionIndex, targetQNums, outputPath, options = {}) {
  const { includeAnswers = false } = options;

  // 兼容旧结构（纯题目映射）：新结构为 { questions, title, answerHeader }
  const questions = questionIndex.questions ?? questionIndex;
  const titleRegion = questionIndex.title ?? null;
  const answerHeaderRegion = questionIndex.answerHeader ?? null;

  const srcPdfBytes = fs.readFileSync(sourcePdfPath);
  const srcDoc = await PDFDocument.load(srcPdfBytes);
  const outDoc = await PDFDocument.create();

  const PAGE_WIDTH = 595.32;
  const PAGE_HEIGHT = 841.92;
  const MARGIN_TOP = 50;
  const MARGIN_BOTTOM = 40;
  const SPACING = 15;

  let currentPage = outDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let currentTopY = PAGE_HEIGHT - MARGIN_TOP;

  // 流式排版一组裁剪区域：自上而下依次放置，放不下则另起一页。
  // 共享 currentPage / currentTopY，使「标题」「题目」「参考答案」各段可分别调用。
  const layoutState = { currentPage, currentTopY };
  async function drawRegions(regions) {
    for (const region of regions) {
      if (region.h <= 0) continue;
      const scale = Math.min(1, PAGE_WIDTH / region.w, (PAGE_HEIGHT - MARGIN_TOP - MARGIN_BOTTOM) / region.h);
      const reg = { ...region, y: region.y * scale, w: region.w * scale, h: region.h * scale };
      const [embeddedPage] = await outDoc.embedPdf(srcDoc, [reg.page - 1]);

      // 检查当前页面高度是否足够放置该区域
      if (layoutState.currentTopY - reg.h < MARGIN_BOTTOM) {
        layoutState.currentPage = outDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        layoutState.currentTopY = PAGE_HEIGHT - MARGIN_TOP;
      }

      // 计算 pdf-lib 放置该裁剪区域的 Exact Y 坐标
      const outputYBottom = layoutState.currentTopY - reg.h;
      const drawY = outputYBottom - reg.y;

      // pdf-lib 的 drawPage 不支持 clip 选项，需手动包裹裁剪路径：
      // 在输出页坐标系中圈出目标矩形，clip 后绘制整页，再恢复图形状态。
      layoutState.currentPage.pushOperators(
        pushGraphicsState(),
        moveTo(reg.x, outputYBottom),
        lineTo(reg.x + reg.w, outputYBottom),
        lineTo(reg.x + reg.w, outputYBottom + reg.h),
        lineTo(reg.x, outputYBottom + reg.h),
        closePath(),
        clip(),
        endPath()
      );

      layoutState.currentPage.drawPage(embeddedPage, {
        x: 0,
        y: drawY,
        width: embeddedPage.width * scale,
        height: embeddedPage.height * scale
      });

      layoutState.currentPage.pushOperators(popGraphicsState());

      layoutState.currentTopY -= (reg.h + SPACING);
    }
  }

  // 顶部标题：保留源 PDF 第 1 页的居中标题；缺失时退回简单英文标题
  if (titleRegion) {
    await drawRegions([titleRegion]);
  } else {
    const helveticaFont = await outDoc.embedFont(StandardFonts.Helvetica);
    layoutState.currentPage.drawText(`Selected Questions PDF (${targetQNums.join(', ')})`, {
      x: 40,
      y: PAGE_HEIGHT - 35,
      size: 14,
      font: helveticaFont,
      color: rgb(0.1, 0.1, 0.1)
    });
  }

  // 绘制试题（仅题目部分）
  for (const qNum of targetQNums) {
    const qData = questions[qNum];
    if (!qData || !qData.question || qData.question.length === 0) {
      console.warn(`[Warning] 题号 ${qNum} 未在原始 PDF 中找到`);
      continue;
    }
    await drawRegions(qData.question);
  }

  // 参考答案与题目分开排版，另起新页绘制，并保留源 PDF 的「参考答案」栏头
  if (includeAnswers) {
    const answerRegions = [];
    for (const qNum of targetQNums) {
      const qData = questions[qNum];
      if (qData && qData.answer) answerRegions.push(...qData.answer);
    }
    if (answerRegions.length > 0) {
      layoutState.currentPage = outDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      layoutState.currentTopY = PAGE_HEIGHT - MARGIN_TOP;
      if (answerHeaderRegion) await drawRegions([answerHeaderRegion]);
      await drawRegions(answerRegions);
    }
  }

  const outBytes = await outDoc.save();
  fs.writeFileSync(outputPath, outBytes);
  return outputPath;
}
