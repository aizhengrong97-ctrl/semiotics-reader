#!/usr/bin/env python3
"""
用 pymupdf4llm 提取 PDF 文本，输出结构化 JSON。
支持多栏学术论文，自动识别标题、正文、图表。
"""
import sys
import json
import re

def detect_headers_footers(pdf_path):
    """
    用 fitz 扫描所有页面，找出在 ≥25% 页面顶部或底部重复出现的文字行。
    这些是页眉页脚（书名、作者、页码等），应从正文中排除。
    返回：一个字符串集合，parse_markdown 中遇到匹配项直接跳过。
    """
    import fitz
    from collections import Counter

    try:
        doc = fitz.open(pdf_path)
    except Exception:
        return set()

    total = len(doc)
    if total == 0:
        doc.close()
        return set()

    top_lines = []
    bot_lines = []

    for page in doc:
        h = page.rect.height
        w = page.rect.width
        # 顶部 12%（页眉区）
        top_rect = fitz.Rect(0, 0, w, h * 0.12)
        # 底部 12%（页脚区）
        bot_rect = fitz.Rect(0, h * 0.88, w, h)

        for rect, store in [(top_rect, top_lines), (bot_rect, bot_lines)]:
            words = page.get_text('words', clip=rect)
            line = ' '.join(wd[4] for wd in words).strip()
            if line:
                store.append(line)

    doc.close()

    excluded = set()
    threshold = max(2, total * 0.25)  # 至少出现在 25% 的页面

    def normalize(text):
        """去掉纯数字（页码会变化），便于模式匹配。"""
        return re.sub(r'\b\d+\b', 'N', text).strip().lower()

    for store in [top_lines, bot_lines]:
        norm_counts = Counter(normalize(t) for t in store)
        for norm, cnt in norm_counts.items():
            if cnt >= threshold:
                # 把所有匹配此模式的原始文本加入排除集
                for raw in store:
                    if normalize(raw) == norm:
                        excluded.add(raw)
                        # 也加入去掉页码后的纯文字版本
                        stripped = re.sub(r'\b\d+\b', '', raw).strip(' ·—–-|')
                        if stripped:
                            excluded.add(stripped)

    return excluded


def is_footnote(text):
    """
    检测脚注：以上标数字、星号或编号开头的短段。
    脚注通常 < 250 字符，位于页面底部（pymupdf4llm 一般把它们排在正文后）。
    """
    if len(text) > 300:
        return False
    patterns = [
        r'^[¹²³⁴⁵⁶⁷⁸⁹⁰]{1,3}\s+\S',          # 上标数字 + 空格
        r'^\d{1,2}[\.]\s+[A-Za-z\u4e00-\u9fff]',  # 1. 文字（非列表标题）
        r'^[\*†‡§]\s+\S',                           # 星号/剑号
        r'^\(\d{1,2}\)\s+\S',                       # (1) 文字
    ]
    return any(re.match(p, text) for p in patterns)


def extract(pdf_path, img_dir=None):
    import pymupdf4llm
    # 仅用 pymupdf4llm 提取文本结构，不用 write_images（该参数有已知 bug #352：
    # 导入 pymupdf.layout 后 image_path 被忽略，图片落在 PDF 目录而非指定目录）
    md = pymupdf4llm.to_markdown(pdf_path, show_progress=False)
    return md

