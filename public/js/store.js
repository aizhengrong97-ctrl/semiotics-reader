// 全局状态
const Store = {
  currentPaperId: null,
  papers: [],
  paragraphs: [],
  annotations: [],  // current paper's annotations
  terms: [],
  links: {},        // paraId -> links[]
  highlightEnabled: false,
  translationAllEnabled: false,
  openTranslations: new Set(),  // paraIds with translation open
  activeSidebarTab: 'annotations',
  focusedParaId: null,

  set(key, value) {
    this[key] = value;
  },

  getParagraph(id) {
    return this.paragraphs.find(p => p.id === id);
  },

  getAnnotationsForPara(paraId) {
    return this.annotations.filter(a => a.paragraph_id === paraId);
  }
};
