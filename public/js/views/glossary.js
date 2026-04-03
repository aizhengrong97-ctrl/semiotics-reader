// 术语库视图
const GlossaryView = {
  currentFilter: 'all',

  init() {
    document.getElementById('btn-glossary').addEventListener('click', () => this.open());
    document.getElementById('btn-close-glossary').addEventListener('click', () => this.close());
    document.getElementById('btn-add-term').addEventListener('click', () => this.addTerm());
    document.getElementById('new-term').addEventListener('keydown', e => {
      if (e.key === 'Enter') this.addTerm();
    });

    // Filter tabs
    document.querySelectorAll('.glossary-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.glossary-filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentFilter = btn.dataset.cat;
        this.render();
      });
    });

    // Close on backdrop
    document.getElementById('glossary-modal').addEventListener('click', e => {
      if (e.target === document.getElementById('glossary-modal')) this.close();
    });

    // Term popup
    document.addEventListener('click', e => {
      const mark = e.target.closest('mark[data-term-id]');
      if (mark) {
        e.stopPropagation();
        this.showPopup(mark);
      } else {
        this.hidePopup();
      }
    });
  },

  async open() {
    await this.loadTerms();
    this.render();
    document.getElementById('glossary-modal').classList.add('visible');
  },

  close() {
    document.getElementById('glossary-modal').classList.remove('visible');
  },

  async loadTerms() {
    try {
      Store.terms = await API.getTerms();
    } catch (e) {
      App.toast('加载术语库失败：' + e.message, 'error');
    }
  },

  render() {
    const list = document.getElementById('terms-list');
    let terms = Store.terms;
    if (this.currentFilter !== 'all') {
      terms = terms.filter(t => t.category === this.currentFilter);
    }

    const catZH = { theory: '理论框架', name: '人名', concept: '核心概念' };

    if (terms.length === 0) {
      list.innerHTML = '<div style="text-align:center;padding:32px;color:var(--text-light);font-size:12px">暂无术语</div>';
      return;
    }

    list.innerHTML = terms.map(t => `
      <div class="term-row">
        <div class="term-name">${this._esc(t.term)}</div>
        <div class="term-cat ${t.category}">${catZH[t.category]}</div>
        <div class="term-def">${this._esc(t.definition || '')}</div>
        ${t.source_ref ? `<div style="font-size:10px;color:var(--text-light);flex-shrink:0">${this._esc(t.source_ref)}</div>` : ''}
        <div class="term-del" data-term-id="${t.id}" title="删除">×</div>
      </div>
    `).join('');

    list.querySelectorAll('.term-del').forEach(btn => {
      btn.addEventListener('click', () => this.deleteTerm(parseInt(btn.dataset.termId)));
    });
  },

  async addTerm() {
    const term = document.getElementById('new-term').value.trim();
    const category = document.getElementById('new-term-cat').value;
    const definition = document.getElementById('new-term-def').value.trim();
    if (!term) return;

    try {
      const created = await API.createTerm({ term, category, definition: definition || undefined });
      Store.terms.push(created);
      document.getElementById('new-term').value = '';
      document.getElementById('new-term-def').value = '';
      this.render();
      // Re-apply highlight if enabled
      if (Store.highlightEnabled) {
        Highlighter.applyToAll(true, Store.terms);
      }
      App.toast('已添加术语：' + term);
    } catch (e) {
      App.toast(e.message, 'error');
    }
  },

  async deleteTerm(id) {
    try {
      await API.deleteTerm(id);
      Store.terms = Store.terms.filter(t => t.id !== id);
      this.render();
      if (Store.highlightEnabled) {
        Highlighter.applyToAll(true, Store.terms);
      }
    } catch (e) {
      App.toast(e.message, 'error');
    }
  },

  showPopup(mark) {
    const termId = parseInt(mark.dataset.termId);
    const term = Store.terms.find(t => t.id === termId);
    if (!term) return;

    const catZH = { theory: '理论框架', name: '人名', concept: '核心概念' };
    const catClass = { theory: 'hl-theory', name: 'hl-name', concept: 'hl-concept' };

    const popup = document.getElementById('term-popup');
    document.getElementById('popup-term-name').textContent = term.term;
    const catEl = document.getElementById('popup-term-cat');
    catEl.textContent = catZH[term.category];
    catEl.className = 'popup-cat ' + catClass[term.category];
    document.getElementById('popup-term-def').textContent = term.definition || '（无解释）';
    document.getElementById('popup-term-ref').textContent = term.source_ref ? '来源：' + term.source_ref : '';

    const rect = mark.getBoundingClientRect();
    popup.style.left = Math.min(rect.left, window.innerWidth - 300) + 'px';
    popup.style.top = (rect.bottom + 8) + 'px';
    popup.classList.add('visible');
  },

  hidePopup() {
    document.getElementById('term-popup').classList.remove('visible');
  },

  _esc(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
};
