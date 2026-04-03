const express = require('express');
const db = require('../db');

const router = express.Router();

// GET /api/terms
router.get('/', (req, res) => {
  const { category } = req.query;
  if (category) {
    res.json(db.prepare('SELECT * FROM terms WHERE category = ? ORDER BY term').all(category));
  } else {
    res.json(db.prepare('SELECT * FROM terms ORDER BY category, term').all());
  }
});

// POST /api/terms
router.post('/', (req, res) => {
  const { term, category, definition, source_ref } = req.body;
  if (!term || !category) return res.status(400).json({ error: '缺少 term 或 category' });
  if (!['theory', 'name', 'concept'].includes(category)) {
    return res.status(400).json({ error: 'category 必须是 theory/name/concept' });
  }
  try {
    const result = db.prepare(
      'INSERT INTO terms (term, category, definition, source_ref) VALUES (?, ?, ?, ?)'
    ).run(term, category, definition || null, source_ref || null);
    res.json(db.prepare('SELECT * FROM terms WHERE id = ?').get(result.lastInsertRowid));
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: '术语已存在' });
    }
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/terms/:id
router.patch('/:id', (req, res) => {
  const { term, category, definition, source_ref } = req.body;
  const existing = db.prepare('SELECT * FROM terms WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: '术语不存在' });

  if (category && !['theory', 'name', 'concept'].includes(category)) {
    return res.status(400).json({ error: 'category 无效' });
  }

  db.prepare('UPDATE terms SET term=?, category=?, definition=?, source_ref=? WHERE id=?')
    .run(
      term ?? existing.term,
      category ?? existing.category,
      definition ?? existing.definition,
      source_ref ?? existing.source_ref,
      req.params.id
    );

  res.json(db.prepare('SELECT * FROM terms WHERE id = ?').get(req.params.id));
});

// DELETE /api/terms/:id
router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM terms WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: '术语不存在' });
  res.json({ ok: true });
});

module.exports = router;
