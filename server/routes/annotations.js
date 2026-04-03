const express = require('express');
const db = require('../db');
const { exportPaperMarkdown } = require('../services/exporter');

const router = express.Router();

// GET /api/papers/:id/annotations
router.get('/papers/:id/annotations', (req, res) => {
  const rows = db.prepare(`
    SELECT a.*, p.seq as para_seq, p.content as para_content
    FROM annotations a
    JOIN paragraphs p ON a.paragraph_id = p.id
    WHERE a.paper_id = ?
    ORDER BY p.seq, a.created_at
  `).all(req.params.id);
  res.json(rows);
});

// GET /api/papers/:id/export
router.get('/papers/:id/export', (req, res) => {
  try {
    const md = exportPaperMarkdown(req.params.id);
    const paper = db.prepare('SELECT title FROM papers WHERE id = ?').get(req.params.id);
    const filename = `${(paper?.title || 'export').replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, '_')}.md`;
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(md);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/paragraphs/:id/annotations
router.get('/paragraphs/:id/annotations', (req, res) => {
  const rows = db.prepare(
    'SELECT * FROM annotations WHERE paragraph_id = ? ORDER BY created_at'
  ).all(req.params.id);
  res.json(rows);
});

// GET /api/annotations
router.get('/annotations', (req, res) => {
  const { tag, paper_id } = req.query;
  let sql = `SELECT a.*, p.seq as para_seq, pp.title as paper_title
             FROM annotations a
             JOIN paragraphs p ON a.paragraph_id = p.id
             JOIN papers pp ON a.paper_id = pp.id
             WHERE 1=1`;
  const params = [];
  if (tag) { sql += ' AND a.tag = ?'; params.push(tag); }
  if (paper_id) { sql += ' AND a.paper_id = ?'; params.push(paper_id); }
  sql += ' ORDER BY a.created_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// POST /api/annotations
router.post('/annotations', (req, res) => {
  const { paragraph_id, paper_id, tag, content } = req.body;
  if (!paragraph_id || !paper_id || !tag || !content) {
    return res.status(400).json({ error: '缺少必要字段' });
  }
  if (!['想法', '疑问', '关联'].includes(tag)) {
    return res.status(400).json({ error: '标签必须是：想法、疑问、关联' });
  }
  const result = db.prepare(
    'INSERT INTO annotations (paragraph_id, paper_id, tag, content) VALUES (?, ?, ?, ?)'
  ).run(paragraph_id, paper_id, tag, content);
  res.json(db.prepare('SELECT * FROM annotations WHERE id = ?').get(result.lastInsertRowid));
});

// PATCH /api/annotations/:id
router.patch('/annotations/:id', (req, res) => {
  const { tag, content } = req.body;
  const ann = db.prepare('SELECT * FROM annotations WHERE id = ?').get(req.params.id);
  if (!ann) return res.status(404).json({ error: '批注不存在' });
  if (tag && !['想法', '疑问', '关联'].includes(tag)) {
    return res.status(400).json({ error: '标签无效' });
  }
  db.prepare('UPDATE annotations SET tag=?, content=?, updated_at=unixepoch() WHERE id=?')
    .run(tag ?? ann.tag, content ?? ann.content, req.params.id);
  res.json(db.prepare('SELECT * FROM annotations WHERE id = ?').get(req.params.id));
});

// DELETE /api/annotations/:id
router.delete('/annotations/:id', (req, res) => {
  const result = db.prepare('DELETE FROM annotations WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: '批注不存在' });
  res.json({ ok: true });
});

module.exports = router;
