// API 层 - 所有 fetch 调用封装
const API = {
  async _req(method, path, body, isFormData) {
    const opts = { method };
    if (body) {
      if (isFormData) {
        opts.body = body;
      } else {
        opts.headers = { 'Content-Type': 'application/json' };
        opts.body = JSON.stringify(body);
      }
    }
    const res = await fetch('/api' + path, opts);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || res.statusText);
    }
    // For binary/text responses (export)
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/markdown') || ct.includes('text/plain')) {
      return { _blob: await res.blob(), _filename: (res.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/)?.[1] };
    }
    return res.json();
  },

  // Papers
  getPapers: (sort, shelf, filters = {}) => {
    const q = new URLSearchParams();
    if (sort && sort !== 'created_at') q.set('sort', sort);
    if (shelf) q.set('shelf', shelf);
    Object.entries(filters).forEach(([k, v]) => { if (v !== '' && v != null) q.set(k, v); });
    return API._req('GET', `/papers${q.toString() ? '?' + q : ''}`);
  },
  getPapersCount: () => API._req('GET', '/papers/count'),
  getPaper: id => API._req('GET', `/papers/${id}`),
  uploadPdf: formData => API._req('POST', '/papers/upload', formData, true),
  importUrl: body => API._req('POST', '/papers/url', body),
  updatePaper: (id, body) => API._req('PATCH', `/papers/${id}`, body),
  deletePaper: id => API._req('DELETE', `/papers/${id}`),
  openPaper: id => API._req('POST', `/papers/${id}/open`),

  // Shelves
  getShelves: () => API._req('GET', '/shelves'),
  createShelf: name => API._req('POST', '/shelves', { name }),
  deleteShelf: id => API._req('DELETE', `/shelves/${id}`),
  addToShelf: (shelfId, paperId) => API._req('PUT', `/shelves/${shelfId}/papers/${paperId}`),
  removeFromShelf: (shelfId, paperId) => API._req('DELETE', `/shelves/${shelfId}/papers/${paperId}`),
  getPaperShelves: paperId => API._req('GET', `/shelves/paper/${paperId}`),

  // Paragraphs
  getParagraphs: paperId => API._req('GET', `/papers/${paperId}/paragraphs`),
  saveTranslation: (id, translation_zh) => API._req('PATCH', `/paragraphs/${id}/translation`, { translation_zh }),

  // Annotations
  getAnnotations: (paperId) => API._req('GET', `/papers/${paperId}/annotations`),
  getParagraphAnnotations: (paraId) => API._req('GET', `/paragraphs/${paraId}/annotations`),
  getAllAnnotations: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return API._req('GET', `/annotations${q ? '?' + q : ''}`);
  },
  createAnnotation: body => API._req('POST', '/annotations', body),
  updateAnnotation: (id, body) => API._req('PATCH', `/annotations/${id}`, body),
  deleteAnnotation: id => API._req('DELETE', `/annotations/${id}`),
  exportPaper: id => API._req('GET', `/papers/${id}/export`),

  // Terms
  getTerms: (category) => API._req('GET', `/terms${category ? '?category=' + category : ''}`),
  createTerm: body => API._req('POST', '/terms', body),
  updateTerm: (id, body) => API._req('PATCH', `/terms/${id}`, body),
  deleteTerm: id => API._req('DELETE', `/terms/${id}`),

  // Links
  getParagraphLinks: paraId => API._req('GET', `/paragraphs/${paraId}/links`),
  createLink: body => API._req('POST', '/links', body),
  updateLink: (id, body) => API._req('PATCH', `/links/${id}`, body),
  deleteLink: id => API._req('DELETE', `/links/${id}`),

  // AI
  getAIStatus: () => API._req('GET', '/ai/status'),
  cleanParagraph: (paragraph_id, prev_text = '', next_text = '') => API._req('POST', '/ai/clean-paragraph', { paragraph_id, prev_text, next_text }),
  translateParagraph: paragraph_id => API._req('POST', '/ai/translate', { paragraph_id }),
  extractTerms: paper_id => API._req('POST', '/ai/extract-terms', { paper_id }),
  analyzeLink: (para_a_id, para_b_id) => API._req('POST', '/ai/analyze-link', { para_a_id, para_b_id }),
  generateNote: paper_id => API._req('POST', '/ai/research-note', { paper_id }),
  explainWord: (word, context) => API._req('POST', '/ai/explain-word', { word, context }),
  askAboutText: (question, selected_text, paragraph_context) => API._req('POST', '/ai/ask', { question, selected_text, paragraph_context }),

  // SSE for batch translation
  translateBatch(paper_id, onProgress, onDone) {
    return fetch('/api/ai/translate-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paper_id })
    }).then(res => {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      function pump() {
        return reader.read().then(({ done, value }) => {
          if (done) { onDone && onDone(); return; }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop();
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              try {
                const data = JSON.parse(line.slice(6));
                onProgress && onProgress(data);
              } catch {}
            }
          }
          return pump();
        });
      }
      return pump();
    });
  }
};
