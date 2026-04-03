# 🤔 小艾符号学助读

面向学术研究的文献阅读工具，支持 PDF 导入、中文翻译、术语高亮、批注与互文关联。

## 功能

- PDF / 网页链接导入，支持多栏学术论文排版
- 扫描件 PDF 自动 OCR 识别
- AI 提取关键词、自动分类、元数据识别
- 段落级中文翻译（DeepSeek API）
- 术语库高亮（理论框架 / 人名 / 核心概念）
- 批注、互文关联、批注汇总导出
- 书架管理、排序筛选、黑夜模式

## 环境要求

| 依赖 | 版本要求 |
|------|---------|
| Node.js | ≥ 18 |
| Python | ≥ 3.9 |
| pip | 任意 |

## 安装步骤

### 1. 克隆项目

```bash
git clone https://github.com/你的用户名/semiotics-reader.git
cd semiotics-reader
```

### 2. 安装 Node.js 依赖

```bash
npm install
```

### 3. 安装 Python 依赖

```bash
pip3 install pymupdf pymupdf4llm easyocr
```

> 首次导入扫描件 PDF 时，EasyOCR 会自动下载语言模型（约 40–100 MB），请确保网络畅通。

### 4. 配置环境变量

复制模板并填入你的 API Key：

```bash
cp .env.example .env
```

编辑 `.env`：

```
PORT=3000
DEEPSEEK_API_KEY=你的 DeepSeek API Key
DEEPSEEK_MODEL=deepseek-chat
```

> DeepSeek API Key 在 [platform.deepseek.com](https://platform.deepseek.com) 注册后免费获取。

### 5. 启动

```bash
npm start
```

浏览器访问 [http://localhost:3000](http://localhost:3000)

## 开发模式（热重载）

```bash
npm run dev
```

## 目录结构

```
semiotics-reader/
├── public/          # 前端静态文件
│   ├── css/
│   └── js/
├── server/          # 后端
│   ├── routes/      # API 路由
│   ├── services/    # PDF 解析、AI 调用
│   └── db.js        # SQLite 数据库
├── data/            # 运行时数据（自动创建，不提交）
│   ├── pdfs/        # 上传的 PDF 文件
│   └── database.sqlite
├── .env.example     # 环境变量模板
└── package.json
```

## 常见问题

**Q: AI 功能显示"未连接"？**  
A: 检查 `.env` 中的 `DEEPSEEK_API_KEY` 是否正确填写。

**Q: 扫描件 PDF 导入失败？**  
A: 确认已安装 easyocr：`pip3 install easyocr`

**Q: Python 相关报错？**  
A: 确认 `python3` 命令可用，并已安装所有依赖：
```bash
pip3 install pymupdf pymupdf4llm easyocr
```
