// 右侧边栏：批注 + 互文关联
const SidebarView = {
  editingAnnotationId: null,
  linkFormParaId: null,
  pendingLinkParaId: null,  // selecting a target paragraph for link

  init() {
    document.querySelectorAll('.sidebar-tab').forEach(tab => {
      tab.addEventListener('click', () => this.switchTab(tab.dataset.tab));
    });
  },

  switchTab(tab) {
    Store.activeSidebarTab = tab;
    document.querySelectorAll('.sidebar-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    document.getElementById('sidebar-annotations').style.display = tab === 'annotations' ? '' : 'none';
    document.getElementById('sidebar-links').style.display = tab === 'links' ? '' : 'none';
  },

  // ── 批注 ──────────────────────────────────────────────

  renderAnnotations(paraId) {
    const container = document.getElementById('sidebar-annotations');
    const anns = Store.getAnnotationsForPara(paraId);
    Store.focusedParaId = paraId;

    let html = `
      <div class="annotation-form" id="ann-form">
        <div class="ann-form-para">为段落 ${Store.getParagraph(paraId)?.seq} 添加批注</div>
        <div class="ann-tags-row">
          ${['想法','疑问','关联'].map(t =>
            `<button class="ann-tag-btn ${t}" data-tag="${t}">${t}</button>`
          ).join('')}
        </div>
        <textarea class="ann-textarea" id="ann-input" placeholder="输入批注内容..."></textarea>
        <div class="ann-form-actions">
          <button class="btn-sm" id="ann-cancel">取消</button>
          <button class="btn-sm primary" id="ann-submit">保存</button>
        </div>
      </div>
    `;

    html += this._renderAnnotationList(anns, true);
    container.innerHTML = html;

    let selectedTag = '想法';
    container.querySelectorAll('.ann-tag-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedTag = btn.dataset.tag;
        container.querySelectorAll('.ann-tag-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
      });
    });
    container.querySelector('.ann-tag-btn').classList.add('selected');

    document.getElementById('ann-cancel').addEventListener('click', () => this.renderAnnotationsAll());
    document.getElementById('ann-submit').addEventListener('click', async () => {
      const content = document.getElementById('ann-input').value.trim();
      if (!content) return;
      try {
        const ann = await API.createAnnotation({
          paragraph_id: paraId,
          paper_id: Store.currentPaperId,
          tag: selectedTag,
          content
        });
        Store.annotations.push(ann);
        ReaderView.updateParaAnnotationBadge(paraId);
        this.renderAnnotationsAll();
        App.toast('批注已保存');
      } catch (e) {
        App.toast(e.message, 'error');
      }
    });

    this.bindAnnotationActions(container);
    this.switchTab('annotations');
  },

  renderAnnotationsAll() {
    const container = document.getElementById('sidebar-annotations');
    const anns = Store.annotations.slice().sort((a, b) => a.para_seq - b.para_seq || a.created_at - b.created_at);

    if (anns.length === 0) {
      container.innerHTML = '<div class="sidebar-empty">点击段落右侧的批注按钮添加批注</div>';
      return;
    }

    container.innerHTML = this._renderAnnotationList(anns, false);
    this.bindAnnotationActions(container);
  },

  _renderAnnotationList(anns, isPara) {
    if (anns.length === 0 && isPara) return '';
    if (anns.length === 0) return '';

    return anns.map(a => `
      <div class="annotation-item" data-ann-id="${a.id}">
        <div class="ann-header">
          <span class="ann-tag ${a.tag}">${a.tag}</span>
          <span class="ann-para-ref">段落 ${a.para_seq || Store.getParagraph(a.paragraph_id)?.seq || '?'}</span>
        </div>
        <div class="ann-content" id="ann-content-${a.id}">${this._esc(a.content)}</div>
        <div class="ann-actions">
          <button class="ann-action-btn edit" data-ann-id="${a.id}">编辑</button>
          <button class="ann-action-btn delete" data-ann-id="${a.id}">删除</button>
        </div>
      </div>
    `).join('');
  },

  bindAnnotationActions(container) {
    container.querySelectorAll('.ann-action-btn.delete').forEach(btn => {
      btn.addEventListener('click', () => this.deleteAnnotation(parseInt(btn.dataset.annId)));
    });
    container.querySelectorAll('.ann-action-btn.edit').forEach(btn => {
      btn.addEventListener('click', () => this.editAnnotation(parseInt(btn.dataset.annId)));
    });
  },

  async deleteAnnotation(id) {
    try {
      await API.deleteAnnotation(id);
      Store.annotations = Store.annotations.filter(a => a.id !== id);
      const ann = Store.annotations.find(a => a.id === id);
      if (ann) ReaderView.updateParaAnnotationBadge(ann.paragraph_id);
      this.renderAnnotationsAll();
      App.toast('批注已删除');
    } catch (e) {
      App.toast(e.message, 'error');
    }
  },

  editAnnotation(id) {
    const ann = Store.annotations.find(a => a.id === id);
    if (!ann) return;
    const item = document.querySelector(`.annotation-item[data-ann-id="${id}"]`);
    if (!item) return;

    const contentEl = item.querySelector('.ann-content');
    const actionsEl = item.querySelector('.ann-actions');
    const originalContent = ann.content;

    contentEl.innerHTML = `<textarea class="ann-textarea" style="margin-top:6px">${this._esc(originalContent)}</textarea>`;
    actionsEl.innerHTML = `
      <button class="ann-action-btn" data-action="cancel">取消</button>
      <button class="ann-action-btn edit" data-action="save">保存</button>
    `;

    actionsEl.querySelector('[data-action="cancel"]').addEventListener('click', () => this.renderAnnotationsAll());
    actionsEl.querySelector('[data-action="save"]').addEventListener('click', async () => {
      const newContent = item.querySelector('textarea').value.trim();
      if (!newContent) return;
      try {
        const updated = await API.updateAnnotation(id, { content: newContent });
        const idx = Store.annotations.findIndex(a => a.id === id);
        if (idx !== -1) Store.annotations[idx] = { ...Store.annotations[idx], ...updated };
        this.renderAnnotationsAll();
        App.toast('批注已更新');
      } catch (e) {
        App.toast(e.message, 'error');
      }
    });
  },

  // ── 互文关联 ──────────────────────────────────────────

  async renderLinks(paraId) {
    this.switchTab('links');
    const container = document.getElementById('sidebar-links');
    container.innerHTML = '<div style="font-size:11px;color:var(--text-muted);padding:16px">加载中…</div>';

    try {
      const links = await API.getParagraphLinks(paraId);
      Store.links[paraId] = links;
      this._renderLinksContent(paraId, links);
    } catch (e) {
      container.innerHTML = `<div class="sidebar-empty">加载失败：${e.message}</div>`;
    }
  },

  _renderLinksContent(paraId, links) {
    const container = document.getElementById('sidebar-links');
    const LINK_ZH = { echoes:'呼应', contradicts:'矛盾', extends:'延伸', exemplifies:'举例', questions:'质疑' };
    const para = Store.getParagraph(paraId);

    let html = `
      <div class="link-form" id="link-form">
        <div style="font-size:10px;color:var(--green);margin-bottom:8px">为段落 ${para?.seq} 创建互文关联</div>
        <label>目标文献</label>
        <select id="link-target-paper">
          ${Store.papers.filter(p => p.id !== Store.currentPaperId).map(p =>
            `<option value="${p.id}">${this._esc(p.title.slice(0,40))}</option>`
          ).join('')}
          <option value="${Store.currentPaperId}">（当前文献）</option>
        </select>
        <label>目标段落序号</label>
        <input type="number" id="link-target-seq" placeholder="如 12" min="1">
        <label>关联类型</label>
        <select id="link-type-select">
          ${Object.entries(LINK_ZH).map(([v,l]) => `<option value="${v}">${l}</option>`).join('')}
        </select>
        <label>说明（可选）</label>
        <textarea id="link-note" placeholder="简短说明关联原因…" style="height:50px"></textarea>
        <div style="display:flex;gap:6px;justify-content:space-between;margin-top:4px">
          <button class="btn-sm" id="btn-ai-link" title="用 AI 分析关系">AI 分析</button>
          <div style="display:flex;gap:6px">
            <button class="btn-sm" id="link-cancel">取消</button>
            <button class="btn-sm primary" id="link-submit">保存</button>
          </div>
        </div>
      </div>
    `;

    html += links.map(l => {
      const isA = l.para_a_id === paraId;
      const otherTitle = isA ? l.title_b : l.title_a;
      const otherSeq = isA ? l.seq_b : l.seq_a;
      const otherContent = isA ? l.content_b : l.content_a;
      const otherParaId = isA ? l.para_b_id : l.para_a_id;
      const otherPaperId = isA ? l.paper_id_b : l.paper_id_a;
      return `
        <div class="link-item" data-link-id="${l.id}" data-paper-id="${otherPaperId}" data-para-id="${otherParaId}">
          <div class="link-header">
            <span class="link-type ${l.link_type}">${LINK_ZH[l.link_type]}</span>
            <span class="link-paper">《${this._esc(otherTitle?.slice(0,30) || '?')}》 §${otherSeq}</span>
          </div>
          <div class="link-excerpt">${this._esc(otherContent?.slice(0,120) || '')}…</div>
          ${l.note ? `<div class="link-note">${this._esc(l.note)}</div>` : ''}
          <div class="link-actions">
            <button class="ann-action-btn delete" data-link-id="${l.id}">删除</button>
          </div>
        </div>
      `;
    }).join('');

    if (links.length === 0) {
      html += '<div style="font-size:11px;color:var(--text-light);text-align:center;padding:16px">暂无互文关联</div>';
    }

    container.innerHTML = html;

    // Link form events
    document.getElementById('link-cancel').addEventListener('click', () => {
      container.innerHTML = '<div class="sidebar-empty">点击段落右侧的互文按钮建立关联</div>';
    });

    document.getElementById('link-submit').addEventListener('click', () => this.saveLink(paraId));
    document.getElementById('btn-ai-link').addEventListener('click', () => this.aiAnalyzeLink(paraId));

    // Jump to linked paragraph
    container.querySelectorAll('.link-item').forEach(item => {
      item.addEventListener('click', e => {
        if (e.target.closest('.link-actions')) return;
        const targetPaperId = parseInt(item.dataset.paperId);
        const targetParaId = parseInt(item.dataset.paraId);
        if (targetPaperId === Store.currentPaperId) {
          ReaderView.scrollToParagraph(targetParaId);
        } else {
          App.toast('跳转到其他文献功能：请先切换文献');
        }
      });
    });

    container.querySelectorAll('.ann-action-btn.delete[data-link-id]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        this.deleteLink(parseInt(btn.dataset.linkId), paraId);
      });
    });
  },

  async saveLink(paraId) {
    const targetPaperId = parseInt(document.getElementById('link-target-paper').value);
    const targetSeq = parseInt(document.getElementById('link-target-seq').value);
    const linkType = document.getElementById('link-type-select').value;
    const note = document.getElementById('link-note').value.trim();

    if (!targetSeq) { App.toast('请输入目标段落序号', 'error'); return; }

    try {
      // Find target paragraph id
      let targetParas;
      if (targetPaperId === Store.currentPaperId) {
        targetParas = Store.paragraphs;
      } else {
        targetParas = await API.getParagraphs(targetPaperId);
      }
      const targetPara = targetParas.find(p => p.seq === targetSeq);
      if (!targetPara) { App.toast('段落序号不存在', 'error'); return; }

      await API.createLink({ para_a_id: paraId, para_b_id: targetPara.id, link_type: linkType, note: note || undefined });
      await this.renderLinks(paraId);
      ReaderView.updateParaLinkBadge(paraId);
      App.toast('互文关联已创建');
    } catch (e) {
      App.toast(e.message, 'error');
    }
  },

  async aiAnalyzeLink(paraId) {
    const targetPaperId = parseInt(document.getElementById('link-target-paper').value);
    const targetSeq = parseInt(document.getElementById('link-target-seq').value);
    if (!targetSeq) { App.toast('请先填写目标段落序号', 'error'); return; }

    try {
      let targetParas = targetPaperId === Store.currentPaperId
        ? Store.paragraphs
        : await API.getParagraphs(targetPaperId);
      const targetPara = targetParas.find(p => p.seq === targetSeq);
      if (!targetPara) { App.toast('段落不存在', 'error'); return; }

      App.toast('AI 分析中…');
      const result = await API.analyzeLink(paraId, targetPara.id);
      document.getElementById('link-type-select').value = result.link_type;
      document.getElementById('link-note').value = result.note || '';
      App.toast('AI 分析完成');
    } catch (e) {
      App.toast('AI 分析失败：' + e.message, 'error');
    }
  },

  async deleteLink(id, paraId) {
    try {
      await API.deleteLink(id);
      await this.renderLinks(paraId);
      ReaderView.updateParaLinkBadge(paraId);
      App.toast('关联已删除');
    } catch (e) {
      App.toast(e.message, 'error');
    }
  },

  _esc(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
};