def extract_images_with_captions(pdf_path, img_dir):
    """
    提取图片并尝试通过坐标邻近性匹配图题（Fig./Figure N）。
    使用 page.get_text("dict", sort=True) 获取所有块的精确坐标，
    再用正则 + 垂直距离将每张图片与最近的图题文字关联。
    返回：[{page, filename, width, height, caption, y_center}]
    """
    import fitz
    import os
    os.makedirs(img_dir, exist_ok=True)

    caption_re = re.compile(
        r'^(?:Fig\.?\s*\d|Figure\s*\d|Table\s*\d|Tab\.?\s*\d|'
        r'Plate\s*\d|Chart\s*\d|Scheme\s*\d|图\s*\d|表\s*\d)',
        re.IGNORECASE
    )

    doc = fitz.open(pdf_path)
    result = []
    seen_xrefs = set()

    for page_num in range(len(doc)):
        page = doc[page_num]

        # 用 sort=True 按阅读顺序获取所有块（含图片块和文字块）
        blocks = page.get_text("dict", sort=True)["blocks"]

        # 收集文字块（用于图题匹配）
        text_blocks = []
        for blk in blocks:
            if blk.get("type") == 0:  # 文字块
                text = " ".join(
                    "".join(span["text"] for span in line.get("spans", []))
                    for line in blk.get("lines", [])
                ).strip()
                if text:
                    text_blocks.append({"text": text, "bbox": blk["bbox"]})

        # 处理本页所有图片（用 get_images 获取 xref，再用 get_image_rects 获取位置）
        for img_info in page.get_images(full=True):
            xref = img_info[0]
            if xref in seen_xrefs:
                continue
            seen_xrefs.add(xref)

            try:
                img_data = doc.extract_image(xref)
            except Exception:
                continue
            if not img_data:
                continue

            w = img_data.get('width', 0)
            h = img_data.get('height', 0)
            if w < 80 or h < 80:
                continue
            if w > 0 and h > 0 and (w / h > 20 or h / w > 20):
                continue

            # 获取图片在页面上的位置
            try:
                rects = page.get_image_rects(xref)
                img_bbox = rects[0] if rects else None
            except Exception:
                img_bbox = None

            # 如果无法获取精确位置，回退到页面中部估算
            if img_bbox:
                img_y0, img_y1 = img_bbox.y0, img_bbox.y1
                y_center = (img_y0 + img_y1) / 2
            else:
                img_y0, img_y1 = page.rect.height * 0.4, page.rect.height * 0.6
                y_center = page.rect.height * 0.5

            # 寻找最近的图题（优先图片下方，最大搜索距离 200pt）
            best_caption = None
            best_dist = 200

            for tb in text_blocks:
                if not caption_re.match(tb["text"]):
                    continue
                cap_y0, cap_y1 = tb["bbox"][1], tb["bbox"][3]

                if cap_y0 >= img_y1:         # 图题在图片下方
                    dist = cap_y0 - img_y1
                elif cap_y1 <= img_y0:       # 图题在图片上方
                    dist = img_y0 - cap_y1
                else:
                    dist = 0                 # 重叠

                if dist < best_dist:
                    best_dist = dist
                    best_caption = tb["text"]

            ext = img_data.get('ext', 'png')
            page_idx = len([r for r in result if r["page"] == page_num])
            filename = f'p{page_num:03d}-img{page_idx:02d}.{ext}'
            with open(os.path.join(img_dir, filename), 'wb') as f:
                f.write(img_data['image'])

            result.append({
                'page': page_num,
                'filename': filename,
                'width': w,
                'height': h,
                'caption': best_caption,
                'y_center': y_center
            })

    doc.close()
    return result

def is_boilerplate(text):
    """判断是否为出版商、版权、下载信息等无关内容。"""
    patterns = [
        r'downloaded by',
        r'publisher:',
        r'registered in england',
        r'registered number',
        r'informa ltd',
        r'informa uk',
        r'taylor & francis',
        r'routledge',
        r'publication details',
        r'instructions for authors',
        r'subscription information',
        r'all rights reserved',
        r'©\s*\d{4}',
        r'copyright\s*©',
        r'doi:\s*10\.',
        r'issn\s*[\d\-]+',
        r'isbn\s*[\d\-]+',
        r'mortimer (house|street)',
        r'please scroll down',
        r'terms and conditions',
        r'this article (was|is)',
        r'full terms',
        r'view publication',
        r'cite this article',
    ]
    t = text.lower()
    return any(re.search(p, t) for p in patterns)

def looks_like_heading(text):
    """判断一段文字是否像标题：短、无句号结尾、符合常见标题模式。"""
    t = text.strip()
    if len(t) > 120:
        return False
    # 以句号/问号/感叹号结尾的不是标题
    if re.search(r'[.!?。！？]$', t):
        return False
    # 常见学术标题关键词
    heading_keywords = [
        r'^abstract$', r'^introduction$', r'^conclusion', r'^discussion',
        r'^method', r'^result', r'^background', r'^related work',
        r'^reference', r'^acknowledge', r'^appendix', r'^overview',
        r'^\d+\.?\s+\w', r'^[ivxIVX]+\.\s+\w',  # 1. xxx 或 i. xxx
    ]
    tl = t.lower()
    for kw in heading_keywords:
        if re.match(kw, tl):
            return True
    return False

