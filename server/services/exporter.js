const db = require('../db');

const LINK_TYPE_ZH = {
  echoes: '呼应',
  contradicts: '矛盾',
  extends: '延伸',
  exemplifies: '举例',
  questions: '质疑'
};

function exportPaperMarkdown(paperId) {
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(paperId);
  if (!paper) throw new Error('Paper not found');

  const paragraphs = db.prepare(
    'SELECT * FROM paragraphs WHERE paper_id = ? ORDER BY seq'
  ).all(paperId);

  const annotations = db.prepare(
    'SELECT a.*, p.seq as para_seq FROM annotations a JOIN paragraphs p ON a.paragraph_id = p.id WHERE a.paper_id = ? ORDER BY p.seq, a.created_at'
  ).all(paperId);

  const links = db.prepare(`
    SELECT l.*,
      pa.seq as seq_a, pa.content as content_a, pa.paper_id as paper_id_a,
      pb.seq as seq_b, pb.content as content_b, pb.paper_id as paper_id_b,
      pp_a.title as title_a, pp_b.title as title_b
    FROM links l
    JOIN paragraphs pa ON l.para_a_id = pa.id
    JOIN paragraphs pb ON l.para_b_id = pb.id
    JOIN papers pp_a ON pa.paper_id = pp_a.id
    JOIN papers pp_b ON pb.paper_id = pp_b.id
    WHERE pa.paper_id = ? OR pb.paper_id = ?
  `).all(paperId, paperId);

  const terms = db.prepare('SELECT * FROM terms ORDER BY category, term').all();

  let md = [];

  // Header
  const authors = paper.authors || '未知作者';
  const year = paper.year || '未知年份';
  md.push(`# ${paper.title}`);
  md.push(`\n**作者：** ${authors}  `);
  md.push(`**年份：** ${year}  `);
  if (paper.journal) md.push(`**期刊：** ${paper.journal}  `);
  if (paper.doi) md.push(`**DOI：** ${paper.doi}  `);
  md.push('\n---\n');

  // Paragraphs with annotations and links
  let currentHeading = null;
  for (const para of paragraphs) {
    if (para.section_heading && para.section_heading !== currentHeading) {
      currentHeading = para.section_heading;
      md.push(`\n## ${currentHeading}\n`);
    }

    md.push(`\n### 段落 ${para.seq}`);
    md.push(`\n> ${para.content}\n`);

    if (para.translation_zh) {
      md.push(`**译文：** ${para.translation_zh}\n`);
    }

    const paraAnnotations = annotations.filter(a => a.paragraph_id === para.id);
    if (paraAnnotations.length > 0) {
      md.push('**批注：**');
      for (const ann of paraAnnotations) {
        md.push(`- \`[${ann.tag}]\` ${ann.content}`);
      }
      md.push('');
    }

    const paraLinks = links.filter(l => l.para_a_id === para.id || l.para_b_id === para.id);
    if (paraLinks.length > 0) {
      md.push('**互文关联：**');
      for (const link of paraLinks) {
        const isA = link.para_a_id === para.id;
        const otherTitle = isA ? link.title_b : link.title_a;
        const otherSeq = isA ? link.seq_b : link.seq_a;
        const otherContent = isA ? link.content_b : link.content_a;
        md.push(`- \`[${LINK_TYPE_ZH[link.link_type]}]\` → 《${otherTitle}》段落${otherSeq}：「${otherContent.slice(0, 80)}…」`);
        if (link.note) md.push(`  > ${link.note}`);
      }
      md.push('');
    }
  }

  // Annotations summary
  if (annotations.length > 0) {
    md.push('\n---\n\n## 批注汇总\n');
    for (const tag of ['想法', '疑问', '关联']) {
      const tagged = annotations.filter(a => a.tag === tag);
      if (tagged.length === 0) continue;
      md.push(`### ${tag}\n`);
      for (const ann of tagged) {
        md.push(`- **段落${ann.para_seq}：** ${ann.content}`);
      }
      md.push('');
    }
  }

  // Terms glossary
  if (terms.length > 0) {
    md.push('\n---\n\n## 术语表\n');
    md.push('| 术语 | 分类 | 定义 | 来源 |');
    md.push('|------|------|------|------|');
    const catZH = { theory: '理论框架', name: '人名', concept: '核心概念' };
    for (const t of terms) {
      md.push(`| ${t.term} | ${catZH[t.category]} | ${t.definition || ''} | ${t.source_ref || ''} |`);
    }
  }

  md.push(`\n\n---\n*导出时间：${new Date().toLocaleString('zh-CN')}*\n`);

  return md.join('\n');
}

module.exports = { exportPaperMarkdown };
