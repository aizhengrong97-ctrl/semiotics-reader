const express = require('express');
const db = require('../db');

const router = express.Router();

// GET /api/papers/:id/paragraphs
router.get('/papers/:id/paragraphs', (req, res) => {
  const paragraphs = db.prepare(
    'SELECT * FROM paragraphs WHERE paper_id = ? ORDER BY seq'
  ).all(req.params.id);
  res.json(paragraphs);
});

// GET /api/paragraphs/:id
router.get('/paragraphs/:id', (req, res) => {
  const para = db.prepare('SELECT * FROM paragraphs WHERE id = ?').get(req.params.id);
  if (!para) return res.status(404).json({ error: '段落不存在' });
  res.json(para);
});

// PATCH /api/paragraphs/:id/translation
router.patch('/paragraphs/:id/translation', (req, res) => {
  const { translation_zh } = req.body;
  if (!translation_zh) return res.status(400).json({ error: '缺少 translation_zh' });

  const para = db.prepare('SELECT id FROM paragraphs WHERE id = ?').get(req.params.id);
  if (!para) return res.status(404).json({ error: '段落不存在' });

  db.prepare('UPDATE paragraphs SET translation_zh = ? WHERE id = ?')
    .run(translation_zh, req.params.id);

  res.json({ ok: true });
});

module.exports = router;
