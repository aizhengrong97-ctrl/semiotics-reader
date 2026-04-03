const express = require('express');
const db = require('../db');

const router = express.Router();
const VALID_TYPES = ['echoes', 'contradicts', 'extends', 'exemplifies', 'questions'];

// GET /api/paragraphs/:id/links
router.get('/paragraphs/:id/links', (req, res) => {
  const id = parseInt(req.params.id);
  const rows = db.prepare(`
    SELECT l.*,
      pa.seq as seq_a, pa.content as content_a, pa.paper_id as paper_id_a,
      pb.seq as seq_b, pb.content as content_b, pb.paper_id as paper_id_b,
      pp_a.title as title_a, pp_b.title as title_b
    FROM links l
    JOIN paragraphs pa ON l.para_a_id = pa.id
    JOIN paragraphs pb ON l.para_b_id = pb.id
    JOIN papers pp_a ON pa.paper_id = pp_a.id
    JOIN papers pp_b ON pb.paper_id = pp_b.id
    WHERE l.para_a_id = ? OR l.para_b_id = ?
    ORDER BY l.created_at DESC
  `).all(id, id);
  res.json(rows);
});

// POST /api/links
router.post('/links', (req, res) => {
  let { para_a_id, para_b_id, link_type, note } = req.body;
  if (!para_a_id || !para_b_id || !link_type) {
    return res.status(400).json({ error: '缺少必要字段' });
  }
  if (!VALID_TYPES.includes(link_type)) {
    return res.status(400).json({ error: '无效的关联类型' });
  }
  if (para_a_id === para_b_id) {
    return res.status(400).json({ error: '不能关联同一段落' });
  }
  // Ensure para_a_id < para_b_id
  if (para_a_id > para_b_id) [para_a_id, para_b_id] = [para_b_id, para_a_id];

  try {
    const result = db.prepare(
      'INSERT INTO links (para_a_id, para_b_id, link_type, note) VALUES (?, ?, ?, ?)'
    ).run(para_a_id, para_b_id, link_type, note || null);
    res.json(db.prepare('SELECT * FROM links WHERE id = ?').get(result.lastInsertRowid));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/links/:id
router.patch('/links/:id', (req, res) => {
  const { link_type, note } = req.body;
  const link = db.prepare('SELECT * FROM links WHERE id = ?').get(req.params.id);
  if (!link) return res.status(404).json({ error: '关联不存在' });
  if (link_type && !VALID_TYPES.includes(link_type)) {
    return res.status(400).json({ error: '无效的关联类型' });
  }
  db.prepare('UPDATE links SET link_type=?, note=? WHERE id=?')
    .run(link_type ?? link.link_type, note ?? link.note, req.params.id);
  res.json(db.prepare('SELECT * FROM links WHERE id = ?').get(req.params.id));
});

// DELETE /api/links/:id
router.delete('/links/:id', (req, res) => {
  const result = db.prepare('DELETE FROM links WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: '关联不存在' });
  res.json({ ok: true });
});

module.exports = router;
