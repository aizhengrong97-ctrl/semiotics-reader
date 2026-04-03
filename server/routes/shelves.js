const express = require('express');
const db = require('../db');
const router = express.Router();

// GET /api/shelves
router.get('/', (req, res) => {
  const shelves = db.prepare(`
    SELECT s.*, COUNT(sp.paper_id) AS paper_count
    FROM shelves s
    LEFT JOIN shelf_papers sp ON sp.shelf_id = s.id
    GROUP BY s.id ORDER BY s.name
  `).all();
  res.json(shelves);
});

// POST /api/shelves
router.post('/', (req, res) => {
  const { name } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: '书架名不能为空' });
  try {
    const r = db.prepare('INSERT INTO shelves (name) VALUES (?)').run(name.trim());
    res.json(db.prepare('SELECT * FROM shelves WHERE id = ?').get(r.lastInsertRowid));
  } catch (e) {
    res.status(400).json({ error: '书架名已存在' });
  }
});

// DELETE /api/shelves/:id
router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM shelves WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// PUT /api/shelves/:id/papers/:paperId
router.put('/:id/papers/:paperId', (req, res) => {
  try {
    db.prepare('INSERT OR IGNORE INTO shelf_papers (shelf_id, paper_id) VALUES (?, ?)').run(req.params.id, req.params.paperId);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// DELETE /api/shelves/:id/papers/:paperId
router.delete('/:id/papers/:paperId', (req, res) => {
  db.prepare('DELETE FROM shelf_papers WHERE shelf_id = ? AND paper_id = ?').run(req.params.id, req.params.paperId);
  res.json({ ok: true });
});

// GET /api/shelves/paper/:paperId  — 获取某文章所在书架列表
router.get('/paper/:paperId', (req, res) => {
  const shelves = db.prepare(`
    SELECT s.* FROM shelves s
    JOIN shelf_papers sp ON sp.shelf_id = s.id
    WHERE sp.paper_id = ?
  `).all(req.params.paperId);
  res.json(shelves);
});

module.exports = router;
