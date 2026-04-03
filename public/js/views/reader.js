// 阅读视图
const ReaderView = {
  async load(paperId) {
    Store.currentPaperId = paperId;
    Store.openTranslations = new Set();
    Store.focusedParaId = null;

    try {
      const [paper, paragraphs, annotations] = await Promise.all([
        API.getPaper(paperId),
        API.getParagraphs(paperId),
        API.getAnnotations(paperId)
      ]);

      Store.paragraphs = paragraphs;
      Store.annotations = annotations;

      this.renderHeader(paper);
      this.renderParagraphs(paragraphs);
      this.renderAIActions(paper);
      this.initWordTooltip();
      this.initAskBubble();

      if (Store.highlightEnabled) {
        Highlighter.applyToAll(true, Store.terms);
      }

      SidebarView.renderAnnotationsAll();
    } catch (e) {
      App.toast('加载文献失败：' + e.message, 'error');
    }
  },

  renderHeader(paper) {
    document.getElementById('paper-title').textContent = paper.title;
    const langMap = { en: '英语', it: '意大利语', fr: '法语', de: '德语' };
    const lang = langMap[paper.language] || paper.language;

    const metaEl = document.getElementById('paper-meta');
    const parts = [];
    if (paper.authors) parts.push(`<span class="meta-authors">${this._esc(paper.authors)}</span>`);
    if (paper.year)    parts.push(`<span class="meta-year">${paper.year}</span>`);
    if (paper.journal) parts.push(`<span class="meta-journal">${this._esc(paper.journal)}</span>`);
    parts.push(`<span class="meta-lang">${lang}</span>`);
    if (paper.is_ocr) parts.push('<span class="meta-ocr" title="此文献为扫描件，文字由 OCR 识别，可能含有错误">OCR 识别</span>');
    metaEl.innerHTML = parts.join('<span class="meta-sep"> · </span>');
  },

  renderAIActions(paper) {
    const el = document.getElementById('paper-ai-actions');
    el.innerHTML = `
      <button class="toolbar-btn" id="btn-translate-all">全文翻译</button>
      <button class="toolbar-btn" id="btn-extract-terms">提取术语</button>
      <button class="toolbar-btn" id="btn-gen-note">生成研究笔记</button>
      <button class="toolbar-btn" id="btn-export-paper">导出 Markdown</button>
    `;

    document.getElementById('btn-translate-all').addEventListener('click', () => this.translateAll(paper.id));
    document.getElementById('btn-extract-terms').addEventListener('click', () => this.extractTerms(paper.id));
    document.getElementById('btn-gen-note').addEventListener('click', () => this.generateNote(paper.id));
    document.getElementById('btn-export-paper').addEventListener('click', () => this.exportPaper(paper.id));
  },

  renderParagraphs(paragraphs) {
    const container = document.getElementById('paragraphs-container');
    container.innerHTML = '';

    // 创建 IntersectionObserver，段落滚动进入视图时自动清洗
    if (this._cleanObserver) this._cleanObserver.disconnect();
    this._cleanObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const block = entry.target;
        const paraId = parseInt(block.dataset.paraId);
        const para = Store.getParagraph(paraId);
        if (para && !para.is_cleaned) {
          this._cleanObserver.unobserve(block);
          this.cleanParaBlock(paraId, block);
        }
      }
    }, { rootMargin: '200px' });

    for (const para of paragraphs) {
      const block = this.createParaBlock(para);
      container.appendChild(block);
      if (!para.is_cleaned) {
        this._cleanObserver.observe(block);
      }
    }

    this.updateCleanProgress();
  },

  async cleanParaBlock(paraId, block) {
    try {
      const idx = Store.paragraphs.findIndex(p => p.id === paraId);
      const prevText = idx > 0 ? Store.paragraphs[idx - 1].content : '';
      const nextText = idx < Store.paragraphs.length - 1 ? Store.paragraphs[idx + 1].content : '';
      const result = await API.cleanParagraph(paraId, prevText, nextText);
      const para = Store.getParagraph(paraId);
      if (para) {
        para.content = result.content;
        para.is_cleaned = 1;
        para.para_type = result.para_type || para.para_type;
      }
      // 更新内容和样式
      const textEl = block.querySelector('.para-text');
      if (textEl) textEl.innerHTML = this._esc(result.content);
      if (result.para_type) block.className = this._paraClass(para);
      this.updateCleanProgress();
    } catch (e) {
      // 清洗失败静默处理，不影响阅读
    }
  },

  updateCleanProgress() {
    const total = Store.paragraphs.length;
    const cleaned = Store.paragraphs.filter(p => p.is_cleaned).length;
    const el = document.getElementById('clean-progress');
    if (!el) return;
    if (cleaned >= total) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'block';
    const pct = total > 0 ? Math.round(cleaned / total * 100) : 0;
    document.getElementById('clean-progress-bar').style.width = pct + '%';
    document.getElementById('clean-progress-label').textContent = `AI 排版清洗中：已完成 ${cleaned} / ${total} 段（${pct}%）`;
  },

  _paraClass(para) {
    if (para.para_type === 'h1') return 'para-block is-h1';
    if (para.para_type === 'h2') return 'para-block is-h2';
    if (para.para_type === 'figure' || para.content.startsWith('[图表]')) return 'para-block is-figure';
    if (para.para_type === 'image') return 'para-block is-image';
    if (para.para_type === 'meta') return 'para-block is-meta';
    return 'para-block';
  },

  createParaBlock(para) {
    const block = document.createElement('div');
    block.className = this._paraClass(para);
    block.dataset.paraId = para.id;

    const annCount = Store.getAnnotationsForPara(para.id).length;
    const hasLink = false; // loaded on demand

    // 图片段落特殊渲染
    if (para.para_type === 'image' && para.img_path) {
      block.innerHTML = `
        <div class="para-image-wrap">
          <img class="para-image" src="/paper-images/${this._esc(para.img_path)}" alt="${this._esc(para.content)}" loading="lazy">
          <div class="para-image-caption">${this._esc(para.content.replace('[图片] ', ''))}</div>
        </div>
      `;
      return block;
    }

    block.innerHTML = `
      <div class="para-main">
        <div class="para-seq">${para.seq}</div>
        <div class="para-text">${this._esc(para.content)}</div>
        <div class="para-actions">
          <button class="para-btn btn-translate-para" title="译文" data-para-id="${para.id}">译</button>
          <button class="para-btn btn-annotate ${annCount > 0 ? 'has-annotation' : ''}" title="批注" data-para-id="${para.id}">注</button>
          <button class="para-btn btn-link" title="互文" data-para-id="${para.id}">文</button>
        </div>
      </div>
      <div class="para-translation" id="trans-${para.id}">
        ${para.translation_zh ? this._esc(para.translation_zh) : ''}
      </div>
    `;

    // Click paragraph text to toggle translation
    block.querySelector('.para-text').addEventListener('click', () => {
      this.toggleTranslation(para.id, block);
    });

    // Translate button
    block.querySelector('.btn-translate-para').addEventListener('click', e => {
      e.stopPropagation();
      this.toggleTranslation(para.id, block);
    });

    // Annotate button
    block.querySelector('.btn-annotate').addEventListener('click', e => {
      e.stopPropagation();
      block.classList.add('active');
      SidebarView.renderAnnotations(para.id);
    });

    // Link button
    block.querySelector('.btn-link').addEventListener('click', e => {
      e.stopPropagation();
      block.classList.add('active');
      SidebarView.renderLinks(para.id);
    });

    return block;
  },

  toggleTranslation(paraId, block) {
    const transEl = document.getElementById(`trans-${paraId}`);
    const isOpen = Store.openTranslations.has(paraId);

    if (isOpen) {
      transEl.classList.remove('visible');
      Store.openTranslations.delete(paraId);
    } else {
      const para = Store.getParagraph(paraId);
      if (para?.translation_zh) {
        transEl.textContent = para.translation_zh;
        transEl.classList.add('visible');
        transEl.classList.remove('loading');
        Store.openTranslations.add(paraId);
      } else {
        // Request translation
        transEl.textContent = '翻译中…';
        transEl.classList.add('visible', 'loading');
        Store.openTranslations.add(paraId);
        this.fetchTranslation(paraId, transEl);
      }
    }
  },

  async fetchTranslation(paraId, transEl) {
    try {
      const result = await API.translateParagraph(paraId);
      // Update store
      const para = Store.getParagraph(paraId);
      if (para) para.translation_zh = result.translation_zh;
      transEl.textContent = result.translation_zh;
      transEl.classList.remove('loading');
    } catch (e) {
      transEl.textContent = '翻译失败：' + e.message;
      transEl.classList.remove('loading');
    }
  },

  toggleAllTranslations(enabled) {
    Store.translationAllEnabled = enabled;
    for (const para of Store.paragraphs) {
      const transEl = document.getElementById(`trans-${para.id}`);
      if (!transEl) continue;
      if (enabled) {
        if (para.translation_zh) {
          transEl.textContent = para.translation_zh;
          transEl.classList.add('visible');
          Store.openTranslations.add(para.id);
        } else if (!Store.openTranslations.has(para.id)) {
          transEl.textContent = '翻译中…';
          transEl.classList.add('visible', 'loading');
          Store.openTranslations.add(para.id);
          this.fetchTranslation(para.id, transEl);
        }
      } else {
        transEl.classList.remove('visible');
        Store.openTranslations.delete(para.id);
      }
    }
  },

  updateParaAnnotationBadge(paraId) {
    const block = document.querySelector(`.para-block[data-para-id="${paraId}"]`);
    if (!block) return;
    const btn = block.querySelector('.btn-annotate');
    const count = Store.getAnnotationsForPara(paraId).length;
    btn.classList.toggle('has-annotation', count > 0);
  },

  updateParaLinkBadge(paraId) {
    const block = document.querySelector(`.para-block[data-para-id="${paraId}"]`);
    if (!block) return;
    const btn = block.querySelector('.btn-link');
    btn.classList.add('has-link');
  },

  scrollToParagraph(paraId) {
    const block = document.querySelector(`.para-block[data-para-id="${paraId}"]`);
    if (block) {
      block.scrollIntoView({ behavior: 'smooth', block: 'center' });
      block.classList.add('active');
      setTimeout(() => block.classList.remove('active'), 2000);
    }
  },

  // ── 阅读进度保存/恢复 ──────────────────────────────
  saveProgress(paperId) {
    const pane = document.getElementById('reading-pane');
    if (!pane) return;
    localStorage.setItem(`readPos_${paperId}`, pane.scrollTop);
  },

  restoreProgress(paperId) {
    const pane = document.getElementById('reading-pane');
    if (!pane) return;
    const saved = localStorage.getItem(`readPos_${paperId}`);
    if (saved) {
      // 等 DOM 渲染完再滚动
      requestAnimationFrame(() => { pane.scrollTop = parseInt(saved, 10); });
    }
    this.initProgressTracking(pane);
  },

  initProgressTracking(pane) {
    if (this._progressHandler) pane.removeEventListener('scroll', this._progressHandler);
    const total = Store.paragraphs.length;
    const el = document.getElementById('read-progress');
    this._progressHandler = () => {
      // 找当前视口内最靠前的段落
      const blocks = document.querySelectorAll('.para-block[data-para-id]');
      let current = 0;
      for (const block of blocks) {
        const rect = block.getBoundingClientRect();
        if (rect.top < window.innerHeight * 0.6) {
          current = parseInt(block.dataset.paraId);
        } else break;
      }
      const para = Store.getParagraph(current);
      const seq = para ? para.seq : 0;
      const pct = total > 0 ? Math.round(seq / total * 100) : 0;
      if (el) el.textContent = `第 ${seq} / ${total} 段`;
      // 驱动猫咪进度条
      const fill = document.getElementById('cat-progress-fill');
      const runner = document.getElementById('cat-runner');
      const pctEl = document.getElementById('cat-progress-pct');
      if (fill) fill.style.width = pct + '%';
      if (runner) runner.style.left = `calc(${pct}% - 12px)`;
      if (pctEl) pctEl.textContent = pct + '%';
      // 100% 时换成睡觉的猫
      if (runner) runner.textContent = pct >= 100 ? '✅' : '📖';
      // 保存进度（供卡片展示用）
      if (Store.currentPaperId) {
        localStorage.setItem(`readPos_${Store.currentPaperId}`, pane.scrollTop);
        if (seq) localStorage.setItem(`readSeq_${Store.currentPaperId}`, seq);
      }
    };
    pane.addEventListener('scroll', this._progressHandler, { passive: true });
    // 初始渲染
    setTimeout(this._progressHandler, 300);
  },

  async translateAll(paperId) {
    const btn = document.getElementById('btn-translate-all');
    btn.disabled = true;
    btn.textContent = '翻译中…';

    const total = Store.paragraphs.filter(p => !p.translation_zh).length;
    if (total === 0) {
      App.toast('所有段落已有译文');
      btn.disabled = false;
      btn.textContent = '全文翻译';
      return;
    }

    App.toast(`开始翻译 ${total} 个段落…`);
    let done = 0;

    try {
      await API.translateBatch(paperId, (data) => {
        if (data.type === 'progress') {
          done = data.done;
          btn.textContent = `翻译中 ${data.done}/${data.total}`;
          // Update in-store and DOM
          const para = Store.getParagraph(data.paragraph_id);
          if (para) {
            API.getParagraphs(paperId).then(paras => {
              const updated = paras.find(p => p.id === data.paragraph_id);
              if (updated && para) para.translation_zh = updated.translation_zh;
              const transEl = document.getElementById(`trans-${data.paragraph_id}`);
              if (transEl && Store.openTranslations.has(data.paragraph_id) && updated?.translation_zh) {
                transEl.textContent = updated.translation_zh;
                transEl.classList.remove('loading');
              }
            });
          }
        }
      }, () => {
        App.toast(`翻译完成，共 ${done} 段`);
        btn.disabled = false;
        btn.textContent = '全文翻译';
        // Reload paragraphs
        API.getParagraphs(paperId).then(paras => {
          Store.paragraphs = paras;
          if (Store.translationAllEnabled) {
            this.toggleAllTranslations(true);
          }
        });
      });
    } catch (e) {
      App.toast('翻译出错：' + e.message, 'error');
      btn.disabled = false;
      btn.textContent = '全文翻译';
    }
  },

  async extractTerms(paperId) {
    const btn = document.getElementById('btn-extract-terms');
    btn.disabled = true;
    btn.textContent = '提取中…';
    try {
      const result = await API.extractTerms(paperId);
      // Reload terms
      Store.terms = await API.getTerms();
      if (Store.highlightEnabled) {
        Highlighter.applyToAll(true, Store.terms);
      }
      App.toast(`提取完成：新增 ${result.added} 个术语`);
    } catch (e) {
      App.toast('提取失败：' + e.message, 'error');
    }
    btn.disabled = false;
    btn.textContent = '提取术语';
  },

  async generateNote(paperId) {
    const btn = document.getElementById('btn-gen-note');
    btn.disabled = true;
    btn.textContent = '生成中…';
    try {
      const result = await API.generateNote(paperId);
      // Show in a modal or new window
      const win = window.open('', '_blank');
      win.document.write(`<html><head><title>研究笔记</title><style>
        body{font-family:sans-serif;max-width:800px;margin:40px auto;padding:0 20px;line-height:1.7}
        pre{background:#f5f5f5;padding:16px;border-radius:6px;overflow:auto}
        </style></head><body><pre>${result.note.replace(/</g,'&lt;')}</pre>
        <button onclick="window.print()" style="margin-top:20px">打印/保存</button>
        </body></html>`);
    } catch (e) {
      App.toast('生成失败：' + e.message, 'error');
    }
    btn.disabled = false;
    btn.textContent = '生成研究笔记';
  },

  async exportPaper(paperId) {
    try {
      const result = await API.exportPaper(paperId);
      if (result._blob) {
        const url = URL.createObjectURL(result._blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = decodeURIComponent(result._filename || 'export.md');
        a.click();
        URL.revokeObjectURL(url);
        App.toast('已导出 Markdown 文件');
      }
    } catch (e) {
      App.toast('导出失败：' + e.message, 'error');
    }
  },

  // ── 单词悬浮解释 ──
  initWordTooltip() {
    const tooltip = document.getElementById('word-tooltip');
    const termEl  = document.getElementById('word-tooltip-term');
    const bodyEl  = document.getElementById('word-tooltip-body');
    const container = document.getElementById('paragraphs-container');
    let hoverTimer = null;
    let wordCache = {};
    let currentWord = null;

    const getWordAtPoint = (x, y) => {
      const range = document.caretRangeFromPoint
        ? document.caretRangeFromPoint(x, y)
        : (document.caretPositionFromPoint
            ? (() => { const p = document.caretPositionFromPoint(x, y); if (!p) return null; const r = document.createRange(); r.setStart(p.offsetNode, p.offset); return r; })()
            : null);
      if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) return null;
      range.expand('word');
      return range.toString().trim().replace(/[^a-zA-ZÀ-ÿ\u4e00-\u9fff'-]/g, '');
    };

    const getParaContext = (target) => {
      const block = target.closest('.para-block');
      if (!block) return '';
      const paraId = parseInt(block.dataset.paraId);
      return Store.getParagraph(paraId)?.content || '';
    };

    container.addEventListener('mousemove', (e) => {
      const el = e.target.closest('.para-text');
      if (!el) { clearTimeout(hoverTimer); tooltip.classList.remove('visible'); currentWord = null; return; }

      const word = getWordAtPoint(e.clientX, e.clientY);
      if (!word || word.length < 3 || word === currentWord) return;

      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(async () => {
        currentWord = word;
        termEl.textContent = word;
        bodyEl.textContent = '解释中…';
        tooltip.style.left = Math.min(e.clientX + 12, window.innerWidth - 320) + 'px';
        tooltip.style.top  = (e.clientY + 20) + 'px';
        tooltip.classList.add('visible');

        if (wordCache[word]) { bodyEl.textContent = wordCache[word]; return; }
        try {
          const context = getParaContext(e.target);
          const result = await API.explainWord(word, context);
          wordCache[word] = result.explanation;
          if (currentWord === word) bodyEl.textContent = result.explanation;
        } catch (err) {
          if (currentWord === word) bodyEl.textContent = '解释失败';
        }
      }, 900);
    });

    container.addEventListener('mouseleave', () => {
      clearTimeout(hoverTimer);
      tooltip.classList.remove('visible');
      currentWord = null;
    });
  },

  // ── 段落追问 ──
  initAskBubble() {
    const bubble   = document.getElementById('ask-bubble');
    const bubbleBtn = document.getElementById('ask-bubble-btn');
    const panel    = document.getElementById('ask-panel');
    const closeBtn = document.getElementById('ask-panel-close');
    const selectedEl = document.getElementById('ask-panel-selected');
    const input    = document.getElementById('ask-input');
    const submit   = document.getElementById('ask-submit');
    const answerEl = document.getElementById('ask-answer');
    let selectedText = '';
    let paraContext = '';

    document.addEventListener('mouseup', (e) => {
      if (e.target.closest('#ask-panel') || e.target.closest('#ask-bubble')) return;
      const sel = window.getSelection();
      const text = sel?.toString().trim();
      if (!text || text.length < 5) { bubble.classList.remove('visible'); return; }

      const block = sel.anchorNode?.parentElement?.closest('.para-block');
      if (!block) { bubble.classList.remove('visible'); return; }

      selectedText = text;
      const paraId = parseInt(block.dataset.paraId);
      paraContext = Store.getParagraph(paraId)?.content || '';

      const rect = sel.getRangeAt(0).getBoundingClientRect();
      bubble.style.left = rect.left + rect.width / 2 - 28 + 'px';
      bubble.style.top  = rect.top - 36 + window.scrollY + 'px';
      bubble.classList.add('visible');
    });

    bubbleBtn.addEventListener('click', () => {
      bubble.classList.remove('visible');
      selectedEl.textContent = `"${selectedText.slice(0, 60)}${selectedText.length > 60 ? '…' : ''}"`;
      answerEl.textContent = '';
      answerEl.className = 'ask-answer';
      input.value = '';
      panel.classList.add('visible');
      input.focus();
    });

    closeBtn.addEventListener('click', () => panel.classList.remove('visible'));

    const doAsk = async () => {
      const q = input.value.trim();
      if (!q) return;
      submit.disabled = true;
      answerEl.textContent = '思考中…';
      answerEl.className = 'ask-answer loading';
      try {
        const result = await API.askAboutText(q, selectedText, paraContext);
        answerEl.textContent = result.answer;
        answerEl.className = 'ask-answer';
      } catch (err) {
        answerEl.textContent = '请求失败：' + err.message;
        answerEl.className = 'ask-answer';
      }
      submit.disabled = false;
    };

    submit.addEventListener('click', doAsk);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') doAsk(); });
  },

  _esc(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
};
