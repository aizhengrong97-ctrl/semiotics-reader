const fs   = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const EXTRACT_SCRIPT = path.join(__dirname, 'pdf_extract.py');

// ── 主入口：调用 Python pymupdf4llm 提取 ──────────────────────
async function parsePdf(filePath, imgDir, langHint = '') {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const args = [EXTRACT_SCRIPT, filePath];
    // 始终传 imgDir（空字符串表示不提取图片），再传语言提示
    args.push(imgDir || '');
    if (langHint) args.push(langHint);
    const proc = spawn('python3', args);
    proc.stdout.on('data', d => { stdout += d; });
    proc.stderr.on('data', d => { stderr += d; });

    proc.on('close', code => {
      try {
        const result = JSON.parse(stdout);
        if (result.error) return reject(new Error(result.error));
        resolve(result);
      } catch (e) {
        reject(new Error(`PDF 解析失败: ${stderr || e.message}`));
      }
    });

    proc.on('error', err => reject(new Error(`无法启动 Python: ${err.message}`)));
  });
}

// ── 元数据提取（保持原有接口） ─────────────────────────────────
function extractMetadata(pdfInfo, text) {
  const info = pdfInfo || {};
  const title   = info.Title   || extractTitleFromText(text) || '未知标题';
  const authors  = info.Author  || '';
  const year     = extractYear(info.CreationDate, text);
  return { title, authors, year };
}

function extractTitleFromText(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 5);
  return lines[0] ? lines[0].slice(0, 200) : null;
}

function extractYear(creationDate, text) {
  if (creationDate) {
    const m = creationDate.match(/(\d{4})/);
    if (m) return parseInt(m[1]);
  }
  const m = text.slice(0, 500).match(/\b(19|20)\d{2}\b/);
  return m ? parseInt(m[0]) : null;
}

// ── 核心：结构化分段 ──────────────────────────────────────────
function segmentParagraphs(textOrPages) {
  // 兼容旧接口：如果传入的是字符串（URL 导入），走简单分段
  if (typeof textOrPages === 'string') {
    return segmentPlainText(textOrPages);
  }

  const pages = textOrPages;

  // 1. 找正文字号（众数）
  const bodyFontSize = detectBodyFontSize(pages);

  // 2. 检测跨页重复行（页眉页脚）
  const repeatedTexts = detectRepeatedLines(pages);

  // 3. 每页检测布局切换点，按阅读顺序提取行
  const allLines = [];
  for (const page of pages) {
    const orderedItems = sortByReadingOrder(page.items, page.width, page.height);
    const lines = groupItemsIntoLines(orderedItems, page.height);
    for (const line of lines) {
      const t = line.text.trim();
      if (!t) continue;
      if (isPageNumber(t)) continue;
      if (repeatedTexts.has(normalize(t))) continue;
      allLines.push({ ...line, pageHeight: page.height });
    }
  }

  // 4. 构建段落
  return buildParagraphs(allLines, bodyFontSize);
}

// ── 检测一组 items 的列布局 ───────────────────────────────────
// 返回列边界 [[x_start, x_end], ...]；单栏返回 [[0, pageWidth]]
function detectColumns(items, pageWidth) {
  if (items.length < 4) return [[0, pageWidth]];

  const BIN = 4;
  const binCount = Math.ceil(pageWidth / BIN);
  const occupied = new Uint8Array(binCount);

  for (const item of items) {
    const w = Math.max(item.width || 5, 5);
    const s = Math.max(0, Math.floor(item.x / BIN));
    const e = Math.min(binCount - 1, Math.floor((item.x + w) / BIN));
    for (let b = s; b <= e; b++) occupied[b] = 1;
  }

  // 找连续空白（>= 18px）作为列分隔
  const MIN_GAP_PX = 18;
  const MIN_GAP_BINS = Math.ceil(MIN_GAP_PX / BIN);
  const gaps = [];
  let gapStart = -1;

  for (let i = 0; i < binCount; i++) {
    if (occupied[i] === 0) {
      if (gapStart === -1) gapStart = i;
    } else {
      if (gapStart !== -1 && (i - gapStart) >= MIN_GAP_BINS) {
        gaps.push(Math.round((gapStart + i) / 2) * BIN);
      }
      gapStart = -1;
    }
  }

  const margin = pageWidth * 0.06;
  const colGaps = gaps.filter(g => g > margin && g < pageWidth - margin);
  if (colGaps.length === 0) return [[0, pageWidth]];

  const boundaries = [0, ...colGaps, pageWidth];
  const columns = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    if (boundaries[i + 1] - boundaries[i] > pageWidth * 0.12) {
      columns.push([boundaries[i], boundaries[i + 1]]);
    }
  }
  return columns.length >= 2 ? columns : [[0, pageWidth]];
}

