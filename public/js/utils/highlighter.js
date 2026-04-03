// 术语高亮工具 - 使用 DOM TreeWalker 操作文本节点
const Highlighter = {
  CAT_CLASS: {
    theory: 'hl-theory',
    name: 'hl-name',
    concept: 'hl-concept'
  },

  // 对单个元素应用高亮
  applyToElement(el, terms) {
    if (!terms || terms.length === 0) return;
    this.strip(el);

    // Build sorted term list by length descending (longest match first)
    const sorted = [...terms].sort((a, b) => b.term.length - a.term.length);

    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      textNodes.push(node);
    }

    for (const textNode of textNodes) {
      const text = textNode.textContent;
      const matches = this._findMatches(text, sorted);
      if (matches.length === 0) continue;

      const frag = document.createDocumentFragment();
      let lastIdx = 0;

      for (const { start, end, term } of matches) {
        if (start < lastIdx) continue; // skip overlapping
        if (start > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, start)));
        }
        const mark = document.createElement('mark');
        mark.className = this.CAT_CLASS[term.category] || 'hl-concept';
        mark.dataset.termId = term.id;
        mark.dataset.termName = term.term;
        mark.textContent = text.slice(start, end);
        frag.appendChild(mark);
        lastIdx = end;
      }

      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }

      textNode.parentNode.replaceChild(frag, textNode);
    }
  },

  // 移除所有高亮标记
  strip(el) {
    const marks = el.querySelectorAll('mark.hl-theory, mark.hl-name, mark.hl-concept');
    for (const mark of marks) {
      const parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
    }
    // Normalize adjacent text nodes
    el.normalize();
  },

  // 对所有段落元素批量应用/移除
  applyToAll(enabled, terms) {
    const paraTexts = document.querySelectorAll('.para-text');
    for (const el of paraTexts) {
      if (enabled) this.applyToElement(el, terms);
      else this.strip(el);
    }
  },

  _findMatches(text, terms) {
    const matches = [];
    const lower = text.toLowerCase();

    for (const term of terms) {
      const termLower = term.term.toLowerCase();
      let idx = 0;
      while (idx < lower.length) {
        const pos = lower.indexOf(termLower, idx);
        if (pos === -1) break;
        // Word boundary check (simple ASCII)
        const before = pos === 0 ? true : !/[a-zA-Z0-9_]/.test(text[pos - 1]);
        const after = pos + termLower.length >= text.length ? true : !/[a-zA-Z0-9_]/.test(text[pos + termLower.length]);
        if (before && after) {
          matches.push({ start: pos, end: pos + termLower.length, term });
        }
        idx = pos + 1;
      }
    }

    // Sort by position, remove overlaps
    matches.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
    const result = [];
    let lastEnd = -1;
    for (const m of matches) {
      if (m.start >= lastEnd) {
        result.push(m);
        lastEnd = m.end;
      }
    }
    return result;
  }
};
