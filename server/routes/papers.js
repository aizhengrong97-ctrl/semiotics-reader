const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('../db');
const { parsePdf, extractMetadata, segmentParagraphs } = require('../services/pdfParser');
const { cleanText, extractMetadataAI, extractKeywords, classifyPaper, restructureOCRText } = require('../services/ollama');

const router = express.Router();

const pdfsDir = path.join(__dirname, '..', '..', 'data', 'pdfs');
if (!fs.existsSync(pdfsDir)) fs.mkdirSync(pdfsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: pdfsDir,
  filename: (req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    cb(null, `${Date.now()}-${safe}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf') cb(null, true);
    else cb(new Error('只支持 PDF 文件'));
  }
});

// GET /api/papers/count
router.get('/count', (req, res) => {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM papers').get();
  res.json({ count });
});

// GET /api/papers
router.get('/', (req, res) => {
  const { shelf, sort, q, author, year_from, year_to, category, unread } = req.query;

  let orderBy = 'p.created_at DESC';
  if (sort === 'last_opened') orderBy = 'p.last_opened_at DESC, p.created_at DESC';
  if (sort === 'title_asc')   orderBy = 'p.title ASC';
  if (sort === 'title_desc')  orderBy = 'p.title DESC';
  if (sort === 'year')        orderBy = 'p.year DESC';
  if (sort === 'read_count')  orderBy = 'p.read_count DESC';

  const params = [];
  const where = [];

  const shelfJoin = shelf
    ? `JOIN shelf_papers sp ON sp.paper_id = p.id AND sp.shelf_id = ${parseInt(shelf)}`
    : '';

  // 全文搜索（标题/作者/关键词/正文内容）
  if (q) {
    const like = `%${q}%`;
    where.push(`(p.title LIKE ? OR p.authors LIKE ? OR p.keywords LIKE ?
      OR EXISTS (SELECT 1 FROM paragraphs px WHERE px.paper_id = p.id AND px.content LIKE ?))`);
    params.push(like, like, like, like);
  }
  if (author) { where.push('p.authors LIKE ?'); params.push(`%${author}%`); }
  if (year_from) { where.push('p.year >= ?'); params.push(parseInt(year_from)); }
  if (year_to)   { where.push('p.year <= ?'); params.push(parseInt(year_to)); }
  if (category)  { where.push('p.category = ?'); params.push(category); }
  if (unread === '1') { where.push('p.last_opened_at IS NULL'); }

  const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';

  const papers = db.prepare(`
    SELECT p.id, p.title, p.authors, p.year, p.journal, p.source_type, p.language,
           p.keywords, p.category, p.last_opened_at, p.read_count, p.created_at,
           COUNT(DISTINCT para.id) AS para_count
    FROM papers p
    ${shelfJoin}
    LEFT JOIN paragraphs para ON para.paper_id = p.id
    ${whereClause}
    GROUP BY p.id
    ORDER BY ${orderBy}
  `).all(...params);
  res.json(papers);
});

// GET /api/papers/:id
router.get('/:id', (req, res) => {
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(req.params.id);
  if (!paper) return res.status(404).json({ error: '文献不存在' });
  res.json(paper);
});

// POST /api/papers/upload
router.post('/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '未收到文件' });

  try {
    const filePath = req.file.path;
    const imgDir = path.join(__dirname, '..', '..', 'data', 'paper_images', `${Date.now()}`);
    // 将用户指定的语言传给 Python（用于 OCR 扫描件时选择正确的 Tesseract 语言包）
    const langHint = req.body.language || '';
    const pdfResult = await parsePdf(filePath, imgDir, langHint);
    let { paragraphs, raw_md } = pdfResult;
    const meta = extractMetadata({}, raw_md);

    // 扫描件：先用 AI 整理 OCR 识别出的乱序文字，再做元数据提取
    if (pdfResult.is_ocr && paragraphs.length > 0) {
      try {
        paragraphs = await restructureOCRText(paragraphs);
      } catch (e) {
        console.error('[OCR restructure] 失败，保留原始段落：', e.message);
      }
    }

    // AI 识别元数据 + 关键词（并行）
    const [aiMeta, keywords, category] = await Promise.all([
      extractMetadataAI(raw_md),
      extractKeywords(raw_md),
      classifyPaper(raw_md)
    ]);

    // AI 识别的元数据优先于 PDF 自带元数据，用户手动填写的优先级最高
    const finalMeta = {
      title: req.body.title || aiMeta.title || meta.title,
      authors: req.body.authors || aiMeta.authors || meta.authors,
      year: req.body.year || aiMeta.year || meta.year,
      journal: req.body.journal || aiMeta.journal || null
    };

    // 语言：用户指定 > Python 正文检测 > 默认 en
    const language = req.body.language || pdfResult.detected_language || 'en';

    const isOcr = pdfResult.is_ocr ? 1 : 0;
    const insertPaper = db.prepare(`
      INSERT INTO papers (title, authors, year, journal, source_type, source_path, language, keywords, category, is_ocr)
      VALUES (?, ?, ?, ?, 'pdf', ?, ?, ?, ?, ?)
    `);

    const insertPara = db.prepare(`
      INSERT INTO paragraphs (paper_id, seq, content, char_count, is_cleaned, para_type, img_path)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const result = db.transaction(() => {
      const paperResult = insertPaper.run(
        finalMeta.title,
        finalMeta.authors,
        finalMeta.year,
        finalMeta.journal,
        path.relative(path.join(__dirname, '..', '..'), filePath),
        language,
        JSON.stringify(keywords),
        category,
        isOcr
      );
      const paperId = paperResult.lastInsertRowid;

      // pymupdf4llm 已完成结构化，全部标记为已清洗
      for (const para of paragraphs) {
        // img_path = "{timestamp}/{filename}"，对应 /paper-images/{timestamp}/{filename}
        const imgPath = para.img_filename
          ? `${path.basename(imgDir)}/${para.img_filename}`
          : null;
        insertPara.run(paperId, para.seq, para.content, para.char_count, 1, para.para_type || 'body', imgPath);
      }

      return db.prepare('SELECT * FROM papers WHERE id = ?').get(paperId);
    })();

    res.json({ paper: result, paragraphCount: paragraphs.length });
  } catch (err) {
    fs.unlink(req.file.path, () => {});
    res.status(500).json({ error: err.message });
  }
});

