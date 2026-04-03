// 主应用入口
const App = {
  async init() {
    // Init sub-views
    LibraryView.init();
    UploadModal.init();
    SidebarView.init();
    GlossaryView.init();

    // Toolbar events
    document.getElementById('btn-home').addEventListener('click', () => this.showLibrary());
    document.getElementById('btn-back').addEventListener('click', () => this.showLibrary());

    document.getElementById('toggle-highlight').addEventListener('click', () => {
      Store.highlightEnabled = !Store.highlightEnabled;
      document.getElementById('toggle-highlight').classList.toggle('active', Store.highlightEnabled);
      Highlighter.applyToAll(Store.highlightEnabled, Store.terms);
    });

    document.getElementById('toggle-translation').addEventListener('click', () => {
      Store.translationAllEnabled = !Store.translationAllEnabled;
      document.getElementById('toggle-translation').classList.toggle('active', Store.translationAllEnabled);
      if (Store.currentPaperId) ReaderView.toggleAllTranslations(Store.translationAllEnabled);
    });

    document.getElementById('btn-summary').addEventListener('click', () => this.showSummary());

    // 黑夜模式
    const darkBtn = document.getElementById('btn-darkmode');
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    darkBtn?.addEventListener('click', () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (isDark) {
        document.documentElement.removeAttribute('data-theme');
        localStorage.setItem('theme', 'light');
      } else {
        document.documentElement.setAttribute('data-theme', 'dark');
        localStorage.setItem('theme', 'dark');
      }
    });

    // Summary view
    document.querySelectorAll('.filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.loadSummary(btn.dataset.tag);
      });
    });

    document.getElementById('btn-export-all').addEventListener('click', () => {
      if (Store.currentPaperId) ReaderView.exportPaper(Store.currentPaperId);
      else this.toast('请先打开一篇文献', 'error');
    });

    // Load terms globally
    try { Store.terms = await API.getTerms(); } catch {}

    // Check AI status
    this.checkAI();
    setInterval(() => this.checkAI(), 30000);

    // 浏览器后退键
    window.addEventListener('popstate', (e) => {
      if (e.state?.view === 'reader' && e.state.paperId) {
        this._openPaperInternal(e.state.paperId);
      } else {
        this._showLibraryInternal();
      }
    });

    // Show library
    await LibraryView.load();
    history.replaceState({ view: 'library' }, '', location.href);
    this.showView('library');
  },

  async checkAI() {
    const el = document.getElementById('ai-status');
    try {
      const status = await API.getAIStatus();
      if (status.running) {
        el.textContent = `AI: ${status.model}`;
        el.className = 'ok';
      } else {
        el.textContent = 'Ollama 未运行';
        el.className = 'error';
      }
    } catch {
      el.textContent = 'AI 未连接';
      el.className = '';
    }
  },

  showView(name) {
    document.getElementById('library-view').classList.toggle('active', name === 'library');
    document.getElementById('reader-view').classList.toggle('active', name === 'reader');
    document.getElementById('summary-view').classList.toggle('active', name === 'summary');
    // 阅读器专属工具组
    const readerGroup = document.getElementById('toolbar-reader-group');
    readerGroup.style.display = name === 'reader' ? 'flex' : 'none';
    // 添加文献按钮只在文献库显示
    document.getElementById('btn-upload').style.display = name === 'library' ? '' : 'none';
    // 进度只在阅读视图显示
    document.getElementById('read-progress').style.display = name === 'reader' ? '' : 'none';
  },

  showLibrary() {
    history.pushState({ view: 'library' }, '', location.pathname);
    this._showLibraryInternal();
  },

  _showLibraryInternal() {
    if (Store.currentPaperId) ReaderView.saveProgress(Store.currentPaperId);
    Store.currentPaperId = null;
    this.showView('library');
    LibraryView.load();
  },

  async openPaper(paperId) {
    history.pushState({ view: 'reader', paperId }, '', `${location.pathname}#paper-${paperId}`);
    await this._openPaperInternal(paperId);
  },

  async _openPaperInternal(paperId) {
    this.showView('reader');
    await ReaderView.load(paperId);
    ReaderView.restoreProgress(paperId);
    API.openPaper(paperId).catch(() => {});
    const p = Store.papers.find(x => x.id === paperId);
    if (p) { p.last_opened_at = Math.floor(Date.now() / 1000); p.read_count = (p.read_count || 0) + 1; }
  },

  async showSummary() {
    this.showView('summary');
    await this.loadSummary('');
  },

  async loadSummary(tag) {
    const list = document.getElementById('summary-list');
    list.innerHTML = '<div style="color:var(--text-muted);font-size:12px;padding:16px">加载中…</div>';

    try {
      const params = {};
      if (tag) params.tag = tag;
      if (Store.currentPaperId) params.paper_id = Store.currentPaperId;
      const annotations = await API.getAllAnnotations(params);

      if (annotations.length === 0) {
        list.innerHTML = '<div style="text-align:center;padding:60px;color:var(--text-muted);font-size:13px">暂无批注</div>';
        return;
      }

      const esc = s => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

      list.innerHTML = annotations.map(a => `
        <div class="summary-item">
          <div class="si-header">
            <span class="ann-tag ${a.tag}">${a.tag}</span>
            <span style="font-size:11px;color:var(--text-muted)">${esc(a.paper_title)}</span>
          </div>
          <div class="si-content">${esc(a.content)}</div>
          <div class="si-ref" data-paper-id="${a.paper_id}" data-para-id="${a.paragraph_id}">
            段落 ${a.para_seq} · 点击跳转
          </div>
        </div>
      `).join('');

      list.querySelectorAll('.si-ref').forEach(ref => {
        ref.addEventListener('click', () => {
          const paperId = parseInt(ref.dataset.paperId);
          const paraId = parseInt(ref.dataset.paraId);
          App.openPaper(paperId).then(() => ReaderView.scrollToParagraph(paraId));
        });
      });
    } catch (e) {
      list.innerHTML = `<div style="color:var(--text-muted);padding:16px">加载失败：${e.message}</div>`;
    }
  },

  toast(msg, type) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.style.background = type === 'error' ? '#dc2626' : '#1a1a1a';
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }
};

document.addEventListener('DOMContentLoaded', () => App.init());