def is_meta_content(text):
    """判断是否为作者/机构/联系方式等元数据行。"""
    t = text.strip()
    patterns = [
        r'@\w+\.\w+',                         # 邮箱
        r'\b(university|institute|college|school|department|dept\.?|lab\b)',
        r'\b(professor|prof\.|dr\.|ph\.?d|m\.?d\.?)\b',
        r'^\d{1,5}\s+\w+.*?(road|street|ave|blvd|drive)',  # 地址
        r'^\s*[\w\s,]+\d{5}',                 # 邮编
        r'©|\borcid\b|\btel\b|\bfax\b',
    ]
    tl = t.lower()
    return any(re.search(p, tl) for p in patterns)

def match_excluded(text, excluded):
    """检查文本是否与任何页眉页脚模式匹配（允许含页码的变体）。"""
    if not excluded:
        return False
    tl = text.strip()
    if tl in excluded:
        return True
    # 去掉数字后匹配
    stripped = re.sub(r'\b\d+\b', '', tl).strip(' ·—–-|')
    return stripped in excluded or (len(stripped) > 3 and stripped.lower() in {e.lower() for e in excluded})


def parse_markdown(md, excluded_texts=None, skip_boilerplate=False):
    """将 Markdown/纯文本解析为段落列表，每段含 content 和 para_type。
    skip_boilerplate=True 用于 OCR 文字（老书无数字版权块，直接进入正文）。
    """
    paragraphs = []
    seq = 0
    in_boilerplate_zone = False if skip_boilerplate else True
    # 用于识别标题后紧跟的作者块（在 Abstract 之前）
    found_title = False
    found_abstract = False

    # 按空行分块——每个 block 对应原文一个段落
    blocks = re.split(r'\n{2,}', md.strip())

    for block in blocks:
        # 保留块内单行换行用于后续处理，但去掉首尾空白
        raw_block = block.strip()
        if not raw_block:
            continue

        # 跳过代码块标记
        if raw_block.startswith('```'):
            raw_block = re.sub(r'^```\w*\n?', '', raw_block).rstrip('`').strip()
            if not raw_block:
                continue

        # 跳过图片行（图片由 fitz 单独提取，不依赖 markdown 中的图片引用）
        if re.match(r'^!\[.*?\]\(.*?\)\s*$', raw_block):
            continue

        # 跳过 markdown 分割线
        if re.match(r'^[-_*]{3,}$', raw_block):
            continue

        # 标题处理（pymupdf4llm 用 # ## ### 标记）
        heading_match = re.match(r'^(#{1,4})\s+(.+)', raw_block)
        if heading_match:
            level = len(heading_match.group(1))
            content = clean_text(heading_match.group(2))
            if not content:
                continue
            in_boilerplate_zone = False
            para_type = 'h1' if level == 1 else 'h2'
            if level == 1:
                found_title = True
            content_lower = content.lower()
            if re.match(r'^abstract', content_lower):
                found_abstract = True
            seq += 1
            paragraphs.append({'seq': seq, 'content': content,
                                'para_type': para_type, 'char_count': len(content)})
            continue

        raw_content = clean_text(raw_block)
        if not raw_content:
            continue

        # 脚注 → 跳过
        if is_footnote(raw_content):
            continue

        # 页眉/页脚（跨页重复文字）→ 跳过
        if match_excluded(raw_content, excluded_texts):
            continue

        # 在版权区且内容是版权信息 → 跳过
        if in_boilerplate_zone and is_boilerplate(raw_content):
            continue

        # 离开版权区：遇到足够长的正文段落，或明显是标题
        if in_boilerplate_zone:
            if len(raw_content) > 100 or looks_like_heading(raw_content):
                in_boilerplate_zone = False
            else:
                continue

        # 非版权区但仍是版权内容 → 跳过
        if is_boilerplate(raw_content):
            continue

        # 图表标注：支持多种前缀格式
        if re.match(r'^(Fig\.?\s*\d|Figure\s*\d|Table\s*\d|Tab\.?\s*\d|Plate\s*\d|Chart\s*\d|Scheme\s*\d|图\s*\d|表\s*\d)', raw_content, re.IGNORECASE):
            content = '[图表] ' + raw_content
            seq += 1
            paragraphs.append({'seq': seq, 'content': content,
                                'para_type': 'figure', 'char_count': len(content)})
            continue

        # 未被 # 标记但明显是节标题（数字编号开头，且极短）
        if re.match(r'^(\d+\.?\s+\w|\b(Abstract|Introduction|Conclusion|References|Discussion|Methods?|Results?|Background)\b)', raw_content, re.IGNORECASE) and len(raw_content) < 60 and not re.search(r'[.!?。！？]\s*\w', raw_content):
            content_lower = raw_content.lower()
            if re.match(r'^abstract', content_lower):
                found_abstract = True
            seq += 1
            paragraphs.append({'seq': seq, 'content': raw_content,
                                'para_type': 'h2', 'char_count': len(raw_content)})
            continue

        # 作者/机构/联系方式块：标题之后、Abstract 之前的短段
        if found_title and not found_abstract and len(raw_content) < 200:
            if is_meta_content(raw_content) or len(raw_content) < 80:
                seq += 1
                paragraphs.append({'seq': seq, 'content': raw_content,
                                    'para_type': 'meta', 'char_count': len(raw_content)})
                continue

        # 极短碎片过滤
        if len(raw_content) < 15:
            continue

        # ── 正文：完全尊重原文分段，不做任何合并 ──
        seq += 1
        paragraphs.append({'seq': seq, 'content': raw_content,
                            'para_type': 'body', 'char_count': len(raw_content)})

    return paragraphs