// ── 找布局切换点（单栏 → 多栏的 y 坐标） ────────────────────
// 学术 PDF 常见结构：标题/作者/摘要（单栏）+ 正文（双栏）
function findLayoutTransition(items, pageWidth) {
  if (items.length === 0) return null;

  // 按 y 排列后，用滑动窗口（每 20px 一带）检测列数
  const BAND = 20;
  const bands = new Map();
  for (const item of items) {
    const b = Math.floor(item.y / BAND);
    if (!bands.has(b)) bands.set(b, []);
    bands.get(b).push(item);
  }

  const keys = [...bands.keys()].sort((a, b) => a - b);
  let consecutiveMulti = 0;
  let transitionBand = null;

  for (const bk of keys) {
    const bandItems = bands.get(bk);
    if (bandItems.length < 3) continue;
    const cols = detectColumns(bandItems, pageWidth);
    if (cols.length >= 2) {
      consecutiveMulti++;
      // 连续 3 个以上的带都是多栏，才认定为真正切换
      if (consecutiveMulti >= 3 && transitionBand === null) {
        transitionBand = bk * BAND;
      }
    } else {
      // 只有回到单栏时，如果已确认过多栏，重置（避免误判）
      if (transitionBand !== null) {
        // 多栏已开始，偶发的单栏带忽略
      } else {
        consecutiveMulti = 0;
      }
    }
  }

  return transitionBand;
}

