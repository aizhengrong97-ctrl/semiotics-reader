const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));

const API_KEY = process.env.DEEPSEEK_API_KEY;
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
const BASE_URL = 'https://api.deepseek.com/v1';

async function chat(systemPrompt, userMessage, options = {}) {
  const response = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${API_KEY}`
    },
    body: JSON.stringify({
      model: options.model || MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage }
      ],
      temperature: options.temperature ?? 0.3,
      max_tokens: options.max_tokens ?? 4096
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`DeepSeek error ${response.status}: ${err}`);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content || '';
}

async function translate(text, sourceLang) {
  const langName = sourceLang === 'it' ? '意大利语' : '英语';
  const system = `你是一位专业的学术翻译，擅长符号学、语言学和哲学领域。
请将${langName}学术文本翻译成中文，保持学术术语的准确性，译文流畅自然。
只输出译文，不要添加任何解释或注释。`;

  return chat(system, text, { temperature: 0.2 });
}

async function extractTerms(text) {
  const system = `你是符号学和语言学领域的专家。
从以下学术文本中提取关键术语，按三类分类：
1. theory（理论框架）：如"结构主义"、"符号学"、"叙事学"
2. name（人名）：如"索绪尔"、"皮尔斯"、"格雷马斯"
3. concept（核心概念）：如"能指"、"所指"、"符号"

以JSON数组格式输出，每个条目包含：term（术语原文）、category（分类）、definition（简短中文解释，不超过50字）
只输出JSON，不要其他内容。格式：
[{"term":"...","category":"theory|name|concept","definition":"..."}]`;

  const result = await chat(system, text, { temperature: 0.1 });
  try {
    const match = result.match(/\[[\s\S]*\]/);
    return match ? JSON.parse(match[0]) : [];
  } catch {
    return [];
  }
}

async function explainWord(word, context) {
  const system = `你是一位学术助手，擅长符号学、语言学和哲学领域。
用户在阅读学术文章时遇到了一个词或短语，请结合上下文给出简洁解释（不超过80字）。
直接输出解释内容，不要重复词语本身，不要说"这个词是..."之类的开头。`;
  return chat(system, `词语：${word}\n\n上下文：${context.slice(0, 500)}`, { temperature: 0.2, max_tokens: 200 });
}

async function askAboutText(question, selectedText, paragraphContext) {
  const system = `你是一位符号学和人文学科的学术助手。用户正在阅读学术文章，对某段文字有疑问，请给出清晰、学术性的解答（不超过200字）。`;
  const user = `【用户选中的文字】\n${selectedText}\n\n【所在段落】\n${paragraphContext}\n\n【问题】\n${question}`;
  return chat(system, user, { temperature: 0.3, max_tokens: 500 });
}

async function analyzeLink(textA, textB, paperATitle, paperBTitle) {
  const system = `你是一位符号学研究专家，擅长分析文本间的互文关系。
分析两段学术文本的关系，从以下类型中选择最合适的：
- echoes（呼应）：主题或观点相似
- contradicts（矛盾）：观点相对立
- extends（延伸）：B发展或深化了A的观点
- exemplifies（举例）：一段是另一段的例证
- questions（质疑）：一段对另一段提出质疑

以JSON格式输出：{"link_type":"...","note":"用中文说明关联原因（不超过100字）"}
只输出JSON。`;

  const user = `文本A（来自《${paperATitle}》）：\n${textA}\n\n文本B（来自《${paperBTitle}》）：\n${textB}`;
  const result = await chat(system, user, { temperature: 0.2 });
  try {
    const match = result.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : { link_type: 'echoes', note: '' };
  } catch {
    return { link_type: 'echoes', note: '' };
  }
}

async function generateResearchNote(paper, annotations, paragraphs) {
  const system = `你是一位学术研究助手，擅长符号学和文本分析。
根据用户对一篇文献的阅读批注，生成结构化的研究笔记。
笔记用中文写作，采用学术语言，格式为Markdown。
包含：核心论点、关键概念、疑问与待研究问题、与其他文献的关联。`;

  const annotationsText = annotations.map(a => {
    const para = paragraphs.find(p => p.id === a.paragraph_id);
    return `[${a.tag}] 段落${para?.seq || '?'}：${a.content}`;
  }).join('\n');

  const user = `文献：《${paper.title}》（${paper.authors || '未知作者'}，${paper.year || '未知年份'}）\n\n批注：\n${annotationsText}`;
  return chat(system, user, { temperature: 0.4, max_tokens: 8192 });
}

async function extractMetadataAI(rawText) {
  const system = `你是一位学术文献专家。我会给你一段从PDF提取的原始文字（通常是文章开头部分），请从中识别并提取以下信息：
- title：文章标题（完整，注意标题可能跨行被拆开，需要拼合）
- authors：作者姓名，多个作者用逗号分隔
- year：发表年份（四位数字）
- journal：期刊或书名

以JSON格式输出，无法确定的字段填null。只输出JSON，不要其他内容。
格式：{"title":"...","authors":"...","year":2023,"journal":"..."}`;

  const sample = rawText.slice(0, 3000);
  const result = await chat(system, sample, { temperature: 0.1, max_tokens: 512 });
  try {
    const match = result.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : {};
  } catch {
    return {};
  }
}

const CLEAN_SYSTEM = `你是一位学术文本排版专家。你的任务是将从PDF提取的原始文字重新整理为结构清晰的学术文本。

━━ 第一步：修复提取错误 ━━
PDF提取时每行都会断开，你必须先判断哪些断行是真正的段落结束，哪些只是排版换行：
• 如果上一行末尾没有句号/问号/感叹号，下一行首字母小写（或中文句子未结束），则这两行属于同一句话，直接拼接
• 如果单词被连字符拆断（如"struc-\nture"），拼合为完整单词（"structure"）
• 只有以下情况才是真正的段落分界：
  ① 上一行以句号结束，且下一行明显开启新话题
  ② 下一行是标题（见下方标题规则）
  ③ 原文有明显空行

━━ 第二步：识别标题 ━━
标题特征：独立成行、内容简短（一般不超过12个词）、不是完整句子（没有主谓宾论述）：
• 大节标题（Abstract、Introduction、Conclusion、References、第X章、Chapter N、纯数字+标题如"1. Introduction"）
  → 输出：[H1] 标题原文
• 小节标题（1.1、2.3、(i)、二、三 等带编号的子节）
  → 输出：[H2] 标题原文
• 注意：正文中恰好较短的句子不是标题，不要误判

━━ 第三步：清理杂质 ━━
• 脚注：通常插在句子中间，以上标数字或①②开头，内容与上下文语义不连贯 → 删除
• 内联引用编号：[1]、[2,3]、¹² 等纯数字标注 → 删除（保留如 Smith, 2003 的作者引用）
• 页眉页脚：期刊名、作者名、页码等反复出现的短行 → 删除
• 图表：图注/表注（Fig.、Figure、Table、图、表 开头）→ 保留，格式：[图表] 原文；表格数据行（乱码数字）→ 删除

━━ 第四步：重组段落 ━━
• 将属于同一论点的句子合并为一段，段落之间用空行分隔
• 段落划分标准：话题/论点发生实质性转换时才换段，不要每隔几句就换段
• 一段正常学术段落应有3-8个句子，太短的（1-2句）通常是断段错误，应与相邻段合并
• 例外：引用块、列举项可以较短

━━ 禁止事项 ━━
• 不得翻译、增补、改写任何原文内容
• 只输出整理后的文本，段落间用空行分隔，不要输出任何说明或注释`;

async function cleanParagraph(text, { prevText = '', nextText = '' } = {}) {
  let userMsg = text;
  if (prevText || nextText) {
    userMsg = `[上一段末尾（仅供参考，不要输出）]：${prevText.slice(-300)}\n\n[当前段落（需要整理并输出）]：${text}\n\n[下一段开头（仅供参考，不要输出）]：${nextText.slice(0, 300)}`;
  }
  return chat(CLEAN_SYSTEM, userMsg, { temperature: 0.1, max_tokens: 2000 });
}

async function cleanText(rawText) {
  // 只清洗前 10000 字符（约前 5 页），其余段落按需清洗
  const sample = rawText.slice(0, 10000);
  const CHUNK_SIZE = 1500;
  const chunks = [];
  for (let i = 0; i < sample.length; i += CHUNK_SIZE) {
    chunks.push(sample.slice(i, i + CHUNK_SIZE));
  }

  const results = [];
  for (const chunk of chunks) {
    const cleaned = await chat(CLEAN_SYSTEM, chunk, { temperature: 0.1, max_tokens: 2000 });
    results.push(cleaned);
  }

  // 拼合已清洗部分 + 剩余原始文本
  return results.join('\n\n') + (rawText.length > 10000 ? '\n\n' + rawText.slice(10000) : '');
}

async function restructureOCRText(paragraphs) {
  // 把段落拼回纯文本，送给 DeepSeek 重新整理排版
  const textParas = paragraphs.filter(p => p.para_type !== 'image');
  const fullText  = textParas.map(p => p.content).join('\n\n');

  // 最多处理 20000 字符（约 10 页），超出部分保留原样供用户按需手动清洗
  const LIMIT = 20000;
  const toProcess = fullText.slice(0, LIMIT);
  const overflow  = fullText.length > LIMIT ? fullText.slice(LIMIT) : '';

  // 按 ~3000 字符切块，优先在段落边界断开
  const CHUNK = 3000;
  const chunks = [];
  let pos = 0;
  while (pos < toProcess.length) {
    let end = Math.min(pos + CHUNK, toProcess.length);
    if (end < toProcess.length) {
      const brk = toProcess.lastIndexOf('\n\n', end);
      if (brk > pos + 800) end = brk + 2;
    }
    chunks.push(toProcess.slice(pos, end));
    pos = end;
  }

  const cleaned = [];
  for (const chunk of chunks) {
    try {
      const result = await chat(CLEAN_SYSTEM, chunk, { temperature: 0.1, max_tokens: 4096 });
      cleaned.push(result);
    } catch {
      cleaned.push(chunk); // 出错时保留原文
    }
  }

  const cleanedText = cleaned.join('\n\n') + (overflow ? '\n\n' + overflow : '');

  const { segmentPlainText } = require('./pdfParser');
  const newParas = segmentPlainText(cleanedText);

  // 重新编号
  newParas.forEach((p, i) => { p.seq = i + 1; });
  return newParas;
}

async function checkOllama() {
  return !!API_KEY;
}

async function classifyPaper(text) {
  const system = `你是一位学术文献分类专家。请根据以下文章内容，从下列类别中选择最合适的一个（只能选一个）：
符号学, 语言学, 传播学, 哲学, 文学批评, 媒体研究, 认知科学, 人类学, 社会学, 艺术理论, 其他

只输出类别名称，不要其他内容。`;
  const sample = text.slice(0, 2000);
  try {
    const result = await chat(system, sample, { temperature: 0.1, max_tokens: 32 });
    const cats = ['符号学','语言学','传播学','哲学','文学批评','媒体研究','认知科学','人类学','社会学','艺术理论','其他'];
    const found = cats.find(c => result.includes(c));
    return found || '其他';
  } catch {
    return '其他';
  }
}

async function extractKeywords(text) {
  const system = `从以下学术文章摘录中提取3-5个最能代表文章主题的关键词（可以是英文或中文）。
只输出JSON数组，例如：["semiotics","sign","Peirce","representation"]
不要输出其他任何内容。`;
  const sample = text.slice(0, 2000);
  try {
    const result = await chat(system, sample, { temperature: 0.1, max_tokens: 128 });
    const match = result.match(/\[[\s\S]*?\]/);
    if (match) {
      const arr = JSON.parse(match[0]);
      return Array.isArray(arr) ? arr.slice(0, 5) : [];
    }
  } catch {}
  return [];
}

module.exports = { translate, extractTerms, analyzeLink, generateResearchNote, cleanText, cleanParagraph, extractMetadataAI, extractKeywords, classifyPaper, explainWord, askAboutText, checkOllama, restructureOCRText, MODEL };
