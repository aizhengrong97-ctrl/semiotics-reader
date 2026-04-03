// 文献库视图
const LibraryView = {
  currentSort: 'created_at',
  currentShelf: null,
  shelves: [],
  totalCount: 0,
  filters: {},
  _contextPaperId: null,

  init() {
    document.getElementById('btn-upload').addEventListener('click', () => UploadModal.open());
    this._initSortDropdown();
    this._initFilter();
    this._initContextMenu();
    this._initEditModal();
  },

  _initSortDropdown() {
    const btn = document.getElementById('sort-dropdown-btn');
    const menu = document.getElementById('sort-dropdown-menu');
    if (!btn || !menu) return;
    const labels = { created_at:'最新导入', last_opened:'最近阅读', read_count:'阅读次数', title_asc:'标题 A-Z', title_desc:'标题 Z-A', year:'发表时间' };
    btn.addEventListener('click', e => { e.stopPropagation(); menu.style.display = menu.style.display === 'none' ? 'block' : 'none'; });
    document.addEventListener('click', () => { menu.style.display = 'none'; });
    menu.querySelectorAll('.sort-opt').forEach(opt => {
      opt.addEventListener('click', () => {
        this.currentSort = opt.dataset.sort;
        document.getElementById('sort-label').textContent = labels[this.currentSort] || opt.textContent;
        this.load();
      });
    });
  },

  _initFilter() {
    const input = document.getElementById('filter-input');
    const advBtn = document.getElementById('filter-adv-btn');
    const advPanel = document.getElementById('filter-adv-panel');
    const clearBtn = document.getElementById('filter-clear-btn');
    if (!input) return;

    let debounce;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => { this.filters.q = input.value.trim(); this.load(); }, 400);
    });
    advBtn?.addEventListener('click', () => {
      advPanel.style.display = advPanel.style.display === 'none' ? 'block' : 'none';
    });
    ['f-author','f-year-from','f-year-to','f-category'].forEach(id => {
      document.getElementById(id)?.addEventListener('change', () => this._applyAdvFilter());
    });
    document.getElementById('f-unread')?.addEventListener('change', () => this._applyAdvFilter());
    clearBtn?.addEventListener('click', () => {
      input.value = '';
      ['f-author','f-year-from','f-year-to','f-category'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
      const ur = document.getElementById('f-unread'); if (ur) ur.checked = false;
      this.filters = {};
      this.load();
    });
  },

  _applyAdvFilter() {
    this.filters = {
      q: document.getElementById('filter-input')?.value.trim(),
      author: document.getElementById('f-author')?.value.trim(),
      year_from: document.getElementById('f-year-from')?.value,
      year_to: document.getElementById('f-year-to')?.value,
      category: document.getElementById('f-category')?.value,
      unread: document.getElementById('f-unread')?.checked ? '1' : '',
    };
    this.load();
  },

  _initContextMenu() {
    const menu = document.getElementById('card-context-menu');
    if (!menu) return;
    document.addEventListener('click', () => menu.style.display = 'none');

    document.getElementById('cm-edit')?.addEventListener('click', () => {
      menu.style.display = 'none';
      if (this._contextPaperId) this.openEditModal(this._contextPaperId);
    });
    document.getElementById('cm-delete')?.addEventListener('click', () => {
      menu.style.display = 'none';
      if (this._contextPaperId) this.deletePaper(this._contextPaperId);
    });
  },

  _showContextMenu(e, paperId) {
    e.preventDefault();
    this._contextPaperId = paperId;
    const menu = document.getElementById('card-context-menu');
    if (!menu) return;

    // 填充书架子菜单
    const subList = document.getElementById('cm-shelf-list');
    if (subList) {
      if (this.shelves.length === 0) {
        subList.innerHTML = '<div class="cm-item" style="color:var(--text-light)">暂无书架</div>';
      } else {
        subList.innerHTML = this.shelves.map(s =>
          `<div class="cm-item cm-shelf-opt" data-shelf-id="${s.id}">${this._esc(s.name)}</div>`
        ).join('');
        subList.querySelectorAll('.cm-shelf-opt').forEach(opt => {
          opt.addEventListener('click', async () => {
            menu.style.display = 'none';
            await API.addToShelf(opt.dataset.shelfId, paperId);
            App.toast('已添加到书架');
            this.load();
          });
        });
      }
    }

    menu.style.display = 'block';
    const x = Math.min(e.clientX, window.innerWidth - menu.offsetWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menu.offsetHeight - 8);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
  },

  openEditModal(paperId) {
    const paper = Store.papers.find(p => p.id === paperId);
    if (!paper) return;
    const modal = document.getElementById('edit-modal');
    document.getElementById('edit-title').value = paper.title || '';
    document.getElementById('edit-authors').value = paper.authors || '';
    document.getElementById('edit-year').value = paper.year || '';
    document.getElementById('edit-journal').value = paper.journal || '';
    document.getElementById('edit-lang').value = paper.language || 'en';
    const kws = paper.keywords ? JSON.parse(paper.keywords).join(', ') : '';
    document.getElementById('edit-keywords').value = kws;
    modal._paperId = paperId;
    modal.style.display = 'flex';
  },

  _initEditModal() {
    const modal = document.getElementById('edit-modal');
    if (!modal) return;
    const close = () => { modal.style.display = 'none'; };
    document.getElementById('edit-close')?.addEventListener('click', close);
    document.getElementById('edit-cancel')?.addEventListener('click', close);
    modal.addEventListener('click', e => { if (e.target === modal) close(); });
    document.getElementById('edit-save')?.addEventListener('click', async () => {
      const paperId = modal._paperId;
      const kws = document.getElementById('edit-keywords').value
        .split(',').map(s => s.trim()).filter(Boolean);
      try {
        await API.updatePaper(paperId, {
          title:   document.getElementById('edit-title').value.trim(),
          authors: document.getElementById('edit-authors').value.trim(),
          year:    parseInt(document.getElementById('edit-year').value) || null,
          journal: document.getElementById('edit-journal').value.trim(),
          language: document.getElementById('edit-lang').value,
          keywords: JSON.stringify(kws),
        });
        close();
        this.load();
        App.toast('已保存');
      } catch(e) { App.toast(e.message, 'error'); }
    });
  },

  async load() {
    try {
      const [papers, shelves, { count }] = await Promise.all([
        API.getPapers(this.currentSort, this.currentShelf, this.filters),
        API.getShelves(),
        API.getPapersCount()
      ]);
      Store.papers = papers;
      this.shelves = shelves;
      this.totalCount = count;
      this.renderShelfSidebar();
      this.render();
    } catch (e) {
      App.toast('加载文献库失败：' + e.message, 'error');
    }
  },

  renderShelfSidebar() {
    const sidebar = document.getElementById('shelf-sidebar');
    if (!sidebar) return;
    const active = this.currentShelf;
    sidebar.innerHTML = `
      <div class="shelf-item ${!active ? 'active' : ''}" data-shelf="">全部文献 <span class="shelf-count">${this.totalCount}</span></div>
      ${this.shelves.map(s => `
        <div class="shelf-item ${active == s.id ? 'active' : ''}" data-shelf="${s.id}">
          ${this._esc(s.name)} <span class="shelf-count">${s.paper_count}</span>
          <button class="shelf-delete" data-shelf-id="${s.id}" title="删除书架">✕</button>
        </div>
      `).join('')}
      <div class="shelf-add-row">
        <input class="shelf-new-input" id="shelf-new-input" placeholder="新建书架…" maxlength="20">
        <button class="shelf-add-btn" id="shelf-add-btn">+</button>
      </div>
    `;
    sidebar.querySelectorAll('.shelf-item').forEach(item => {
      item.addEventListener('click', e => {
        if (e.target.closest('.shelf-delete')) return;
        this.currentShelf = item.dataset.shelf ? parseInt(item.dataset.shelf) : null;
        this.load();
      });
    });
    sidebar.querySelectorAll('.shelf-delete').forEach(btn => {
      btn.addEventListener('click', async e => {
        e.stopPropagation();
        if (!confirm('删除书架？文献不会被删除。')) return;
        await API.deleteShelf(btn.dataset.shelfId);
        if (this.currentShelf == btn.dataset.shelfId) this.currentShelf = null;
        this.load();
      });
    });
    document.getElementById('shelf-add-btn')?.addEventListener('click', async () => {
      const name = document.getElementById('shelf-new-input').value.trim();
      if (!name) return;
      try {
        await API.createShelf(name);
        document.getElementById('shelf-new-input').value = '';
        this.load();
      } catch (e) { App.toast(e.message, 'error'); }
    });
  },

  // 根据标题 + 类别生成丰富的 mesh 渐变背景
  _titleBackground(title, category) {
    let hash = 0;
    for (let i = 0; i < title.length; i++) hash = Math.imul(31, hash) + title.charCodeAt(i) | 0;
    const h1 = Math.abs(hash) % 360;
    const h2 = (h1 + 40) % 360;
    const h3 = (h1 + 180) % 360;
    // 三层渐变叠加形成 mesh 效果
    const bg = `
      radial-gradient(ellipse at 20% 20%, hsl(${h1},30%,82%) 0%, transparent 60%),
      radial-gradient(ellipse at 80% 80%, hsl(${h2},25%,88%) 0%, transparent 55%),
      radial-gradient(ellipse at 60% 10%, hsl(${h3},18%,92%) 0%, transparent 50%),
      linear-gradient(135deg, hsl(${h1},20%,91%) 0%, hsl(${h2},15%,95%) 100%)
    `.replace(/\s+/g, ' ').trim();
    return `background:${bg}`;
  },

  _readProgress(paperId, total) {
    if (!total) return null;
    const seq = parseInt(localStorage.getItem(`readSeq_${paperId}`) || '0', 10);
    return seq ? Math.min(Math.round(seq / total * 100), 100) : 0;
  },

  _timeAgo(ts) {
    if (!ts) return null;
    const diff = Math.floor(Date.now() / 1000) - ts;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
    if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`;
    return new Date(ts * 1000).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
  },

  renderSortBar() {
    let bar = document.getElementById('sort-bar');
    if (!bar) return;
    const sorts = [
      { key: 'created_at', label: '最新导入' },
      { key: 'last_opened', label: '最近阅读' },
      { key: 'title',       label: '标题 A-Z' },
      { key: 'year',        label: '年份' },
      { key: 'read_count',  label: '阅读次数' },
    ];
    bar.innerHTML = sorts.map(s =>
      `<button class="sort-btn ${this.currentSort === s.key ? 'active' : ''}" data-sort="${s.key}">${s.label}</button>`
    ).join('');
    bar.querySelectorAll('.sort-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.currentSort = btn.dataset.sort;
        this.load();
      });
    });
  },

  render() {
    const grid = document.getElementById('paper-grid');
    if (Store.papers.length === 0) {
      grid.innerHTML = `
        <div class="empty-library">
          <div style="font-size:32px">📚</div>
          <p>暂无文献，点击右上角「添加文献」开始</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = Store.papers.map(p => {
      const bgStyle = this._titleBackground(p.title || '', p.category || '');
      const keywords = p.keywords ? JSON.parse(p.keywords).slice(0, 4) : [];
      const isUnread = !p.last_opened_at;
      const timeAgo = this._timeAgo(p.last_opened_at);
      const pct = this._readProgress(p.id, p.para_count);

      const kwHtml = keywords.map(k =>
        `<span class="card-kw">${this._esc(k)}</span>`
      ).join('');

      const progressHtml = pct > 0 ? `
        <div class="card-progress-wrap">
          <div class="card-progress-bar" style="width:${pct}%"></div>
        </div>
        <span class="card-progress-label">${pct}%</span>
      ` : '';

      const readCount = p.read_count > 0
        ? `<span class="card-read-count" title="阅读次数">👁 ${p.read_count}</span>`
        : '';

      const catBadge = p.category
        ? `<span class="card-category">${this._esc(p.category)}</span>`
        : '';

      return `
        <div class="paper-card" data-paper-id="${p.id}">
          <div class="card-cover" style="${bgStyle}">
            ${isUnread ? '<span class="card-unread-dot" title="未读"></span>' : ''}
            ${catBadge}
            <div class="card-cover-title">${this._esc(p.title)}</div>
          </div>
          <div class="card-body">
            <div class="card-meta">${this._esc(p.authors || '未知作者')}${p.year ? ' · ' + p.year : ''}</div>
            ${kwHtml ? `<div class="card-keywords">${kwHtml}</div>` : ''}
            <div class="card-footer">
              <div class="card-read-info">
                ${progressHtml}
                ${timeAgo ? `<span class="card-time">${timeAgo}</span>` : '<span class="card-time unread">未阅读</span>'}
                ${readCount}
              </div>
              <button class="card-delete" data-paper-id="${p.id}" title="删除">✕</button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.paper-card').forEach(card => {
      card.addEventListener('click', e => {
        if (e.target.closest('.card-delete')) return;
        App.openPaper(parseInt(card.dataset.paperId));
      });
      card.addEventListener('contextmenu', e => {
        e.preventDefault();
        this._showContextMenu(e, parseInt(card.dataset.paperId));
      });
    });

    grid.querySelectorAll('.card-delete').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        this.deletePaper(parseInt(btn.dataset.paperId));
      });
    });
  },

  async deletePaper(id) {
    if (!confirm('确定删除该文献？所有批注和关联将一并删除。')) return;
    try {
      await API.deletePaper(id);
      Store.papers = Store.papers.filter(p => p.id !== id);
      this.render();
      App.toast('文献已删除');
    } catch (e) {
      App.toast(e.message, 'error');
    }
  },

  _langLabel(lang) {
    return { en: '英语', it: '意大利语', fr: '法语', de: '德语' }[lang] || lang;
  },

  _esc(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
};

// 上传模态框逻辑
const UploadModal = {
  selectedFile: null,
  currentTab: 'pdf',

  open() {
    this.selectedFile = null;
    document.getElementById('file-input').value = '';
    document.getElementById('drop-text').textContent = '点击选择 PDF 或拖拽到此处';
    document.getElementById('upload-progress').style.display = 'none';
    document.getElementById('upload-modal').classList.add('visible');
  },

  close() {
    document.getElementById('upload-modal').classList.remove('visible');
  },

  init() {
    // Tab switching
    document.querySelectorAll('.upload-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        this.currentTab = tab.dataset.uploadTab;
        document.querySelectorAll('.upload-tab').forEach(t => t.classList.toggle('active', t.dataset.uploadTab === this.currentTab));
        document.getElementById('upload-pdf').classList.toggle('active', this.currentTab === 'pdf');
        document.getElementById('upload-url').classList.toggle('active', this.currentTab === 'url');
      });
    });

    // File drop zone
    const dropZone = document.getElementById('drop-zone');
    dropZone.addEventListener('click', () => document.getElementById('file-input').click());
    dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', e => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      const file = e.dataTransfer.files[0];
      if (file) this.setFile(file);
    });

    document.getElementById('file-input').addEventListener('change', e => {
      if (e.target.files[0]) this.setFile(e.target.files[0]);
    });

    document.getElementById('btn-cancel-upload').addEventListener('click', () => this.close());
    document.getElementById('btn-confirm-upload').addEventListener('click', () => this.submit());
    document.getElementById('upload-modal').addEventListener('click', e => {
      if (e.target === document.getElementById('upload-modal')) this.close();
    });
  },

  setFile(file) {
    this.selectedFile = file;
    document.getElementById('drop-text').textContent = `已选择：${file.name}`;
    // 用 placeholder 提示文件名，不预填 value，让服务端 AI 自动识别标题
    document.getElementById('pdf-title').placeholder = file.name.replace(/\.pdf$/i, '');
  },

  async submit() {
    const btn = document.getElementById('btn-confirm-upload');
    btn.disabled = true;
    const progressEl = document.getElementById('upload-progress');
    const progressBar = progressEl.querySelector('.progress-bar');
    const statusEl = document.getElementById('upload-status');

    try {
      if (this.currentTab === 'pdf') {
        if (!this.selectedFile) { App.toast('请选择 PDF 文件', 'error'); btn.disabled = false; return; }

        progressEl.style.display = 'block';
        progressBar.style.width = '20%';
        statusEl.textContent = '解析 PDF…';

        const fd = new FormData();
        fd.append('file', this.selectedFile);
        fd.append('title', document.getElementById('pdf-title').value.trim());
        fd.append('authors', document.getElementById('pdf-authors').value.trim());
        fd.append('year', document.getElementById('pdf-year').value.trim());
        fd.append('journal', document.getElementById('pdf-journal').value.trim());
        fd.append('language', document.getElementById('pdf-lang').value);

        progressBar.style.width = '50%';
        statusEl.textContent = 'AI 识别标题与作者，清洗首页文本…';
        const result = await API.uploadPdf(fd);
        progressBar.style.width = '100%';
        statusEl.textContent = `导入成功：${result.paragraphCount} 个段落`;

        Store.papers.unshift(result.paper);
        LibraryView.render();
        setTimeout(() => { this.close(); App.toast(`已导入：${result.paper.title}`); }, 800);

      } else {
        const url = document.getElementById('url-input').value.trim();
        if (!url) { App.toast('请输入网页链接', 'error'); btn.disabled = false; return; }

        progressEl.style.display = 'block';
        progressBar.style.width = '50%';
        statusEl.textContent = '抓取网页…';

        const result = await API.importUrl({
          url,
          title: document.getElementById('url-title').value.trim() || url,
          authors: document.getElementById('url-authors').value.trim(),
          year: document.getElementById('url-year').value.trim(),
          language: document.getElementById('url-lang').value
        });

        progressBar.style.width = '100%';
        statusEl.textContent = `导入成功：${result.paragraphCount} 个段落`;
        Store.papers.unshift(result.paper);
        LibraryView.render();
        setTimeout(() => { this.close(); App.toast(`已导入：${result.paper.title}`); }, 800);
      }
    } catch (e) {
      App.toast('导入失败：' + e.message, 'error');
      progressEl.style.display = 'none';
    }
    btn.disabled = false;
  }
};