def clean_text(text):
    """清理 Markdown 标记、引用编号、多余空格等。"""
    # 去掉代码块标记
    text = re.sub(r'```\w*', '', text)
    # 删除 markdown 粗体/斜体标记，保留内容
    text = re.sub(r'\*{1,2}(.+?)\*{1,2}', r'\1', text)
    text = re.sub(r'`(.+?)`', r'\1', text)
    # 删除内联引用编号 [1], [2,3]
    text = re.sub(r'\[\d+(?:,\s*\d+)*\]', '', text)
    # 删除上标数字 ¹²³
    text = re.sub(r'[¹²³⁴⁵⁶⁷⁸⁹⁰]+', '', text)
    # 修复连字符断词
    text = re.sub(r'(\w)-\s*\n\s*(\w)', r'\1\2', text)
    # 合并行内换行（非段落换行）
    text = re.sub(r'(?<!\n)\n(?!\n)', ' ', text)
    # 清理多余空格
    text = re.sub(r' {2,}', ' ', text).strip()
    return text

def detect_language(paragraphs):
    """从正文段落（跳过摘要区）检测语言。"""
    # 取第5段之后的正文，跳开通常是英文的摘要部分
    body = [p['content'] for p in paragraphs if p['para_type'] == 'body']
    sample = ' '.join(body[4:20]).lower() if len(body) > 5 else ' '.join(body).lower()
    if not sample:
        return 'en'
    words = re.findall(r'\b[a-záàâäéèêëíìîïóòôöúùûüñç]+\b', sample)
    if not words:
        return 'zh'  # 无拉丁字母，视为中文
    total = len(words)

    it = ['il','la','del','della','dei','degli','delle','che','per','con','una','uno',
          'gli','le','si','ma','non','sono','come','anche','questo','questa','nel','nella']
    fr = ['le','la','les','du','des','est','une','qui','que','dans','avec','sur','par',
          'pas','plus','tout','mais','comme','ou','et','au','aux','dont','car','leur']
    de = ['der','die','das','und','ist','nicht','mit','auch','dem','den','ein','eine',
          'von','zu','bei','nach','über','für','als','wenn','aber','oder','haben']
    es = ['el','la','los','las','del','que','por','para','con','una','uno',
          'como','pero','más','este','esta','son','sus','ser','estar','muy']

    counts = {
        'it': sum(1 for w in words if w in it),
        'fr': sum(1 for w in words if w in fr),
        'de': sum(1 for w in words if w in de),
        'es': sum(1 for w in words if w in es),
    }
    best = max(counts, key=counts.get)
    if counts[best] / total > 0.025:
        return best
    return 'en'

