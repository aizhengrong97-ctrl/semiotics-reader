const express = require('express');
const db = require('../db');
const ollama = require('../services/ollama');
const { cleanParagraph, explainWord, askAboutText } = require('../services/ollama');

const router = express.Router();

// GET /api/ai/status  — check if Ollama is running
router.get('/status', async (req, res) => {
  const running = await ollama.checkOllama();
  res.json({ running, model: ollama.MODEL });
});

// POST /api/ai/clean-paragraph  — clean a single paragraph on demand
router.post('/clean-paragraph', async (req, res) => {
  const { paragraph_id } = req.body;
  if (!paragraph_id) return res.status(400).json({ error: '缺少 paragraph_id' });

  const para = db.prepare('SELECT * FROM paragraphs WHERE id = ?').get(paragraph_id);
  if (!para) return res.status(404).json({ error: '段落不存在' });
  if (para.is_cleaned) return res.json({ content: para.content, cached: true });

  try {
    const { prev_text = '', next_text = '' } = req.body;
    const raw = await cleanParagraph(para.content, { prevText: prev_text, nextText: next_text });

    // 解析 AI 可能输出的标题前缀
    let content = raw.trim();
    let para_type = para.para_type || 'body';
    if (content.startsWith('[H1] ')) { content = content.slice(5).trim(); para_type = 'h1'; }
    else if (content.startsWith('[H2] ')) { content = content.slice(5).trim(); para_type = 'h2'; }
    else if (content.startsWith('[图表]')) { para_type = 'figure'; }

    db.prepare('UPDATE paragraphs SET content = ?, is_cleaned = 1, para_type = ? WHERE id = ?').run(content, para_type, paragraph_id);
    res.json({ content, para_type, cached: false });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ai/translate  — translate single paragraph
router.post('/translate', async (req, res) => {
  const { paragraph_id } = req.body;
  if (!paragraph_id) return res.status(400).json({ error: '缺少 paragraph_id' });

  const para = db.prepare('SELECT p.*, pp.language FROM paragraphs p JOIN papers pp ON p.paper_id = pp.id WHERE p.id = ?').get(paragraph_id);
  if (!para) return res.status(404).json({ error: '段落不存在' });
  if (para.translation_zh) return res.json({ translation_zh: para.translation_zh, cached: true });

  try {
    const translation = await ollama.translate(para.content, para.language || 'en');
    db.prepare('UPDATE paragraphs SET translation_zh = ? WHERE id = ?').run(translation, paragraph_id);
    res.json({ translation_zh: translation, cached: false });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ai/translate-batch  — translate all paragraphs of a paper (SSE)
router.post('/translate-batch', async (req, res) => {
  const { paper_id } = req.body;
  if (!paper_id) return res.status(400).json({ error: '缺少 paper_id' });

  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(paper_id);
  if (!paper) return res.status(404).json({ error: '文献不存在' });

  const paragraphs = db.prepare(
    'SELECT * FROM paragraphs WHERE paper_id = ? AND translation_zh IS NULL ORDER BY seq'
  ).all(paper_id);

  // SSE setup
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  send({ type: 'start', total: paragraphs.length });

  let done = 0;
  for (const para of paragraphs) {
    // Check if client disconnected
    if (res.writableEnded) break;
    try {
      const translation = await ollama.translate(para.content, paper.language || 'en');
      db.prepare('UPDATE paragraphs SET translation_zh = ? WHERE id = ?').run(translation, para.id);
      done++;
      send({ type: 'progress', paragraph_id: para.id, seq: para.seq, done, total: paragraphs.length });
    } catch (err) {
      send({ type: 'error', paragraph_id: para.id, seq: para.seq, error: err.message });
    }
    // Small delay to avoid hammering Ollama
    await new Promise(r => setTimeout(r, 200));
  }

  send({ type: 'done', done });
  res.end();
});

// POST /api/ai/extract-terms  — extract terms from a paper
router.post('/extract-terms', async (req, res) => {
  const { paper_id } = req.body;
  if (!paper_id) return res.status(400).json({ error: '缺少 paper_id' });

  const paragraphs = db.prepare(
    'SELECT content FROM paragraphs WHERE paper_id = ? ORDER BY seq LIMIT 30'
  ).all(paper_id);

  if (paragraphs.length === 0) return res.status(404).json({ error: '文献无段落' });

  // Use first 30 paragraphs (roughly 8000 chars) for term extraction
  const sampleText = paragraphs.map(p => p.content).join('\n\n').slice(0, 8000);

  try {
    const terms = await ollama.extractTerms(sampleText);
    const insertTerm = db.prepare(
      'INSERT OR IGNORE INTO terms (term, category, definition) VALUES (?, ?, ?)'
    );

    let added = 0;
    const results = [];
    for (const t of terms) {
      if (!t.term || !t.category) continue;
      if (!['theory', 'name', 'concept'].includes(t.category)) continue;
      const result = insertTerm.run(t.term, t.category, t.definition || null);
      if (result.changes > 0) {
        added++;
        results.push(t);
      }
    }

    res.json({ added, terms: results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ai/analyze-link  — analyze relationship between two paragraphs
router.post('/analyze-link', async (req, res) => {
  const { para_a_id, para_b_id } = req.body;
  if (!para_a_id || !para_b_id) return res.status(400).json({ error: '缺少段落 ID' });

  const paraA = db.prepare(`
    SELECT p.*, pp.title FROM paragraphs p JOIN papers pp ON p.paper_id = pp.id WHERE p.id = ?
  `).get(para_a_id);
  const paraB = db.prepare(`
    SELECT p.*, pp.title FROM paragraphs p JOIN papers pp ON p.paper_id = pp.id WHERE p.id = ?
  `).get(para_b_id);

  if (!paraA || !paraB) return res.status(404).json({ error: '段落不存在' });

  try {
    const result = await ollama.analyzeLink(paraA.content, paraB.content, paraA.title, paraB.title);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ai/research-note  — generate research note from annotations
router.post('/research-note', async (req, res) => {
  const { paper_id } = req.body;
  if (!paper_id) return res.status(400).json({ error: '缺少 paper_id' });

  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(paper_id);
  if (!paper) return res.status(404).json({ error: '文献不存在' });

  const annotations = db.prepare('SELECT * FROM annotations WHERE paper_id = ? ORDER BY created_at').all(paper_id);
  if (annotations.length === 0) return res.status(400).json({ error: '该文献暂无批注' });

  const paragraphs = db.prepare('SELECT * FROM paragraphs WHERE paper_id = ?').all(paper_id);

  try {
    const note = await ollama.generateResearchNote(paper, annotations, paragraphs);
    res.json({ note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ai/explain-word
router.post('/explain-word', async (req, res) => {
  const { word, context } = req.body;
  if (!word) return res.status(400).json({ error: '缺少 word' });
  try {
    const explanation = await explainWord(word, context || '');
    res.json({ explanation });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ai/ask
router.post('/ask', async (req, res) => {
  const { question, selected_text, paragraph_context } = req.body;
  if (!question || !selected_text) return res.status(400).json({ error: '缺少参数' });
  try {
    const answer = await askAboutText(question, selected_text, paragraph_context || '');
    res.json({ answer });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