// ── 给 item 分配列号 ──────────────────────────────────────────
function assignColumn(item, columns) {
  const cx = item.x + (item.width || 0) / 2;
  for (let i = 0; i < columns.length; i++) {
    const [cs, ce] = columns[i];
    if (cx >= cs && cx < ce) return i;
    if (item.x >= cs && item.x < ce) return i;
  }
  // 找最近的列
  let best = 0, bestDist = Infinity;
  for (let i = 0; i < columns.length; i++) {
    const mid = (columns[i][0] + columns[i][1]) / 2;
    const d = Math.abs(cx - mid);
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

// ── 按阅读顺序排列 items ──────────────────────────────────────
// 策略：找到单栏→多栏的切换点 y，切换点以上按 (y,x) 排序，
//       切换点以下按 (列号, y) 排序，保证先读完左栏再读右栏
function sortByReadingOrder(items, pageWidth, pageHeight) {
  const transitionY = findLayoutTransition(items, pageWidth);

  if (transitionY === null) {
    // 全页单栏
    return [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  }

  // 切换点以上：单栏区域（标题/作者/摘要等）
  const single = items.filter(i => i.y < transitionY);
  const sortedSingle = single.sort((a, b) => a.y - b.y || a.x - b.x);

  // 切换点以下：多栏区域
  const multi = items.filter(i => i.y >= transitionY);
  const columns = detectColumns(multi, pageWidth);

  let sortedMulti;
  if (columns.length === 1) {
    sortedMulti = multi.sort((a, b) => a.y - b.y || a.x - b.x);
  } else {
    const withCol = multi.map(item => ({
      ...item,
      colIndex: assignColumn(item, columns)
    }));
    // 先按列号，同列内按 y，保证左栏全部读完再读右栏
    sortedMulti = withCol.sort((a, b) => {
      if (a.colIndex !== b.colIndex) return a.colIndex - b.colIndex;
      return a.y - b.y;
    });
  }

  return [...sortedSingle, ...sortedMulti];
}

// ── 找正文字号（出现最多的字号） ──────────────────────────────
function detectBodyFontSize(pages) {
  const freq = {};
  for (const page of pages) {
    for (const item of page.items) {
      const fs = item.fontSize;
      if (fs > 4) freq[fs] = (freq[fs] || 0) + 1;
    }
  }
  const sorted = Object.entries(freq).sort((a, b) => b[1] - a[1]);
  return sorted.length > 0 ? parseFloat(sorted[0][0]) : 10;
}

// ── 检测跨页重复行（页眉页脚） ────────────────────────────────
function detectRepeatedLines(pages) {
  if (pages.length < 3) return new Set();
  const lineFreq = {};
  for (const page of pages) {
    const lines = groupItemsIntoLines(page.items, page.height);
    // 只看每页最顶部和最底部的行
    const top    = lines.filter(l => l.yNorm < 0.1);
    const bottom = lines.filter(l => l.yNorm > 0.9);
    for (const l of [...top, ...bottom]) {
      const key = normalize(l.text);
      if (key.length > 2) lineFreq[key] = (lineFreq[key] || 0) + 1;
    }
  }
  const threshold = Math.max(2, pages.length * 0.4);
  return new Set(Object.entries(lineFreq).filter(([, v]) => v >= threshold).map(([k]) => k));
}

// ── 把同一行的 items 归组 ─────────────────────────────────────
// items 已经按阅读顺序排列（列优先），相邻同列同 y 的归为一行
function groupItemsIntoLines(items, pageHeight) {
  if (items.length === 0) return [];

  const lines = [];
  let current = [items[0]];

  for (let i = 1; i < items.length; i++) {
    const prev = current[current.length - 1];
    const cur  = items[i];
    const tolerance = Math.max(3, (prev.fontSize || 10) * 0.4);

    // 同列（或全宽）且 y 接近 → 同一行
    const sameCol = (prev.colIndex === cur.colIndex) ||
                    prev.colIndex === -1 || cur.colIndex === -1;
    if (sameCol && Math.abs(cur.y - prev.y) <= tolerance) {
      current.push(cur);
    } else {
      lines.push(buildLine(current, pageHeight));
      current = [cur];
    }
  }
  lines.push(buildLine(current, pageHeight));
  return lines;
}

function buildLine(items, pageHeight) {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const text = sorted.map(i => i.str).join('').trim();
  const y    = items.reduce((s, i) => s + i.y, 0) / items.length;
  const fontSize = Math.max(...items.map(i => i.fontSize));
  return {
    text,
    y,
    yNorm:    y / pageHeight,       // 0=顶部 1=底部
    fontSize,
    x:        Math.min(...items.map(i => i.x))
  };
}

// ── 构建段落 ──────────────────────────────────────────────────
function buildParagraphs(lines, bodyFontSize) {
  if (lines.length === 0) return [];

  // 计算正常行距（中位数间距）
  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i].y - lines[i - 1].y;
    if (g > 0 && g < 100) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const normalGap = gaps[Math.floor(gaps.length / 2)] || 14;

  const paragraphs = [];
  let currentLines  = [];
  let seq = 0;

  const flush = () => {
    if (currentLines.length === 0) return;
    const content = mergeLines(currentLines);
    if (content) {
      paragraphs.push({
        seq:       ++seq,
        content,
        char_count: content.length,
        para_type: 'body'
      });
    }
    currentLines = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line     = lines[i];
    const prevLine = lines[i - 1];
    const t        = line.text.trim();
    if (!t) continue;

    // ── 判断类型 ──
    const type = classifyLine(line, bodyFontSize, prevLine, normalGap, lines, i);

    if (type === 'footnote') continue;  // 跳过脚注

    if (type === 'h1' || type === 'h2') {
      flush();
      paragraphs.push({
        seq:       ++seq,
        content:   cleanInlineCitations(t),
        char_count: t.length,
        para_type: type
      });
      continue;
    }

    if (type === 'figure') {
      flush();
      paragraphs.push({
        seq:       ++seq,
        content:   '[图表] ' + cleanInlineCitations(t),
        char_count: t.length + 5,
        para_type: 'figure'
      });
      continue;
    }

    // 正文行：判断是否需要新起段落
    if (currentLines.length > 0) {
      const gap = line.y - prevLine.y;
      const isNewPara = gap > normalGap * 1.6;
      if (isNewPara) flush();
    }

    currentLines.push(line);
  }
  flush();

  return paragraphs;
}

// ── 判断行类型 ────────────────────────────────────────────────
function classifyLine(line, bodyFontSize, prevLine, normalGap, allLines, idx) {
  const t  = line.text.trim();
  const fs = line.fontSize;

  // 脚注：页面底部 18% + 字号偏小
  if (line.yNorm > 0.82 && fs < bodyFontSize * 0.85) return 'footnote';

  // 脚注：以数字/符号开头且字号偏小
  if (fs < bodyFontSize * 0.85 && /^[\d①②③④⑤⑥⑦⑧⑨⑩*†‡]/.test(t)) return 'footnote';

  // 图注/表注
  if (/^(Fig\.?|Figure|Table|Tab\.?|图|表)\s*[\d\w]/i.test(t)) return 'figure';

  // H1：字号明显大于正文
  if (fs > bodyFontSize * 1.25 && t.length < 120) return 'h1';

  // H1：常见大节标题关键词
  if (/^(abstract|introduction|conclusion|conclusions|references|bibliography|acknowledgement|appendix|摘要|引言|结论|参考文献|致谢)/i.test(t) && t.length < 80) return 'h1';

  // H1：纯数字编号标题，如 "1. Introduction" 或 "1 Introduction"
  if (/^\d+[\.\s]\s*[A-Z\u4e00-\u9fff]/.test(t) && t.split(/\s+/).length <= 8) return 'h1';

  // H2：字号稍大于正文
  if (fs > bodyFontSize * 1.1 && t.length < 100) return 'h2';

  // H2：小节编号，如 "1.1 " 或 "2.3 "
  if (/^\d+\.\d+[\.\s]/.test(t) && t.split(/\s+/).length <= 10) return 'h2';

  // 大间距前的短行（可能是标题）
  if (idx < allLines.length - 1) {
    const nextGap = allLines[idx + 1].y - line.y;
    if (nextGap > normalGap * 2 && t.length < 80 && !t.endsWith('.')) return 'h2';
  }

  return 'body';
}

// ── 合并行（修复断行、连字符、引用编号） ──────────────────────
function mergeLines(lines) {
  if (lines.length === 0) return '';

  let result = '';
  for (let i = 0; i < lines.length; i++) {
    let t = cleanInlineCitations(lines[i].text);
    if (!t) continue;

    if (result === '') {
      result = t;
      continue;
    }

    // 连字符断词：上一段以 "word-" 结尾
    if (result.endsWith('-') && /[a-zA-Z]$/.test(result.slice(-2, -1))) {
      result = result.slice(0, -1) + t;
      continue;
    }

    // 句子未结束：直接拼接（加空格）
    const lastChar = result[result.length - 1];
    if (!/[.?!:;。？！：；]$/.test(lastChar)) {
      // 中文无需空格，英文需要
      const sep = /[a-zA-Z0-9,\)"\u2019]$/.test(lastChar) ? ' ' : '';
      result += sep + t;
    } else {
      // 句子结束了但仍在同一段落组内，加空格拼接
      result += ' ' + t;
    }
  }

  return result.trim();
}

// ── 删除内联引用编号 ──────────────────────────────────────────
function cleanInlineCitations(text) {
  return text
    .replace(/\[\d+(?:,\s*\d+)*\]/g, '')   // [1], [2,3]
    .replace(/\s[¹²³⁴⁵⁶⁷⁸⁹⁰]+/g, '')       // 上标数字
    .replace(/\s\d+(?=\s|$)/g, ' ')         // 孤立数字（小心误删）
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ── 工具函数 ──────────────────────────────────────────────────
function isPageNumber(text) {
  return /^\s*\d{1,4}\s*$/.test(text);
}

function normalize(text) {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

// ── 纯文本 fallback（URL 导入时使用） ─────────────────────────
function segmentPlainText(text) {
  let normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let blocks = normalized.split(/\n{2,}/);
  const paragraphs = [];
  let seq = 0;

  for (const block of blocks) {
    const cleaned = block.split('\n').map(l => l.trim()).filter(l => l).join(' ').trim();
    if (!cleaned) continue;
    if (cleaned.startsWith('[H1] ')) {
      paragraphs.push({ seq: ++seq, content: cleaned.slice(5).trim(), char_count: cleaned.length, para_type: 'h1' });
      continue;
    }
    if (cleaned.startsWith('[H2] ')) {
      paragraphs.push({ seq: ++seq, content: cleaned.slice(5).trim(), char_count: cleaned.length, para_type: 'h2' });
      continue;
    }
    if (cleaned.startsWith('[图表]')) {
      paragraphs.push({ seq: ++seq, content: cleaned, char_count: cleaned.length, para_type: 'figure' });
      continue;
    }
    if (cleaned.length < 60) continue;
    if (/^[A-Z\s\d\-–—]{1,80}$/.test(cleaned) && cleaned.length < 80) continue;
    if ((cleaned.match(/\d/g) || []).length / cleaned.length > 0.5) continue;
    paragraphs.push({ seq: ++seq, content: cleaned, char_count: cleaned.length, para_type: 'body' });
  }

  return paragraphs;
}

module.exports = { parsePdf, extractMetadata, segmentParagraphs, segmentPlainText };