# EasyOCR 语言代码映射（app lang code → easyocr lang list）
_EASYOCR_LANG = {
    'en': ['en'],
    'it': ['it', 'en'],
    'fr': ['fr', 'en'],
    'de': ['de', 'en'],
    'es': ['es', 'en'],
    'zh': ['ch_sim', 'en'],
}
_DEFAULT_EASYOCR = ['en', 'fr', 'it', 'de']


def check_ocr_available():
    """检查 EasyOCR 是否可用。"""
    try:
        import easyocr  # noqa
        return True
    except ImportError:
        return False


def is_scanned_pdf(pdf_path):
    """
    检测 PDF 是否为扫描件：
    超过 60% 的页面中可提取文字 < 100 字符且含有图片 → 视为扫描件。
    """
    import fitz
    try:
        doc = fitz.open(pdf_path)
    except Exception:
        return False
    total = len(doc)
    if total == 0:
        doc.close()
        return False
    scanned = 0
    for page in doc:
        text = page.get_text().strip()
        imgs = page.get_images()
        if imgs and len(text) < 100:
            scanned += 1
    doc.close()
    return scanned / total > 0.6


def ocr_pdf(pdf_path, lang_hint=''):
    """
    用 EasyOCR 提取扫描件文字，按页面阅读顺序重组段落。
    首次运行会自动下载语言模型（约 40–100MB）。
    """
    import fitz
    import easyocr
    import numpy as np

    langs = _EASYOCR_LANG.get(lang_hint, _DEFAULT_EASYOCR)
    reader = easyocr.Reader(langs, gpu=False, verbose=False)

    doc = fitz.open(pdf_path)
    pages_text = []

    for page in doc:
        # 以 200 DPI 渲染页面为 RGB 图像
        mat = fitz.Matrix(200 / 72, 200 / 72)
        pix = page.get_pixmap(matrix=mat, alpha=False)
        img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
            pix.height, pix.width, 3
        )

        # 识别，paragraph=True 自动合并相邻文字块
        try:
            results = reader.readtext(img, detail=1, paragraph=False)
        except Exception:
            pages_text.append(page.get_text().strip())
            continue

        if not results:
            continue

        # 按 y 坐标排序，重组为行 → 段落
        results = sorted(results, key=lambda r: (r[0][0][1] + r[0][2][1]) / 2)

        lines = []
        cur_line_items = []
        cur_y = None

        for bbox, text, conf in results:
            if conf < 0.25:
                continue
            y_mid = (bbox[0][1] + bbox[2][1]) / 2
            line_h = max(abs(bbox[2][1] - bbox[0][1]), 8)

            if cur_y is None or abs(y_mid - cur_y) < line_h * 0.8:
                cur_line_items.append((bbox[0][0], text))  # (x, text)
                cur_y = y_mid
            else:
                if cur_line_items:
                    cur_line_items.sort(key=lambda x: x[0])
                    lines.append(('line', ' '.join(t for _, t in cur_line_items), cur_y))
                cur_line_items = [(bbox[0][0], text)]
                cur_y = y_mid

        if cur_line_items:
            cur_line_items.sort(key=lambda x: x[0])
            lines.append(('line', ' '.join(t for _, t in cur_line_items), cur_y))

        # 将连续行合并为段落（行距突变时分段）
        paras = []
        cur_para_lines = []
        prev_y = None
        avg_gap = None

        for _, text, y in lines:
            if prev_y is not None:
                gap = y - prev_y
                avg_gap = gap if avg_gap is None else avg_gap * 0.7 + gap * 0.3
                if avg_gap and gap > avg_gap * 1.8:
                    if cur_para_lines:
                        paras.append(' '.join(cur_para_lines))
                    cur_para_lines = [text]
                    prev_y = y
                    continue
            cur_para_lines.append(text)
            prev_y = y

        if cur_para_lines:
            paras.append(' '.join(cur_para_lines))

        pages_text.append('\n\n'.join(paras))

    doc.close()
    return '\n\n'.join(pages_text)


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(json.dumps({'error': '缺少 PDF 路径参数'}))
        sys.exit(1)

    pdf_path  = sys.argv[1]
    img_dir   = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else None
    lang_hint = sys.argv[3] if len(sys.argv) > 3 else ''

    try:
        # ── 扫描件检测 ──────────────────────────────────────────
        scanned = is_scanned_pdf(pdf_path)
        if scanned:
            if not check_ocr_available():
                print(json.dumps({
                    'error': 'PDF 为扫描件，需要安装 EasyOCR：pip3 install easyocr'
                }))
                sys.exit(1)
            raw_text = ocr_pdf(pdf_path, lang_hint)
            is_ocr   = True
        else:
            raw_text = None
            is_ocr   = False

        excluded = detect_headers_footers(pdf_path)

        if is_ocr:
            # OCR 纯文本直接走 parse_markdown（关闭版权区过滤）
            paragraphs = parse_markdown(raw_text, excluded, skip_boilerplate=True)
            md_preview = raw_text[:500]
        else:
            md = extract(pdf_path)
            md_preview = md[:500]
            # 先用 fitz 扫描页眉页脚，再解析正文
            paragraphs = parse_markdown(md, excluded)

        # 扫描件的整页图片本身就是内容，不需要再提取嵌入图片
        # 提取图片，用图题匹配精确定位，插入段落流
        if img_dir and not is_ocr:
            import fitz as _fitz
            images = extract_images_with_captions(pdf_path, img_dir)
            total_pages = len(_fitz.open(pdf_path))

            # 构建图题规范化文本 → 图片 的映射
            # 图题如 "Fig. 1 Caption..." → 取前导部分 "fig. 1" 用于匹配
            def norm_caption(text):
                return re.sub(r'\s+', ' ', text.lower().strip())[:40]

            cap_map = {}  # norm_caption → img
            for img in images:
                if img.get('caption'):
                    cap_map[norm_caption(img['caption'])] = img

            placed = set()
            new_paragraphs = []

            for para in paragraphs:
                # 尝试为 figure 段落找到对应图片，插在其前面
                if para['para_type'] == 'figure':
                    content = para['content']
                    # 去掉我们加的 '[图表] ' 前缀，恢复原始图题
                    raw = re.sub(r'^\[图表\]\s*', '', content)
                    raw_norm = norm_caption(raw)

                    matched_img = None
                    for cap_norm, img in cap_map.items():
                        if raw_norm.startswith(cap_norm) or cap_norm.startswith(raw_norm[:20]):
                            matched_img = img
                            break

                    if matched_img and matched_img['filename'] not in placed:
                        placed.add(matched_img['filename'])
                        new_paragraphs.append({
                            'seq': 0,
                            'content': f'[图片] {matched_img.get("caption", "")}',
                            'img_filename': matched_img['filename'],
                            'para_type': 'image',
                            'char_count': 0
                        })

                new_paragraphs.append(para)

            # 未匹配到图题的图片：按页面比例回退插入
            total_new = len(new_paragraphs)
            unplaced = [img for img in images if img['filename'] not in placed]
            for item in sorted(unplaced, key=lambda x: -x['page']):
                insert_pos = int(item['page'] / max(total_pages, 1) * total_new)
                new_paragraphs.insert(insert_pos, {
                    'seq': 0,
                    'content': f'[图片] 第{item["page"]+1}页插图',
                    'img_filename': item['filename'],
                    'para_type': 'image',
                    'char_count': 0
                })

            paragraphs = new_paragraphs

            # 重新编号
            for i, p in enumerate(paragraphs):
                p['seq'] = i + 1

        language = detect_language(paragraphs)
        print(json.dumps({
            'paragraphs': paragraphs,
            'raw_md': md_preview,
            'detected_language': language,
            'is_ocr': is_ocr
        }, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({'error': str(e)}))
        sys.exit(1)