// POST /api/papers/url
router.post('/url', async (req, res) => {
  const { url, title, authors, year, language } = req.body;
  if (!url) return res.status(400).json({ error: '缺少 url 参数' });

  try {
    const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SemioticsReader/1.0)' }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const html = await response.text();
    // Basic HTML → text extraction
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/\s{2,}/g, '\n\n')
      .trim();

    const paragraphs = segmentParagraphs(text);

    const insertPaper = db.prepare(`
      INSERT INTO papers (title, authors, year, source_type, source_url, language)
      VALUES (?, ?, ?, 'url', ?, ?)
    `);
    const insertPara = db.prepare(`
      INSERT INTO paragraphs (paper_id, seq, content, char_count) VALUES (?, ?, ?, ?)
    `);

    const result = db.transaction(() => {
      const paperResult = insertPaper.run(
        title || url,
        authors || null,
        year || null,
        url,
        language || 'en'
      );
      const paperId = paperResult.lastInsertRowid;
      for (const para of paragraphs) {
        insertPara.run(paperId, para.seq, para.content, para.char_count);
      }
      return db.prepare('SELECT * FROM papers WHERE id = ?').get(paperId);
    })();

    res.json({ paper: result, paragraphCount: paragraphs.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/papers/:id
router.patch('/:id', (req, res) => {
  const { title, authors, year, journal, doi, language, keywords } = req.body;
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(req.params.id);
  if (!paper) return res.status(404).json({ error: '文献不存在' });

  db.prepare(`
    UPDATE papers SET title=?, authors=?, year=?, journal=?, doi=?, language=?, keywords=?, updated_at=unixepoch()
    WHERE id=?
  `).run(
    title ?? paper.title,
    authors ?? paper.authors,
    year ?? paper.year,
    journal ?? paper.journal,
    doi ?? paper.doi,
    language ?? paper.language,
    keywords !== undefined ? keywords : paper.keywords,
    req.params.id
  );

  res.json(db.prepare('SELECT * FROM papers WHERE id = ?').get(req.params.id));
});

// POST /api/papers/:id/open  记录打开时间 + 阅读次数
router.post('/:id/open', (req, res) => {
  db.prepare('UPDATE papers SET last_opened_at = unixepoch(), read_count = read_count + 1 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// DELETE /api/papers/:id
router.delete('/:id', (req, res) => {
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(req.params.id);
  if (!paper) return res.status(404).json({ error: '文献不存在' });

  if (paper.source_path) {
    const fullPath = path.join(__dirname, '..', '..', paper.source_path);
    fs.unlink(fullPath, () => {});
  }

  db.prepare('DELETE FROM papers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

module.exports = router;
