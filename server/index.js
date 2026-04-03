require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const express = require('express');
const path = require('path');

// Initialize DB first (creates tables if needed)
require('./db');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));
// 为提取的 PDF 图片提供静态服务
const paperImagesDir = path.join(__dirname, '..', 'data', 'paper_images');
const fs = require('fs');
if (!fs.existsSync(paperImagesDir)) fs.mkdirSync(paperImagesDir, { recursive: true });
app.use('/paper-images', express.static(paperImagesDir));

// Each router is mounted at /api and uses full sub-paths internally
const papersRouter    = require('./routes/papers');
const paragraphsRouter = require('./routes/paragraphs');
const annotationsRouter = require('./routes/annotations');
const termsRouter     = require('./routes/terms');
const linksRouter     = require('./routes/links');
const aiRouter        = require('./routes/ai');
const shelvesRouter   = require('./routes/shelves');

app.use('/api/papers',      papersRouter);       // /api/papers, /api/papers/:id, /api/papers/upload
app.use('/api',             paragraphsRouter);    // /api/papers/:id/paragraphs, /api/paragraphs/:id
app.use('/api',             annotationsRouter);   // /api/papers/:id/annotations, /api/paragraphs/:id/annotations, /api/annotations, /api/papers/:id/export
app.use('/api/terms',       termsRouter);
app.use('/api',             linksRouter);         // /api/paragraphs/:id/links, /api/links
app.use('/api/ai',          aiRouter);
app.use('/api/shelves',     shelvesRouter);

// Error handler
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.message || '服务器错误' });
});

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n符号学文献助读工具已启动`);
  console.log(`访问地址：http://localhost:${PORT}\n`);
});
