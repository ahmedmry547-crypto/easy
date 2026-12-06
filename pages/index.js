import Head from 'next/head';
import { useState, useEffect, useMemo, useRef } from 'react';

const DB_NAME = 'DaftaryOfflineDB';
const DB_VERSION = 1;
const AI_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbxCgKdG3KYUT0XJ_iSq44sR9n-mrwAljzhDa650EMXSalRcEXIjSmMgKHFaFqPGmT-XIg/exec';
const SUBSCRIPTION_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbz-MkkwjA6TaypH_roBHoCr5e8cO0gvX7yRDxLIj-fKFSD9udjniBTRZ2VxSLHvWkYp3w/exec';
const SUB_STORAGE_KEY = 'daftary_sub_v1';
const TRIAL_DURATION_MS = 7 * 60 * 1000;
const TRIAL_START_KEY = 'daftary_trial_start_v1';
const TRIAL_AI_KEY = 'daftary_trial_ai_v1';
const TRIAL_ENDED_SHOWN_KEY = 'daftary_trial_ended_shown_v1';
const TRIAL_DOWNLOADED_KEY = 'daftary_trial_downloaded_v1';
const TRIAL_UPLOADED_KEY = 'daftary_trial_uploaded_v1';
const WA_CHANNEL_URL = 'https://whatsapp.com/channel/0029Vb9Mis75EjxsglwZWx3u';
const WA_DIRECT_URL = 'https://wa.me/201122479813?text=%D8%A7%D9%84%D8%B3%D9%84%D8%A7%D9%85%20%D8%B9%D9%84%D9%8A%D9%83%D9%85%D8%8C%20%D9%83%D9%86%D8%AA%20%D8%A8%D8%AC%D8%B1%D8%A8%20%D9%85%D9%86%D8%B5%D8%A9%20%D8%AF%D9%81%D8%AA%D8%B1%D9%8A%20%D9%88%D8%B9%D8%A7%D9%8A%D8%B2%20%D8%A3%D8%B4%D8%AA%D8%B1%D9%83%20%D9%88%D8%A3%D8%B3%D8%AA%D9%84%D9%85%20%D9%83%D9%88%D8%AF%20%D8%A7%D9%84%D8%AA%D9%81%D8%B9%D9%8A%D9%84%20%F0%9F%93%9A';
const DEVICE_STORAGE_KEY = 'daftary_device_id';
const DAILY_AI_LIMIT = 5;
const GITHUB_LIBRARY_API = 'https://api.github.com/repos/ahmedmry547-crypto/easy/contents/pdfs';
const LIBRARY_CACHE_TTL = 10 * 60 * 1000;

// إخفاء مجلدات الترم التاني مؤقتاً (في الترم التاني غيّر true إلى false لإظهارها)
const HIDE_SECOND_SEMESTER = true;
const SECOND_SEM_REGEX =
  /(2nd\s*semester|second\s*semester|semester\s*2|الترم\s*(الثاني|التاني)|ترم\s*(ثاني|تاني|2))/i;

function isBlockedSecondSem(name = '') {
  return HIDE_SECOND_SEMESTER && SECOND_SEM_REGEX.test(String(name || ''));
}

function filterAllowedNodes(nodes = []) {
  if (!HIDE_SECOND_SEMESTER) return nodes || [];
  return (nodes || [])
    .filter((n) => !isBlockedSecondSem(n.name || n.title || ''))
    .map((n) =>
      Array.isArray(n.children)
        ? { ...n, children: filterAllowedNodes(n.children) }
        : n
    );
}

function getOrCreateDeviceId() {
  if (typeof window === 'undefined') return 'ssr_device';
  try {
    let id = localStorage.getItem(DEVICE_STORAGE_KEY);
    if (!id) {
      id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(DEVICE_STORAGE_KEY, id);
    }
    return id;
  } catch (e) {
    return 'dev_fallback_' + Math.random().toString(36).slice(2, 10);
  }
}

function isDownloadedLecturePdf(fileObj) {
  if (!fileObj || fileObj.uploaded || fileObj.aiGenerated || fileObj.isGithub) return false;
  const lower = (fileObj.name || '').toLowerCase();
  const isPdf = lower.endsWith('.pdf') || fileObj.mimeType === 'application/pdf';
  return Boolean(isPdf && fileObj.blob);
}

function isAiSupportedFile(name = '', mimeType = '') {
  const lower = (name || '').toLowerCase();
  if (/\.(pdf|pptx|docx|xlsx|txt)$/i.test(lower)) return true;
  return (
    mimeType === 'application/pdf' ||
    mimeType === 'text/plain' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

function isOfficeFile(name = '', mimeType = '') {
  const lower = (name || '').toLowerCase();
  if (/\.(pptx?|docx?|xlsx?)$/i.test(lower)) return true;
  return /officedocument|msword|ms-excel|ms-powerpoint/i.test(mimeType || '');
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') return reject('No window');
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbGetAll(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function dbPut(storeName, item) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function dbDelete(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

function compareNamesAr(aName = '', bName = '') {
  return String(aName).localeCompare(String(bName), 'ar', { numeric: true, sensitivity: 'base' });
}

function sortTree(nodes) {
  nodes.sort((a, b) => {
    if (a.type === b.type) return compareNamesAr(a.name, b.name);
    return a.type === 'folder' ? -1 : 1;
  });
  nodes.forEach((n) => {
    if (n.type === 'folder' && Array.isArray(n.children)) sortTree(n.children);
  });
  return nodes;
}

function rebuildStackFromNames(treeNodes, savedNames = []) {
  const nextStack = [{ name: 'الرئيسية', children: treeNodes }];
  if (!Array.isArray(savedNames) || savedNames.length <= 1) return nextStack;
  let cursor = treeNodes;
  for (let i = 1; i < savedNames.length; i++) {
    const found = cursor.find((item) => item.type === 'folder' && item.name === savedNames[i]);
    if (found) {
      nextStack.push(found);
      cursor = found.children || [];
    } else {
      break;
    }
  }
  return nextStack;
}

function flattenAiFiles(nodes, pathPrefix = '') {
  let list = [];
  for (const node of nodes || []) {
    if (isBlockedSecondSem(node.name)) continue;
    if (node.type === 'folder') {
      const nextPath = pathPrefix ? `${pathPrefix} / ${node.name}` : node.name;
      list = list.concat(flattenAiFiles(node.children || [], nextPath));
    } else if (node.type === 'file' && isAiSupportedFile(node.name, node.mimeType)) {
      list.push({ ...node, folderPath: pathPrefix || 'الرئيسية' });
    }
  }
  return list;
}

function loadExternalScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') return resolve();
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', reject, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

async function ensurePdfJsLoaded() {
  if (!window.pdfjsLib) {
    await loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
  }
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

async function ensureJsZipLoaded() {
  if (!window.JSZip) {
    await loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
  }
}

async function ensureMammothLoaded() {
  if (!window.mammoth) {
    await loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js');
  }
}

async function ensureXlsxLoaded() {
  if (!window.XLSX) {
    await loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
  }
}

async function ensureTesseractLoaded() {
  if (!window.Tesseract) {
    await loadExternalScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
  }
}

async function extractTextFromImageBlob(blob) {
  await ensureTesseractLoaded();
  const worker = await window.Tesseract.createWorker('ara+eng');
  try {
    const { data } = await worker.recognize(blob);
    return String(data?.text || '').trim();
  } finally {
    await worker.terminate();
  }
}

async function extractTextFromPdfBlob(blob) {
  await ensurePdfJsLoaded();
  const arrayBuffer = await blob.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({
    data: arrayBuffer,
    cMapUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/standard_fonts/',
    disableFontFace: false,
    useSystemFonts: true,
  }).promise;

  let fullText = '';
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const pageStr = content.items.map((item) => item.str).join(' ');
    fullText += `\n--- صفحة ${pageNum} ---\n${pageStr}`;
    if (fullText.length > 35000) break;
  }

  const meaningfulChars = fullText.replace(/---\s*صفحة\s*\d+\s*---/g, '').replace(/\s+/g, '');
  if (meaningfulChars.length >= 60) {
    return fullText.trim();
  }

  // الملف عبارة عن صور ممسوحة ضوئياً (Scanned PDF) — تشغيل OCR مجاني داخل المتصفح
  await ensureTesseractLoaded();
  const worker = await window.Tesseract.createWorker('ara+eng');
  let ocrText = '';
  const maxOcrPages = Math.min(pdf.numPages, 12);
  try {
    for (let pageNum = 1; pageNum <= maxOcrPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
      const { data } = await worker.recognize(canvas);
      const pageOcr = String(data?.text || '').trim();
      if (pageOcr) {
        ocrText += `\n--- صفحة ${pageNum} ---\n${pageOcr}`;
      }
      canvas.width = 0;
      canvas.height = 0;
      if (ocrText.length > 35000) break;
    }
  } finally {
    await worker.terminate();
  }
  return ocrText.trim();
}

async function extractTextFromOfficeBlob(blob, lowerName) {
  await ensureJsZipLoaded();
  const arrayBuffer = await blob.arrayBuffer();
  const zip = await window.JSZip.loadAsync(arrayBuffer);
  const parser = new DOMParser();

  if (lowerName.endsWith('.pptx')) {
    const slideFiles = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
        const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
        return na - nb;
      });

    let out = '';
    for (let i = 0; i < slideFiles.length; i++) {
      const xmlStr = await zip.files[slideFiles[i]].async('string');
      const doc = parser.parseFromString(xmlStr, 'application/xml');
      const paragraphs = Array.from(doc.getElementsByTagNameNS('*', 'p'));
      const lines = paragraphs
        .map((p) =>
          Array.from(p.getElementsByTagNameNS('*', 't'))
            .map((t) => t.textContent || '')
            .join('')
            .trim()
        )
        .filter(Boolean);
      if (lines.length > 0) {
        out += `\n--- شريحة ${i + 1} ---\n${lines.join('\n')}`;
      }
      if (out.length > 35000) break;
    }
    return out.trim();
  }

  if (lowerName.endsWith('.docx')) {
    const docFile = zip.file('word/document.xml');
    if (!docFile) return '';
    const xmlStr = await docFile.async('string');
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    const paragraphs = Array.from(doc.getElementsByTagNameNS('*', 'p'));
    const lines = paragraphs
      .map((p) =>
        Array.from(p.getElementsByTagNameNS('*', 't'))
          .map((t) => t.textContent || '')
          .join('')
          .trim()
      )
      .filter(Boolean);
    return lines.join('\n').slice(0, 35000).trim();
  }

  if (lowerName.endsWith('.xlsx')) {
    const sharedStrings = [];
    const ssFile = zip.file('xl/sharedStrings.xml');
    if (ssFile) {
      const ssXml = await ssFile.async('string');
      const ssDoc = parser.parseFromString(ssXml, 'application/xml');
      const siList = Array.from(ssDoc.getElementsByTagNameNS('*', 'si'));
      for (const si of siList) {
        const text = Array.from(si.getElementsByTagNameNS('*', 't'))
          .map((t) => t.textContent || '')
          .join('');
        sharedStrings.push(text);
      }
    }

    const sheetFiles = Object.keys(zip.files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = parseInt(a.match(/sheet(\d+)\.xml/i)?.[1] || '0', 10);
        const nb = parseInt(b.match(/sheet(\d+)\.xml/i)?.[1] || '0', 10);
        return na - nb;
      });

    let out = '';
    for (let i = 0; i < sheetFiles.length; i++) {
      const xmlStr = await zip.files[sheetFiles[i]].async('string');
      const doc = parser.parseFromString(xmlStr, 'application/xml');
      const rows = Array.from(doc.getElementsByTagNameNS('*', 'row'));
      const rowLines = [];
      for (const row of rows) {
        const cells = Array.from(row.getElementsByTagNameNS('*', 'c'));
        const vals = cells
          .map((c) => {
            const type = c.getAttribute('t');
            if (type === 's') {
              const vNode = c.getElementsByTagNameNS('*', 'v')[0];
              const idx = vNode ? parseInt(vNode.textContent || '-1', 10) : -1;
              return idx >= 0 && sharedStrings[idx] !== undefined ? sharedStrings[idx].trim() : '';
            }
            if (type === 'inlineStr') {
              return Array.from(c.getElementsByTagNameNS('*', 't'))
                .map((t) => t.textContent || '')
                .join('')
                .trim();
            }
            const vNode = c.getElementsByTagNameNS('*', 'v')[0];
            return vNode ? (vNode.textContent || '').trim() : '';
          })
          .filter(Boolean);
        if (vals.length > 0) rowLines.push(vals.join(' | '));
      }
      if (rowLines.length > 0) {
        out += `\n--- شيت ${i + 1} ---\n${rowLines.join('\n')}`;
      }
      if (out.length > 35000) break;
    }
    return out.trim();
  }

  return '';
}

async function extractTextFromFileBlob(blob, fileName = '', mimeType = '') {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.txt') || mimeType.startsWith('text/plain')) {
    const txt = await blob.text();
    return txt.slice(0, 35000).trim();
  }
  if (lower.endsWith('.pptx') || lower.endsWith('.docx') || lower.endsWith('.xlsx')) {
    return await extractTextFromOfficeBlob(blob, lower);
  }
  return await extractTextFromPdfBlob(blob);
}

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const AI_ACTION_LABELS = {
  summary: 'ملخص شامل',
  explain: 'شرح مبسط',
  quiz: 'كويز سريع',
  exam: 'امتحان متوقع',
  custom: 'سؤال مخصص',
};

const AI_KIND_TAGS = {
  summary: { tag: 'ملخص', icon: '📘', color: '#38bdf8' },
  explain: { tag: 'شرح', icon: '💡', color: '#fbbf24' },
  quiz: { tag: 'كويز', icon: '❓', color: '#c084fc' },
  exam: { tag: 'امتحان', icon: '📝', color: '#fb7185' },
  custom: { tag: 'سؤال', icon: '💬', color: '#a78bfa' },
};

const ALLOWED_UPLOAD_EXT = /\.(pdf|txt|pptx?|docx?|xlsx?|mp3|wav|m4a|ogg|png|jpe?g|webp|mp4|webm|mkv)$/i;
const ALLOWED_UPLOAD_MIME = /^(application\/(pdf|vnd\.openxmlformats|vnd\.ms-|msword)|text\/plain|audio\/|image\/|video\/)/i;
function isAllowedUpload(file) {
  return ALLOWED_UPLOAD_EXT.test(file.name || '') || ALLOWED_UPLOAD_MIME.test(file.type || '');
}

function sanitizeFileName(name = '') {
  const cleaned = name
    .replace(/\.(pdf|pptx?|docx?|xlsx?|txt)$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || 'محاضرة';
}

function getFileIcon(name = '') {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return { icon: '📕', label: 'ملف PDF', color: '#fb7185' };
  if (lower.match(/\.(pptx|ppt)$/)) return { icon: '📽️', label: 'عرض تقديمي PowerPoint', color: '#f97316' };
  if (lower.match(/\.(xlsx|xls)$/)) return { icon: '📊', label: 'ملف إكسيل Excel', color: '#10b981' };
  if (lower.match(/\.(docx|doc)$/)) return { icon: '📘', label: 'مستند وورد Word', color: '#3b82f6' };
  if (lower.match(/\.(mp3|wav|m4a|ogg)$/)) return { icon: '🎧', label: 'تسجيل صوتي', color: '#c084fc' };
  if (lower.match(/\.(jpg|jpeg|png|webp)$/)) return { icon: '🖼️', label: 'صورة / سبورة', color: '#34d399' };
  if (lower.match(/\.(mp4|mkv|webm)$/)) return { icon: '🎬', label: 'فيديو شرح', color: '#fbbf24' };
  if (lower.endsWith('.txt')) return { icon: '📝', label: 'ملف نصي', color: '#38bdf8' };
  return { icon: '📄', label: 'ملف دراسي', color: '#38bdf8' };
}

function guessMime(name = '') {
  const l = name.toLowerCase();
  if (l.endsWith('.pdf')) return 'application/pdf';
  if (l.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (l.endsWith('.ppt')) return 'application/vnd.ms-powerpoint';
  if (l.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (l.endsWith('.doc')) return 'application/msword';
  if (l.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (l.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (l.endsWith('.mp3')) return 'audio/mpeg';
  if (l.endsWith('.wav')) return 'audio/wav';
  if (l.endsWith('.m4a')) return 'audio/mp4';
  if (l.endsWith('.ogg')) return 'audio/ogg';
  if (l.endsWith('.png')) return 'image/png';
  if (l.endsWith('.webp')) return 'image/webp';
  if (l.endsWith('.jpg') || l.endsWith('.jpeg')) return 'image/jpeg';
  if (l.endsWith('.mp4')) return 'video/mp4';
  if (l.endsWith('.webm')) return 'video/webm';
  if (l.endsWith('.mkv')) return 'video/x-matroska';
  if (l.endsWith('.txt')) return 'text/plain';
  return 'application/octet-stream';
}

function triggerDeviceDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'file';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ===== مُنسّق ردود المساعد الذكي (يحول Markdown لعناوين ونقط وصناديق منظمة بدون أي رموز) =====
function renderInlineMarkdown(text = '') {
  const str = String(text || '');
  const tokenRegex = /(`[^`]+`|\*\*[^*]+?\*\*|\*(?!\s)[^*]+?(?<!\s)\*)/g;
  const parts = [];
  let lastIdx = 0;
  let match;
  let k = 0;

  while ((match = tokenRegex.exec(str)) !== null) {
    if (match.index > lastIdx) {
      parts.push(str.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={k++} dir="ltr" className="md-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const inner = token.slice(2, -2);
      parts.push(
        <strong key={k++} dir="auto" className="md-bold">
          {inner}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const inner = token.slice(1, -1);
      parts.push(
        <em key={k++} dir="auto" className="md-italic">
          {inner}
        </em>
      );
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < str.length) {
    parts.push(str.slice(lastIdx));
  }
  return parts.length > 0 ? parts : str;
}

function FormattedAiContent({ content = '' }) {
  const blocks = useMemo(() => {
    const cleaned = String(content || '')
      .replace(/\n+#+\s*$/, '')
      .trim();
    if (!cleaned) return [];

    const lines = cleaned.split(/\r?\n/);
    const out = [];
    let i = 0;

    const isTableSep = (line = '') =>
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);

    const parseTableRow = (line = '') => {
      let s = line.trim();
      if (s.startsWith('|')) s = s.slice(1);
      if (s.endsWith('|')) s = s.slice(0, -1);
      return s.split('|').map((c) => c.trim());
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // 1. بلوك كود برمجي ```
      if (trimmed.startsWith('```')) {
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push({ type: 'code', text: codeLines.join('\n') });
        continue;
      }

      // 2. خط فاصل ---
      if (/^([-*_])\1{2,}$/.test(trimmed)) {
        out.push({ type: 'hr' });
        i++;
        continue;
      }

      // 3. عناوين # / ## / ### / ####
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        out.push({
          type: 'heading',
          level: headingMatch[1].length,
          text: headingMatch[2].replace(/#+\s*$/, '').trim(),
        });
        i++;
        continue;
      }

      // 4. تحويل أي جدول Markdown تلقائياً لبطاقات رأسية منظمة (بدون شرط | أفقية)
      if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const headers = parseTableRow(line).map((h) => h.replace(/\*\*/g, '').trim());
        i += 2;
        const cards = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const cells = parseTableRow(lines[i]);
          const title = cells[0] || '';
          const details = [];
          for (let c = 1; c < Math.max(headers.length, cells.length); c++) {
            const val = (cells[c] || '').trim();
            if (val) {
              details.push({
                label: headers[c] || `نقطة ${c}`,
                value: val,
              });
            }
          }
          if (title || details.length > 0) {
            cards.push({ title, details });
          }
          i++;
        }
        out.push({ type: 'cards', cards });
        continue;
      }

      // 5. اقتباس / قاعدة مهمة >
      if (trimmed.startsWith('>')) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        out.push({ type: 'quote', lines: qLines });
        continue;
      }

      // 6. قائمة نقطية (- أو * أو •)
      if (/^\s*[-*•]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          const isSub = /^\s{2,}[-*•]\s+/.test(lines[i]);
          const itemText = lines[i].replace(/^\s*[-*•]\s+/, '').trim();
          items.push({ text: itemText, sub: isSub });
          i++;
        }
        out.push({ type: 'ul', items });
        continue;
      }

      // 7. قائمة مرقمة (1. / 2.)
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          const itemText = lines[i].replace(/^\s*\d+[.)]\s+/, '').trim();
          items.push(itemText);
          i++;
        }
        out.push({ type: 'ol', items });
        continue;
      }

      // 8. فقرة نصية عادية
      out.push({ type: 'p', text: trimmed });
      i++;
    }

    return out;
  }, [content]);

  return (
    <div className="md-body" dir="auto">
      {blocks.map((blk, idx) => {
        if (blk.type === 'hr') {
          return <hr key={idx} className="md-hr" />;
        }
        if (blk.type === 'heading') {
          if (blk.level === 1) {
            return (
              <h2 key={idx} className="md-h1" dir="auto">
                {renderInlineMarkdown(blk.text)}
              </h2>
            );
          }
          if (blk.level === 2) {
            return (
              <h3 key={idx} className="md-h2" dir="auto">
                {renderInlineMarkdown(blk.text)}
              </h3>
            );
          }
          return (
            <h4 key={idx} className="md-h3" dir="auto">
              {renderInlineMarkdown(blk.text)}
            </h4>
          );
        }
        if (blk.type === 'code') {
          return (
            <pre key={idx} dir="ltr" className="md-code-block">
              <code>{blk.text}</code>
            </pre>
          );
        }
        if (blk.type === 'cards') {
          return (
            <div key={idx} className="md-cards-list">
              {blk.cards.map((card, cIdx) => (
                <div key={cIdx} className="md-item-card" dir="auto">
                  {card.title && (
                    <div className="md-item-card-title" dir="auto">
                      {renderInlineMarkdown(card.title)}
                    </div>
                  )}
                  <ul className="md-ul" dir="auto">
                    {card.details.map((d, dIdx) => (
                      <li key={dIdx} dir="auto">
                        <strong className="md-bold">{d.label}: </strong>
                        {renderInlineMarkdown(d.value)}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          );
        }
        if (blk.type === 'quote') {
          return (
            <blockquote key={idx} className="md-quote" dir="auto">
              {blk.lines.map((ql, qIdx) => (
                <div key={qIdx}>{renderInlineMarkdown(ql)}</div>
              ))}
            </blockquote>
          );
        }
        if (blk.type === 'ul') {
          return (
            <ul key={idx} className="md-ul" dir="auto">
              {blk.items.map((it, liIdx) => (
                <li key={liIdx} className={it.sub ? 'md-sub-li' : ''} dir="auto">
                  {renderInlineMarkdown(it.text)}
                </li>
              ))}
            </ul>
          );
        }
        if (blk.type === 'ol') {
          return (
            <ol key={idx} className="md-ol" dir="auto">
              {blk.items.map((it, liIdx) => (
                <li key={liIdx} dir="auto">
                  {renderInlineMarkdown(it)}
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={idx} className="md-p" dir="auto">
            {renderInlineMarkdown(blk.text)}
          </p>
        );
      })}
    </div>
  );
}

function SecurityWatermark({ label }) {
  if (!label) return null;
  const rows = Array.from({ length: 12 });
  return (
    <div className="sec-watermark" aria-hidden="true">
      {rows.map((_, i) => (
        <div key={i} className="sec-watermark-row">
          <span>{label}</span>
          <span>م. أحمد حسين علي</span>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

function OfflineTextViewer({ blob, protectedMode = false, isAi = false }) {
  const [text, setText] = useState('جاري فتح الملف...');
  useEffect(() => {
    let cancelled = false;
    blob
      .text()
      .then((t) => {
        if (!cancelled) setText(t);
      })
      .catch(() => {
        if (!cancelled) setText('تعذر فتح الملف النصي.');
      });
    return () => {
      cancelled = true;
    };
  }, [blob]);

  const cleanedAiText = useMemo(() => {
    if (!isAi) return text;
    return text.replace(/^دفتري \| المنصة الدراسية[\s\S]*?={20,}\s*/m, '').trim();
  }, [text, isAi]);

  return (
    <div
      dir="rtl"
      className={protectedMode ? 'no-select' : ''}
      onCopy={(e) => protectedMode && e.preventDefault()}
      onCut={(e) => protectedMode && e.preventDefault()}
      style={{
        flex: 1,
        overflow: 'auto',
        padding: '18px 16px 50px',
        background: '#060914',
        color: '#f4f6ff',
        fontSize: 15,
        lineHeight: 1.9,
        WebkitOverflowScrolling: 'touch',
      }}
    >
      <div style={{ maxWidth: 740, margin: '0 auto' }}>
        {isAi ? (
          <FormattedAiContent content={cleanedAiText} />
        ) : (
          <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{text}</div>
        )}
      </div>
    </div>
  );
}

// ===== عارض احتياطي لملفات الأوفيس المرفوعة محلياً من الجهاز =====
function OfflineOfficeViewer({ blob, fileName = '' }) {
  const [status, setStatus] = useState('جاري تجهيز الملف للعرض...');
  const [mode, setMode] = useState('');
  const [slides, setSlides] = useState([]);
  const [docxHtml, setDocxHtml] = useState('');
  const [sheets, setSheets] = useState([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [fallbackText, setFallbackText] = useState('');

  useEffect(() => {
    let cancelled = false;
    const createdUrls = [];
    const lower = (fileName || '').toLowerCase();

    async function buildOfficeView() {
      try {
        const arrayBuffer = await blob.arrayBuffer();

        if (lower.endsWith('.pptx')) {
          await ensureJsZipLoaded();
          const zip = await window.JSZip.loadAsync(arrayBuffer);
          const parser = new DOMParser();

          const slideFiles = Object.keys(zip.files)
            .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
            .sort((a, b) => {
              const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
              const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
              return na - nb;
            });

          const parsedSlides = [];
          for (let i = 0; i < slideFiles.length; i++) {
            const slidePath = slideFiles[i];
            const xmlStr = await zip.files[slidePath].async('string');
            const doc = parser.parseFromString(xmlStr, 'application/xml');

            const paragraphs = Array.from(doc.getElementsByTagNameNS('*', 'p'));
            const lines = paragraphs
              .map((p) =>
                Array.from(p.getElementsByTagNameNS('*', 't'))
                  .map((t) => t.textContent || '')
                  .join('')
                  .trim()
              )
              .filter(Boolean);

            const tables = Array.from(doc.getElementsByTagNameNS('*', 'tbl')).map((tbl) => {
              const rows = Array.from(tbl.getElementsByTagNameNS('*', 'tr'));
              return rows.map((tr) =>
                Array.from(tr.getElementsByTagNameNS('*', 'tc')).map((tc) =>
                  Array.from(tc.getElementsByTagNameNS('*', 't'))
                    .map((t) => t.textContent || '')
                    .join(' ')
                    .trim()
                )
              );
            });

            const slideNum = slidePath.match(/slide(\d+)\.xml/i)?.[1];
            const relsPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
            const slideImages = [];
            if (zip.files[relsPath]) {
              const relsXml = await zip.files[relsPath].async('string');
              const relsDoc = parser.parseFromString(relsXml, 'application/xml');
              const rels = Array.from(relsDoc.getElementsByTagName('Relationship'));
              for (const rel of rels) {
                const type = rel.getAttribute('Type') || '';
                const target = rel.getAttribute('Target') || '';
                if (type.includes('/image')) {
                  const cleanPath = target.replace(/^\.\.\//, 'ppt/');
                  if (zip.files[cleanPath]) {
                    const imgBlob = await zip.files[cleanPath].async('blob');
                    const imgUrl = URL.createObjectURL(imgBlob);
                    createdUrls.push(imgUrl);
                    slideImages.push(imgUrl);
                  }
                }
              }
            }

            parsedSlides.push({
              num: i + 1,
              title: lines[0] || `شريحة ${i + 1}`,
              bodyLines: lines.length > 1 ? lines.slice(1) : [],
              tables,
              images: slideImages,
            });
          }

          if (!cancelled) {
            setSlides(parsedSlides);
            setMode('pptx');
            setStatus('');
          }
          return;
        }

        if (lower.endsWith('.docx')) {
          try {
            await ensureMammothLoaded();
            const result = await window.mammoth.convertToHtml({ arrayBuffer });
            if (!cancelled) {
              setDocxHtml(result.value || '<p>المستند فارغ.</p>');
              setMode('docx');
              setStatus('');
            }
            return;
          } catch (mErr) {
            const txt = await extractTextFromOfficeBlob(blob, lower);
            if (!cancelled) {
              setFallbackText(txt || 'تعذر قراءة محتوى المستند.');
              setMode('fallback');
              setStatus('');
            }
            return;
          }
        }

        if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
          try {
            await ensureXlsxLoaded();
            const wb = window.XLSX.read(arrayBuffer, { type: 'array' });
            const parsedSheets = wb.SheetNames.map((name) => {
              const ws = wb.Sheets[name];
              const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
              return { name, rows };
            });
            if (!cancelled) {
              setSheets(parsedSheets);
              setActiveSheetIdx(0);
              setMode('xlsx');
              setStatus('');
            }
            return;
          } catch (xErr) {
            if (lower.endsWith('.xlsx')) {
              const txt = await extractTextFromOfficeBlob(blob, lower);
              if (!cancelled) {
                setFallbackText(txt || 'تعذر قراءة الجدول.');
                setMode('fallback');
                setStatus('');
              }
              return;
            }
            throw xErr;
          }
        }

        if (!cancelled) {
          setStatus('هذه الصيغة القديمة (.doc / .ppt) تحتاج فتحها بتطبيق خارجي — اضغط "حفظ على الهاتف 📲" بالأعلى.');
        }
      } catch (err) {
        if (!cancelled) {
          setStatus('تعذر عرض الملف داخل التطبيق. يمكنك تنزيله على هاتفك من الزر بالأعلى.');
        }
      }
    }

    buildOfficeView();
    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [blob, fileName]);

  if (status) {
    return (
      <div className="viewer-center" style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 46 }}>📄</div>
        <p style={{ color: '#cbd5ff', fontWeight: 700, maxWidth: 360, lineHeight: 1.8 }}>{status}</p>
      </div>
    );
  }

  if (mode === 'pptx') {
    return (
      <div
        dir="ltr"
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '16px 14px 60px',
          background: '#060914',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <div style={{ maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {slides.length === 0 ? (
            <p style={{ color: '#94a3b8', textAlign: 'center', marginTop: 40 }}>لا توجد شرائح قابلة للعرض.</p>
          ) : (
            slides.map((sl) => (
              <div
                key={sl.num}
                style={{
                  background: '#ffffff',
                  color: '#141833',
                  borderRadius: 16,
                  padding: '20px 18px',
                  boxShadow: '0 8px 26px rgba(0,0,0,0.45)',
                  borderTop: '4px solid #7c3aed',
                }}
              >
                <div
                  dir="rtl"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 12,
                    paddingBottom: 8,
                    borderBottom: '1px solid #e5e7eb',
                    fontSize: 12,
                    fontWeight: 800,
                    color: '#6d28d9',
                  }}
                >
                  <span>
                    شريحة {sl.num} من {slides.length}
                  </span>
                  <span>PowerPoint</span>
                </div>

                <h3 dir="auto" style={{ fontSize: 18, fontWeight: 900, marginBottom: 10, lineHeight: 1.5 }}>
                  {sl.title}
                </h3>

                {sl.bodyLines.length > 0 && (
                  <ul
                    style={{
                      paddingInlineStart: 20,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                      fontSize: 14.5,
                      lineHeight: 1.75,
                    }}
                  >
                    {sl.bodyLines.map((line, i) => (
                      <li key={i} dir="auto">
                        {line}
                      </li>
                    ))}
                  </ul>
                )}

                {sl.tables.map((tbl, tIdx) => (
                  <div key={tIdx} style={{ overflowX: 'auto', marginTop: 12 }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <tbody>
                        {tbl.map((row, rIdx) => (
                          <tr key={rIdx} style={{ background: rIdx === 0 ? '#f3f4fb' : '#fff' }}>
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                dir="auto"
                                style={{
                                  border: '1px solid #d1d5db',
                                  padding: '7px 10px',
                                  fontWeight: rIdx === 0 ? 800 : 500,
                                }}
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

                {sl.images.length > 0 && (
                  <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {sl.images.map((src, imIdx) => (
                      <img
                        key={imIdx}
                        src={src}
                        alt={`slide-${sl.num}-img-${imIdx}`}
                        style={{ maxWidth: '100%', borderRadius: 10, border: '1px solid #e5e7eb' }}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (mode === 'docx') {
    return (
      <div
        dir="auto"
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '16px 12px 60px',
          background: '#060914',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <div
          className="docx-paper"
          dangerouslySetInnerHTML={{ __html: docxHtml }}
          style={{
            maxWidth: 760,
            margin: '0 auto',
            background: '#ffffff',
            color: '#141833',
            borderRadius: 14,
            padding: '24px 20px',
            boxShadow: '0 8px 26px rgba(0,0,0,0.45)',
            fontSize: 15,
            lineHeight: 1.85,
            overflowX: 'auto',
          }}
        />
      </div>
    );
  }

  if (mode === 'xlsx') {
    const activeSheet = sheets[activeSheetIdx] || { name: '', rows: [] };
    return (
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: '#060914',
        }}
      >
        {sheets.length > 1 && (
          <div
            dir="auto"
            style={{
              display: 'flex',
              gap: 8,
              padding: '10px 14px',
              background: '#11162e',
              borderBottom: '1px solid rgba(255,255,255,0.09)',
              overflowX: 'auto',
            }}
          >
            {sheets.map((sh, idx) => (
              <button
                key={idx}
                onClick={() => setActiveSheetIdx(idx)}
                style={{
                  padding: '6px 14px',
                  borderRadius: 999,
                  border: 'none',
                  fontWeight: 800,
                  fontSize: 12,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  background: idx === activeSheetIdx ? 'linear-gradient(135deg, #7c3aed, #06b6d4)' : 'rgba(255,255,255,0.08)',
                  color: '#fff',
                }}
              >
                📊 {sh.name}
              </button>
            ))}
          </div>
        )}

        <div
          dir="auto"
          style={{
            flex: 1,
            overflow: 'auto',
            padding: '14px 12px 60px',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          <div
            style={{
              maxWidth: 920,
              margin: '0 auto',
              background: '#ffffff',
              color: '#141833',
              borderRadius: 14,
              overflowX: 'auto',
              boxShadow: '0 8px 26px rgba(0,0,0,0.45)',
            }}
          >
            {activeSheet.rows.length === 0 ? (
              <p style={{ padding: 24, textAlign: 'center', color: '#6b7194' }}>هذا الشيت فارغ.</p>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
                <tbody>
                  {activeSheet.rows.map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      style={{
                        background: rIdx === 0 ? '#ede9fe' : rIdx % 2 === 0 ? '#ffffff' : '#f8fafc',
                      }}
                    >
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          style={{
                            border: '1px solid #d1d5db',
                            padding: '9px 12px',
                            fontWeight: rIdx === 0 ? 800 : 500,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {cell !== null && cell !== undefined ? String(cell) : ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      dir="auto"
      style={{
        flex: 1,
        overflow: 'auto',
        padding: '18px 16px 40px',
        background: '#060914',
        color: '#f4f6ff',
        fontSize: 15,
        lineHeight: 1.9,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      }}
    >
      {fallbackText}
    </div>
  );
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const TOP_GAP = 12;
const clampZoom = (z) => Math.min(Math.max(z, MIN_ZOOM), MAX_ZOOM);

function OfflinePdfCanvasViewer({ blob, protectedMode = false }) {
  const scrollRef = useRef(null);
  const sizerRef = useRef(null);
  const innerRef = useRef(null);
  const zoomRef = useRef(1);
  const baseWidthRef = useRef(360);
  const rafRef = useRef(0);
  const totalPagesRef = useRef(0);

  const [status, setStatus] = useState('جاري تجهيز صفحات الكتاب...');
  const [zoomLabel, setZoomLabel] = useState(1);
  const [pageInfo, setPageInfo] = useState({ current: 1, total: 0 });

  const offsetX = (z) => {
    const el = scrollRef.current;
    if (!el) return 0;
    return Math.max(0, (el.clientWidth - baseWidthRef.current * z) / 2);
  };

  const layout = (z) => {
    const el = scrollRef.current;
    const sizer = sizerRef.current;
    const inner = innerRef.current;
    if (!el || !sizer || !inner) return;
    const w = baseWidthRef.current;
    inner.style.width = w + 'px';
    inner.style.left = offsetX(z) + 'px';
    inner.style.top = TOP_GAP + 'px';
    inner.style.transform = `scale(${z})`;
    const h = inner.offsetHeight;
    sizer.style.width = Math.max(w * z, el.clientWidth) + 'px';
    sizer.style.height = TOP_GAP + h * z + 90 + 'px';
  };

  const refreshUi = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      setZoomLabel(zoomRef.current);
      const el = scrollRef.current;
      const sizer = sizerRef.current;
      const total = totalPagesRef.current;
      if (el && sizer && total > 0) {
        const full = Math.max(sizer.offsetHeight - 90 - TOP_GAP, 1);
        const pos = (el.scrollTop + el.clientHeight / 3 - TOP_GAP) / full;
        const cur = Math.min(total, Math.max(1, Math.floor(pos * total) + 1));
        setPageInfo((p) => (p.current === cur && p.total === total ? p : { current: cur, total }));
      }
    });
  };

  const zoomAt = (next, fx, fy) => {
    const el = scrollRef.current;
    if (!el) return;
    const z = clampZoom(next);
    const prev = zoomRef.current;
    if (Math.abs(z - prev) < 0.001) return;
    const cx = (el.scrollLeft + fx - offsetX(prev)) / prev;
    const cy = (el.scrollTop + fy - TOP_GAP) / prev;
    zoomRef.current = z;
    layout(z);
    el.scrollLeft = cx * z + offsetX(z) - fx;
    el.scrollTop = cy * z + TOP_GAP - fy;
    refreshUi();
  };

  const zoomCenter = (factor) => {
    const el = scrollRef.current;
    if (!el) return;
    zoomAt(zoomRef.current * factor, el.clientWidth / 2, el.clientHeight / 2);
  };

  useEffect(() => {
    let cancelled = false;
    zoomRef.current = 1;
    totalPagesRef.current = 0;
    setZoomLabel(1);

    async function renderPdf() {
      try {
        await ensurePdfJsLoaded();

        const arrayBuffer = await blob.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({
          data: arrayBuffer,
          cMapUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/standard_fonts/',
          disableFontFace: false,
          useSystemFonts: true,
        }).promise;
        if (cancelled || !innerRef.current || !scrollRef.current) return;

        innerRef.current.innerHTML = '';
        setStatus('');
        totalPagesRef.current = pdf.numPages;
        setPageInfo({ current: 1, total: pdf.numPages });

        const desiredWidth = Math.min(scrollRef.current.clientWidth - 24, 800);
        baseWidthRef.current = desiredWidth;

        const baseMultiplier = Math.min(Math.max(window.devicePixelRatio || 2, 2) * 1.5, 3.5);
        const MAX_CANVAS_PIXELS = 12000000;

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
          if (cancelled) break;
          const page = await pdf.getPage(pageNum);
          const unscaled = page.getViewport({ scale: 1 });
          let scale = (desiredWidth / unscaled.width) * baseMultiplier;
          const projectedPixels = unscaled.width * scale * (unscaled.height * scale);
          if (projectedPixels > MAX_CANVAS_PIXELS) {
            scale *= Math.sqrt(MAX_CANVAS_PIXELS / projectedPixels);
          }
          const viewport = page.getViewport({ scale });

          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.width = '100%';
          canvas.style.height = 'auto';
          canvas.style.display = 'block';
          canvas.style.borderRadius = '10px';
          canvas.style.marginBottom = '12px';
          canvas.style.background = '#fff';
          canvas.style.boxShadow = '0 6px 20px rgba(0,0,0,0.45)';

          innerRef.current.appendChild(canvas);
          layout(zoomRef.current);
          await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
          layout(zoomRef.current);
        }
        refreshUi();
      } catch (err) {
        if (!cancelled) {
          setStatus('تعذر عرض صفحات الـ PDF داخل التطبيق. تأكد من فتح الملف مرة واحدة أثناء وجود نت لتفعيل القارئ.');
        }
      }
    }

    renderPdf();
    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [blob]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let pinch = null;
    const tap = { t: 0, x: 0, y: 0, moved: true, last: 0 };
    const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

    const onStart = (e) => {
      if (e.touches.length === 2) {
        const r = el.getBoundingClientRect();
        const a = e.touches[0];
        const b = e.touches[1];
        const mx = (a.clientX + b.clientX) / 2 - r.left;
        const my = (a.clientY + b.clientY) / 2 - r.top;
        const z = zoomRef.current;
        pinch = {
          d: dist(a, b) || 1,
          z,
          cx: (el.scrollLeft + mx - offsetX(z)) / z,
          cy: (el.scrollTop + my - TOP_GAP) / z,
        };
        tap.moved = true;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        tap.t = Date.now();
        tap.x = t.clientX;
        tap.y = t.clientY;
        tap.moved = false;
      }
    };

    const onMove = (e) => {
      if (e.touches.length === 1 && !pinch) {
        const t = e.touches[0];
        if (Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > 10) tap.moved = true;
        refreshUi();
        return;
      }
      if (e.touches.length === 2 && pinch) {
        if (e.cancelable) e.preventDefault();
        const r = el.getBoundingClientRect();
        const a = e.touches[0];
        const b = e.touches[1];
        const mx = (a.clientX + b.clientX) / 2 - r.left;
        const my = (a.clientY + b.clientY) / 2 - r.top;
        const z = clampZoom((pinch.z * dist(a, b)) / pinch.d);
        zoomRef.current = z;
        layout(z);
        el.scrollLeft = pinch.cx * z + offsetX(z) - mx;
        el.scrollTop = pinch.cy * z + TOP_GAP - my;
        refreshUi();
      }
    };

    const onEnd = (e) => {
      if (pinch && e.touches.length < 2) {
        pinch = null;
        tap.moved = true;
        if (zoomRef.current < 1.04) zoomAt(1, el.clientWidth / 2, el.clientHeight / 2);
        refreshUi();
        return;
      }
      if (e.touches.length === 0 && !tap.moved && Date.now() - tap.t < 250) {
        const now = Date.now();
        if (now - tap.last < 320) {
          const r = el.getBoundingClientRect();
          zoomAt(zoomRef.current > 1.2 ? 1 : 2.2, tap.x - r.left, tap.y - r.top);
          tap.last = 0;
        } else {
          tap.last = now;
        }
      }
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd, { passive: true });
    el.addEventListener('touchcancel', onEnd, { passive: true });
    el.addEventListener('scroll', refreshUi, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('scroll', refreshUi);
    };
  }, []);

  return (
    <div className={`pdf-wrap ${protectedMode ? 'no-select' : ''}`}>
      <div ref={scrollRef} dir="ltr" className="pdf-scroll">
        {status && <p className="pdf-status">{status}</p>}
        <div ref={sizerRef} className="pdf-sizer">
          <div ref={innerRef} className="pdf-inner" />
        </div>
      </div>

      {!status && pageInfo.total > 0 && (
        <div className="pdf-page-badge" dir="ltr">
          {pageInfo.current} / {pageInfo.total}
        </div>
      )}

      {!status && (
        <div dir="ltr" className="pdf-toolbar">
          <button
            className="zoom-btn"
            onClick={() => zoomCenter(1 / 1.25)}
            disabled={zoomLabel <= MIN_ZOOM + 0.01}
            aria-label="تصغير"
          >
            −
          </button>
          <button
            className="zoom-label"
            onClick={() => zoomAt(1, scrollRef.current.clientWidth / 2, scrollRef.current.clientHeight / 2)}
          >
            {Math.round(zoomLabel * 100)}%
          </button>
          <button
            className="zoom-btn"
            onClick={() => zoomCenter(1.25)}
            disabled={zoomLabel >= MAX_ZOOM - 0.01}
            aria-label="تكبير"
          >
            +
          </button>
        </div>
      )}
    </div>
  );
}

// =====================================================================
//  مساعدات الواجهة الجديدة (عرض فقط) — لا تلمس أي منطق بيانات أو تخزين
// =====================================================================

const TONE_COUNT = 6;
// لون ثابت لكل مجلد (يُشتق من الاسم) ليتميّز كل «فاصل» في الدفتر
function toneIndex(name = '') {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
  return h % TONE_COUNT;
}

function fileExt(name = '') {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  return m ? m[1].toUpperCase() : 'FILE';
}

function formatArNum(n) {
  return Number(n || 0).toLocaleString('ar-EG');
}

function formatArDate(ts) {
  try {
    return new Date(Number(ts)).toLocaleDateString('ar-EG', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch (e) {
    return '';
  }
}

const AI_KIND_ICON = {
  summary: 'fileText',
  explain: 'bulb',
  quiz: 'help',
  exam: 'exam',
  custom: 'chat',
};

const AI_ACTIONS = [
  { id: 'summary', icon: 'fileText', label: 'ملخص شامل', desc: 'يختصر المحاضرة في نقاط مرتبة' },
  { id: 'explain', icon: 'bulb', label: 'شرح مبسط', desc: 'يشرح الأفكار الصعبة بكلام سهل' },
  { id: 'quiz', icon: 'help', label: 'كويز سريع', desc: 'أسئلة قصيرة تقيس فهمك' },
  { id: 'exam', icon: 'exam', label: 'امتحان متوقع', desc: 'أسئلة على نمط الامتحان' },
];

const NAV_TABS = [
  { id: 'drive', label: 'المواد', icon: 'notebook' },
  { id: 'downloads', label: 'التنزيلات', icon: 'download' },
  { id: 'library', label: 'المكتبة', icon: 'library' },
  { id: 'videos', label: 'فيديوهات', icon: 'video' },
  { id: 'ai', label: 'المساعد الذكي', icon: 'sparkle' },
];

// أشكال الأيقونات: نص = path، {c:[cx,cy,r]} = دائرة، {r:[x,y,w,h,rx]} = مستطيل
const FOLDER_PATH =
  'M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.2h7.5A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-10z';

const ICON_SHAPES = {
  notebook: [{ r: [5, 3, 14, 18, 2] }, 'M9 3v18', 'M12.5 8h3', 'M12.5 12h3'],
  folder: [FOLDER_PATH],
  folderPlus: [FOLDER_PATH, 'M12 11.5v5', 'M9.5 14h5'],
  download: ['M12 4v11', 'M7.5 10.8 12 15.3l4.5-4.5', 'M5 19.5h14'],
  upload: ['M12 16.5v-12', 'M7.5 9 12 4.5 16.5 9', 'M5 19.5h14'],
  library: [{ r: [4, 4, 4, 16, 1] }, { r: [10, 4, 4, 16, 1] }, 'M15.6 5.4 18.5 4.6l3.4 14.8-2.9.8z'],
  video: [{ r: [3, 5, 18, 14, 3] }, 'M10 9.3v5.4l4.6-2.7L10 9.3z'],
  sparkle: [
    'M12 3.5l1.8 4.9 4.9 1.8-4.9 1.8L12 16.9l-1.8-4.9-4.9-1.8 4.9-1.8L12 3.5z',
    'M19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z',
  ],
  refresh: [
    'M20 11.5A8 8 0 0 0 5.6 7.2L3.5 9.5',
    'M3.5 4.5v5h5',
    'M4 12.5a8 8 0 0 0 14.4 4.3l2.1-2.3',
    'M20.5 19.5v-5h-5',
  ],
  sun: [
    { c: [12, 12, 4] },
    'M12 2.5v2.2',
    'M12 19.3v2.2',
    'M4.9 4.9l1.6 1.6',
    'M17.5 17.5l1.6 1.6',
    'M2.5 12h2.2',
    'M19.3 12h2.2',
    'M4.9 19.1l1.6-1.6',
    'M17.5 6.5l1.6-1.6',
  ],
  moon: ['M20 14.2A8.2 8.2 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2z'],
  search: [{ c: [11, 11, 6.5] }, 'M16 16l4.5 4.5'],
  x: ['M6 6l12 12', 'M18 6 6 18'],
  plus: ['M12 5v14', 'M5 12h14'],
  back: ['M4.5 12h15', 'M13.5 6l6 6-6 6'],
  chevron: ['M14.5 6l-6 6 6 6'],
  arrowDown: ['M12 4.5v15', 'M6 13.5l6 6 6-6'],
  lock: [{ r: [5, 11, 14, 9.5, 2.2] }, 'M8.2 11V8.2a3.8 3.8 0 0 1 7.6 0V11'],
  check: ['M5 12.8l4.6 4.6L19 8'],
  checkCircle: [{ c: [12, 12, 9] }, 'M8 12.4l2.8 2.8L16 9.8'],
  alert: ['M12 4 2.8 19.8h18.4L12 4z', 'M12 10v4.4', 'M12 17.1v.1'],
  info: [{ c: [12, 12, 9] }, 'M12 11v5.2', 'M12 7.9v.1'],
  trash: ['M4.5 7h15', 'M9.5 7V4.5h5V7', 'M6.5 7l.9 12.5h9.2L17.5 7', 'M10.2 10.8v5.2', 'M13.8 10.8v5.2'],
  open: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', { c: [12, 12, 2.8] }],
  phone: [{ r: [7, 2.5, 10, 19, 2.2] }, 'M12 8v5.5', 'M9.7 11.4 12 13.7l2.3-2.3'],
  send: ['M21 3 10.5 13.5', 'M21 3l-6.8 18-3.7-7.5L3 9.8 21 3z'],
  clipboard: [{ r: [5, 4.5, 14, 16.5, 2] }, { r: [9, 2.5, 6, 4, 1] }],
  fileText: [
    'M6.5 3h7.8L19 7.7V20a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
    'M14 3v5h5',
    'M8.8 12.5h6.4',
    'M8.8 16h6.4',
  ],
  bulb: [
    'M9.2 17.5h5.6',
    'M10 20.5h4',
    'M12 3.2a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.1v1.4h5v-1.4c0-.8.4-1.6 1.1-2.1A6 6 0 0 0 12 3.2z',
  ],
  help: [{ c: [12, 12, 9] }, 'M9.6 9.6a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.9-1.1 1.7', 'M12 16.8v.1'],
  exam: [{ r: [5, 4.5, 14, 16.5, 2] }, { r: [9, 2.5, 6, 4, 1] }, 'M9 14.2l2.2 2.2 3.9-4'],
  chat: ['M20.8 12a8.2 8.2 0 0 1-11.9 7.3L3.8 20.5l1.3-4.4A8.2 8.2 0 1 1 20.8 12z'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  clock: [{ c: [12, 12, 9] }, 'M12 7v5.2l3.3 2'],
  shield: [
    'M12 3l7.5 2.8v5.7c0 4.4-3.1 8-7.5 9.5-4.4-1.5-7.5-5.1-7.5-9.5V5.8L12 3z',
    'M8.8 11.8l2.2 2.2 4.2-4.2',
  ],
  bolt: ['M13.2 3 5.5 13.4h5.7L10.8 21l7.7-10.4h-5.7L13.2 3z'],
  ticket: [
    'M3.5 8.2a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v2.1a2 2 0 0 0 0 3.8v2.1a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-2.1a2 2 0 0 0 0-3.8V8.2z',
    'M14.5 6.5v2',
    'M14.5 11v2',
    'M14.5 15.5v2',
  ],
  key: [{ c: [8, 15, 4] }, 'M10.9 12.1 20 3', 'M16.2 6.8l3 3', 'M13.6 9.4l2 2'],
  bookmark: ['M6.5 3.5h11v17.2L12 16.8l-5.5 3.9V3.5z'],
  loader: ['M12 3.2a8.8 8.8 0 1 0 8.8 8.8'],
};

function Icon({ name, size = 20, className = '', strokeWidth = 1.8 }) {
  const shapes = ICON_SHAPES[name];
  if (!shapes) return null;
  return (
    <svg
      className={`icon ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes.map((s, i) =>
        typeof s === 'string' ? (
          <path key={i} d={s} />
        ) : s.c ? (
          <circle key={i} cx={s.c[0]} cy={s.c[1]} r={s.c[2]} />
        ) : (
          <rect key={i} x={s.r[0]} y={s.r[1]} width={s.r[2]} height={s.r[3]} rx={s.r[4] || 0} />
        )
      )}
    </svg>
  );
}

function parseInteractiveQuiz(rawText = '') {
  const text = String(rawText || '')
    .replace(/\$/g, '')
    .replace(/\\Theta/g, 'Θ')
    .replace(/\\Omega/g, 'Ω')
    .replace(/\\log/g, 'log')
    .replace(/\\infty/g, '∞')
    .replace(/\\le/g, '≤')
    .replace(/\\ge/g, '≥')
    .replace(/\\times/g, '×')
    .replace(/\s+([بجدهـ]\s*[\)\.\-:\–])/g, '\n$1')
    .trim();
  if (!text) return { questions: [], extraText: '' };

  const lines = text.split(/\r?\n/);
  const letterToIdx = {
    'أ': 0, 'ا': 0, 'إ': 0, 'آ': 0,
    'ب': 1,
    'ج': 2,
    'د': 3,
    'ه': 4, 'هـ': 4,
    a: 0, b: 1, c: 2, d: 3, e: 4,
  };

  const bottomAnswerKey = {};
  let answerKeyStartLine = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].replace(/[*#_]/g, '').trim();
    if (/^(?:نموذج\s*الإجابة|الإجابات(?:\s*النموذجية|\s*الصحيحة)?|الحلول|مفتاح\s*الإجابة|Answer\s*Key)\s*:?$/i.test(t)) {
      answerKeyStartLine = i;
      for (let j = i + 1; j < lines.length; j++) {
        const sub = lines[j].replace(/[*_]/g, '').trim();
        const m = sub.match(/^(?:سؤال|س|Q)?\s*(\d+)\s*[\)\.\-:\–]?\s*\(?([أاإآبدجهـA-Ea-e])\)?/i);
        if (m) {
          const qn = Number(m[1]);
          const ch = m[2].toLowerCase();
          if (letterToIdx[ch] !== undefined) bottomAnswerKey[qn] = letterToIdx[ch];
        }
      }
      break;
    }
  }

  const questions = [];
  const extraLines = [];
  let cur = null;

  const flushCur = () => {
    if (!cur) return;
    if (cur.correctIndex === -1 && bottomAnswerKey[cur.num] !== undefined) {
      cur.correctIndex = bottomAnswerKey[cur.num];
    }
    if (cur.question && cur.options.length >= 2 && cur.correctIndex >= 0 && cur.correctIndex < cur.options.length) {
      questions.push(cur);
    } else {
      extraLines.push(cur.rawLines.join('\n'));
    }
    cur = null;
  };

  const qHeaderOnlyRegex = /^(?:\*\*|#{1,4}\s*)?(?:ال)?سؤال\s*(\d+)\s*[:\-–\.]?\s*(?:\*\*)?$/i;
  const qStartRegex = /^(?:\*\*|#{1,4}\s*)?(?:(?:ال)?سؤال\s*|س\s*|Q\s*|Question\s*)?(\d+)\s*[\)\.\-:\–]\s*(.+)$/i;
  const optRegex = /^(?:[-*•]\s*)?(?:\*\*)?(?:\(([أاإآبدجهـA-Ea-e])\)|([أاإآبدجهـA-Ea-e])\s*[\)\.\-:\–])\s*(?:\*\*)?\s*(.+)$/;
  const ansRegex = /^(?:[-*•✅✔️]\s*)?(?:\*\*)?(?:الإجابة(?:\s*الصحيحة)?|الاجابة(?:\s*الصحيحة)?|الحل(?:\s*الصحيح)?|الجواب|الصحيح|Answer|Correct(?:\s*Answer)?)\s*:?\s*(?:\*\*)?\s*(.+)$/i;
  const expRegex = /^(?:[-*•💡]\s*)?(?:\*\*)?(?:الشرح|التعليل|التفسير|السبب|توضيح|Explanation|Reason)\s*:?\s*(?:\*\*)?\s*(.+)$/i;

  for (let i = 0; i < answerKeyStartLine; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (cur) cur.rawLines.push(rawLine);
      else extraLines.push('');
      continue;
    }

    const optMatch = trimmed.match(optRegex);
    if (cur && optMatch) {
      const rawLetter = (optMatch[1] || optMatch[2] || '').toLowerCase();
      const idx = letterToIdx[rawLetter];
      if (idx !== undefined) {
        const cleanOpt = optMatch[3].replace(/\*\*/g, '').trim();
        cur.options.push({ idx, text: cleanOpt });
        cur.rawLines.push(rawLine);
        continue;
      }
    }

    const ansMatch = trimmed.match(ansRegex);
    if (cur && ansMatch) {
      const ansBody = ansMatch[1].replace(/\*\*/g, '').trim();
      const letterMatch = ansBody.match(/^\(?([أاإآبدجهـA-Ea-e])\)?(?:\s*[\)\.\-:\–]|\s|$)/i);
      if (letterMatch && letterToIdx[letterMatch[1].toLowerCase()] !== undefined) {
        const targetIdx = letterToIdx[letterMatch[1].toLowerCase()];
        const foundPos = cur.options.findIndex((o) => o.idx === targetIdx);
        cur.correctIndex = foundPos >= 0 ? foundPos : targetIdx;
      } else {
        const byText = cur.options.findIndex(
          (o) => o.text && (ansBody.includes(o.text) || o.text.includes(ansBody))
        );
        if (byText >= 0) cur.correctIndex = byText;
      }
      cur.rawLines.push(rawLine);
      continue;
    }

    const expMatch = trimmed.match(expRegex);
    if (cur && expMatch) {
      cur.explanation = expMatch[1].replace(/\*\*/g, '').trim();
      cur.rawLines.push(rawLine);
      continue;
    }

    const qHeaderMatch = trimmed.match(qHeaderOnlyRegex);
    if (qHeaderMatch) {
      flushCur();
      cur = {
        num: Number(qHeaderMatch[1]) || questions.length + 1,
        question: '',
        options: [],
        correctIndex: -1,
        explanation: '',
        rawLines: [rawLine],
      };
      continue;
    }

    const qMatch = trimmed.match(qStartRegex);
    if (qMatch && !optMatch) {
      flushCur();
      cur = {
        num: Number(qMatch[1]) || questions.length + 1,
        question: qMatch[2].replace(/\*\*/g, '').trim(),
        options: [],
        correctIndex: -1,
        explanation: '',
        rawLines: [rawLine],
      };
      continue;
    }

    if (cur) {
      cur.rawLines.push(rawLine);
      if (cur.options.length === 0) {
        const cleanedQLine = trimmed
          .replace(/^(?:[-*•]\s*)?(?:\*\*)?(?:النص|السؤال|نص السؤال)\s*:?\s*(?:\*\*)?\s*/i, '')
          .replace(/\*\*/g, '')
          .trim();
        cur.question = cur.question ? `${cur.question} ${cleanedQLine}` : cleanedQLine;
      }
    } else {
      extraLines.push(rawLine);
    }
  }

  flushCur();

  return {
    questions: questions.map((q, idx) => ({
      num: idx + 1,
      question: q.question,
      options: q.options.map((o) => o.text),
      correctIndex: q.correctIndex,
      explanation: q.explanation,
    })),
    extraText: extraLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}

function InteractiveQuizView({ content, dark, onReset }) {
  const { questions, extraText } = useMemo(() => parseInteractiveQuiz(content), [content]);
  const [selectedAnswers, setSelectedAnswers] = useState({});

  useEffect(() => {
    setSelectedAnswers({});
  }, [content]);

  if (!questions || questions.length === 0) {
    return <TypedAiContent content={content} />;
  }

  const total = questions.length;
  const answeredCount = Object.keys(selectedAnswers).length;
  const score = questions.reduce((acc, q, idx) => {
    return selectedAnswers[idx] === q.correctIndex ? acc + 1 : acc;
  }, 0);
  const percent = total > 0 ? Math.round((score / total) * 100) : 0;
  const isFinished = answeredCount === total;
  const arLetters = ['أ', 'ب', 'ج', 'د', 'هـ'];

  const handleChoose = (qIdx, optIdx) => {
    if (selectedAnswers[qIdx] !== undefined) return;
    setSelectedAnswers((prev) => ({ ...prev, [qIdx]: optIdx }));
  };

  const handleRestart = () => {
    setSelectedAnswers({});
    if (onReset) onReset();
  };

  return (
    <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* شريط النتيجة والتقدم */}
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 5,
          padding: '12px 14px',
          borderRadius: '14px',
          background: dark ? 'rgba(15, 23, 42, 0.94)' : 'rgba(248, 250, 252, 0.96)',
          backdropFilter: 'blur(8px)',
          border: '1px solid rgba(59, 130, 246, 0.35)',
          boxShadow: '0 8px 20px rgba(0,0,0,0.12)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span
              style={{
                padding: '4px 10px',
                borderRadius: '999px',
                background: 'rgba(37, 99, 235, 0.18)',
                border: '1px solid rgba(59, 130, 246, 0.4)',
                fontWeight: 800,
                fontSize: '13px',
              }}
            >
              🎯 النتيجة: {score} / {total}
            </span>
            <span style={{ fontSize: '12.5px', opacity: 0.85 }}>
              تم حل <strong>{answeredCount}</strong> من <strong>{total}</strong>
            </span>
          </div>

          {answeredCount > 0 && (
            <button
              type="button"
              onClick={handleRestart}
              style={{
                padding: '5px 11px',
                borderRadius: '9px',
                border: '1px solid rgba(148,163,184,0.4)',
                background: 'transparent',
                color: 'inherit',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              إعادة الكويز 🔄
            </button>
          )}
        </div>

        <div
          style={{
            marginTop: '8px',
            height: '6px',
            borderRadius: '999px',
            background: dark ? 'rgba(51,65,85,0.7)' : '#e2e8f0',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${Math.round((answeredCount / total) * 100)}%`,
              height: '100%',
              background: 'linear-gradient(90deg, #2563eb, #16a34a)',
              transition: 'width 0.25s ease',
            }}
          />
        </div>
      </div>

      {/* بطاقات الأسئلة */}
      {questions.map((q, qIdx) => {
        const picked = selectedAnswers[qIdx];
        const hasAnswered = picked !== undefined;
        const isRight = picked === q.correctIndex;

        return (
          <div
            key={qIdx}
            style={{
              padding: '14px',
              borderRadius: '14px',
              background: dark ? 'rgba(30, 41, 59, 0.55)' : '#ffffff',
              border: hasAnswered
                ? isRight
                  ? '1.5px solid rgba(34, 197, 94, 0.55)'
                  : '1.5px solid rgba(239, 68, 68, 0.55)'
                : dark
                  ? '1px solid rgba(148, 163, 184, 0.2)'
                  : '1px solid #e2e8f0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginBottom: '10px' }}>
              <span
                style={{
                  flexShrink: 0,
                  padding: '2px 8px',
                  borderRadius: '8px',
                  background: hasAnswered
                    ? isRight
                      ? 'rgba(22, 163, 74, 0.2)'
                      : 'rgba(220, 38, 38, 0.2)'
                    : 'rgba(37, 99, 235, 0.16)',
                  fontWeight: 800,
                  fontSize: '12px',
                }}
              >
                س{q.num}
              </span>
              <div style={{ fontWeight: 700, fontSize: '14px', lineHeight: 1.6 }}>{q.question}</div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
              {q.options.map((optText, optIdx) => {
                const isSelected = picked === optIdx;
                const isCorrectOpt = q.correctIndex === optIdx;

                let bg = dark ? 'rgba(15, 23, 42, 0.6)' : '#f8fafc';
                let border = dark ? '1px solid rgba(148,163,184,0.25)' : '1px solid #cbd5e1';
                let badge = '';

                if (hasAnswered) {
                  if (isCorrectOpt) {
                    bg = 'rgba(22, 163, 74, 0.22)';
                    border = '1.5px solid #22c55e';
                    badge = '✅';
                  } else if (isSelected) {
                    bg = 'rgba(220, 38, 38, 0.22)';
                    border = '1.5px solid #ef4444';
                    badge = '❌';
                  }
                }

                return (
                  <button
                    key={optIdx}
                    type="button"
                    disabled={hasAnswered}
                    onClick={() => handleChoose(qIdx, optIdx)}
                    style={{
                      width: '100%',
                      textAlign: 'right',
                      padding: '10px 12px',
                      borderRadius: '11px',
                      background: bg,
                      border,
                      color: 'inherit',
                      fontSize: '13.5px',
                      lineHeight: 1.5,
                      cursor: hasAnswered ? 'default' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <strong
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: '24px',
                          height: '24px',
                          borderRadius: '7px',
                          background: 'rgba(148,163,184,0.18)',
                          fontSize: '12px',
                          flexShrink: 0,
                        }}
                      >
                        {arLetters[optIdx] || optIdx + 1}
                      </strong>
                      <span>{optText}</span>
                    </span>
                    {badge && <span style={{ fontSize: '15px', flexShrink: 0 }}>{badge}</span>}
                  </button>
                );
              })}
            </div>

            {hasAnswered && q.explanation && (
              <div
                style={{
                  marginTop: '10px',
                  padding: '9px 11px',
                  borderRadius: '10px',
                  background: 'rgba(59, 130, 246, 0.12)',
                  border: '1px solid rgba(59, 130, 246, 0.3)',
                  fontSize: '12.5px',
                  lineHeight: 1.6,
                }}
              >
                <strong>💡 التوضيح:</strong> {q.explanation}
              </div>
            )}
          </div>
        );
      })}

      {/* بطاقة النتيجة النهائية بعد إنهاء الكويز */}
      {isFinished && (
        <div
          style={{
            padding: '16px',
            borderRadius: '16px',
            textAlign: 'center',
            background:
              percent >= 70
                ? 'linear-gradient(135deg, rgba(22,163,74,0.22), rgba(37,99,235,0.18))'
                : 'linear-gradient(135deg, rgba(245,158,11,0.22), rgba(37,99,235,0.15))',
            border: '1.5px solid rgba(59,130,246,0.4)',
          }}
        >
          <div style={{ fontSize: '26px', marginBottom: '4px' }}>
            {percent >= 85 ? '🏆' : percent >= 65 ? '👏' : '📚'}
          </div>
          <div style={{ fontSize: '17px', fontWeight: 800, marginBottom: '4px' }}>
            نتيجتك النهائية: {score} من {total} ({percent}%)
          </div>
          <div style={{ fontSize: '13px', opacity: 0.9, marginBottom: '12px' }}>
            {percent >= 85
              ? 'ممتاز يا بطل! مستوى رائع وفاهم المحاضرة صح 🔥'
              : percent >= 65
                ? 'جيد جداً! راجع الأسئلة الغلط وهتقفلها المرة الجاية 💪'
                : 'محتاج مراجعة سريعة على ملخص المحاضرة وجرب الكويز تاني 📖'}
          </div>
          <button
            type="button"
            onClick={handleRestart}
            style={{
              padding: '9px 18px',
              borderRadius: '11px',
              border: 'none',
              background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
              color: '#ffffff',
              fontWeight: 800,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            إعادة حل الكويز من جديد 🔄
          </button>
        </div>
      )}

      {/* عرض باقي الأسئلة المقالية إن وجدت في الامتحان المتوقع */}
      {extraText && (
        <div style={{ marginTop: '6px' }}>
          <FormattedAiContent content={extraText} />
        </div>
      )}
    </div>
  );
}

function TypedAiContent({ content }) {
  const [shownLen, setShownLen] = useState(0);

  useEffect(() => {
    if (!content) {
      setShownLen(0);
      return;
    }
    setShownLen(0);
    const step = Math.max(4, Math.ceil(content.length / 240));
    const timer = setInterval(() => {
      setShownLen((prev) => {
        if (prev + step >= content.length) {
          clearInterval(timer);
          return content.length;
        }
        return prev + step;
      });
    }, 20);
    return () => clearInterval(timer);
  }, [content]);

  const isTyping = Boolean(content) && shownLen < content.length;
  const visibleText = isTyping ? content.slice(0, shownLen) : content;

  return (
    <>
      {isTyping && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '10px' }}>
          <button
            type="button"
            className="btn"
            style={{ padding: '4px 10px', fontSize: '12px' }}
            onClick={() => setShownLen(content.length)}
          >
            إظهار الكامل فوراً
          </button>
        </div>
      )}
      <FormattedAiContent content={visibleText} />
    </>
  );
}

export default function Home() {
  useEffect(() => {
    const style = document.createElement('style');
    style.id = 'daftary-no-copy';
    style.innerHTML = `
      * {
        -webkit-user-select: none !important;
        -moz-user-select: none !important;
        -ms-user-select: none !important;
        user-select: none !important;
        -webkit-touch-callout: none !important;
      }
      input, textarea, [contenteditable="true"] {
        -webkit-user-select: text !important;
        -moz-user-select: text !important;
        -ms-user-select: text !important;
        user-select: text !important;
        -webkit-touch-callout: default !important;
      }
    `;
    document.head.appendChild(style);

    const isEditable = (el) =>
      el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

    const blockEvent = (e) => {
      if (!isEditable(e.target)) e.preventDefault();
    };

    document.addEventListener('contextmenu', blockEvent);
    document.addEventListener('copy', blockEvent);
    document.addEventListener('cut', blockEvent);

    return () => {
      style.remove();
      document.removeEventListener('contextmenu', blockEvent);
      document.removeEventListener('copy', blockEvent);
      document.removeEventListener('cut', blockEvent);
    };
  }, []);
  const [tree, setTree] = useState([]);
  const [scriptUrls, setScriptUrls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [isOfflineMode, setIsOfflineMode] = useState(false);

  const [deviceId, setDeviceId] = useState('');
  const [subData, setSubData] = useState(null);
  const [trialStartAt, setTrialStartAt] = useState(null);
  const [trialNow, setTrialNow] = useState(() => Date.now());
  const [trialAiUsed, setTrialAiUsed] = useState({});
  const [trialDownloaded, setTrialDownloaded] = useState(false);
  const [trialUploaded, setTrialUploaded] = useState(false);
  const [showTrialWelcomeModal, setShowTrialWelcomeModal] = useState(false);
  const [showTrialEndedModal, setShowTrialEndedModal] = useState(false);
  const [redirectCountdown, setRedirectCountdown] = useState(10);
  const [autoRedirectCancelled, setAutoRedirectCancelled] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [activatingCode, setActivatingCode] = useState(false);
  const [codeError, setCodeError] = useState('');

  const [activeTab, setActiveTab] = useState('drive');
  const [stack, setStack] = useState([{ name: 'الرئيسية', children: [] }]);
  const [dark, setDark] = useState(true);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [showLeaderboardModal, setShowLeaderboardModal] = useState(false);
  const [leaderboardList, setLeaderboardList] = useState([]);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(false);
  const [studentDisplayName, setStudentDisplayName] = useState('');
  const [savingRank, setSavingRank] = useState(false);
  const [lbLockedMonth, setLbLockedMonth] = useState('');

  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackType, setFeedbackType] = useState('suggestion');
  const [feedbackText, setFeedbackText] = useState('');
  const [sendingFeedback, setSendingFeedback] = useState(false);
  const [publicReviews, setPublicReviews] = useState([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [adminKeyInput, setAdminKeyInput] = useState('');
  const [adminKeySaved, setAdminKeySaved] = useState('');
  const [showAdminUnlock, setShowAdminUnlock] = useState(false);
  const [showFeedbackNudge, setShowFeedbackNudge] = useState(false);
  const feedbackNudgeShownRef = useRef(false);

  useEffect(() => {
    try {
      const savedName = localStorage.getItem('daftary_student_name_v1');
      const savedLockedM = localStorage.getItem('daftary_lb_locked_month_v1');
      if (savedLockedM) setLbLockedMonth(savedLockedM);
      if (savedName) setStudentDisplayName(savedName);
      const savedAdmin = localStorage.getItem('daftary_admin_key_v1');
      if (savedAdmin) setAdminKeySaved(savedAdmin);
    } catch (_) { }
  }, []);

  useEffect(() => {
    if (!showFeedbackNudge) return;
    const t = setTimeout(() => setShowFeedbackNudge(false), 7500);
    return () => clearTimeout(t);
  }, [showFeedbackNudge]);

  const getTotalStudyMinutesAllTime = () => {
    try {
      const todayMins = Math.floor((Number(dailyStudySec) || 0) / 60);
      const prevBase = Number(localStorage.getItem('daftary_lb_prev_mins_v1') || '0');
      const lastDate = localStorage.getItem('daftary_lb_last_date_v1') || '';
      const todayKey = new Date().toISOString().slice(0, 10);
      const monthKey = todayKey.slice(0, 7);
      const savedMonth = localStorage.getItem('daftary_lb_month_v1') || '';

      if (savedMonth !== monthKey) {
        localStorage.setItem('daftary_lb_month_v1', monthKey);
        localStorage.setItem('daftary_lb_prev_mins_v1', '0');
        localStorage.setItem('daftary_lb_last_date_v1', todayKey);
        localStorage.setItem('daftary_lb_today_mins_v1', String(todayMins));
        return todayMins;
      }

      if (lastDate && lastDate !== todayKey) {
        const prevToday = Number(localStorage.getItem('daftary_lb_today_mins_v1') || '0');
        const nextBase = prevBase + prevToday;
        localStorage.setItem('daftary_lb_prev_mins_v1', String(nextBase));
        localStorage.setItem('daftary_lb_last_date_v1', todayKey);
        localStorage.setItem('daftary_lb_today_mins_v1', String(todayMins));
        return nextBase + todayMins;
      }

      localStorage.setItem('daftary_lb_last_date_v1', todayKey);
      localStorage.setItem('daftary_lb_today_mins_v1', String(todayMins));
      return prevBase + todayMins;
    } catch (_) {
      return Math.floor((Number(dailyStudySec) || 0) / 60);
    }
  };

  const fetchLeaderboard = async () => {
    setLoadingLeaderboard(true);
    try {
      const r = await fetch('/api/community?action=leaderboard');
      const d = await r.json();
      if (d && Array.isArray(d.top)) setLeaderboardList(d.top);
    } catch (_) { }
    setLoadingLeaderboard(false);
  };

  const fetchReviews = async (overrideKey) => {
    setLoadingReviews(true);
    try {
      const key = overrideKey !== undefined ? overrideKey : adminKeySaved;
      const q = key ? `&adminKey=${encodeURIComponent(key)}` : '';
      const r = await fetch(`/api/community?action=feedback${q}`);
      const d = await r.json();
      if (d && Array.isArray(d.items)) {
        setPublicReviews(d.items);
        if (key && !d.isAdmin) {
          showToast('رمز الإدارة غير صحيح', 'warn');
          setAdminKeySaved('');
          localStorage.removeItem('daftary_admin_key_v1');
        }
      }
    } catch (_) { }
    setLoadingReviews(false);
  };

  const syncMyLeaderboardRank = async (explicitName, silent = false, overrideDone = null) => {
    if (!isPaidSub) {
      if (!silent) showToast('اشترك عشان تكتب اسمك في لوحة الشرف 🔒', 'warn');
      return;
    }
    const id = deviceId || localStorage.getItem(DEVICE_STORAGE_KEY) || '';
    if (!id) return;
    const cleanName = String(explicitName ?? studentDisplayName ?? '').trim() || 'طالب دفتري';
    const mins = getTotalStudyMinutesAllTime();
    const done = overrideDone !== null ? overrideDone : Object.keys(completedIds || {}).length;
    const curMonth = new Date().toISOString().slice(0, 7);
    if (!silent) setSavingRank(true);
    try {
      localStorage.setItem('daftary_student_name_v1', cleanName);
      localStorage.setItem('daftary_lb_locked_month_v1', curMonth);
      setLbLockedMonth(curMonth);
      const r = await fetch('/api/community', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sync_leaderboard',
          id,
          name: cleanName,
          level: typeof selectedLevel !== 'undefined' ? selectedLevel : '1',
          mins,
          done,
        }),
      });
      const d = await r.json();
      if (d && Array.isArray(d.top)) setLeaderboardList(d.top);
      if (!silent) showToast('🏆 تم تسجيل اسمك في لوحة شرف الشهر!', 'ok');
    } catch (_) {
      if (!silent) showToast('تعذر الاتصال بلوحة الشرف حالياً', 'warn');
    }
    if (!silent) setSavingRank(false);
  };

  const handleDeleteLeaderboardRow = async (targetId) => {
    if (!adminKeySaved || !targetId) return;
    try {
      const r = await fetch('/api/community', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_leaderboard',
          adminKey: adminKeySaved,
          targetId,
        }),
      });
      const d = await r.json();
      if (d && d.ok && Array.isArray(d.top)) {
        setLeaderboardList(d.top);
        showToast('🗑️ تم حذف الاسم من لوحة الشرف', 'ok');
      }
    } catch (_) { }
  };



  const handleSubmitFeedback = async () => {
    const msg = feedbackText.trim();
    if (!msg) {
      showToast('اكتب اقتراحك أو رأيك الأول 💬', 'warn');
      return;
    }
    setSendingFeedback(true);
    try {
      const cleanName = studentDisplayName.trim() || 'طالب دفتري';
      if (studentDisplayName.trim()) {
        localStorage.setItem('daftary_student_name_v1', cleanName);
      }
      await fetch('/api/community', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'submit_feedback',
          type: feedbackType,
          name: cleanName,
          level: typeof selectedLevel !== 'undefined' ? selectedLevel : '1',
          message: msg,
        }),
      });
      setFeedbackText('');
      showToast('❤️ شكراً يا بطل! رأيك وصل وهينزل بعد المراجعة', 'ok');
      fetchReviews();
    } catch (_) {
      showToast('حصلت مشكلة في الإرسال، جرّب تاني', 'warn');
    }
    setSendingFeedback(false);
  };

  const handleModerateReview = async (targetId, decision) => {
    if (!adminKeySaved) return;
    try {
      const r = await fetch('/api/community', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'moderate_feedback',
          adminKey: adminKeySaved,
          targetId,
          decision,
        }),
      });
      const d = await r.json();
      if (d && d.ok && Array.isArray(d.items)) {
        setPublicReviews(d.items);
        showToast(decision === 'approve' ? '✅ تم نشر الرأي للطلبة' : '🗑️ تم حذف الرأي', 'ok');
      }
    } catch (_) { }
  };
  const getTodayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const [dailyStudySec, setDailyStudySec] = useState(0);
  const [studyDate, setStudyDate] = useState(getTodayStr);
  const [timerRunning, setTimerRunning] = useState(true);
  const [pomoMode, setPomoMode] = useState('off');
  const [pomoSecLeft, setPomoSecLeft] = useState(25 * 60);
  const [pomoDoneCount, setPomoDoneCount] = useState(0);
  const [completedIds, setCompletedIds] = useState({});
  useEffect(() => {
    const interval = setInterval(() => {
      const savedName = localStorage.getItem('daftary_student_name_v1');
      if (savedName && dailyStudySec >= 60) {
        syncMyLeaderboardRank(savedName, true);
      }
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, [dailyStudySec, completedIds, deviceId]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('daftary_completed_items_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') setCompletedIds(parsed);
      }
    } catch (_) { }
  }, []);

  const toggleCompletedItem = (item) => {
    if (!item || !item.id) return;
    setCompletedIds((prev) => {
      const next = { ...prev };
      const willBeDone = !next[item.id];
      if (willBeDone) {
        next[item.id] = { name: item.name || '', at: Date.now() };
      } else {
        delete next[item.id];
      }
      try {
        localStorage.setItem('daftary_completed_items_v1', JSON.stringify(next));
      } catch (_) { }
      try {
        showToast(
          willBeDone ? `✅ عاش! تم تسجيل إنجاز: ${item.name}` : `↩️ تم إلغاء إنجاز: ${item.name}`,
          'ok'
        );
      } catch (_) { }
      try {
        const savedName = localStorage.getItem('daftary_student_name_v1');
        if (savedName) {
          syncMyLeaderboardRank(savedName, true, Object.keys(next).length);
        }
      } catch (_) { }
      if (willBeDone && !feedbackNudgeShownRef.current) {
        feedbackNudgeShownRef.current = true;
        setShowFeedbackNudge(true);
      }
      return next;
    });
  };

  const getFolderStats = (folder) => {
    let total = 0;
    let done = 0;
    const walk = (nodes) => {
      (nodes || []).forEach((node) => {
        if (node.type === 'folder') {
          walk(node.children);
        } else {
          total += 1;
          if (completedIds[node.id]) done += 1;
        }
      });
    };
    walk(folder?.children);
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, pct };
  };
  const playGentleChime = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.18);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.65);
    } catch (_) { }
  };

  useEffect(() => {
    try {
      const today = getTodayStr();
      const raw = localStorage.getItem('daftary_study_timer_v1');
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && saved.date === today) {
          setDailyStudySec(Number(saved.seconds) || 0);
          setPomoDoneCount(Number(saved.pomodoros) || 0);
        } else {
          localStorage.setItem(
            'daftary_study_timer_v1',
            JSON.stringify({ date: today, seconds: 0, pomodoros: 0 })
          );
        }
      }
    } catch (_) { }
  }, []);

  useEffect(() => {
    if (!timerRunning) return;
    const id = setInterval(() => {
      const today = getTodayStr();
      if (today !== studyDate) {
        setStudyDate(today);
        setDailyStudySec(1);
        setPomoDoneCount(0);
        try {
          localStorage.setItem(
            'daftary_study_timer_v1',
            JSON.stringify({ date: today, seconds: 1, pomodoros: 0 })
          );
        } catch (_) { }
        return;
      }

      if (pomoMode !== 'break') {
        setDailyStudySec((prev) => {
          const next = prev + 1;
          try {
            localStorage.setItem(
              'daftary_study_timer_v1',
              JSON.stringify({ date: today, seconds: next, pomodoros: pomoDoneCount })
            );
          } catch (_) { }
          return next;
        });
      }

      if (pomoMode === 'focus' || pomoMode === 'break') {
        setPomoSecLeft((prev) => {
          if (prev <= 1) {
            playGentleChime();
            if (pomoMode === 'focus') {
              const nextCount = pomoDoneCount + 1;
              setPomoDoneCount(nextCount);
              setPomoMode('break');
              try {
                showToast('🎉 عاش! خلّصت 25 دقيقة تركيز، خد 5 دقايق راحة', 'ok');
              } catch (_) { }
              return 5 * 60;
            } else {
              setPomoMode('focus');
              try {
                showToast('⏰ الراحة خلصت! يلا نبدأ جلسة تركيز 25 دقيقة جديدة', 'ok');
              } catch (_) { }
              return 25 * 60;
            }
          }
          return prev - 1;
        });
      }
    }, 1000);
    return () => clearInterval(id);
  }, [timerRunning, studyDate, pomoMode, pomoDoneCount]);
  useEffect(() => {
    try {
      if (!localStorage.getItem('daftary_guide_seen_v1')) {
        setShowGuideModal(true);
        localStorage.setItem('daftary_guide_seen_v1', '1');
      }
    } catch (_) { }
  }, []);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');

  const [activeFile, setActiveFile] = useState(null);
  const [offlineBlobUrl, setOfflineBlobUrl] = useState(null);
  const [isPrivacyBlackout, setIsPrivacyBlackout] = useState(false);

  const [savedFiles, setSavedFiles] = useState([]);
  const [savedFolders, setSavedFolders] = useState([]);
  const [currentOfflineFolder, setCurrentOfflineFolder] = useState('root');
  const [downloadingIds, setDownloadingIds] = useState({});
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const [libraryStack, setLibraryStack] = useState([{ name: 'المكتبة', path: 'pdfs', items: [] }]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryError, setLibraryError] = useState('');

  const [videosStack, setVideosStack] = useState([{ name: 'الفيديوهات', path: 'pdfs', items: [] }]);
  const [videosLoading, setVideosLoading] = useState(false);
  const [videosSearch, setVideosSearch] = useState('');
  const [videosError, setVideosError] = useState('');

  const [aiSourceTab, setAiSourceTab] = useState('drive');
  const [aiSelectedLecture, setAiSelectedLecture] = useState(null);
  const [aiExtractedText, setAiExtractedText] = useState('');
  const [aiExtracting, setAiExtracting] = useState(false);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiActiveAction, setAiActiveAction] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [aiWasCached, setAiWasCached] = useState(false);
  const [aiResultAction, setAiResultAction] = useState('');
  const [aiCustomQuestion, setAiCustomQuestion] = useState('');
  const [aiUsedToday, setAiUsedToday] = useState(0);
  const [aiSearch, setAiSearch] = useState('');

  const fileInputRef = useRef(null);
  const pathRestoredRef = useRef(false);

  const isPaidSub = useMemo(() => {
    if (!subData || !subData.code || !subData.expiresAt) return false;
    return Date.now() < Number(subData.expiresAt);
  }, [subData]);

  const isTrialActive = useMemo(() => {
    if (isPaidSub || !trialStartAt) return false;
    return trialNow < Number(trialStartAt) + TRIAL_DURATION_MS;
  }, [isPaidSub, trialStartAt, trialNow]);

  const trialSecondsLeft = useMemo(() => {
    if (!isTrialActive || !trialStartAt) return 0;
    return Math.max(0, Math.ceil((Number(trialStartAt) + TRIAL_DURATION_MS - trialNow) / 1000));
  }, [isTrialActive, trialStartAt, trialNow]);

  const isSubscribed = useMemo(() => isPaidSub || isTrialActive, [isPaidSub, isTrialActive]);

  const startFreeTrial = () => {
    const now = Date.now();
    try {
      localStorage.setItem(TRIAL_START_KEY, String(now));
      localStorage.removeItem(TRIAL_ENDED_SHOWN_KEY);
    } catch (_) { }
    setTrialStartAt(now);
    setTrialNow(now);
    setShowTrialWelcomeModal(false);
    setActiveTab('drive');
    setShowGuideModal(true);
    showToast('🎁 بدأت تجربتك المجانية لمدة 7 دقائق!', 'ok');
  };

  const hasUsedTrialDownload = () => {
    if (isPaidSub) return false;
    if (trialDownloaded) return true;
    try {
      return localStorage.getItem(TRIAL_DOWNLOADED_KEY) === '1';
    } catch (_) {
      return false;
    }
  };

  const markTrialDownloadUsed = () => {
    if (isPaidSub) return;
    setTrialDownloaded(true);
    try {
      localStorage.setItem(TRIAL_DOWNLOADED_KEY, '1');
    } catch (_) { }
  };

  const hasUsedTrialUpload = () => {
    if (isPaidSub) return false;
    if (trialUploaded) return true;
    try {
      return localStorage.getItem(TRIAL_UPLOADED_KEY) === '1';
    } catch (_) {
      return false;
    }
  };

  const markTrialUploadUsed = () => {
    if (isPaidSub) return;
    setTrialUploaded(true);
    try {
      localStorage.setItem(TRIAL_UPLOADED_KEY, '1');
    } catch (_) { }
  };

  useEffect(() => {
    if (isPaidSub || !trialStartAt) return;
    const endAt = Number(trialStartAt) + TRIAL_DURATION_MS;
    if (Date.now() >= endAt) return;
    const id = setInterval(() => {
      const now = Date.now();
      setTrialNow(now);
      if (now >= endAt) {
        clearInterval(id);
        setActiveFile(null);
        setIsPrivacyBlackout(false);
        try {
          if (!localStorage.getItem(TRIAL_ENDED_SHOWN_KEY)) {
            localStorage.setItem(TRIAL_ENDED_SHOWN_KEY, '1');
            setShowTrialEndedModal(true);
            setRedirectCountdown(10);
            setAutoRedirectCancelled(false);
          }
        } catch (_) {
          setShowTrialEndedModal(true);
        }
      }
    }, 1000);
    return () => clearInterval(id);
  }, [isPaidSub, trialStartAt]);

  useEffect(() => {
    if (!showTrialEndedModal || autoRedirectCancelled || isPaidSub) return;
    if (redirectCountdown <= 0) {
      window.location.href = WA_CHANNEL_URL;
      return;
    }
    const t = setTimeout(() => {
      setRedirectCountdown((c) => c - 1);
    }, 1000);
    return () => clearTimeout(t);
  }, [showTrialEndedModal, redirectCountdown, autoRedirectCancelled, isPaidSub]);

  const isExpiredSub = useMemo(() => {
    if (!subData || !subData.code || !subData.expiresAt) return false;
    return Date.now() >= Number(subData.expiresAt);
  }, [subData]);

  const isProtectedFile = Boolean(activeFile && (activeFile.isGithub || activeFile.aiGenerated));
  const isProtectedScreen = Boolean(isProtectedFile || (activeTab === 'ai' && aiResponse));

  useEffect(() => {
    if (!isProtectedScreen) {
      setIsPrivacyBlackout(false);
      return;
    }

    const triggerBlackout = () => setIsPrivacyBlackout(true);

    const onVisibility = () => {
      if (document.hidden) triggerBlackout();
    };

    const onKeyDown = (e) => {
      const k = (e.key || '').toLowerCase();
      if (
        e.key === 'PrintScreen' ||
        e.keyCode === 44 ||
        ((e.ctrlKey || e.metaKey) && ['c', 's', 'p', 'u', 'a'].includes(k)) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c', 's', '3', '4', '5'].includes(k))
      ) {
        e.preventDefault();
        triggerBlackout();
        try {
          navigator.clipboard?.writeText('');
        } catch (err) { }
      }
    };

    window.addEventListener('blur', triggerBlackout);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('keydown', onKeyDown, true);

    return () => {
      window.removeEventListener('blur', triggerBlackout);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isProtectedScreen]);

  const showToast = (msg, type = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    const duration = type === 'warn' ? 6500 : 3800;
    setToast({ msg, type, closing: false });
    toastTimerRef.current = setTimeout(() => {
      setToast((prev) => (prev ? { ...prev, closing: true } : null));
      toastTimerRef.current = setTimeout(() => setToast(null), 350);
    }, duration);
  };

  const dismissToast = () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast((prev) => (prev ? { ...prev, closing: true } : null));
    toastTimerRef.current = setTimeout(() => setToast(null), 250);
  };

  const saveSubToStorage = (obj) => {
    setSubData(obj);
    try {
      if (obj) localStorage.setItem(SUB_STORAGE_KEY, JSON.stringify(obj));
      else localStorage.removeItem(SUB_STORAGE_KEY);
    } catch (e) { }
  };

  const handleActivateCode = async (e) => {
    if (e) e.preventDefault();
    const cleaned = codeInput.trim().toUpperCase();
    if (!cleaned) {
      setCodeError('من فضلك أدخل كود التفعيل الخاص بك');
      return;
    }
    const devId = deviceId || getOrCreateDeviceId();
    setActivatingCode(true);
    setCodeError('');

    try {
      const res = await fetch(SUBSCRIPTION_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'activateCode',
          code: cleaned,
          deviceId: devId,
        }),
      });
      const data = await res.json();
      if (!data.ok || !data.expiresAt) {
        setCodeError(data.error || 'تعذر تفعيل الكود');
        return;
      }

      const nextSub = {
        code: data.code || cleaned,
        deviceId: devId,
        expiresAt: Number(data.expiresAt),
      };
      saveSubToStorage(nextSub);
      setCodeInput('');
      showToast('تم تفعيل الاشتراك بنجاح على هذا الجهاز!', 'success');
    } catch (err) {
      setCodeError('تعذر الاتصال بخادم التحقق، تأكد من الإنترنت وحاول مرة أخرى');
    } finally {
      setActivatingCode(false);
    }
  };

  const verifyStoredSubscription = async (storedObj, devId) => {
    if (!storedObj?.code || !devId) return;
    if (!navigator.onLine) return;
    try {
      const res = await fetch(SUBSCRIPTION_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'checkCode',
          code: storedObj.code,
          deviceId: devId,
        }),
      });
      const data = await res.json();
      if (data && data.ok) {
        if (!data.active) {
          saveSubToStorage({ ...storedObj, expiresAt: data.expired ? Date.now() - 1000 : 0 });
        } else if (data.expiresAt) {
          saveSubToStorage({ ...storedObj, expiresAt: Number(data.expiresAt) });
        }
      }
    } catch (e) { }
  };

  const loadOfflineVault = async (validateFolder = false) => {
    try {
      const [files, folders] = await Promise.all([dbGetAll('files'), dbGetAll('folders')]);
      setSavedFiles(files);
      setSavedFolders(folders);
      if (validateFolder) {
        setCurrentOfflineFolder((prev) =>
          prev === 'root' || folders.some((f) => f.id === prev) ? prev : 'root'
        );
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchGithubLibraryPath = async (path = 'pdfs', forceRefresh = false) => {
    const cacheKey = `daftary_gh_lib_${path}`;
    if (!forceRefresh) {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (
            Date.now() - parsed.ts < LIBRARY_CACHE_TTL &&
            Array.isArray(parsed.items) &&
            parsed.items.length > 0
          ) {
            return parsed.items.filter(
              (it) => !it.name?.includes('فيديوهات') && !isBlockedSecondSem(it.name)
            );
          }
        }
      } catch (e) { }
    }

    const subPath =
      path === 'pdfs'
        ? ''
        : `/${path
          .replace(/^pdfs\/?/, '')
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`;
    const res = await fetch(`${GITHUB_LIBRARY_API}${subPath}`);
    if (!res.ok) {
      if (res.status === 403) {
        throw new Error('تم الوصول للحد المؤقت لطلبات GitHub على هذه الشبكة — جرب بعد قليل أو بدّل الشبكة');
      }
      if (res.status === 404) {
        throw new Error('مجلد pdfs غير ظاهر (تأكد أن المستودع Public على GitHub وأن الملفات محفوظة بـ Commit)');
      }
      throw new Error('تعذر تحميل محتويات المكتبة من GitHub');
    }
    const rawList = await res.json();
    if (!Array.isArray(rawList)) return [];

    const items = rawList
      .filter((entry) => {
        if (entry.name.startsWith('.')) return false;
        if (entry.name.includes('فيديوهات')) return false;
        if (isBlockedSecondSem(entry.name)) return false;
        if (entry.type === 'dir') return true;
        return entry.type === 'file' && entry.name.toLowerCase().endsWith('.pdf');
      })
      .map((entry) => ({
        id: 'gh_' + entry.sha,
        sha: entry.sha,
        name: entry.name,
        path: entry.path,
        type: entry.type === 'dir' ? 'folder' : 'file',
        download_url: entry.download_url || '',
        size: entry.size || 0,
      }))
      .sort((a, b) => {
        if (a.type === b.type) return compareNamesAr(a.name, b.name);
        return a.type === 'folder' ? -1 : 1;
      });

    if (items.length > 0) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items }));
      } catch (e) { }
    }

    return items;
  };

  const loadLibraryFolder = async (folderObj, forceRefresh = false, pushToStack = false) => {
    const targetPath = folderObj?.path || 'pdfs';
    const targetName = folderObj?.name || 'المكتبة';
    setLibraryLoading(true);
    setLibraryError('');
    try {
      const items = await fetchGithubLibraryPath(targetPath, forceRefresh);
      if (pushToStack) {
        setLibraryStack((prev) => [...prev, { name: targetName, path: targetPath, items }]);
      } else {
        setLibraryStack((prev) => {
          const next = [...prev];
          next[next.length - 1] = { name: targetName, path: targetPath, items };
          return next;
        });
      }
      if (forceRefresh) showToast('تم تحديث المكتبة بنجاح!', 'success');
    } catch (err) {
      setLibraryError(err.message || 'تعذر تحميل محتويات المكتبة');
      try {
        const raw = localStorage.getItem(`daftary_gh_lib_${targetPath}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.items)) {
            const cleanItems = parsed.items.filter(
              (it) => !it.name?.includes('فيديوهات') && !isBlockedSecondSem(it.name)
            );
            if (pushToStack) {
              setLibraryStack((prev) => [...prev, { name: targetName, path: targetPath, items: cleanItems }]);
            } else {
              setLibraryStack((prev) => {
                const next = [...prev];
                next[next.length - 1] = { name: targetName, path: targetPath, items: cleanItems };
                return next;
              });
            }
          }
        }
      } catch (e) { }
      if (forceRefresh) showToast(err.message || 'تعذر تحديث المكتبة حالياً', 'warn');
    } finally {
      setLibraryLoading(false);
    }
  };

  const handleOpenGithubFile = async (item) => {
    if (!isSubscribed) {
      showToast('هذه الميزة متاحة للمشتركين فقط', 'warn');
      return;
    }
    const localCopy = savedFiles.find((f) => f.id === item.id);
    if (localCopy && localCopy.blob) {
      handleOpenFile({ ...localCopy, isGithub: true }, true);
      return;
    }
    if (!item.download_url) {
      showToast('رابط الملف غير متوفر', 'warn');
      return;
    }
    setDownloadingIds((prev) => ({ ...prev, [item.id]: true }));
    showToast(`جاري فتح "${item.name}"...`);
    try {
      const res = await fetch(item.download_url);
      if (!res.ok) throw new Error('فشل تحميل الملف');
      const blob = await res.blob();
      if (offlineBlobUrl) {
        URL.revokeObjectURL(offlineBlobUrl);
        setOfflineBlobUrl(null);
      }
      const url = URL.createObjectURL(blob);
      setOfflineBlobUrl(url);
      setActiveFile({
        ...item,
        mimeType: 'application/pdf',
        blob,
        url,
        isLocal: true,
        isGithub: true,
      });
    } catch (err) {
      showToast('تعذر فتح الملف، تأكد من الاتصال بالإنترنت', 'warn');
    } finally {
      setDownloadingIds((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    }
  };

  const saveGithubFileOffline = async (item) => {
    if (!isSubscribed) {
      showToast('هذه الميزة متاحة للمشتركين فقط', 'warn');
      return false;
    }
    if (!isPaidSub && hasUsedTrialDownload()) {
      showToast('متاح تنزيل ملف واحد فقط في التجربة المجانية — اشترك لتنزيل جميع الملفات 🔒', 'warn');
      return false;
    }
    if (!item.download_url && !item.blob) {
      showToast('رابط الملف غير متوفر', 'warn');
      return false;
    }
    setDownloadingIds((prev) => ({ ...prev, [item.id]: true }));
    showToast(`جاري حفظ "${item.name}" في التنزيلات...`);
    try {
      let blob = item.blob;
      if (!blob) {
        const res = await fetch(item.download_url);
        if (!res.ok) throw new Error('فشل سحب الملف');
        blob = await res.blob();
      }
      await dbPut('files', {
        id: item.id,
        name: item.name,
        mimeType: 'application/pdf',
        blob,
        size: blob.size,
        folderId: 'root',
        savedAt: Date.now(),
        isGithub: true,
      });
      await loadOfflineVault();
      markTrialDownloadUsed();
      showToast(`تم حفظ "${item.name}" في قسم التنزيلات داخل التطبيق!`, 'success');
      return true;
    } catch (err) {
      showToast(`تعذر حفظ "${item.name}"`, 'warn');
      return false;
    } finally {
      setDownloadingIds((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    }
  };

  const fetchGithubVideosPath = async (path = 'pdfs', forceRefresh = false) => {
    const cacheKey = `daftary_gh_vid_${path}`;
    if (!forceRefresh) {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (
            Date.now() - parsed.ts < LIBRARY_CACHE_TTL &&
            Array.isArray(parsed.items) &&
            parsed.items.length > 0
          ) {
            return parsed.items.filter((it) => !isBlockedSecondSem(it.name));
          }
        }
      } catch (e) { }
    }

    const subPath =
      path === 'pdfs'
        ? ''
        : `/${path
          .replace(/^pdfs\/?/, '')
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`;
    const res = await fetch(`${GITHUB_LIBRARY_API}${subPath}`);
    if (!res.ok) {
      if (res.status === 403) {
        throw new Error('تم الوصول للحد المؤقت لطلبات GitHub — جرب بعد قليل');
      }
      throw new Error('تعذر تحميل الفيديوهات من GitHub');
    }

    const rawList = await res.json();
    if (!Array.isArray(rawList)) return [];

    const linksEntry = rawList.find(
      (entry) => entry.type === 'file' && entry.name.toLowerCase() === 'links.json'
    );

    let videoItems = [];
    if (linksEntry && linksEntry.download_url) {
      const jsonRes = await fetch(`${linksEntry.download_url}?t=${Date.now()}`);
      if (jsonRes.ok) {
        const linksData = await jsonRes.json();
        if (Array.isArray(linksData)) {
          videoItems = linksData.map((v, idx) => ({
            id: `vid_${linksEntry.sha}_${idx}`,
            name: v.name || 'فيديو شرح',
            url: v.url || '',
            subtitle: v.subtitle || 'قائمة تشغيل يوتيوب',
            type: 'video',
          }));
        }
      }
    }

    const folderItems = rawList
      .filter((entry) => {
        if (entry.name.startsWith('.') || entry.type !== 'dir') return false;
        if (isBlockedSecondSem(entry.name)) return false;
        if (path === 'pdfs') return entry.name.includes('فيديوهات');
        return true;
      })
      .map((entry) => ({
        id: 'gh_vid_' + entry.sha,
        sha: entry.sha,
        name: entry.name,
        path: entry.path,
        type: 'folder',
      }))
      .sort((a, b) => compareNamesAr(a.name, b.name));

    const items = [...folderItems, ...videoItems];

    if (items.length > 0) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items }));
      } catch (e) { }
    }

    return items;
  };

  const loadVideosFolder = async (folderObj, forceRefresh = false, pushToStack = false) => {
    const targetPath = folderObj?.path || 'pdfs';
    const targetName = folderObj?.name || 'الفيديوهات';
    setVideosLoading(true);
    setVideosError('');
    try {
      const items = await fetchGithubVideosPath(targetPath, forceRefresh);
      if (pushToStack) {
        setVideosStack((prev) => [...prev, { name: targetName, path: targetPath, items }]);
      } else {
        setVideosStack((prev) => {
          const next = [...prev];
          next[next.length - 1] = { name: targetName, path: targetPath, items };
          return next;
        });
      }
      if (forceRefresh) showToast('تم تحديث الفيديوهات بنجاح!', 'success');
    } catch (err) {
      setVideosError(err.message || 'تعذر تحميل الفيديوهات');
      if (forceRefresh) showToast(err.message || 'تعذر تحديث الفيديوهات حالياً', 'warn');
    } finally {
      setVideosLoading(false);
    }
  };

  const fetchDriveLive = async (manual = false) => {
    if (manual) setSyncing(true);
    try {
      const txtRes = await fetch('/drive.txt?t=' + Date.now());
      const txt = await txtRes.text();
      const urls = txt.split('\n').map((s) => s.trim()).filter(Boolean);
      setScriptUrls(urls);

      let merged = [];
      for (const url of urls) {
        const res = await fetch(url, { redirect: 'follow' });
        const data = await res.json();
        if (Array.isArray(data)) merged = merged.concat(data);
      }

      const sorted = sortTree(filterAllowedNodes(merged));
      setTree(sorted);
      localStorage.setItem('daftary_tree_cache', JSON.stringify(sorted));
      setIsOfflineMode(false);
      if (manual) showToast('تم تحديث أحدث المحاضرات من الدرايف!', 'success');
    } catch (e) {
      const cached = localStorage.getItem('daftary_tree_cache');
      if (cached) setTree(sortTree(filterAllowedNodes(JSON.parse(cached))));
      setIsOfflineMode(true);
      setActiveTab('downloads');
      if (manual) showToast('لا يوجد إنترنت — تم فتح قسم التنزيلات', 'warn');
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  };

  useEffect(() => {
    const devId = getOrCreateDeviceId();
    setDeviceId(devId);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => { });
    }
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => { });
    }

    loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js').catch(() => { });
    loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js').catch(() => { });
    loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js').catch(() => { });
    loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js').catch(() => { });

    let parsedSub = null;
    let savedDrivePath = null;
    let savedOfflineFolderId = 'root';
    let savedLibPath = null;
    let savedVidPath = null;

    try {
      const savedTheme = localStorage.getItem('daftary_theme');
      if (savedTheme) setDark(savedTheme === 'dark');

      const rawSub = localStorage.getItem(SUB_STORAGE_KEY);
      if (rawSub) {
        parsedSub = JSON.parse(rawSub);
        if (parsedSub?.code && parsedSub?.expiresAt) {
          setSubData(parsedSub);
        }
      }

      const rawTrialStart = localStorage.getItem(TRIAL_START_KEY);
      const parsedTrialStart = rawTrialStart ? Number(rawTrialStart) : null;
      if (parsedTrialStart && !Number.isNaN(parsedTrialStart)) {
        setTrialStartAt(parsedTrialStart);
      }
      try {
        const rawTrialAi = localStorage.getItem(TRIAL_AI_KEY);
        if (rawTrialAi) setTrialAiUsed(JSON.parse(rawTrialAi) || {});
        if (localStorage.getItem(TRIAL_DOWNLOADED_KEY) === '1') setTrialDownloaded(true);
        if (localStorage.getItem(TRIAL_UPLOADED_KEY) === '1') setTrialUploaded(true);
      } catch (_) { }

      const isPaidNow = Boolean(parsedSub?.code && parsedSub?.expiresAt && Date.now() < Number(parsedSub.expiresAt));
      const isTrialNow = Boolean(!isPaidNow && parsedTrialStart && Date.now() < parsedTrialStart + TRIAL_DURATION_MS);
      const activeNow = isPaidNow || isTrialNow;

      if (!isPaidNow && !parsedTrialStart) {
        setShowTrialWelcomeModal(true);
      } else if (!isPaidNow && parsedTrialStart && Date.now() >= parsedTrialStart + TRIAL_DURATION_MS) {
        if (!localStorage.getItem(TRIAL_ENDED_SHOWN_KEY)) {
          localStorage.setItem(TRIAL_ENDED_SHOWN_KEY, '1');
          setShowTrialEndedModal(true);
          setRedirectCountdown(10);
          setAutoRedirectCancelled(false);
        }
      }
      const savedTab = localStorage.getItem('daftary_active_tab');
      if (!activeNow) {
        setActiveTab('downloads');
      } else if (savedTab && ['drive', 'downloads', 'library', 'videos', 'ai'].includes(savedTab)) {
        setActiveTab(savedTab);
      }

      const rawDrivePath = localStorage.getItem('daftary_drive_path');
      if (rawDrivePath) {
        const arr = JSON.parse(rawDrivePath);
        if (Array.isArray(arr) && arr.length > 0) savedDrivePath = arr;
      }

      const rawOfflineFolder = localStorage.getItem('daftary_offline_folder');
      if (rawOfflineFolder && activeNow) {
        savedOfflineFolderId = rawOfflineFolder;
        setCurrentOfflineFolder(rawOfflineFolder);
      }

      const rawLibPath = localStorage.getItem('daftary_library_path');
      if (rawLibPath) {
        const arr = JSON.parse(rawLibPath);
        if (Array.isArray(arr) && arr.length > 0) savedLibPath = arr;
      }

      const rawVidPath = localStorage.getItem('daftary_videos_path');
      if (rawVidPath) {
        const arr = JSON.parse(rawVidPath);
        if (Array.isArray(arr) && arr.length > 0) savedVidPath = arr;
      }

      const usageRaw = localStorage.getItem('daftary_ai_usage');
      if (usageRaw) {
        const parsed = JSON.parse(usageRaw);
        if (parsed.date === getTodayKey()) setAiUsedToday(parsed.count || 0);
      }
    } catch (e) { }

    loadOfflineVault(savedOfflineFolderId !== 'root');
    if (parsedSub?.code) {
      verifyStoredSubscription(parsedSub, devId);
    }

    const activeNow = Boolean(parsedSub?.code && parsedSub?.expiresAt && Date.now() < Number(parsedSub.expiresAt));
    if (activeNow) {
      const initialLibStack = savedLibPath
        ? savedLibPath.map((s) => {
          let cachedItems = [];
          try {
            const raw = localStorage.getItem(`daftary_gh_lib_${s.path}`);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed.items)) {
                cachedItems = parsed.items.filter(
                  (it) => !it.name?.includes('فيديوهات') && !isBlockedSecondSem(it.name)
                );
              }
            }
          } catch (e) { }
          return { name: s.name, path: s.path, items: cachedItems };
        })
        : [{ name: 'المكتبة', path: 'pdfs', items: [] }];
      setLibraryStack(initialLibStack);
      const lastLib = initialLibStack[initialLibStack.length - 1];
      loadLibraryFolder({ name: lastLib.name, path: lastLib.path }, false, false);

      const initialVidStack = savedVidPath
        ? savedVidPath.map((s) => {
          let cachedItems = [];
          try {
            const raw = localStorage.getItem(`daftary_gh_vid_${s.path}`);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed.items)) {
                cachedItems = parsed.items.filter((it) => !isBlockedSecondSem(it.name));
              }
            }
          } catch (e) { }
          return { name: s.name, path: s.path, items: cachedItems };
        })
        : [{ name: 'الفيديوهات', path: 'pdfs', items: [] }];
      setVideosStack(initialVidStack);
      const lastVid = initialVidStack[initialVidStack.length - 1];
      loadVideosFolder({ name: lastVid.name, path: lastVid.path }, false, false);
    }

    const cached = localStorage.getItem('daftary_tree_cache');
    if (cached) {
      const parsed = sortTree(filterAllowedNodes(JSON.parse(cached)));
      setTree(parsed);
      setStack(rebuildStackFromNames(parsed, savedDrivePath));
      setLoading(false);
    }

    pathRestoredRef.current = true;

    if (!navigator.onLine) {
      setIsOfflineMode(true);
      setActiveTab('downloads');
      setLoading(false);
    } else if (activeNow) {
      fetchDriveLive(false);
    } else {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('daftary_theme', dark ? 'dark' : 'light');
    } catch (e) { }
  }, [dark]);

  useEffect(() => {
    try {
      localStorage.setItem('daftary_active_tab', activeTab);
    } catch (e) { }
  }, [activeTab]);

  useEffect(() => {
    if (!pathRestoredRef.current) return;
    try {
      localStorage.setItem('daftary_drive_path', JSON.stringify(stack.map((s) => s.name)));
    } catch (e) { }
  }, [stack]);

  useEffect(() => {
    if (!pathRestoredRef.current) return;
    try {
      localStorage.setItem('daftary_offline_folder', currentOfflineFolder);
    } catch (e) { }
  }, [currentOfflineFolder]);

  useEffect(() => {
    if (!pathRestoredRef.current) return;
    try {
      localStorage.setItem(
        'daftary_library_path',
        JSON.stringify(libraryStack.map((s) => ({ name: s.name, path: s.path })))
      );
    } catch (e) { }
  }, [libraryStack]);

  useEffect(() => {
    if (!pathRestoredRef.current) return;
    try {
      localStorage.setItem(
        'daftary_videos_path',
        JSON.stringify(videosStack.map((s) => ({ name: s.name, path: s.path })))
      );
    } catch (e) { }
  }, [videosStack]);

  useEffect(() => {
    if (tree.length > 0) {
      setStack((prev) => {
        let savedNames = prev.map((p) => p.name);
        if (savedNames.length <= 1) {
          try {
            const rawDrivePath = localStorage.getItem('daftary_drive_path');
            if (rawDrivePath) {
              const arr = JSON.parse(rawDrivePath);
              if (Array.isArray(arr) && arr.length > 1) savedNames = arr;
            }
          } catch (e) { }
        }
        return rebuildStackFromNames(tree, savedNames);
      });
    }
  }, [tree]);

  const saveSingleFileOffline = async (fileItem, targetFolderId = 'root', silent = false) => {
    if (!isSubscribed) {
      if (!silent) showToast('هذه الميزة متاحة للمشتركين فقط', 'warn');
      return false;
    }
    if (!isPaidSub && hasUsedTrialDownload()) {
      if (!silent) {
        showToast('متاح تنزيل ملف واحد فقط في التجربة المجانية — اشترك لتنزيل جميع الملفات 🔒', 'warn');
      }
      return false;
    }
    if (!fileItem.id || scriptUrls.length === 0) {
      if (!silent) showToast('تأكد من الاتصال بالإنترنت أولاً', 'warn');
      return false;
    }
    setDownloadingIds((prev) => ({ ...prev, [fileItem.id]: true }));
    const wantsPdf = isOfficeFile(fileItem.name, fileItem.mimeType);
    if (!silent) {
      showToast(
        wantsPdf
          ? `جاري تحويل وحفظ "${fileItem.name}" كـ PDF داخل التطبيق...`
          : `جاري حفظ "${fileItem.name}" داخل التطبيق...`
      );
    }

    try {
      const apiUrl = `${scriptUrls[0]}?fileId=${encodeURIComponent(fileItem.id)}${wantsPdf ? '&asPdf=1' : ''}`;
      const res = await fetch(apiUrl, { redirect: 'follow' });
      const data = await res.json();

      if (data.error || !data.base64) throw new Error(data.error || 'فشل سحب الملف');

      const resolvedMime = data.convertedToPdf
        ? 'application/pdf'
        : data.mimeType || guessMime(fileItem.name);
      const savedName = data.convertedToPdf
        ? fileItem.name.replace(/\.(pptx?|docx?|xlsx?)$/i, '.pdf')
        : fileItem.name;

      const byteChars = atob(data.base64);
      const byteNumbers = new Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
      const blob = new Blob([new Uint8Array(byteNumbers)], { type: resolvedMime });

      await dbPut('files', {
        id: fileItem.id,
        name: savedName,
        mimeType: resolvedMime,
        blob,
        size: blob.size,
        folderId: targetFolderId,
        savedAt: Date.now(),
      });

      await loadOfflineVault();
      markTrialDownloadUsed();
      if (!silent) showToast(`تم حفظ "${savedName}" في قسم التنزيلات!`, 'success');
      return true;
    } catch (e) {
      if (!silent) showToast(`تعذر حفظ "${fileItem.name}"`, 'warn');
      return false;
    } finally {
      setDownloadingIds((prev) => {
        const copy = { ...prev };
        delete copy[fileItem.id];
        return copy;
      });
    }
  };

  const saveEntireFolderOffline = async (folderItem, parentOfflineId = 'root') => {
    if (!isSubscribed) {
      showToast('هذه الميزة متاحة للمشتركين فقط', 'warn');
      return;
    }
    if (!isPaidSub) {
      showToast('في التجربة المجانية متاح تنزيل ملف واحد فقط (وليس مجلد كامل) — اشترك لتنزيل المجلدات بالكامل 🔒', 'warn');
      return;
    }
    const newOfflineFolderId = folderItem.id || 'fld_' + Date.now();
    await dbPut('folders', {
      id: newOfflineFolderId,
      name: folderItem.name,
      parentId: parentOfflineId,
      createdAt: Date.now(),
    });
    await loadOfflineVault();

    const children = folderItem.children || [];
    const filesInside = children.filter((c) => c.type === 'file');
    const foldersInside = children.filter((c) => c.type === 'folder');

    showToast(`جاري تنزيل محتويات "${folderItem.name}" داخل التطبيق...`);
    setDownloadingIds((prev) => ({ ...prev, [newOfflineFolderId]: true }));

    let count = 0;
    for (const f of filesInside) {
      if (await saveSingleFileOffline(f, newOfflineFolderId, true)) count++;
    }
    for (const sub of foldersInside) {
      await saveEntireFolderOffline(sub, newOfflineFolderId);
    }

    setDownloadingIds((prev) => {
      const copy = { ...prev };
      delete copy[newOfflineFolderId];
      return copy;
    });
    showToast(`تم حفظ مجلد "${folderItem.name}" (${count} ملفات) في التنزيلات!`, 'success');
  };

  const handleUploadFiles = async (e) => {
    if (!isSubscribed) {
      e.target.value = '';
      showToast('رفع الملفات متاح للمشتركين فقط', 'warn');
      return;
    }
    if (!isPaidSub && hasUsedTrialUpload()) {
      e.target.value = '';
      showToast('متاح رفع ملف واحد فقط من جهازك في التجربة المجانية — اشترك للرفع المفتوح 🔒', 'warn');
      return;
    }
    let files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    let truncatedTrialMulti = false;
    if (!isPaidSub && files.length > 1) {
      files = [files[0]];
      truncatedTrialMulti = true;
    }

    setUploading(true);
    let ok = 0;
    let rejected = 0;
    for (const file of files) {
      if (!isAllowedUpload(file)) {
        rejected++;
        continue;
      }
      try {
        await dbPut('files', {
          id: 'local_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
          name: file.name,
          mimeType: file.type || guessMime(file.name),
          blob: file,
          size: file.size,
          folderId: currentOfflineFolder,
          savedAt: Date.now(),
          uploaded: true,
        });
        ok++;
      } catch (err) {
        console.error(err);
      }
    }
    await loadOfflineVault();
    setUploading(false);
    if (ok > 0 && !isPaidSub) {
      markTrialUploadUsed();
      if (truncatedTrialMulti) {
        showToast('تم رفع ملف واحد فقط (الحد الأقصى في التجربة المجانية) — اشترك لرفع ملفات غير محدودة 🔒', 'warn');
        return;
      }
    }
    if (rejected > 0) {
      showToast(`تم رفع ${ok} وتجاهل ${rejected} (نوع غير مدعوم)`, 'warn');
    } else if (ok === files.length) {
      showToast(`تم رفع ${ok} ${ok === 1 ? 'ملف' : 'ملفات'} إلى هذا المجلد`, 'success');
    } else {
      showToast(`تم رفع ${ok} من ${files.length} ملفات فقط`, 'warn');
    }
  };

  const handleOpenFile = (item, isOfflineItem = false) => {
    if (!isSubscribed) {
      if (!isOfflineItem || !isDownloadedLecturePdf(item)) {
        showToast('متاح لغير المشتركين فتح ملفات الـ PDF المحفوظة من المحاضرات فقط', 'warn');
        return;
      }
    }

    if (offlineBlobUrl) {
      URL.revokeObjectURL(offlineBlobUrl);
      setOfflineBlobUrl(null);
    }

    const localCopy = isOfflineItem ? item : savedFiles.find((f) => f.id === item.id);
    const isGithubFlag = Boolean(
      item.isGithub || localCopy?.isGithub || String(item.id || '').startsWith('gh_')
    );
    const isAiFlag = Boolean(
      item.aiGenerated || localCopy?.aiGenerated || String(item.id || '').startsWith('ai_')
    );

    if (localCopy && localCopy.blob && (isOfflineItem || isOfflineMode || !navigator.onLine)) {
      const url = URL.createObjectURL(localCopy.blob);
      setOfflineBlobUrl(url);
      setActiveFile({
        ...localCopy,
        url,
        isLocal: true,
        isGithub: isGithubFlag,
        aiGenerated: isAiFlag,
      });
      return;
    }

    setActiveFile(
      localCopy
        ? { ...item, blob: localCopy.blob, isGithub: isGithubFlag, aiGenerated: isAiFlag }
        : { ...item, isGithub: isGithubFlag, aiGenerated: isAiFlag }
    );
  };

  const closeViewer = () => {
    setActiveFile(null);
    setIsPrivacyBlackout(false);
    if (offlineBlobUrl) {
      URL.revokeObjectURL(offlineBlobUrl);
      setOfflineBlobUrl(null);
    }
  };

  const handleSaveActiveToDevice = async () => {
    if (!activeFile) return;
    if (!isSubscribed) {
      showToast('هذه الميزة متاحة للمشتركين فقط', 'warn');
      return;
    }
    if (!isPaidSub && hasUsedTrialDownload()) {
      showToast('متاح تنزيل ملف واحد فقط في التجربة المجانية — اشترك لتنزيل جميع الملفات 🔒', 'warn');
      return;
    }

    if (
      activeFile.isGithub ||
      activeFile.aiGenerated ||
      String(activeFile.id || '').startsWith('gh_') ||
      String(activeFile.id || '').startsWith('ai_')
    ) {
      showToast('هذا الملف محمي — متاح للقراءة داخل التطبيق فقط 🔒', 'warn');
      return;
    }

    const existingBlob =
      activeFile.blob || savedFiles.find((f) => f.id === activeFile.id)?.blob || null;

    if (existingBlob) {
      triggerDeviceDownload(existingBlob, activeFile.name);
      markTrialDownloadUsed();
      showToast('تم تنزيل الملف على هاتفك 📲', 'success');
      return;
    }

    if (activeFile.id && scriptUrls.length > 0) {
      try {
        showToast(`جاري تجهيز "${activeFile.name}" للتنزيل على هاتفك...`);
        const apiUrl = `${scriptUrls[0]}?fileId=${encodeURIComponent(activeFile.id)}`;
        const res = await fetch(apiUrl, { redirect: 'follow' });
        const data = await res.json();
        if (data.error || !data.base64) throw new Error(data.error || 'فشل السحب');

        const resolvedMime = data.mimeType || guessMime(activeFile.name);
        const byteChars = atob(data.base64);
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
        const blob = new Blob([new Uint8Array(byteNumbers)], { type: resolvedMime });

        triggerDeviceDownload(blob, activeFile.name);
        showToast('تم تنزيل الملف على هاتفك 📲', 'success');
      } catch (e) {
        showToast('تعذر تنزيل الملف على الهاتف', 'warn');
      }
      return;
    }

    if (activeFile.downloadUrl) {
      window.open(activeFile.downloadUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleCreateCustomFolder = async () => {
    if (!isSubscribed) {
      showToast('إنشاء المجلدات متاح للمشتركين فقط', 'warn');
      return;
    }
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    await dbPut('folders', {
      id: 'custom_' + Date.now(),
      name: trimmed,
      parentId: currentOfflineFolder,
      createdAt: Date.now(),
    });
    setNewFolderName('');
    setShowNewFolderInput(false);
    await loadOfflineVault();
    showToast(`تم إنشاء مجلد "${trimmed}"`, 'success');
  };

  const handleMoveSavedFile = async (fileObj, newFolderId) => {
    if (!isSubscribed) {
      showToast('نقل الملفات متاح للمشتركين فقط', 'warn');
      return;
    }
    await dbPut('files', { ...fileObj, folderId: newFolderId });
    await loadOfflineVault();
    showToast('تم نقل الملف للمجلد بنجاح', 'success');
  };

  const handleDeleteOfflineFile = async (id) => {
    if (!isSubscribed) {
      showToast('حذف الملفات متاح للمشتركين فقط', 'warn');
      return;
    }
    await dbDelete('files', id);
    await loadOfflineVault();
    showToast('تم حذف الملف من التنزيلات');
  };

  const handleDeleteOfflineFolder = async (folderId) => {
    if (!isSubscribed) {
      showToast('حذف المجلدات متاح للمشتركين فقط', 'warn');
      return;
    }
    const ids = [folderId];
    for (let i = 0; i < ids.length; i++) {
      savedFolders.filter((f) => f.parentId === ids[i]).forEach((f) => ids.push(f.id));
    }
    for (const id of ids) {
      await dbDelete('folders', id);
      const inside = savedFiles.filter((f) => f.folderId === id);
      for (const f of inside) await dbDelete('files', f.id);
    }
    if (ids.includes(currentOfflineFolder)) setCurrentOfflineFolder('root');
    await loadOfflineVault();
    showToast('تم حذف المجلد ومحتوياته');
  };

  const allDriveAiFiles = useMemo(() => flattenAiFiles(tree), [tree]);
  const allOfflineAiFiles = useMemo(
    () =>
      savedFiles
        .filter((f) => isAiSupportedFile(f.name, f.mimeType))
        .sort((a, b) => compareNamesAr(a.title || a.name, b.title || b.name)),
    [savedFiles]
  );

  const handleSelectLectureForAi = async (item) => {
    if (!isSubscribed) {
      showToast('المساعد الذكي متاح للمشتركين فقط', 'warn');
      return;
    }
    const lower = (item.name || '').toLowerCase();
    if (/\.(ppt|doc|xls)$/.test(lower)) {
      showToast('صيغة الأوفيس القديمة (.doc/.ppt/.xls) غير مدعومة — استخدم الصيغ الحديثة (.docx/.pptx/.xlsx) أو PDF', 'warn');
      return;
    }

    setActiveTab('ai');
    setAiSelectedLecture(item);
    setAiExtractedText('');
    setAiResponse('');
    setAiResultAction('');
    setAiWasCached(false);
    setAiExtracting(true);

    try {
      const localMatch = item.blob ? item : savedFiles.find((f) => f.id === item.id);
      let fileBlob = localMatch?.blob || null;
      let resolvedName = localMatch?.name || item.name;
      let resolvedMime = localMatch?.mimeType || item.mimeType || '';

      if (!fileBlob && item.download_url) {
        const res = await fetch(item.download_url);
        if (!res.ok) throw new Error('تعذر سحب ملف المحاضرة من المكتبة');
        fileBlob = await res.blob();
      }

      if (!fileBlob) {
        if (!item.id || scriptUrls.length === 0) {
          throw new Error('تأكد من الاتصال بالإنترنت لقراءة المحاضرة');
        }
        const apiUrl = `${scriptUrls[0]}?fileId=${encodeURIComponent(item.id)}`;
        const res = await fetch(apiUrl, { redirect: 'follow' });
        const data = await res.json();
        if (data.error || !data.base64) throw new Error('تعذر سحب ملف المحاضرة');

        const byteChars = atob(data.base64);
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
        resolvedMime = data.mimeType || guessMime(item.name);
        fileBlob = new Blob([new Uint8Array(byteNumbers)], { type: resolvedMime });
      }

      const text = await extractTextFromFileBlob(fileBlob, resolvedName, resolvedMime || fileBlob.type);
      if (!text || text.length < 15) {
        showToast('الملف لا يحتوي على نص قابل للقراءة (قد يكون صوراً سكان فقط أو فارغاً)', 'warn');
        setAiExtractedText('');
      } else {
        setAiExtractedText(text);
        showToast('تم استخراج محتوى الملف وهو جاهز للمساعد الذكي!', 'success');
      }
    } catch (err) {
      showToast(err.message || 'تعذر قراءة محتوى الملف', 'warn');
    } finally {
      setAiExtracting(false);
    }
  };

  const incrementDailyUsage = () => {
    const today = getTodayKey();
    let currentCount = 0;
    try {
      const raw = localStorage.getItem('daftary_ai_usage');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.date === today) currentCount = parsed.count || 0;
      }
      const nextCount = currentCount + 1;
      localStorage.setItem('daftary_ai_usage', JSON.stringify({ date: today, count: nextCount }));
      setAiUsedToday(nextCount);
    } catch (e) {
      setAiUsedToday((c) => c + 1);
    }
  };

  const handleRunAiAction = async (action, forceFresh = false) => {
    if (!isSubscribed) {
      showToast('المساعد الذكي متاح للمشتركين فقط', 'warn');
      return;
    }
    if (!aiSelectedLecture || !aiExtractedText) {
      showToast('اختر ملفاً قابلاً للقراءة أولاً', 'warn');
      return;
    }
    if (aiGenerating) return;

    if (!isPaidSub && trialAiUsed && trialAiUsed[action]) {
      showToast('استخدمت تجربتك المجانية لهذه الأداة (مرة واحدة) — اشترك للاستخدام المفتوح 🚀', 'warn');
      return;
    }
    if (action === 'custom') {
      if (!aiCustomQuestion.trim()) {
        showToast('اكتب سؤالك أولاً', 'warn');
        return;
      }
      if (aiUsedToday >= DAILY_AI_LIMIT) {
        showToast('خلّصت الـ 5 أسئلة المخصصة النهاردة — استخدم زرار المتابعة مع ChatGPT أو Gemini', 'warn');
        return;
      }
    }

    setAiGenerating(true);
    setAiActiveAction(action);
    setAiResponse('');
    setAiResultAction('');
    setAiWasCached(false);

    try {
      const cleanedText = aiExtractedText
        .replace(/---\s*صفحة\s*\d+\s*---/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      let optimizedText = cleanedText;
      if (cleanedText.length > 24000) {
        const headPart = cleanedText.slice(0, 14000);
        const midStart = Math.floor(cleanedText.length / 2) - 2500;
        const midPart = cleanedText.slice(midStart, midStart + 5000);
        const tailPart = cleanedText.slice(-5000);
        optimizedText = `${headPart}\n...\n${midPart}\n...\n${tailPart}`;
      }

      const res = await fetch(AI_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action,
          lectureId: forceFresh ? `${aiSelectedLecture.id || aiSelectedLecture.name}_fresh_${Date.now()}` : (aiSelectedLecture.id || aiSelectedLecture.name),
          lectureName: aiSelectedLecture.name,
          text: optimizedText,
          question:
            action === 'custom'
              ? aiCustomQuestion.trim()
              : action === 'quiz'
                ? 'ممنوع كتابة أي ملخص أو تعريفات أو مقدمات أو عناوين أقسام أو رموز $ نهائياً. اكتب 8 أسئلة اختيار من متعدد (MCQ) فقط من محتوى الملف، والتزم حرفياً بهذا التنسيق لكل سؤال:\nس1: نص السؤال؟\nأ) الاختيار الأول\nب) الاختيار الثاني\nج) الاختيار الثالث\nد) الاختيار الرابع\nالإجابة الصحيحة: أ\nالشرح: سبب الإجابة في سطر واحد مختصر.'
                : action === 'exam'
                  ? 'ممنوع كتابة أسئلة مقالية أو عناوين أقسام ثانية أو مقدمات أو رموز $ نهائياً. اكتب 10 أسئلة امتحان متوقع اختيار من متعدد (MCQ) فقط تغطي أهم أفكار المحاضرة ومستويات الفهم، والتزم حرفياً بهذا التنسيق لكل سؤال:\nس1: نص السؤال؟\nأ) الاختيار الأول\nب) الاختيار الثاني\nج) الاختيار الثالث\nد) الاختيار الرابع\nالإجابة الصحيحة: أ\nالشرح: سبب الإجابة في سطر واحد مختصر.'
                  : '',
          concise: false,
        }),
      });
      const data = await res.json();
      if (!data.ok || !data.result) {
        throw new Error(data.error || 'حدث خطأ أثناء الاتصال بالذكاء الاصطناعي');
      }

      setAiResponse(data.result);
      setAiResultAction(action);
      setAiWasCached(Boolean(data.cached));
      if (!isPaidSub) {
        const nextTrialAi = { ...(trialAiUsed || {}), [action]: true };
        setTrialAiUsed(nextTrialAi);
        try {
          localStorage.setItem(TRIAL_AI_KEY, JSON.stringify(nextTrialAi));
        } catch (_) { }
      }
      if (action === 'custom') {
        incrementDailyUsage();
      }
    } catch (err) {
      showToast(err.message || 'تعذر الحصول على رد، جرب المتابعة مع ChatGPT أو Gemini', 'warn');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleSaveAiResult = async () => {
    const label = AI_ACTION_LABELS[aiResultAction];
    if (!aiResponse || !label) return;

    try {
      const lectureName = aiSelectedLecture?.name || 'محاضرة';
      const kindInfo = AI_KIND_TAGS[aiResultAction] || { tag: label, icon: '🤖', color: '#38bdf8' };
      const savedAt = Date.now();
      const shortQ =
        aiResultAction === 'custom' && aiCustomQuestion.trim()
          ? aiCustomQuestion.trim().slice(0, 40)
          : label;
      const title = `${lectureName.replace(/\.(pdf|pptx?|docx?|xlsx?|txt)$/i, '')} — ${shortQ}`;

      const headerLines = [
        'دفتري | المنصة الدراسية',
        '========================================',
        `المحاضرة: ${lectureName}`,
        `النوع: ${label}`,
      ];
      if (aiResultAction === 'custom' && aiCustomQuestion.trim()) {
        headerLines.push(`السؤال: ${aiCustomQuestion.trim()}`);
      }
      headerLines.push(`التاريخ: ${getTodayKey()}`, '========================================', '');

      const header = headerLines.join('\r\n');
      const body = aiResponse.replace(/\r?\n/g, '\r\n');
      const blob = new Blob(['\uFEFF' + header + body + '\r\n'], {
        type: 'text/plain;charset=utf-8',
      });

      const baseName = `${sanitizeFileName(lectureName)}_${aiResultAction}`;
      let fileName = `${baseName}.txt`;
      let n = 2;
      while (savedFiles.some((f) => f.folderId === 'root' && f.name === fileName)) {
        fileName = `${baseName} (${n++}).txt`;
      }

      await dbPut('files', {
        id: 'ai_' + savedAt + '_' + Math.random().toString(36).slice(2, 8),
        name: fileName,
        title,
        kind: aiResultAction,
        kindLabel: label,
        kindTag: kindInfo.tag,
        lectureName,
        content: aiResponse,
        mimeType: 'text/plain',
        blob,
        size: blob.size,
        folderId: 'root',
        savedAt,
        aiGenerated: true,
      });

      await loadOfflineVault();
      showToast(`تم حفظ "${title}" في قسم التنزيلات داخل التطبيق`, 'success');
    } catch (e) {
      showToast('تعذر حفظ النتيجة', 'warn');
    }
  };

  const handleOpenExternalAi = async (target) => {
    const qPart = aiCustomQuestion.trim()
      ? `\n\nسؤالي عن الملف:\n${aiCustomQuestion.trim()}`
      : '\n\nاشرحلي المحتوى ده ولخّص أهم نقاطه وجاوب على أسئلتي:';
    const payload = `اسم الملف: ${aiSelectedLecture?.name || ''}${qPart}\n\nمحتوى الملف:\n${(
      aiExtractedText || ''
    ).slice(0, 24000)}`;

    try {
      await navigator.clipboard.writeText(payload);
      showToast(
        `تم نسخ محتوى المحاضرة! اعمل لصق (Paste) داخل ${target === 'chatgpt' ? 'ChatGPT' : 'Gemini'}`,
        'success'
      );
    } catch (e) {
      showToast('افتح الموقع واعمل لصق للنص', 'warn');
    }

    const url = target === 'chatgpt' ? 'https://chatgpt.com/' : 'https://gemini.google.com/app';
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const remainingQuestions = Math.max(0, DAILY_AI_LIMIT - aiUsedToday);

  const current = stack[stack.length - 1] || { name: 'الرئيسية', children: [] };

  const { foldersCount, filesCount, filtered } = useMemo(() => {
    const children = (current.children || []).filter((i) => !isBlockedSecondSem(i.name));
    const fCount = children.filter((i) => i.type === 'folder').length;
    const dCount = children.filter((i) => i.type === 'file').length;
    const list = children.filter((item) => {
      const matchSearch = item.name.toLowerCase().includes(search.toLowerCase());
      const matchType = filterType === 'all' || item.type === filterType;
      return matchSearch && matchType;
    });
    return { foldersCount: fCount, filesCount: dCount, filtered: list };
  }, [current, search, filterType]);

  const savedIdsSet = useMemo(() => new Set(savedFiles.map((f) => f.id)), [savedFiles]);

  const navigateTo = (index) => {
    setStack(stack.slice(0, index + 1));
    setSearch('');
    setFilterType('all');
  };

  const currentLibrary = libraryStack[libraryStack.length - 1] || { name: 'المكتبة', path: 'pdfs', items: [] };
  const filteredLibraryItems = useMemo(() => {
    return (currentLibrary.items || []).filter(
      (item) =>
        !item.name?.includes('فيديوهات') &&
        !isBlockedSecondSem(item.name) &&
        item.name.toLowerCase().includes(librarySearch.toLowerCase())
    );
  }, [currentLibrary, librarySearch]);

  const navigateLibraryTo = (index) => {
    const nextStack = libraryStack.slice(0, index + 1);
    setLibraryStack(nextStack);
    setLibrarySearch('');
    const target = nextStack[nextStack.length - 1];
    if (target) {
      loadLibraryFolder({ name: target.name, path: target.path }, false, false);
    }
  };

  const currentVideos = videosStack[videosStack.length - 1] || { name: 'الفيديوهات', path: 'pdfs', items: [] };
  const filteredVideosItems = useMemo(() => {
    return (currentVideos.items || []).filter(
      (item) =>
        !isBlockedSecondSem(item.name) &&
        item.name.toLowerCase().includes(videosSearch.toLowerCase())
    );
  }, [currentVideos, videosSearch]);

  const navigateVideosTo = (index) => {

    const nextStack = videosStack.slice(0, index + 1);
    setVideosStack(nextStack);
    setVideosSearch('');
    const target = nextStack[nextStack.length - 1];
    if (target) {
      loadVideosFolder({ name: target.name, path: target.path }, false, false);
    }
  };
  const [showNotifPanel, setShowNotifPanel] = useState(false);
  const [notifPerm, setNotifPerm] = useState('default');
  const [selectedLevel, setSelectedLevel] = useState('1');

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setNotifPerm(Notification.permission);
      }
      const savedLvl = localStorage.getItem('daftary_student_level_v1');
      if (savedLvl === '1' || savedLvl === '2') {
        setSelectedLevel(savedLvl);
      }
    } catch (_) { }
  }, []);

  const handleSelectStudentLevel = (lvl) => {
    setSelectedLevel(lvl);
    try {
      localStorage.setItem('daftary_student_level_v1', lvl);
    } catch (_) { }
  };

  const smartReport = useMemo(() => {
    const rootNode = stack[0];
    const rootChildren = rootNode?.children || [];
    let totalFiles = 0;
    let doneFiles = 0;
    const subjectMap = new Map();

    const isNonSubjectFolder = (name = '') =>
      /ملفات الكلية|شئون|شؤون|جداول|أكواد|اكواد|مقررات|خطة|study\s*plan/i.test(name);

    const collectFiles = (nodes, bucket) => {
      (nodes || []).forEach((n) => {
        if (n.type === 'folder') {
          collectFiles(n.children, bucket);
        } else {
          bucket.push(n);
        }
      });
    };

    const inspectSubjectFolder = (subFolder, levelName, subjectsContainerPath) => {
      if (isNonSubjectFolder(subFolder.name) || isBlockedSecondSem(subFolder.name)) return;
      const files = [];
      collectFiles(subFolder.children, files);
      if (files.length === 0) return;

      const done = files.filter((f) => completedIds[f.id]).length;
      const remaining = files.length - done;
      totalFiles += files.length;
      doneFiles += done;

      const subjectPath = [...subjectsContainerPath, subFolder];
      const key = subFolder.name.trim().toLowerCase();
      const existing = subjectMap.get(key);

      if (existing) {
        existing.total += files.length;
        existing.done += done;
        existing.remaining += remaining;
        if (remaining > 0 && existing.primaryRemaining === 0) {
          existing.subjectPath = subjectPath;
          existing.primaryRemaining = remaining;
        }
      } else {
        subjectMap.set(key, {
          id: subFolder.id || `${levelName}-${key}`,
          name: subFolder.name.trim(),
          levelName,
          total: files.length,
          done,
          remaining,
          subjectPath,
          primaryRemaining: remaining,
        });
      }
    };

    const targetLevelNode = rootChildren.find((node) => {
      if (node.type !== 'folder' || isBlockedSecondSem(node.name)) return false;
      const n = node.name.toLowerCase();
      if (selectedLevel === '1') {
        return (n.includes('1') || n.includes('أولى') || n.includes('اولى')) && !n.includes('2');
      }
      return n.includes('2') || n.includes('تانية') || n.includes('ثانية');
    });

    if (targetLevelNode) {
      const levelChildren = (targetLevelNode.children || []).filter(
        (c) => c.type === 'folder' && !isBlockedSecondSem(c.name) && !isNonSubjectFolder(c.name)
      );

      const termFolders = levelChildren.filter((c) =>
        (c.children || []).some(
          (sub) => sub.type === 'folder' && !isBlockedSecondSem(sub.name) && !isNonSubjectFolder(sub.name)
        )
      );

      if (termFolders.length > 0) {
        termFolders.forEach((termNode) => {
          const subjectsContainerPath = [rootNode, targetLevelNode, termNode];
          (termNode.children || []).forEach((subNode) => {
            if (subNode.type === 'folder') {
              inspectSubjectFolder(subNode, targetLevelNode.name, subjectsContainerPath);
            }
          });
        });
      } else {
        const subjectsContainerPath = [rootNode, targetLevelNode];
        levelChildren.forEach((subNode) => {
          inspectSubjectFolder(subNode, targetLevelNode.name, subjectsContainerPath);
        });
      }
    }

    const unstartedSubjects = [];
    const inProgressSubjects = [];
    const completedSubjects = [];

    subjectMap.forEach((entry) => {
      if (entry.done === 0) {
        unstartedSubjects.push(entry);
      } else if (entry.remaining > 0) {
        inProgressSubjects.push(entry);
      } else {
        completedSubjects.push(entry);
      }
    });

    const minsToday = Math.floor(dailyStudySec / 60);
    const items = [];
    const levelLabel = selectedLevel === '1' ? 'Level 1' : 'Level 2';

    if (minsToday < 10) {
      items.push({
        id: 'status-start',
        type: 'status',
        title: `وضعك النهاردة (${levelLabel}) ⏱️`,
        body: `ذاكرت ${formatArNum(minsToday)} دقيقة لحد دلوقتي، وأنجزت ${formatArNum(doneFiles)} من أصل ${formatArNum(totalFiles)} محاضرة. ابدأ جلسة 25 دقيقة عشان تسخّن!`,
      });
    } else {
      items.push({
        id: 'status-good',
        type: 'status',
        title: `عاش على مجهودك (${levelLabel}) 🔥`,
        body: `ذاكرت النهاردة ${formatArNum(minsToday)} دقيقة (${formatArNum(pomoDoneCount)} جلسات تركيز)، ومخلّص ${formatArNum(doneFiles)} من ${formatArNum(totalFiles)} محاضرة.`,
      });
    }

    inProgressSubjects.forEach((sub) => {
      items.push({
        id: `progress-${sub.id}`,
        type: 'task',
        title: `كمّل مادة «${sub.name}» 📚`,
        body: `أنت ذاكرت ${formatArNum(sub.done)} من ${formatArNum(sub.total)} ملف في المادة دي، ولسه عليك ${formatArNum(sub.remaining)} ملف.`,
        btnLabel: `كمّل محاضرات «${sub.name}» ←`,
        subjectPath: sub.subjectPath,
      });
    });

    unstartedSubjects.forEach((sub) => {
      items.push({
        id: `unstarted-${sub.id}`,
        type: 'task',
        title: `مادة «${sub.name}» لسه ما ذاكرتهاش ⚠️`,
        body: `لسه ما خلّصتش فيها ولا محاضرة (فيها ${formatArNum(sub.total)} ملفات). ادخل على ملفاتها وابدأ فيها!`,
        btnLabel: `ادخل على محاضرات «${sub.name}» ←`,
        subjectPath: sub.subjectPath,
      });
    });

    completedSubjects.forEach((sub) => {
      items.push({
        id: `completed-${sub.id}`,
        type: 'done',
        title: `تم إنجاز مادة «${sub.name}» بالكامل ✅`,
        body: `عاش! خلّصت كل ملفات المادة (${formatArNum(sub.total)} من ${formatArNum(sub.total)} ملف).`,
        btnLabel: `مراجعة ملفات «${sub.name}» ←`,
        subjectPath: sub.subjectPath,
      });
    });

    return {
      totalFiles,
      doneFiles,
      minsToday,
      unstartedSubjects,
      inProgressSubjects,
      completedSubjects,
      items,
    };
  }, [stack, completedIds, dailyStudySec, pomoDoneCount, selectedLevel]);

  const urlBase64ToUint8Array = (base64String) => {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  };

  const buildPushPendingList = () => {
    const lvl = selectedLevel === '2' ? 'Level 2' : 'Level 1';
    const items = [];
    (smartReport.unstartedSubjects || []).forEach((sub) => {
      if (sub && sub.name) {
        items.push(`مادة «${sub.name}» (${lvl}) لسه ما ذاكرتهاش — ادخل ابدأ فيها دلوقتي!`);
      }
    });
    (smartReport.inProgressSubjects || []).forEach((sub) => {
      if (sub && sub.name) {
        items.push(`كمّل مادة «${sub.name}» (${lvl}) — لسه عليك ${formatArNum(sub.remaining)} ملفات.`);
      }
    });
    return items.slice(0, 12);
  };

  const buildPushSummaryText = () => {
    const list = buildPushPendingList();
    if (list.length > 0) {
      return list[0];
    }
    const lvl = selectedLevel === '2' ? 'Level 2' : 'Level 1';
    return `عاش! مخلّص مواد ${lvl} المتاحة — راجع بالكويز السريع!`;
  };

  const sendSystemNotification = (title, body) => {
    try {
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        new Notification(title, { body, icon: '/icon-192.png' });
        return;
      }
      if (typeof window !== 'undefined' && localStorage.getItem('daftary_inapp_notif') === '1') {
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          navigator.vibrate([120, 60, 120]);
        }
        showToast(`🔔 ${title}: ${body}`, 'ok');
      }
    } catch (_) { }
  };

  const requestBrowserNotifications = async () => {
    try {
      if (typeof window === 'undefined' || !('Notification' in window)) {
        try { localStorage.setItem('daftary_inapp_notif', '1'); } catch (_) { }
        setNotifPerm('granted');
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          navigator.vibrate([120, 60, 120]);
        }
        showToast('🔔 تم تفعيل تذكيرات المذاكرة داخل التطبيق بنجاح!', 'ok');
        return;
      }
      const res = await Notification.requestPermission();
      setNotifPerm(res);
      if (res !== 'granted') {
        showToast('تم رفض إذن الإشعارات من المتصفح', 'warn');
        return;
      }

      const summary = buildPushSummaryText();

      if ('serviceWorker' in navigator && 'PushManager' in window) {
        const reg = await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
        const vapidPublicKey =
          process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
          'BNl2YhlculBGPtH3L9fke6H8iPbD6HYhWmPGxy2HdKQAenDZszuTArOJQemCnUjuWC9MGegnJWtHdxFGssRSpEk';

        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
          });
        }

        const subJson = sub.toJSON();
        localStorage.setItem('daftary_push_endpoint_v1', subJson.endpoint || '');

        await fetch('/api/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'subscribe',
            subscription: subJson,
            level: selectedLevel,
            summary,
            pendingList: buildPushPendingList(),
          }),
        });
        showToast('🔔 تم تفعيل إشعارات الخلفية كل 4 ساعات بنجاح!', 'ok');
      } else {
        showToast('🔔 تم تفعيل إشعارات المتصفح بنجاح', 'ok');
        sendSystemNotification('دفتري • المساعد الذكي 🤖', summary);
      }
    } catch (err) {
      showToast('حدث خطأ أثناء تفعيل إشعارات الخلفية', 'warn');
    }
  };

  useEffect(() => {
    if (!smartReport.totalFiles) return;
    const syncTimer = setTimeout(() => {
      try {
        const ep = localStorage.getItem('daftary_push_endpoint_v1');
        if (!ep) return;
        fetch('/api/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync',
            endpoint: ep,
            level: selectedLevel,
            summary: buildPushSummaryText(),
            pendingList: buildPushPendingList(),
          }),
        }).catch(() => { });
      } catch (_) { }
    }, 2000);
    return () => clearTimeout(syncTimer);
  }, [smartReport.doneFiles, selectedLevel]);

  useEffect(() => {
    if (!smartReport.totalFiles) return;
    const timer = setTimeout(() => {
      try {
        const today = getTodayStr();
        const key = `daftary_ai_nudge_${today}_L${selectedLevel}`;
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, '1');
        const msg = `🤖 ${buildPushSummaryText()}`;
        showToast(msg, 'ok');
      } catch (_) { }
    }, 5000);
    return () => clearTimeout(timer);
  }, [smartReport.totalFiles, selectedLevel]);
  const currentFolderObj = savedFolders.find((f) => f.id === currentOfflineFolder);
  const visibleOfflineFolders = useMemo(
    () =>
      isSubscribed
        ? savedFolders
          .filter((f) => f.parentId === currentOfflineFolder)
          .sort((a, b) => compareNamesAr(a.name, b.name))
        : [],
    [isSubscribed, savedFolders, currentOfflineFolder]
  );
  const visibleOfflineFiles = useMemo(() => {
    const list = isSubscribed
      ? savedFiles.filter((f) => f.folderId === currentOfflineFolder)
      : savedFiles.filter((f) => isDownloadedLecturePdf(f));
    return [...list].sort((a, b) => compareNamesAr(a.title || a.name, b.title || b.name));
  }, [isSubscribed, savedFiles, currentOfflineFolder]);

  const sortedSavedFolders = useMemo(
    () => [...savedFolders].sort((a, b) => compareNamesAr(a.name, b.name)),
    [savedFolders]
  );

  const offlinePath = useMemo(() => {
    if (!isSubscribed) return [];
    const path = [];
    let id = currentOfflineFolder;
    let guard = 0;
    while (id && id !== 'root' && guard++ < 20) {
      const f = savedFolders.find((x) => x.id === id);
      if (!f) break;
      path.unshift(f);
      id = f.parentId;
    }
    return path;
  }, [isSubscribed, currentOfflineFolder, savedFolders]);

  const navRef = useRef({});
  const histDepthRef = useRef(0);
  const ignorePopRef = useRef(false);

  navRef.current = {
    activeFile,
    activeTab,
    currentOfflineFolder,
    savedFolders,
    stackLen: stack.length,
    libraryStack,
    videosStack,
    closeViewer,
  };

  const navDepth =
    (stack.length - 1) +
    (activeTab === 'downloads'
      ? 1 + offlinePath.length
      : activeTab === 'library'
        ? 1 + (libraryStack.length - 1)
        : activeTab === 'videos'
          ? 1 + (videosStack.length - 1)
          : activeTab === 'ai'
            ? 1
            : 0) +
    (activeFile ? 1 : 0);

  useEffect(() => {
    const diff = navDepth - histDepthRef.current;
    if (diff > 0) {
      for (let i = 0; i < diff; i++) window.history.pushState({ daftary: true }, '');
      histDepthRef.current = navDepth;
    } else if (diff < 0) {
      ignorePopRef.current = true;
      histDepthRef.current = navDepth;
      window.history.go(diff);
    }
  }, [navDepth]);

  useEffect(() => {
    const onPop = () => {
      if (ignorePopRef.current) {
        ignorePopRef.current = false;
        return;
      }
      histDepthRef.current = Math.max(0, histDepthRef.current - 1);

      const s = navRef.current;
      if (s.activeFile) {
        s.closeViewer();
      } else if (s.activeTab === 'ai') {
        setActiveTab(isSubscribed ? 'drive' : 'downloads');
      } else if (s.activeTab === 'library') {
        if (s.libraryStack.length > 1) {
          const next = s.libraryStack.slice(0, -1);
          setLibraryStack(next);
          setLibrarySearch('');
          const target = next[next.length - 1];
          if (target) loadLibraryFolder({ name: target.name, path: target.path }, false, false);
        } else {
          setActiveTab(isSubscribed ? 'drive' : 'downloads');
        }
      } else if (s.activeTab === 'videos') {
        if (s.videosStack.length > 1) {
          const next = s.videosStack.slice(0, -1);
          setVideosStack(next);
          setVideosSearch('');
          const target = next[next.length - 1];
          if (target) loadVideosFolder({ name: target.name, path: target.path }, false, false);
        } else {
          setActiveTab(isSubscribed ? 'drive' : 'downloads');
        }
      } else if (s.activeTab === 'downloads') {
        if (s.currentOfflineFolder !== 'root') {
          const cur = s.savedFolders.find((f) => f.id === s.currentOfflineFolder);
          setCurrentOfflineFolder(cur?.parentId || 'root');
        } else {
          setActiveTab(isSubscribed ? 'drive' : 'downloads');
        }
      } else if (s.stackLen > 1) {
        setStack((prev) => prev.slice(0, -1));
        setSearch('');
        setFilterType('all');
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [isSubscribed]);

  const lowerName = activeFile?.name?.toLowerCase() || '';
  const mime = activeFile?.mimeType || '';
  const isLocalPdf = activeFile?.isLocal && (lowerName.endsWith('.pdf') || mime === 'application/pdf');
  const isLocalOffice = activeFile?.isLocal && isOfficeFile(lowerName, mime);
  const isLocalText =
    activeFile?.isLocal && (lowerName.endsWith('.txt') || mime.startsWith('text/plain'));
  const isLocalAudio =
    activeFile?.isLocal && (lowerName.match(/\.(mp3|wav|m4a|ogg)$/) || mime.startsWith('audio/'));
  const isLocalImage =
    activeFile?.isLocal && (lowerName.match(/\.(jpg|jpeg|png|webp)$/) || mime.startsWith('image/'));
  const isLocalVideo =
    activeFile?.isLocal && (lowerName.match(/\.(mp4|mkv|webm)$/) || mime.startsWith('video/'));

  const aiCandidates = (aiSourceTab === 'drive' ? allDriveAiFiles : allOfflineAiFiles).filter((f) =>
    f.name.toLowerCase().includes(aiSearch.toLowerCase())
  );


  // =====================================================================
  //  الواجهة الجديدة — مشتقات العرض فقط (لا تغيّر أي منطق أو حالة)
  // =====================================================================
  const coverState = isSubscribed ? (isOfflineMode ? 'offline' : 'active') : isExpiredSub ? 'expired' : 'none';
  const daysLeft = isPaidSub && subData?.expiresAt
    ? Math.max(0, Math.ceil((Number(subData.expiresAt) - Date.now()) / 86400000))
    : 0;
  const arDays = (n) =>
    n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : n >= 3 && n <= 10 ? `${formatArNum(n)} أيام` : `${formatArNum(n)} يوماً`;

  const COVER_COPY = {
    active: {
      title: 'اشتراكك فعّال',
      sub: 'المواد والمكتبة والفيديوهات والمساعد الذكي كلها مفتوحة لك.',
    },
    offline: {
      title: 'أنت بدون إنترنت',
      sub: 'تظهر لك آخر نسخة محفوظة من المواد، وملفاتك المحفوظة متاحة للقراءة.',
    },
    expired: {
      title: 'انتهى اشتراكك',
      sub: 'ملفات الـ PDF المحفوظة ما زالت متاحة. أدخل كوداً جديداً لتجديد الاشتراك.',
    },
    none: {
      title: 'فعّل اشتراكك لتبدأ المذاكرة',
      sub: 'أدخل كود التفعيل لفتح المواد والمكتبة والمساعد الذكي.',
    },
  };

  const navIndex = Math.max(
    0,
    NAV_TABS.findIndex((t) => t.id === activeTab)
  );

  const handleNavClick = (id) => {
    if (id === 'library') {
      setActiveTab('library');
      if (isSubscribed && libraryStack[libraryStack.length - 1]?.items?.length === 0) {
        const target = libraryStack[libraryStack.length - 1] || { name: 'المكتبة', path: 'pdfs' };
        loadLibraryFolder({ name: target.name, path: target.path }, false, false);
      }
    } else if (id === 'videos') {
      setActiveTab('videos');
      if (isSubscribed && videosStack[videosStack.length - 1]?.items?.length === 0) {
        const target = videosStack[videosStack.length - 1] || { name: 'الفيديوهات', path: 'pdfs' };
        loadVideosFolder({ name: target.name, path: target.path }, false, false);
      }
    } else {
      setActiveTab(id);
    }
  };

  // ---------- عناصر عرض صغيرة قابلة لإعادة الاستخدام ----------
  const renderPageHead = ({ title, sub, actions }) => (
    <div className="page-head">
      <div className="page-head-text">
        <h2 className="page-title">{title}</h2>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {actions ? <div className="page-head-actions">{actions}</div> : null}
    </div>
  );

  const renderBackBtn = (onClick) => (
    <button type="button" className="btn" onClick={onClick}>
      <Icon name="back" size={17} />
      <span>رجوع</span>
    </button>
  );

  const renderCrumbs = (steps, onPick) => (
    <nav className="crumbs" aria-label="مسار التصفح">
      {steps.map((step, i) => (
        <span key={step.key ?? i} className="crumb-wrap">
          {i > 0 && <Icon name="chevron" size={14} className="crumb-sep" />}
          <button
            type="button"
            className={`crumb ${i === steps.length - 1 ? 'active' : ''}`}
            onClick={() => onPick(step, i)}
          >
            {step.label}
          </button>
        </span>
      ))}
    </nav>
  );

  const renderSearch = (value, onChange, placeholder) => (
    <div className="search">
      <Icon name="search" size={18} className="search-ico" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      {value ? (
        <button type="button" className="search-clear" onClick={() => onChange('')} aria-label="مسح البحث">
          <Icon name="x" size={16} />
        </button>
      ) : null}
    </div>
  );

  const renderEmpty = (icon, title, desc) => (
    <div className="empty">
      <span className="empty-ico">
        <Icon name={icon} size={26} />
      </span>
      <p className="empty-title">{title}</p>
      {desc ? <div className="empty-desc">{desc}</div> : null}
    </div>
  );

  const renderLoading = (text) => (
    <div className="loading" role="status">
      <div className="loading-msg">
        <Icon name="loader" size={20} className="spin-icon" />
        <span>{text}</span>
      </div>
      <div className="skeletons" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  );

  const renderFolderCard = ({ id, name, sub, onOpen, foot }) => (
    <div key={id} className="folder" style={{ '--tone': '#38bdf8' }}>
      <button type="button" className="folder-main" onClick={onOpen}>
        <span className="folder-ico">
          <Icon name="folder" size={26} strokeWidth={1.6} />
        </span>
        <span className="folder-text">
          <span className="folder-name">{name}</span>
          <span className="folder-sub">{sub}</span>
        </span>
      </button>
      {foot ? <div className="folder-foot">{foot}</div> : null}
    </div>
  );

  const renderFileTile = ({ name, color, special }) => (
    <span className="ft" style={{ '--ft': color, '--ft-soft': `${color}26` }}>
      <Icon name={special || 'fileText'} size={20} />
      {special ? null : <b>{fileExt(name)}</b>}
    </span>
  );

  const renderSaveLabel = (isBusy, isSaved, idleText) =>
    isBusy ? (
      <>
        <Icon name="loader" size={15} className="spin-icon" />
        <span>جاري الحفظ</span>
      </>
    ) : isSaved ? (
      <>
        <Icon name="check" size={15} />
        <span>محفوظ</span>
      </>
    ) : (
      <>
        <Icon name="download" size={15} />
        <span>{idleText}</span>
      </>
    );

  const renderAiButton = (item) => (
    <button
      type="button"
      className="btn sm soft icon"
      onClick={(e) => {
        e.stopPropagation();
        handleSelectLectureForAi(item);
      }}
      title="اسأل الذكاء الاصطناعي"
      aria-label="اسأل الذكاء الاصطناعي"
    >
      <Icon name="sparkle" size={16} />
    </button>
  );

  // ---------- كارت تفعيل الاشتراك (قسيمة قابلة للقص) ----------
  const renderActivationCard = () => (
    <section className="coupon">
      <div className="coupon-main">
        <span className="status-chip is-danger">
          {isExpiredSub ? 'انتهت صلاحية الاشتراك' : 'الاشتراك مطلوب لفتح باقي الأقسام'}
        </span>
        <h2 className="coupon-title">
          {isExpiredSub
            ? 'انتهت مدة الاشتراك على هذا الجهاز'
            : 'فعّل كود الاشتراك لفتح المواد والمكتبة والمساعد الذكي'}
        </h2>
        <p className="coupon-desc">
          {isExpiredSub
            ? 'يمكنك الاستمرار في قراءة ملفات الـ PDF المحفوظة مسبقاً في قسم التنزيلات، أو إدخال كود جديد لتجديد الاشتراك.'
            : 'كل كود صالح لطالب واحد وعلى جهاز واحد فقط، ويبقى قسم التنزيلات متاحاً لقراءة الـ PDF المحفوظة مسبقاً.'}
        </p>
        <div className="plans">
          <div className="plan">
            <span className="plan-name">الترم الواحد</span>
            <span className="plan-price">{formatArNum(100)} جنيه</span>
          </div>
          <div className="plan plan--best">
            <span className="plan-name">السنة كاملة</span>
            <span className="plan-price">{formatArNum(200)} جنيه</span>
          </div>
        </div>
      </div>

      <form onSubmit={handleActivateCode} className="coupon-stub">
        <label className="stub-label" htmlFor="activation-code">
          كود التفعيل
        </label>
        <div className="code-field">
          <Icon name="key" size={18} className="code-ico" />
          <input
            id="activation-code"
            type="text"
            className="code-input"
            value={codeInput}
            onChange={(e) => {
              setCodeInput(e.target.value);
              if (codeError) setCodeError('');
            }}
            placeholder="أدخل كود التفعيل (مثال: DF27-XXXXXX)"
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            disabled={activatingCode}
          />
        </div>
        <button type="submit" className="btn primary lg block" disabled={activatingCode}>
          {activatingCode ? (
            <>
              <Icon name="loader" size={18} className="spin-icon" />
              <span>جاري التحقق...</span>
            </>
          ) : (
            <>
              <Icon name="ticket" size={18} />
              <span>تفعيل الكود</span>
            </>
          )}
        </button>
        {codeError && (
          <div className="form-error" role="alert">
            <Icon name="alert" size={17} />
            <span>{codeError}</span>
          </div>
        )}
      </form>
      <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px dashed rgba(148,163,184,0.3)', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        <a
          href={WA_DIRECT_URL}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            flex: '1 1 180px',
            textAlign: 'center',
            padding: '10px 12px',
            borderRadius: '10px',
            background: '#16a34a',
            color: '#ffffff',
            fontWeight: 700,
            fontSize: '13px',
            textDecoration: 'none',
          }}
        >
          💬 تواصل للاشتراك (01122479813)
        </a>
        <a
          href={WA_CHANNEL_URL}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            flex: '1 1 180px',
            textAlign: 'center',
            padding: '10px 12px',
            borderRadius: '10px',
            background: 'rgba(37, 99, 235, 0.16)',
            border: '1px solid rgba(59, 130, 246, 0.4)',
            color: 'inherit',
            fontWeight: 700,
            fontSize: '13px',
            textDecoration: 'none',
          }}
        >
          📢 قناة دفتري على واتساب
        </a>
      </div>
    </section>
  );

  // ---------- شريط حالة الاشتراك المختصر + مساحة الميزات الجانبية ----------
  const renderCover = () => {
    if (!isSubscribed) return null;
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          marginBottom: '6px',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '7px 14px',
            borderRadius: '12px',
            background: 'var(--sheet)',
            border: '1px solid var(--line-strong)',
            boxShadow: 'var(--shadow)',
            fontSize: '13.5px',
            fontWeight: 600,
            color: 'var(--ink)',
          }}
        >
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: isOfflineMode ? 'var(--amber)' : 'var(--green)',
              flexShrink: 0,
            }}
          />
          <span>{isOfflineMode ? 'أوفلاين • اشتراكك فعّال' : 'اشتراكك فعّال'}</span>
          <span
            style={{
              fontSize: '12px',
              padding: '2px 8px',
              borderRadius: '999px',
              background: 'var(--green-soft)',
              color: 'var(--green)',
              fontWeight: 600,
            }}
          >
            متبقي {arDays(daysLeft)}
          </span>
        </div>

        {/* مساحة فاضية على الجنب لإضافة الميزات الجديدة (زي تايمر المذاكرة) */}
        <div
          id="top-widgets-slot"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        />
      </div>
    );
  };

  // ---------- ملف مفتوح في العارض: اسم الخانة الظاهرة ----------
  const viewerStatusNode = isProtectedFile ? (
    <span className="s s-warn">
      <Icon name="lock" size={13} /> محمي — للقراءة داخل التطبيق فقط
    </span>
  ) : activeFile?.isLocal ? (
    <span className="s">
      <Icon name="bolt" size={13} /> يعمل بدون إنترنت من ذاكرة التطبيق
    </span>
  ) : null;

  return (
    <>
      <Head>
        <title>دفتري | المنصة الدراسية</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5" />
        <meta name="theme-color" content={dark ? '#0B1129' : '#F4F6FA'} />
        <link rel="manifest" href="/manifest.json" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </Head>

      <style jsx global>{`
        * {
          box-sizing: border-box;
          margin: 0;
          padding: 0;
          -webkit-tap-highlight-color: transparent;
        }
        html,
        body {
          background: #0b1129;
        }
        html:has(.app[data-theme='light']),
        html:has(.app[data-theme='light']) body {
          background: #f4f6fa;
        }
        body {
          font-family: 'IBM Plex Sans Arabic', 'Cairo', 'Segoe UI', Tahoma, system-ui, sans-serif;
          overflow-x: hidden;
        }
        button,
        input,
        select,
        textarea {
          font-family: inherit;
        }
        button {
          color: inherit;
        }

        /* ---------- حماية المحتوى (كما هي) ---------- */
        .no-select,
        .no-select * {
          user-select: none !important;
          -webkit-user-select: none !important;
          -webkit-touch-callout: none !important;
        }
        @media print {
          body {
            display: none !important;
          }
        }

        /* ---------- ورقة الـ docx (يستخدمها عارض الأوفيس) ---------- */
        .docx-paper h1,
        .docx-paper h2,
        .docx-paper h3 {
          margin: 14px 0 8px;
          color: #1e1b4b;
        }
        .docx-paper p {
          margin-bottom: 10px;
        }
        .docx-paper ul,
        .docx-paper ol {
          padding-inline-start: 22px;
          margin-bottom: 10px;
        }
        .docx-paper table {
          width: 100%;
          border-collapse: collapse;
          margin: 12px 0;
          font-size: 13.5px;
        }
        .docx-paper td,
        .docx-paper th {
          border: 1px solid #cbd5db;
          padding: 7px 10px;
        }
        .docx-paper img {
          max-width: 100%;
          height: auto;
          border-radius: 8px;
          margin: 8px 0;
        }

        /* =====================================================
           الألوان: حبر أزرق على ورق مربعات، وهامش أحمر وقلم تظليل
           ===================================================== */
        .app,
        .app[data-theme='light'] {
          --paper: #f4f6fa;
          --paper-glass: rgba(244, 246, 250, 0.86);
          --sheet: #ffffff;
          --sheet-2: #eef1f8;
          --ink: #141a3c;
          --ink-2: #4a5378;
          --ink-3: #7a83a6;
          --line: #dce1ee;
          --line-strong: #bcc4dc;
          --grid: rgba(36, 70, 217, 0.07);
          --blue: #2446d9;
          --blue-ink: #1b35b0;
          --blue-soft: rgba(36, 70, 217, 0.09);
          --on-blue: #ffffff;
          --red: #d8323a;
          --red-soft: rgba(216, 50, 58, 0.09);
          --green: #12805a;
          --green-soft: rgba(18, 128, 90, 0.1);
          --green-line: rgba(18, 128, 90, 0.45);
          --amber: #a85f00;
          --amber-soft: rgba(184, 110, 0, 0.12);
          --mark: #ffe266;
          --cover: #1f3dc4;
          --cover-2: #162b94;
          --shadow: 0 1px 0 rgba(20, 26, 60, 0.05), 0 10px 26px -14px rgba(20, 26, 60, 0.22);
          --dock-bg: rgba(255, 255, 255, 0.9);
          --t0: #2446d9;
          --t1: #d8323a;
          --t2: #12805a;
          --t3: #c77700;
          --t4: #6d45d6;
          --t5: #0e8da3;
        }
        .app[data-theme='dark'] {
          --paper: #0b1129;
          --paper-glass: rgba(11, 17, 41, 0.86);
          --sheet: #121a3a;
          --sheet-2: #19224a;
          --ink: #e9edff;
          --ink-2: #a8b2dc;
          --ink-3: #7480b0;
          --line: #25305e;
          --line-strong: #36427c;
          --grid: rgba(138, 166, 255, 0.065);
          --blue: #8aa6ff;
          --blue-ink: #aebfff;
          --blue-soft: rgba(138, 166, 255, 0.14);
          --on-blue: #0b1129;
          --red: #ff7c82;
          --red-soft: rgba(255, 124, 130, 0.13);
          --green: #4fd69c;
          --green-soft: rgba(79, 214, 156, 0.13);
          --green-line: rgba(79, 214, 156, 0.4);
          --amber: #ffc24d;
          --amber-soft: rgba(255, 194, 77, 0.14);
          --mark: rgba(255, 214, 64, 0.28);
          --cover: #2b49d8;
          --cover-2: #1f37ae;
          --shadow: 0 1px 0 rgba(0, 0, 0, 0.35), 0 14px 30px -16px rgba(0, 0, 0, 0.7);
          --dock-bg: rgba(18, 26, 58, 0.92);
          --t0: #8aa6ff;
          --t1: #ff8a8e;
          --t2: #4fd69c;
          --t3: #ffc24d;
          --t4: #b79cff;
          --t5: #4fd3e8;
        }

        .app {
          position: relative;
          isolation: isolate;
          min-height: 100vh;
          min-height: 100dvh;
          padding-bottom: 124px;
          color: var(--ink);
          background: var(--paper);
          font-family: 'IBM Plex Sans Arabic', 'Cairo', 'Segoe UI', Tahoma, system-ui, sans-serif;
          font-size: 15px;
          line-height: 1.7;
          transition: background-color 0.25s ease, color 0.25s ease;
        }
        /* ورق مربعات */
        .app::before {
          content: '';
          position: fixed;
          inset: 0;
          z-index: 0;
          pointer-events: none;
          background-image: linear-gradient(var(--grid) 1px, transparent 1px),
            linear-gradient(90deg, var(--grid) 1px, transparent 1px);
          background-size: 28px 28px;
          -webkit-mask-image: linear-gradient(#000 0%, #000 55%, transparent 100%);
          mask-image: linear-gradient(#000 0%, #000 55%, transparent 100%);
        }
        /* خط الهامش الأحمر */
        .app::after {
          content: '';
          position: fixed;
          top: 0;
          bottom: 0;
          inset-inline-start: 8px;
          width: 1px;
          z-index: 0;
          pointer-events: none;
          background: var(--red);
          opacity: 0.28;
        }
        @media (min-width: 1200px) {
          .app::after {
            inset-inline-start: calc((100vw - 1120px) / 2 - 14px);
          }
        }

        :focus-visible {
          outline: 2px solid var(--blue);
          outline-offset: 2px;
          border-radius: 6px;
        }
        .icon {
          display: block;
          flex: none;
        }
        .flip {
          transform: scaleX(-1);
        }

        /* ---------- حقوق الطبع (حماية) ---------- */
        .bg-copyright {
          position: fixed;
          inset: 0;
          z-index: 0;
          pointer-events: none;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          align-items: center;
          padding: 96px 16px 100px;
          opacity: 0.045;
          font-weight: 700;
          font-size: 16px;
          text-align: center;
          user-select: none;
        }
        .app[data-theme='light'] .bg-copyright {
          opacity: 0.055;
        }

        .sec-watermark {
          position: absolute;
          inset: 0;
          z-index: 15;
          pointer-events: none;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          justify-content: space-around;
          opacity: 0.13;
        }
        .sec-watermark-row {
          display: flex;
          justify-content: space-around;
          gap: 24px;
          transform: rotate(-22deg);
          white-space: nowrap;
          font-size: 13px;
          font-weight: 700;
          color: #94a3b8;
          letter-spacing: 1px;
        }

        .privacy-blackout {
          position: fixed;
          inset: 0;
          z-index: 9999;
          background: #000000;
          color: #ffffff;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          text-align: center;
          padding: 24px;
          gap: 14px;
        }
        .privacy-blackout h3 {
          font-size: 20px;
          font-weight: 700;
        }
        .privacy-blackout p {
          font-size: 14px;
          color: #94a3b8;
          max-width: 340px;
          line-height: 1.8;
        }
        .privacy-ico {
          width: 84px;
          height: 84px;
          border-radius: 22px;
          display: grid;
          place-items: center;
          background: rgba(138, 166, 255, 0.12);
          color: #8aa6ff;
        }

        /* ---------- حركة ---------- */
        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }
        @keyframes viewIn {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
        @keyframes fieldIn {
          from {
            opacity: 0;
            transform: translateY(5px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        @keyframes leaderDraw {
          from {
            clip-path: inset(0 0 0 100%);
          }
          to {
            clip-path: inset(0 0 0 0);
          }
        }
        @keyframes toastIn {
          from {
            opacity: 0;
            transform: translateY(-18px) scale(0.98);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        @keyframes toastOut {
          from {
            opacity: 1;
            transform: translateY(0);
          }
          to {
            opacity: 0;
            transform: translateY(-14px);
          }
        }
        @keyframes toastBar {
          from {
            transform: scaleX(1);
          }
          to {
            transform: scaleX(0);
          }
        }
        @keyframes shimmer {
          to {
            background-position: -200% 0;
          }
        }
        @keyframes pulse {
          0%,
          100% {
            opacity: 1;
            transform: scale(1);
          }
          50% {
            opacity: 0.55;
            transform: scale(0.9);
          }
        }
        .spin-icon {
          display: inline-block;
          animation: spin 0.9s linear infinite;
        }
        .pulse {
          animation: pulse 1.4s ease-in-out infinite;
        }
        .view {
          animation: viewIn 0.22s ease both;
        }
        .view-gap {
          margin-top: 22px;
        }

        /* ---------- الأزرار ---------- */
        .btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          height: 40px;
          padding: 0 15px;
          border-radius: 9px;
          border: 1px solid var(--line-strong);
          background: var(--sheet);
          color: var(--ink);
          font-size: 13.5px;
          font-weight: 600;
          line-height: 1;
          cursor: pointer;
          white-space: nowrap;
          transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
        }
        .btn:hover:not(:disabled) {
          background: var(--sheet-2);
        }
        .btn:active:not(:disabled) {
          transform: translateY(1px);
        }
        .btn:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }
        .btn.primary {
          background: var(--blue);
          border-color: var(--blue);
          color: var(--on-blue);
        }
        .btn.primary:hover:not(:disabled) {
          background: var(--blue-ink);
          border-color: var(--blue-ink);
        }
        .btn.soft {
          background: var(--blue-soft);
          border-color: transparent;
          color: var(--blue-ink);
        }
        .btn.soft:hover:not(:disabled) {
          background: var(--sheet-2);
        }
        .btn.ok {
          background: var(--green-soft);
          border-color: transparent;
          color: var(--green);
        }
        .btn.danger {
          background: var(--red-soft);
          border-color: transparent;
          color: var(--red);
        }
        .btn.sm {
          height: 34px;
          padding: 0 12px;
          font-size: 12.5px;
          border-radius: 8px;
        }
        .btn.lg {
          height: 48px;
          padding: 0 20px;
          font-size: 14.5px;
          border-radius: 10px;
        }
        .btn.icon {
          width: 34px;
          padding: 0;
        }
        .btn.block {
          width: 100%;
        }

        .icon-btn {
          width: 40px;
          height: 40px;
          border-radius: 10px;
          border: 1px solid var(--line);
          background: var(--sheet);
          color: var(--ink);
          display: grid;
          place-items: center;
          cursor: pointer;
          transition: background 0.15s ease, transform 0.1s ease;
        }
        .icon-btn:hover {
          background: var(--sheet-2);
        }
        .icon-btn:active {
          transform: scale(0.94);
        }

        /* ---------- حالة (شارة) ---------- */
        .status-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 2px 10px;
          border-radius: 999px;
          font-size: 11.5px;
          font-weight: 600;
          line-height: 1.7;
          white-space: nowrap;
        }
        .status-chip::before {
          content: '';
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: currentColor;
        }
        .status-chip.is-ok {
          color: var(--green);
          background: var(--green-soft);
        }
        .status-chip.is-warn {
          color: var(--amber);
          background: var(--amber-soft);
        }
        .status-chip.is-danger {
          color: var(--red);
          background: var(--red-soft);
        }
        .status-chip.is-info {
          color: var(--blue-ink);
          background: var(--blue-soft);
        }

        /* ---------- الشريط العلوي ---------- */
        .topbar {
          position: sticky;
          top: 0;
          z-index: 30;
          background: var(--paper-glass);
          -webkit-backdrop-filter: blur(14px);
          backdrop-filter: blur(14px);
          border-bottom: 1px solid var(--line);
        }
        .topbar-row {
          max-width: 1120px;
          margin: 0 auto;
          padding: 10px 16px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        .brand {
          display: flex;
          align-items: center;
          gap: 12px;
          cursor: pointer;
          min-width: 0;
        }
        .logo {
          position: relative;
          width: 42px;
          height: 42px;
          border-radius: 10px;
          background: var(--blue);
          color: var(--on-blue);
          display: grid;
          place-items: center;
          font-size: 25px;
          font-weight: 700;
          line-height: 1;
          flex: none;
          padding-bottom: 3px;
        }
        .logo::before {
          content: '';
          position: absolute;
          top: 7px;
          bottom: 7px;
          inset-inline-start: 5px;
          width: 3px;
          background: radial-gradient(circle, currentColor 1.2px, transparent 1.6px) 0 0 / 3px 8px repeat-y;
          opacity: 0.55;
        }
        .brand-text {
          min-width: 0;
        }
        .brand-line {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }
        .brand h1 {
          font-size: 22px;
          font-weight: 700;
          line-height: 1.25;
        }
        .brand p {
          font-size: 12px;
          color: var(--ink-2);
          font-weight: 500;
          line-height: 1.4;
        }
        .topbar-actions {
          display: flex;
          gap: 8px;
          flex: none;
        }

        /* ---------- الهيكل العام ---------- */
        .shell {
          position: relative;
          z-index: 1;
          max-width: 1120px;
          margin: 0 auto;
          padding: 18px 16px 0;
        }
        @media (min-width: 720px) {
          .shell {
            padding: 26px 28px 0;
          }
          .topbar-row {
            padding: 12px 28px;
          }
        }

        /* ---------- غلاف الدفتر (لوحة النظرة السريعة) ---------- */
        .cover {
          position: relative;
          display: grid;
          gap: 22px;
          padding: 24px 22px 26px;
          padding-inline-start: 42px;
          background: var(--cover);
          color: #ffffff;
          border-radius: 16px;
          overflow: hidden;
          box-shadow: var(--shadow);
        }
        .cover::before {
          content: '';
          position: absolute;
          inset-block: 9px;
          inset-inline-end: 9px;
          inset-inline-start: 30px;
          border: 1.5px dashed rgba(255, 255, 255, 0.3);
          border-radius: 9px;
          pointer-events: none;
        }
        .cover-spine {
          position: absolute;
          inset-block: 0;
          inset-inline-start: 0;
          width: 20px;
          background-color: var(--cover-2);
          background-image: radial-gradient(circle, rgba(255, 255, 255, 0.5) 2.3px, transparent 2.8px);
          background-size: 20px 28px;
          background-position: center 9px;
        }
        .cover-copy {
          position: relative;
          z-index: 1;
          align-self: center;
        }
        .cover-title {
          font-size: clamp(24px, 4.6vw, 34px);
          font-weight: 700;
          line-height: 1.3;
        }
        .cover-sub {
          margin-top: 8px;
          font-size: 14.5px;
          line-height: 1.8;
          max-width: 40ch;
          color: rgba(255, 255, 255, 0.86);
        }
        @media (min-width: 820px) {
          .cover:not(.compact) {
            grid-template-columns: minmax(0, 1.1fr) minmax(300px, 0.9fr);
            align-items: center;
            padding-block: 30px;
            padding-inline-end: 34px;
          }
        }

        /* ملصق الغلاف: خانات بخط منقّط مثل كراسات المدرسة */
        .label {
          position: relative;
          z-index: 1;
          background: #fbfcff;
          color: #141a3c;
          border-radius: 6px;
          padding: 20px 18px 10px;
          transform: rotate(-1deg);
          box-shadow: 0 10px 20px -12px rgba(0, 0, 0, 0.6);
        }
        .label::before {
          content: '';
          position: absolute;
          top: -9px;
          left: 50%;
          width: 64px;
          height: 18px;
          margin-left: -32px;
          background: rgba(255, 226, 102, 0.88);
          transform: rotate(-3deg);
        }
        .field {
          display: flex;
          align-items: baseline;
          gap: 8px;
          width: 100%;
          padding: 7px 0;
          border: 0;
          background: transparent;
          color: inherit;
          font: inherit;
          text-align: start;
        }
        .cover:not(.compact) .field {
          animation: fieldIn 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) both;
          animation-delay: calc(var(--i, 0) * 90ms + 120ms);
        }
        .field-k {
          font-size: 13.5px;
          font-weight: 500;
          color: #4a5378;
          white-space: nowrap;
        }
        .field-leader {
          flex: 1;
          min-width: 14px;
          border-bottom: 2px dotted rgba(20, 26, 60, 0.35);
          transform: translateY(-4px);
        }
        .cover:not(.compact) .field-leader {
          animation: leaderDraw 0.7s ease both;
          animation-delay: calc(var(--i, 0) * 90ms + 200ms);
        }
        .field-v {
          font-size: 16px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
          padding: 0 4px;
        }
        .field-v.v-expired,
        .field-v.v-none {
          color: #c0262e;
        }
        .field-v.v-offline {
          color: #a85f00;
        }
        .field.is-link {
          cursor: pointer;
        }
        .field.is-link:hover .field-v,
        .field.is-link:focus-visible .field-v {
          background: linear-gradient(transparent 38%, #ffe266 38%);
        }

        .cover.compact {
          gap: 10px;
          padding: 14px 16px;
          padding-inline-start: 38px;
        }
        .cover.compact::before {
          inset-block: 6px;
        }
        .cover.compact .cover-title {
          font-size: 18px;
        }
        .cover.compact .label {
          display: flex;
          flex-wrap: wrap;
          gap: 0 22px;
          padding: 6px 14px;
          transform: none;
        }
        .cover.compact .label::before {
          display: none;
        }
        .cover.compact .field {
          flex: 1 1 150px;
          width: auto;
          padding: 4px 0;
        }
        @media (min-width: 820px) {
          .cover.compact {
            grid-template-columns: auto minmax(0, 1fr);
            align-items: center;
            gap: 28px;
          }
        }

        /* ---------- رأس الصفحة والمسار ---------- */
        .page-head {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
          margin: 28px 0 10px;
        }
        .page-head-text {
          min-width: 0;
        }
        .page-title {
          font-size: clamp(22px, 4.2vw, 30px);
          font-weight: 700;
          line-height: 1.35;
          word-break: break-word;
        }
        .page-sub {
          margin-top: 4px;
          display: flex;
          align-items: center;
          gap: 7px;
          font-size: 13.5px;
          color: var(--ink-2);
          line-height: 1.7;
        }
        .page-head-actions {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }
        .crumbs {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 2px;
          margin-bottom: 16px;
          font-size: 13px;
        }
        .crumb-wrap {
          display: inline-flex;
          align-items: center;
          gap: 2px;
        }
        .crumb-sep {
          color: var(--ink-3);
        }
        .crumb {
          border: 0;
          background: transparent;
          color: var(--ink-2);
          padding: 3px 8px;
          border-radius: 6px;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          max-width: 220px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          transition: background 0.15s ease;
        }
        .crumb:hover {
          background: var(--sheet-2);
          color: var(--ink);
        }
        .crumb.active {
          color: var(--ink);
          font-weight: 600;
          background: linear-gradient(transparent 62%, var(--mark) 62%);
          cursor: default;
        }

        /* ---------- شريط البحث والتصفية ---------- */
        .toolbar {
          display: flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
          margin: 0 0 20px;
        }
        .toolbar--tight {
          margin-top: 12px;
          margin-bottom: 14px;
        }
        .search {
          position: relative;
          flex: 1 1 260px;
          min-width: 0;
        }
        .search input {
          width: 100%;
          height: 46px;
          padding-inline: 42px 40px;
          border-radius: 10px;
          border: 1px solid var(--line-strong);
          background: var(--sheet);
          color: var(--ink);
          font-size: 14.5px;
          outline: none;
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .search input::placeholder {
          color: var(--ink-3);
        }
        .search input:focus {
          border-color: var(--blue);
          box-shadow: 0 0 0 3px var(--blue-soft);
        }
        .search-ico {
          position: absolute;
          top: 50%;
          inset-inline-start: 14px;
          transform: translateY(-50%);
          color: var(--ink-3);
          pointer-events: none;
        }
        .search-clear {
          position: absolute;
          top: 50%;
          inset-inline-end: 6px;
          transform: translateY(-50%);
          width: 32px;
          height: 32px;
          border: 0;
          border-radius: 8px;
          background: transparent;
          color: var(--ink-2);
          display: grid;
          place-items: center;
          cursor: pointer;
        }
        .search-clear:hover {
          background: var(--sheet-2);
        }
        .segmented {
          display: inline-flex;
          padding: 3px;
          gap: 2px;
          background: var(--sheet-2);
          border: 1px solid var(--line);
          border-radius: 10px;
          max-width: 100%;
          overflow-x: auto;
        }
        .segmented--full {
          display: flex;
          width: 100%;
        }
        .segmented--full .seg {
          flex: 1;
          justify-content: center;
        }
        .seg {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          height: 38px;
          padding: 0 14px;
          border: 0;
          border-radius: 7px;
          background: transparent;
          color: var(--ink-2);
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
          transition: background 0.15s ease, color 0.15s ease;
        }
        .seg:hover {
          color: var(--ink);
        }
        .seg.active {
          background: var(--sheet);
          color: var(--ink);
          box-shadow: 0 0 0 1px var(--line), 0 1px 2px rgba(20, 26, 60, 0.12);
        }
        .seg-n {
          font-size: 12px;
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          color: var(--ink-3);
        }
        .seg.active .seg-n {
          color: var(--blue-ink);
        }

        /* ---------- المجلدات: فواصل الدفتر ---------- */
        .folders {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
          gap: 24px 14px;
          margin: 14px 0 22px;
        }
        .folder {
          --tone: var(--t0);
          position: relative;
          display: flex;
          flex-direction: column;
          background: var(--sheet);
          border: 1px solid var(--line);
          border-top: 3px solid var(--tone);
          border-radius: 4px 12px 12px 12px;
          box-shadow: var(--shadow);
          transition: transform 0.18s ease, border-color 0.18s ease;
        }
        .folder::before {
          content: '';
          position: absolute;
          top: -13px;
          inset-inline-start: 16px;
          width: 68px;
          height: 11px;
          background: var(--tone);
          border-radius: 6px 6px 0 0;
        }
        @media (hover: hover) {
          .folder:hover {
            transform: translateY(-3px);
            border-color: var(--tone);
          }
        }
        .folder-main {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          width: 100%;
          padding: 16px 16px 12px;
          border: 0;
          background: transparent;
          text-align: start;
          cursor: pointer;
          border-radius: 10px 10px 0 0;
        }
        .folder-ico {
          flex: none;
          width: 44px;
          height: 44px;
          border-radius: 10px;
          display: grid;
          place-items: center;
          color: var(--tone);
          background: var(--sheet-2);
        }
        .folder-text {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .folder-name {
          font-size: 16px;
          font-weight: 600;
          line-height: 1.5;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          word-break: break-word;
        }
        .folder-sub {
          font-size: 12.5px;
          color: var(--ink-2);
        }
        .folder-foot {
          display: flex;
          justify-content: flex-end;
          gap: 8px;
          padding: 10px 12px;
          margin-top: auto;
          border-top: 1px dashed var(--line-strong);
        }

        /* ---------- الملفات ---------- */
        .files,
        .pick-list {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
          gap: 10px;
          margin-bottom: 18px;
        }
        .pick-list {
          grid-template-columns: 1fr;
          margin-top: 0;
        }
        @media (max-width: 420px) {
          .files {
            grid-template-columns: 1fr;
          }
        }
        .file {
          position: relative;
          padding: 12px;
          background: var(--sheet);
          border: 1px solid var(--line);
          border-radius: 10px;
          transition: border-color 0.15s ease, transform 0.15s ease;
        }
        @media (hover: hover) {
          .file:hover {
            border-color: var(--blue);
            transform: translateY(-1px);
          }
        }
        .file.saved {
          border-color: var(--green-line);
        }
        .file-row {
          display: flex;
          align-items: center;
          gap: 10px 12px;
          flex-wrap: wrap;
        }
        .file-main {
          flex: 1 1 200px;
          min-width: 0;
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 0;
          border: 0;
          background: transparent;
          text-align: start;
          cursor: pointer;
        }
        .ft {
          --ft: var(--blue);
          --ft-soft: var(--blue-soft);
          flex: none;
          width: 44px;
          height: 52px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 3px;
          background: var(--ft-soft);
          color: var(--ink);
          clip-path: polygon(0 0, 68% 0, 100% 24%, 100% 100%, 0 100%);
          border-radius: 4px 0 6px 6px;
        }
        .ft b {
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.4px;
          line-height: 1;
          direction: ltr;
        }
        .ft--video {
          background: var(--red-soft);
          color: var(--red);
        }
        .file-text {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .file-name {
          font-size: 14.5px;
          font-weight: 600;
          line-height: 1.55;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          word-break: break-word;
        }
        .file-meta {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 2px 12px;
          font-size: 12px;
          color: var(--ink-2);
        }
        .file-meta--ok {
          color: var(--green);
          font-weight: 500;
        }
        .meta-lock {
          display: inline-flex;
          align-items: center;
          gap: 4px;
        }
        .tag {
          padding: 0 8px;
          border-radius: 6px;
          font-size: 11.5px;
          font-weight: 600;
        }
        .file-actions {
          display: flex;
          gap: 6px;
          flex: none;
          margin-inline-start: auto;
        }
        .move-row {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 8px;
          margin-top: 10px;
          padding-top: 9px;
          border-top: 1px dashed var(--line-strong);
          font-size: 12px;
          color: var(--ink-2);
        }
        .select {
          background: var(--sheet-2);
          color: var(--ink);
          border: 1px solid var(--line);
          border-radius: 8px;
          padding: 5px 10px;
          font-size: 12px;
          max-width: 60%;
        }

        /* ---------- حالات: فارغ وتحميل ---------- */
        .empty,
        .output-idle {
          display: grid;
          justify-items: center;
          text-align: center;
          gap: 8px;
          padding: 44px 20px;
          border: 1.5px dashed var(--line-strong);
          border-radius: 14px;
          color: var(--ink-2);
        }
        .empty-ico {
          width: 56px;
          height: 56px;
          border-radius: 14px;
          display: grid;
          place-items: center;
          background: var(--blue-soft);
          color: var(--blue-ink);
        }
        .empty-title {
          font-size: 17px;
          font-weight: 600;
          color: var(--ink);
        }
        .empty-desc {
          font-size: 13.5px;
          line-height: 1.9;
          max-width: 48ch;
        }
        .loading {
          display: grid;
          gap: 18px;
          margin-top: 8px;
        }
        .loading-msg {
          display: flex;
          align-items: center;
          gap: 10px;
          font-weight: 600;
          color: var(--ink-2);
        }
        .skeletons {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
          gap: 14px;
        }
        .skeletons i,
        .lines i {
          display: block;
          height: 96px;
          border-radius: 12px;
          background: linear-gradient(90deg, var(--sheet-2) 25%, var(--line) 50%, var(--sheet-2) 75%);
          background-size: 200% 100%;
          animation: shimmer 1.4s linear infinite;
        }

        /* ---------- مخزن التنزيلات ---------- */
        .vault-bar {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
          padding: 14px;
          margin-bottom: 18px;
          border: 1.5px dashed var(--line-strong);
          border-radius: 14px;
          background: var(--sheet);
        }
        .vault-bar .btn.primary {
          flex: 1 1 220px;
        }
        .vault-bar .btn:not(.primary) {
          flex: 1 1 140px;
        }
        .inline-form {
          display: flex;
          gap: 8px;
          margin: -6px 0 18px;
        }
        .text-input {
          flex: 1;
          min-width: 0;
          height: 44px;
          padding: 0 14px;
          border-radius: 10px;
          border: 1px solid var(--line-strong);
          background: var(--sheet);
          color: var(--ink);
          font-size: 14px;
          outline: none;
        }
        .text-input:focus {
          border-color: var(--blue);
          box-shadow: 0 0 0 3px var(--blue-soft);
        }
        .inline-form .btn {
          height: 44px;
        }

        /* ---------- قسيمة تفعيل الاشتراك ---------- */
        .coupon {
          display: grid;
          background: var(--sheet);
          border: 1px solid var(--line-strong);
          border-radius: 14px;
          box-shadow: var(--shadow);
          overflow: hidden;
        }
        .coupon-main {
          padding: 22px 22px 20px;
        }
        .coupon-title {
          margin-top: 12px;
          font-size: clamp(19px, 3.6vw, 24px);
          font-weight: 700;
          line-height: 1.5;
        }
        .coupon-desc {
          margin-top: 8px;
          font-size: 14px;
          line-height: 1.9;
          color: var(--ink-2);
          max-width: 56ch;
        }
        .plans {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 10px;
          margin-top: 16px;
        }
        .plan {
          display: flex;
          flex-direction: column;
          gap: 2px;
          padding: 11px 14px;
          border: 1px solid var(--line-strong);
          border-radius: 10px;
        }
        .plan--best {
          border-color: var(--blue);
          background: var(--blue-soft);
        }
        .plan-name {
          font-size: 12.5px;
          color: var(--ink-2);
          font-weight: 500;
        }
        .plan-price {
          font-size: 18px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
        }
        .coupon-stub {
          display: flex;
          flex-direction: column;
          gap: 10px;
          padding: 20px 22px 22px;
          border-top: 2px dashed var(--line-strong);
          background: var(--sheet-2);
        }
        .stub-label {
          font-size: 13.5px;
          font-weight: 600;
        }
        .code-field {
          position: relative;
        }
        .code-ico {
          position: absolute;
          top: 50%;
          inset-inline-start: 14px;
          transform: translateY(-50%);
          color: var(--ink-3);
          pointer-events: none;
        }
        .code-input {
          width: 100%;
          height: 50px;
          padding-inline: 42px 14px;
          border-radius: 10px;
          border: 1px solid var(--line-strong);
          background: var(--sheet);
          color: var(--ink);
          font-size: 15px;
          font-weight: 600;
          letter-spacing: 0.8px;
          text-transform: uppercase;
          text-align: left;
          outline: none;
        }
        .code-input::placeholder {
          text-transform: none;
          letter-spacing: 0;
          font-weight: 400;
          color: var(--ink-3);
          font-size: 13.5px;
        }
        .code-input:focus {
          border-color: var(--blue);
          box-shadow: 0 0 0 3px var(--blue-soft);
        }
        .form-error {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          padding: 10px 12px;
          border-radius: 10px;
          background: var(--red-soft);
          color: var(--red);
          font-size: 13px;
          font-weight: 600;
          line-height: 1.7;
        }
        .form-error .icon {
          margin-top: 3px;
        }
        @media (min-width: 820px) {
          .coupon {
            grid-template-columns: minmax(0, 1.15fr) minmax(300px, 0.85fr);
          }
          .coupon-stub {
            border-top: 0;
            border-inline-start: 2px dashed var(--line-strong);
            justify-content: center;
          }
        }

        /* ---------- مساعد المذاكرة الذكي ---------- */
        .ai-head {
          display: flex;
          align-items: center;
          gap: 14px;
          margin: 28px 0 16px;
        }
        .ai-head-ico {
          width: 54px;
          height: 54px;
          border-radius: 14px;
          display: grid;
          place-items: center;
          flex: none;
          background: var(--blue);
          color: var(--on-blue);
        }
        .ai-file {
          display: flex;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
          padding: 12px 14px;
          margin-bottom: 16px;
          background: var(--sheet);
          border: 1px solid var(--line-strong);
          border-radius: 12px;
        }
        .ai-file-ico {
          width: 40px;
          height: 40px;
          border-radius: 10px;
          display: grid;
          place-items: center;
          background: var(--blue-soft);
          color: var(--blue-ink);
          flex: none;
        }
        .ai-file-text {
          flex: 1 1 200px;
          min-width: 0;
        }
        .ai-file-name {
          font-weight: 600;
          font-size: 14.5px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ai-file-status {
          margin-top: 2px;
          font-size: 12.5px;
          font-weight: 500;
        }
        .st {
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .st-ok {
          color: var(--green);
        }
        .st-bad {
          color: var(--red);
        }
        .st-wait {
          color: var(--ink-2);
        }

        .ai-pick {
          display: grid;
          gap: 18px;
          align-items: start;
        }
        .ai-intro {
          order: -1;
          padding: 16px;
          border: 1px solid var(--line);
          border-radius: 12px;
          background: var(--sheet);
        }
        .ai-intro-lead {
          font-size: 13.5px;
          line-height: 1.9;
          color: var(--ink-2);
        }
        .ai-intro-lead strong {
          color: var(--ink);
          font-weight: 600;
        }
        .ai-caps {
          list-style: none;
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 10px;
          margin-top: 14px;
        }
        .ai-caps li {
          display: flex;
          gap: 10px;
          align-items: flex-start;
        }
        .cap-ico {
          flex: none;
          width: 36px;
          height: 36px;
          border-radius: 9px;
          display: grid;
          place-items: center;
          background: color-mix(in srgb, var(--c) 22%, transparent);
          color: var(--ink);
        }
        .cap-text {
          display: flex;
          flex-direction: column;
          font-size: 12px;
          color: var(--ink-2);
          line-height: 1.6;
        }
        .cap-text b {
          font-size: 13.5px;
          color: var(--ink);
          font-weight: 600;
        }
        @media (min-width: 900px) {
          .ai-pick {
            grid-template-columns: minmax(0, 1.5fr) minmax(280px, 1fr);
          }
          .ai-intro {
            order: 0;
            position: sticky;
            top: 88px;
          }
          .ai-caps {
            grid-template-columns: 1fr;
          }
        }

        .ai-work {
          display: grid;
          gap: 16px;
          grid-template-columns: minmax(0, 1fr);
          grid-template-areas: 'actions' 'output' 'composer' 'external';
          align-items: start;
        }
        @media (min-width: 980px) {
          .ai-work {
            grid-template-columns: minmax(340px, 430px) minmax(0, 1fr);
            grid-template-areas: 'actions output' 'composer output' 'external output';
          }
        }
        .ai-actions,
        .ai-composer,
        .ai-external {
          padding: 16px;
          background: var(--sheet);
          border: 1px solid var(--line);
          border-radius: 12px;
        }
        .panel-head {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 8px;
          flex-wrap: wrap;
          margin-bottom: 12px;
        }
        .panel-head h3 {
          font-size: 15.5px;
          font-weight: 700;
        }
        .panel-hint {
          font-size: 12px;
          color: var(--ink-3);
        }
        .panel-note {
          font-size: 12.5px;
          color: var(--ink-2);
          margin: -4px 0 12px;
        }
        .act-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 10px;
        }
        .act {
          --c: var(--blue);
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 4px;
          padding: 12px;
          border: 1px solid var(--line-strong);
          border-radius: 10px;
          background: var(--sheet);
          text-align: start;
          cursor: pointer;
          transition: border-color 0.15s ease, background 0.15s ease, transform 0.1s ease;
        }
        .act:hover:not(:disabled) {
          border-color: var(--c);
          background: color-mix(in srgb, var(--c) 9%, var(--sheet));
        }
        .act:active:not(:disabled) {
          transform: translateY(1px);
        }
        .act:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .act.active {
          border-color: var(--c);
          background: color-mix(in srgb, var(--c) 16%, var(--sheet));
          box-shadow: inset 0 -3px 0 var(--c);
        }
        .act-ico {
          width: 36px;
          height: 36px;
          border-radius: 9px;
          display: grid;
          place-items: center;
          background: color-mix(in srgb, var(--c) 24%, transparent);
          color: var(--ink);
          margin-bottom: 4px;
        }
        .act-label {
          font-size: 14.5px;
          font-weight: 600;
        }
        .act-desc {
          font-size: 12px;
          color: var(--ink-2);
          line-height: 1.6;
        }
        .composer {
          border: 1px solid var(--line-strong);
          border-radius: 10px;
          background: var(--sheet);
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .composer:focus-within {
          border-color: var(--blue);
          box-shadow: 0 0 0 3px var(--blue-soft);
        }
        .composer-input {
          width: 100%;
          min-height: 92px;
          padding: 12px 14px;
          border: 0;
          background: transparent;
          color: var(--ink);
          font-size: 14px;
          line-height: 1.8;
          resize: vertical;
          outline: none;
          border-radius: 10px 10px 0 0;
        }
        .composer-input::placeholder {
          color: var(--ink-3);
        }
        .composer-foot {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          flex-wrap: wrap;
          padding: 8px 10px 10px 12px;
          border-top: 1px dashed var(--line-strong);
        }
        .quota {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 12px;
          color: var(--ink-2);
          font-weight: 500;
        }
        .quota--empty {
          color: var(--red);
        }
        .quota-dots {
          display: inline-flex;
          gap: 4px;
        }
        .quota-dots i {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: var(--line-strong);
          transition: background 0.2s ease;
        }
        .quota-dots i.on {
          background: var(--blue);
        }
        .ext-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 10px;
        }
        @media (max-width: 420px) {
          .ext-grid {
            grid-template-columns: 1fr;
          }
        }

        /* ورقة النتيجة */
        .sheet {
          position: relative;
          overflow: hidden;
          padding: 18px 18px 24px;
          padding-inline-start: 38px;
          background: var(--sheet);
          border: 1px solid var(--line-strong);
          border-radius: 12px;
          box-shadow: var(--shadow);
        }
        .sheet::before {
          content: '';
          position: absolute;
          inset-block: 0;
          inset-inline-start: 24px;
          width: 1.5px;
          background: var(--red);
          opacity: 0.5;
          pointer-events: none;
        }
        @media (min-width: 720px) {
          .sheet {
            padding: 22px 26px 28px;
            padding-inline-start: 64px;
          }
          .sheet::before {
            inset-inline-start: 44px;
          }
        }
        .sheet-head {
          position: relative;
          z-index: 1;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          flex-wrap: wrap;
          margin-bottom: 14px;
          padding-bottom: 12px;
          border-bottom: 1px solid var(--line);
        }
        .sheet-title {
          display: flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
        }
        .sheet-title h3 {
          font-size: 17px;
          font-weight: 700;
        }
        .sheet-title .meta-lock {
          font-size: 12px;
          color: var(--ink-2);
        }
        .sheet-body {
          position: relative;
          z-index: 1;
        }
        .sheet--wait {
          display: grid;
          gap: 16px;
        }
        .wait-msg {
          display: flex;
          align-items: center;
          gap: 10px;
          font-weight: 600;
          color: var(--ink-2);
        }
        .lines {
          display: grid;
          gap: 10px;
        }
        .lines i {
          height: 14px;
          border-radius: 7px;
        }
        .lines i:nth-child(2) {
          width: 86%;
        }
        .lines i:nth-child(3) {
          width: 94%;
        }
        .lines i:nth-child(4) {
          width: 62%;
        }
        .lines i:nth-child(5) {
          width: 78%;
        }

        /* ---------- تنسيق رد الذكاء الاصطناعي ---------- */
        .md-body {
          display: flex;
          flex-direction: column;
          gap: 12px;
          font-size: 15px;
          line-height: 1.95;
          color: var(--ink);
          word-break: break-word;
        }
        .md-h1 {
          font-size: 20px;
          font-weight: 700;
          margin-top: 6px;
          padding-bottom: 6px;
          border-bottom: 2px solid var(--ink);
        }
        .md-h2 {
          align-self: flex-start;
          font-size: 17px;
          font-weight: 700;
          margin-top: 8px;
          padding: 0 6px;
          background: linear-gradient(transparent 52%, var(--mark) 52%);
        }
        .md-h3 {
          font-size: 15.5px;
          font-weight: 700;
          color: var(--blue-ink);
          margin-top: 6px;
        }
        .md-p {
          margin: 0;
        }
        .md-hr {
          border: none;
          border-top: 1px dashed var(--line-strong);
          margin: 4px 0;
        }
        .md-bold {
          font-weight: 700;
          color: var(--ink);
          unicode-bidi: isolate;
        }
        .md-italic {
          font-style: italic;
          color: var(--ink-2);
          unicode-bidi: isolate;
        }
        .md-inline-code {
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 12.5px;
          background: var(--blue-soft);
          color: var(--blue-ink);
          padding: 2px 7px;
          border-radius: 6px;
          unicode-bidi: isolate;
        }
        .md-code-block {
          background: #0a0f24;
          color: #e2e8f0;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 10px;
          padding: 13px 14px;
          overflow-x: auto;
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 12.5px;
          line-height: 1.65;
          text-align: left;
        }
        .md-ul,
        .md-ol {
          padding-inline-start: 22px;
          display: flex;
          flex-direction: column;
          gap: 7px;
        }
        .md-ul li::marker {
          color: var(--blue);
        }
        .md-ol li::marker {
          color: var(--blue-ink);
          font-weight: 700;
        }
        .md-sub-li {
          margin-inline-start: 16px;
          list-style-type: circle;
          font-size: 14.5px;
        }
        .md-quote {
          background: var(--blue-soft);
          border-inline-start: 3px solid var(--blue);
          border-radius: 4px 10px 10px 4px;
          padding: 11px 14px;
          display: flex;
          flex-direction: column;
          gap: 4px;
          font-size: 14.5px;
        }
        .md-cards-list {
          display: flex;
          flex-direction: column;
          gap: 10px;
          margin: 4px 0;
        }
        .md-item-card {
          background: var(--sheet-2);
          border: 1px solid var(--line);
          border-inline-start: 3px solid var(--blue);
          border-radius: 4px 10px 10px 4px;
          padding: 11px 14px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .md-item-card-title {
          font-weight: 700;
          font-size: 15px;
          color: var(--ink);
        }

        /* ---------- ذيل الصفحة ---------- */
        .colophon {
          margin-top: 34px;
          padding: 14px 16px;
          border-top: 1px solid var(--line-strong);
          text-align: center;
          font-size: 12.5px;
          font-weight: 500;
          color: var(--ink-2);
          line-height: 1.8;
        }
        .colophon strong {
          color: var(--ink);
          font-weight: 600;
        }

        /* ---------- شريط التنقل السفلي ---------- */
        .dock {
          position: fixed;
          bottom: max(12px, env(safe-area-inset-bottom));
          left: 50%;
          transform: translateX(-50%);
          width: min(540px, calc(100vw - 20px));
          z-index: 40;
        }
        .dock-track {
          position: relative;
          display: grid;
          grid-template-columns: repeat(5, minmax(0, 1fr));
          padding: 5px;
          background: var(--dock-bg);
          -webkit-backdrop-filter: blur(16px);
          backdrop-filter: blur(16px);
          border: 1px solid var(--line-strong);
          border-radius: 18px;
          box-shadow: 0 16px 36px -12px rgba(10, 16, 48, 0.45);
        }
        .dock-ind {
          position: absolute;
          top: 5px;
          bottom: 5px;
          right: 5px;
          width: calc((100% - 10px) / 5);
          background: var(--blue);
          border-radius: 13px;
          transition: transform 0.3s cubic-bezier(0.3, 0.9, 0.3, 1);
        }
        .dock-btn {
          position: relative;
          z-index: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 3px;
          min-width: 0;
          padding: 9px 2px 8px;
          border: 0;
          background: transparent;
          color: var(--ink-2);
          font-size: 11px;
          font-weight: 600;
          line-height: 1.2;
          cursor: pointer;
          transition: color 0.2s ease;
        }
        .dock-btn:hover:not(.active) {
          color: var(--ink);
        }
        .dock-btn.active {
          color: var(--on-blue);
        }
        .dock-icon {
          position: relative;
          display: grid;
          place-items: center;
        }
        .dock-badge {
          position: absolute;
          top: -7px;
          inset-inline-end: -12px;
          min-width: 17px;
          height: 17px;
          padding: 0 4px;
          border-radius: 9px;
          background: var(--red);
          color: #ffffff;
          font-size: 10px;
          font-weight: 700;
          line-height: 17px;
          text-align: center;
        }
        .dock-label {
          max-width: 100%;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        @media (max-width: 360px) {
          .dock-btn {
            font-size: 10px;
          }
        }

        /* ---------- الإشعارات (قصاصة ورق من أعلى الشاشة) ---------- */
        .toast-backdrop {
          position: fixed;
          inset: 0;
          z-index: 199;
          background: transparent;
        }
        .toast {
          --toast-c: var(--blue);
          position: fixed;
          top: max(12px, env(safe-area-inset-top));
          left: 0;
          right: 0;
          margin: 0 auto;
          width: min(460px, calc(100vw - 24px));
          z-index: 200;
          display: flex;
          align-items: flex-start;
          gap: 12px;
          padding: 13px 18px 15px 14px;
          background: var(--sheet);
          color: var(--ink);
          border: 1px solid var(--line-strong);
          border-radius: 12px;
          box-shadow: 0 20px 44px -14px rgba(10, 16, 48, 0.55);
          cursor: pointer;
          overflow: hidden;
          animation: toastIn 0.3s cubic-bezier(0.2, 0.9, 0.3, 1) both;
        }
        .toast::before {
          content: '';
          position: absolute;
          inset-block: 0;
          inset-inline-start: 0;
          width: 5px;
          background: var(--toast-c);
        }
        .toast--success {
          --toast-c: var(--green);
        }
        .toast--warn {
          --toast-c: var(--amber);
        }
        .toast--info {
          --toast-c: var(--blue);
        }
        .toast.closing {
          animation: toastOut 0.25s ease both;
        }
        .toast-icon {
          color: var(--toast-c);
          flex: none;
          margin-top: 2px;
          margin-inline-start: 6px;
        }
        .toast-msg {
          font-size: 14.5px;
          font-weight: 600;
          line-height: 1.7;
          word-break: break-word;
        }
        .toast-hint {
          margin-top: 1px;
          font-size: 11.5px;
          color: var(--ink-3);
        }
        .toast-bar {
          position: absolute;
          inset-inline: 0;
          bottom: 0;
          height: 3px;
          background: var(--toast-c);
          opacity: 0.5;
          transform-origin: right;
          animation: toastBar 3.8s linear forwards;
        }
        .toast--warn .toast-bar {
          animation-duration: 6.5s;
        }
        .toast.closing .toast-bar {
          animation: none;
        }

        /* ---------- العارض (وضع قراءة داكن دائماً) ---------- */
        .viewer {
          --ink: #eaf0ff;
          --ink-2: #a8b2dc;
          --ink-3: #7480b0;
          --sheet: #121a3a;
          --sheet-2: #19224a;
          --line: #25305e;
          --line-strong: #36427c;
          --blue: #8aa6ff;
          --blue-ink: #aebfff;
          --blue-soft: rgba(138, 166, 255, 0.16);
          --on-blue: #0b1129;
          --red: #ff7c82;
          --red-soft: rgba(255, 124, 130, 0.15);
          --green: #4fd69c;
          --green-soft: rgba(79, 214, 156, 0.15);
          --amber: #ffc24d;
          --mark: rgba(255, 214, 64, 0.28);
          position: fixed;
          inset: 0;
          z-index: 150;
          background: #0a0f24;
          display: flex;
          flex-direction: column;
          color: var(--ink);
        }
        .viewer-body {
          position: relative;
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .viewer-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 10px 14px;
          padding-top: max(10px, env(safe-area-inset-top));
          background: #0f1633;
          border-bottom: 1px solid var(--line);
        }
        .viewer-title {
          text-align: center;
          min-width: 0;
          flex: 1;
        }
        .viewer-title .n {
          font-weight: 600;
          font-size: 14.5px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .viewer-title .s {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          font-size: 11.5px;
          color: var(--green);
          font-weight: 500;
        }
        .viewer-title .s-warn {
          color: var(--amber);
        }
        .viewer-actions {
          display: flex;
          align-items: center;
          gap: 6px;
          flex: none;
        }
        @media (max-width: 600px) {
          .viewer-actions .lbl {
            display: none;
          }
          .viewer-actions .btn {
            width: 40px;
            padding: 0;
          }
        }
        .viewer-center {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 24px;
          gap: 20px;
          overflow: auto;
        }
        .viewer-glyph {
          width: 88px;
          height: 88px;
          border-radius: 22px;
          display: grid;
          place-items: center;
          background: var(--blue-soft);
          color: var(--blue);
        }

        /* PDF viewer (هيكل ثابت يعتمد عليه العارض) */
        .pdf-wrap {
          position: relative;
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .pdf-scroll {
          flex: 1;
          overflow: auto;
          -webkit-overflow-scrolling: touch;
          touch-action: pan-x pan-y;
          background: #0a0f24;
          overscroll-behavior: contain;
        }
        .pdf-sizer {
          position: relative;
          min-width: 100%;
        }
        .pdf-inner {
          position: absolute;
          transform-origin: 0 0;
          will-change: transform;
        }
        .pdf-status {
          color: #94a3b8;
          font-weight: 600;
          margin-top: 40px;
          text-align: center;
          padding: 0 20px;
        }
        .pdf-page-badge {
          position: absolute;
          top: 12px;
          left: 12px;
          background: rgba(15, 22, 51, 0.88);
          border: 1px solid rgba(255, 255, 255, 0.12);
          color: #cbd5ff;
          font-size: 12px;
          font-weight: 600;
          padding: 4px 12px;
          border-radius: 999px;
          z-index: 20;
          pointer-events: none;
        }
        .pdf-toolbar {
          position: absolute;
          bottom: max(18px, env(safe-area-inset-bottom));
          left: 50%;
          transform: translateX(-50%);
          background: rgba(15, 22, 51, 0.94);
          border: 1px solid #2a3566;
          border-radius: 14px;
          padding: 5px;
          display: flex;
          align-items: center;
          gap: 4px;
          box-shadow: 0 14px 30px rgba(0, 0, 0, 0.55);
          z-index: 20;
        }
        .zoom-btn {
          width: 38px;
          height: 38px;
          border-radius: 10px;
          border: none;
          background: #8aa6ff;
          color: #0b1129;
          font-weight: 700;
          font-size: 20px;
          cursor: pointer;
          line-height: 1;
          transition: transform 0.1s ease;
        }
        .zoom-btn:active:not(:disabled) {
          transform: scale(0.94);
        }
        .zoom-btn:disabled {
          background: #1b2552;
          color: #5b6389;
        }
        .zoom-label {
          background: transparent;
          border: none;
          color: #eaf0ff;
          font-weight: 600;
          font-size: 13px;
          min-width: 56px;
          cursor: pointer;
        }

        @media (prefers-reduced-motion: reduce) {
          *,
          *::before,
          *::after {
            animation-duration: 0.001ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.001ms !important;
          }
          .spin-icon {
            animation-duration: 1.6s !important;
            animation-iteration-count: infinite !important;
          }
        }
      `}</style>

      <div
        className="app"
        dir="rtl"
        data-theme={dark ? 'dark' : 'light'}
        onContextMenu={(e) => {
          if (isProtectedScreen) e.preventDefault();
        }}
      >
        <div className="bg-copyright" aria-hidden="true">
          <div>جميع حقوق الطبع والنشر محفوظة © مهندس/ أحمد حسين علي</div>
          <div>دفتري • مهندس/ أحمد حسين علي</div>
          <div>جميع حقوق الطبع والنشر محفوظة © مهندس/ أحمد حسين علي</div>
        </div>

        {isPrivacyBlackout && isProtectedScreen && (
          <div className="privacy-blackout" onClick={() => setIsPrivacyBlackout(false)}>
            <span className="privacy-ico">
              <Icon name="shield" size={44} strokeWidth={1.5} />
            </span>
            <h3>المحتوى محمي ضد التصوير والنسخ</h3>
            <p>ملفات المكتبة ونتائج المساعد الذكي متاحة للقراءة داخل التطبيق فقط.</p>
            <button type="button" className="btn primary lg" onClick={() => setIsPrivacyBlackout(false)}>
              <Icon name="open" size={18} />
              <span>العودة للقراءة</span>
            </button>
          </div>
        )}

        {toast && (
          <>
            <div className="toast-backdrop" onClick={dismissToast} />
            <div
              className={`toast toast--${toast.type || 'info'} ${toast.closing ? 'closing' : ''}`}
              role="status"
              aria-live="polite"
              onClick={dismissToast}
            >
              <span className="toast-icon">
                <Icon
                  name={toast.type === 'success' ? 'checkCircle' : toast.type === 'warn' ? 'alert' : 'info'}
                  size={24}
                />
              </span>
              <div className="toast-body">
                <div className="toast-msg">{toast.msg}</div>
                <div className="toast-hint">اضغط في أي مكان للإغلاق</div>
              </div>
              <span className="toast-bar" aria-hidden="true" />
            </div>
          </>
        )}

        {activeFile && (
          <div
            className={`viewer ${isProtectedFile ? 'no-select' : ''}`}
            onContextMenu={(e) => isProtectedFile && e.preventDefault()}
          >
            <div className="viewer-bar">
              <button type="button" className="btn danger" onClick={closeViewer}>
                <Icon name="x" size={17} />
                <span>إغلاق</span>
              </button>

              <div className="viewer-title">
                <div className="n">{activeFile.title || activeFile.name}</div>
                {viewerStatusNode}
              </div>

              <div className="viewer-actions">
                {isSubscribed && (!activeFile.isLocal || activeFile.isGithub) && !activeFile.aiGenerated && (
                  <button
                    type="button"
                    className={`btn ${savedIdsSet.has(activeFile.id) ? 'ok' : 'primary'}`}
                    onClick={() =>
                      activeFile.isGithub ? saveGithubFileOffline(activeFile) : saveSingleFileOffline(activeFile)
                    }
                    disabled={savedIdsSet.has(activeFile.id) || downloadingIds[activeFile.id]}
                    title={savedIdsSet.has(activeFile.id) ? 'محفوظ' : 'حفظ أوفلاين'}
                  >
                    <Icon name={savedIdsSet.has(activeFile.id) ? 'check' : 'download'} size={17} />
                    <span className="lbl">{savedIdsSet.has(activeFile.id) ? 'محفوظ' : 'حفظ أوفلاين'}</span>
                  </button>
                )}

                {!isProtectedFile && (
                  <button
                    type="button"
                    className="btn soft"
                    onClick={handleSaveActiveToDevice}
                    title="حفظ على الهاتف"
                  >
                    <Icon name="phone" size={17} />
                    <span className="lbl">حفظ على الهاتف</span>
                  </button>
                )}
              </div>
            </div>

            <div className="viewer-body">
              {isProtectedFile && <SecurityWatermark label={subData?.code || 'دفتري'} />}

              {isLocalPdf && activeFile.blob ? (
                <OfflinePdfCanvasViewer blob={activeFile.blob} protectedMode={isProtectedFile} />
              ) : isLocalOffice && activeFile.blob ? (
                <OfflineOfficeViewer blob={activeFile.blob} fileName={activeFile.name} />
              ) : isLocalText && activeFile.blob ? (
                <OfflineTextViewer
                  blob={activeFile.blob}
                  isAi={Boolean(activeFile.aiGenerated)}
                  protectedMode={isProtectedFile}
                />
              ) : isLocalAudio ? (
                <div className="viewer-center">
                  <span className="viewer-glyph">
                    <Icon name="bolt" size={40} />
                  </span>
                  <p style={{ fontWeight: 600, textAlign: 'center' }}>{activeFile.name}</p>
                  <audio controls autoPlay src={activeFile.url} style={{ width: '100%', maxWidth: 420 }} />
                </div>
              ) : isLocalImage ? (
                <div className="viewer-center" style={{ padding: 8 }}>
                  <img
                    src={activeFile.url}
                    alt={activeFile.name}
                    style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 12 }}
                  />
                </div>
              ) : isLocalVideo ? (
                <div className="viewer-center" style={{ padding: 8 }}>
                  <video
                    controls
                    playsInline
                    src={activeFile.url}
                    style={{ width: '100%', maxHeight: '100%', borderRadius: 12, background: '#000' }}
                  />
                </div>
              ) : (
                <iframe
                  src={activeFile.url}
                  style={{ flex: 1, width: '100%', border: 'none', background: '#0A0F24' }}
                  title={activeFile.name}
                  allow="autoplay"
                />
              )}
            </div>
          </div>
        )}

        <header className="topbar">
          <div className="topbar-row">
            <div
              className="brand"
              onClick={() => {
                if (isSubscribed) {
                  setActiveTab('drive');
                  navigateTo(0);
                } else {
                  setActiveTab('downloads');
                }
              }}
            >
              <div className="logo" aria-hidden="true">
                د
              </div>
              <div className="brand-text">
                <div className="brand-line">
                  <h1>دفتري</h1>
                  <span
                    className={`status-chip ${!isSubscribed ? 'is-danger' : isOfflineMode ? 'is-warn' : 'is-ok'
                      }`}
                  >
                    {!isSubscribed
                      ? isExpiredSub
                        ? 'منتهي'
                        : 'غير مشترك'
                      : isOfflineMode
                        ? 'أوفلاين'
                        : 'مُحدّث تلقائياً'}
                  </span>
                </div>
                <p>منصة المحاضرات والملخصات</p>
              </div>
            </div>

            <div className="topbar-actions">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowNotifPanel(true)}
                aria-label="إشعارات المساعد الذكي"
                title="إشعارات المساعد الذكي"
                style={{ position: 'relative' }}
              >
                <span style={{ fontSize: '16px', lineHeight: 1 }}>🔔</span>
                {smartReport.items.length > 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      top: '3px',
                      right: '3px',
                      minWidth: '16px',
                      height: '16px',
                      padding: '0 4px',
                      borderRadius: '999px',
                      background: '#ef4444',
                      color: '#ffffff',
                      fontSize: '10px',
                      fontWeight: 800,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {smartReport.items.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setShowLeaderboardModal(true);
                  const savedName = localStorage.getItem('daftary_student_name_v1');
                  if (savedName) {
                    syncMyLeaderboardRank(savedName, true);
                  } else {
                    fetchLeaderboard();
                  }
                }}
                aria-label="لوحة شرف الشهر"
                title="لوحة شرف الشهر 🏆"
                style={{ position: 'relative' }}
              >
                <span style={{ fontSize: '16px', lineHeight: 1 }}>🏆</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setShowFeedbackModal(true);
                  fetchReviews();
                }}
                aria-label="آراء واقتراحات الطلبة"
                title="آراء واقتراحات الطلبة 💬"
                style={{ position: 'relative' }}
              >
                <span style={{ fontSize: '15px', lineHeight: 1 }}>💬</span>
              </button>
              <a
                href="https://wa.me/201122479813?text=%D8%A3%D9%87%D9%84%D8%A7%D9%8B%20%D8%A3%D8%AF%D9%85%D9%86%20%D8%AF%D9%81%D8%AA%D8%B1%D9%8A%D8%8C%20%D9%85%D8%AD%D8%AA%D8%A7%D8%AC%20%D9%85%D8%B3%D8%A7%D8%B9%D8%AF%D8%A9%20%D8%A8%D8%AE%D8%B5%D9%88%D8%B5%20%D8%A7%D9%84%D9%85%D9%86%D8%B5%D8%A9%3A"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="الدعم المباشر مع الأدمن"
                title="الدعم المباشر مع الأدمن 🛠️"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '6px 10px',
                  borderRadius: '10px',
                  fontSize: '12px',
                  fontWeight: 700,
                  textDecoration: 'none',
                  background: 'rgba(56, 189, 248, 0.14)',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  color: '#38bdf8',
                  whiteSpace: 'nowrap',
                }}
              >
                <span>🛠️</span>
                <span>الدعم</span>
              </a>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowGuideModal(true)}
                aria-label="دليل الاستخدام"
                title="إزاي تستخدم دفتري؟"
                style={{ fontWeight: 700, fontSize: '15px' }}
              >
                ؟
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  if (!isSubscribed) {
                    showToast('هذه الميزة متاحة للمشتركين فقط', 'warn');
                    return;
                  }
                  fetchDriveLive(true);
                }}
                aria-label="تحديث"
                title="تحديث"
              >
                <Icon name="refresh" size={19} className={syncing ? 'spin-icon' : ''} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDark(!dark)}
                aria-label="تبديل المظهر"
                title="تبديل المظهر"
              >
                <Icon name={dark ? 'sun' : 'moon'} size={19} />
              </button>
            </div>
          </div>
        </header>
        <div
          dir="rtl"
          style={{
            maxWidth: '1120px',
            margin: '10px auto 0',
            padding: '0 14px',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              padding: '9px 14px',
              borderRadius: '14px',
              background: dark ? 'rgba(15, 23, 42, 0.78)' : '#ffffff',
              border: dark ? '1px solid rgba(148, 163, 184, 0.18)' : '1px solid #e2e8f0',
              fontSize: '13px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span
                style={{
                  width: '9px',
                  height: '9px',
                  borderRadius: '50%',
                  backgroundColor: timerRunning ? '#22c55e' : '#f59e0b',
                  display: 'inline-block',
                }}
              />
              <span style={{ opacity: 0.85 }}>مذاكرة اليوم:</span>
              <strong style={{ fontFamily: 'monospace', fontSize: '14px', direction: 'ltr' }}>
                {`${String(Math.floor(dailyStudySec / 3600)).padStart(2, '0')}h ${String(
                  Math.floor((dailyStudySec % 3600) / 60)
                ).padStart(2, '0')}m ${String(dailyStudySec % 60).padStart(2, '0')}s`}
              </strong>
              <button
                type="button"
                onClick={() => setTimerRunning((r) => !r)}
                style={{
                  padding: '3px 10px',
                  borderRadius: '8px',
                  border: dark ? '1px solid rgba(148, 163, 184, 0.25)' : '1px solid #cbd5e1',
                  background: 'transparent',
                  color: 'inherit',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                {timerRunning ? 'إيقاف مؤقت' : 'استئناف'}
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {pomoMode === 'off' ? (
                <button
                  type="button"
                  onClick={() => {
                    setPomoMode('focus');
                    setPomoSecLeft(25 * 60);
                    setTimerRunning(true);
                  }}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '10px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                    color: '#ffffff',
                    fontWeight: 600,
                    fontSize: '12.5px',
                    cursor: 'pointer',
                  }}
                >
                  ⏱️ جلسة تركيز 25/5
                </button>
              ) : (
                <>
                  <span
                    style={{
                      padding: '4px 10px',
                      borderRadius: '9px',
                      background:
                        pomoMode === 'focus'
                          ? 'rgba(37, 99, 235, 0.16)'
                          : 'rgba(16, 185, 129, 0.16)',
                      color: pomoMode === 'focus' ? '#60a5fa' : '#34d399',
                      fontWeight: 700,
                      fontSize: '12.5px',
                    }}
                  >
                    {pomoMode === 'focus' ? '🔥 تركيز: ' : '☕ راحة: '}
                    <span style={{ fontFamily: 'monospace', direction: 'ltr' }}>
                      {`${String(Math.floor(pomoSecLeft / 60)).padStart(2, '0')}:${String(
                        pomoSecLeft % 60
                      ).padStart(2, '0')}`}
                    </span>
                  </span>

                  {pomoMode === 'break' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPomoMode('focus');
                        setPomoSecLeft(25 * 60);
                      }}
                      style={{
                        padding: '4px 9px',
                        borderRadius: '8px',
                        border: 'none',
                        background: '#2563eb',
                        color: '#fff',
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                    >
                      ابدأ تركيز
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setPomoMode('off');
                      setPomoSecLeft(25 * 60);
                    }}
                    style={{
                      padding: '4px 9px',
                      borderRadius: '8px',
                      border: dark ? '1px solid rgba(148, 163, 184, 0.25)' : '1px solid #cbd5e1',
                      background: 'transparent',
                      color: 'inherit',
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    إنهاء
                  </button>
                </>
              )}

              {pomoDoneCount > 0 && (
                <span
                  title="جلسات التركيز المكتملة اليوم"
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    padding: '3px 8px',
                    borderRadius: '8px',
                    background: 'rgba(234, 179, 8, 0.16)',
                    color: '#facc15',
                  }}
                >
                  🏆 {pomoDoneCount}
                </span>
              )}
            </div>
          </div>
        </div>
        {showNotifPanel && (
          <div
            onClick={() => setShowNotifPanel(false)}
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(2, 6, 23, 0.78)',
              backdropFilter: 'blur(6px)',
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              style={{
                width: '100%',
                maxWidth: '460px',
                maxHeight: '84vh',
                overflowY: 'auto',
                background: dark ? '#0f172a' : '#ffffff',
                color: dark ? '#f8fafc' : '#0f172a',
                border: dark ? '1px solid rgba(148, 163, 184, 0.22)' : '1px solid #e2e8f0',
                borderRadius: '20px',
                padding: '20px',
                boxShadow: '0 20px 45px rgba(0, 0, 0, 0.45)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800 }}>
                  🤖 إشعارات المساعد الذكي
                </h3>
                <button
                  type="button"
                  onClick={() => setShowNotifPanel(false)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'inherit',
                    fontSize: '20px',
                    cursor: 'pointer',
                    padding: '4px 8px',
                  }}
                  aria-label="إغلاق"
                >
                  ×
                </button>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '8px',
                  marginBottom: '14px',
                  padding: '5px',
                  borderRadius: '12px',
                  background: dark ? 'rgba(15, 23, 42, 0.9)' : '#f1f5f9',
                  border: dark ? '1px solid rgba(148, 163, 184, 0.18)' : '1px solid #cbd5e1',
                }}
              >
                <button
                  type="button"
                  onClick={() => handleSelectStudentLevel('1')}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '9px',
                    border: 'none',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer',
                    background:
                      selectedLevel === '1'
                        ? 'linear-gradient(135deg, #2563eb, #1d4ed8)'
                        : 'transparent',
                    color: selectedLevel === '1' ? '#ffffff' : 'inherit',
                  }}
                >
                  🎓 سنة أولى (Level 1)
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectStudentLevel('2')}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '9px',
                    border: 'none',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer',
                    background:
                      selectedLevel === '2'
                        ? 'linear-gradient(135deg, #2563eb, #1d4ed8)'
                        : 'transparent',
                    color: selectedLevel === '2' ? '#ffffff' : 'inherit',
                  }}
                >
                  🎓 سنة تانية (Level 2)
                </button>
              </div>
              {notifPerm !== 'granted' && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '12px',
                    background: 'rgba(37, 99, 235, 0.14)',
                    border: '1px solid rgba(59, 130, 246, 0.35)',
                    marginBottom: '14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: '12.5px' }}>فعّل إشعارات الشاشة عشان يوصلك تنبيه باللي وراك</span>
                  <button
                    type="button"
                    onClick={requestBrowserNotifications}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '9px',
                      border: 'none',
                      background: '#2563eb',
                      color: '#fff',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    تفعيل الإشعارات 🔔
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {smartReport.items.map((n) => (
                  <div
                    key={n.id}
                    style={{
                      padding: '12px 14px',
                      borderRadius: '14px',
                      background: dark ? 'rgba(30, 41, 59, 0.72)' : '#f8fafc',
                      border: dark ? '1px solid rgba(148, 163, 184, 0.15)' : '1px solid #e2e8f0',
                    }}
                  >
                    <strong style={{ display: 'block', fontSize: '14px', marginBottom: '4px' }}>{n.title}</strong>
                    <p style={{ margin: 0, fontSize: '12.5px', opacity: 0.88, lineHeight: 1.55 }}>{n.body}</p>
                    {n.subjectPath && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowNotifPanel(false);
                          setStack(n.subjectPath);
                          setSearch('');
                          setFilterType('all');
                        }}
                        style={{
                          marginTop: '9px',
                          padding: '6px 12px',
                          borderRadius: '9px',
                          border: 'none',
                          background:
                            n.type === 'done'
                              ? 'linear-gradient(135deg, #16a34a, #15803d)'
                              : 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                          color: '#ffffff',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {n.btnLabel || 'ادخل على محاضرات المادة ←'}
                      </button>
                    )}

                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        {showGuideModal && (
          <div
            onClick={() => setShowGuideModal(false)}
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(2, 6, 23, 0.78)',
              backdropFilter: 'blur(6px)',
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              style={{
                width: '100%',
                maxWidth: '430px',
                background: dark ? '#0f172a' : '#ffffff',
                color: dark ? '#f8fafc' : '#0f172a',
                border: dark ? '1px solid rgba(148, 163, 184, 0.2)' : '1px solid #e2e8f0',
                borderRadius: '20px',
                padding: '22px',
                boxShadow: '0 20px 45px rgba(0, 0, 0, 0.45)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>
                  دليلك السريع في دفتري ✨
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuideModal(false)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'inherit',
                    fontSize: '20px',
                    cursor: 'pointer',
                    padding: '4px 8px',
                  }}
                  aria-label="إغلاق"
                >
                  ×
                </button>
              </div>

              <p style={{ margin: '0 0 14px', fontSize: '13.5px', opacity: 0.85, lineHeight: 1.6 }}>
                كل أدوات المذاكرة متجمعة في مكان واحد عشان توفر وقتك:
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '18px' }}>
                <div style={{ padding: '10px 12px', borderRadius: '12px', background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc' }}>
                  <strong style={{ display: 'block', fontSize: '14px', marginBottom: '3px' }}>1. المواد والمحاضرات 📚</strong>
                  <span style={{ fontSize: '12.5px', opacity: 0.85 }}>تصفح ملفات الـ PDF وفيديوهات الشرح لكل مادة بالترتيب.</span>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: '12px', background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc' }}>
                  <strong style={{ display: 'block', fontSize: '14px', marginBottom: '3px' }}>2. المساعد الذكي للملفات 🤖</strong>
                  <span style={{ fontSize: '12.5px', opacity: 0.85 }}>لخّص المحاضرة، اطلب شرح مبسط، أو اسأل عن أي جزئية جوه الملف.</span>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: '12px', background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc' }}>
                  <strong style={{ display: 'block', fontSize: '14px', marginBottom: '3px' }}>3. كويز سريع وامتحان متوقع 📝</strong>
                  <span style={{ fontSize: '12.5px', opacity: 0.85 }}>اختبر نفسك بأسئلة على نمط الامتحان مع نموذج الإجابة.</span>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: '12px', background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc' }}>
                  <strong style={{ display: 'block', fontSize: '14px', marginBottom: '3px' }}>4. الحفظ والمراجعة أوفلاين 📥</strong>
                  <span style={{ fontSize: '12.5px', opacity: 0.85 }}>احفظ الملخصات والمحاضرات في التنزيلات وارجعلها في أي وقت.</span>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: '12px', background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc' }}>
                  <strong style={{ display: 'block', fontSize: '14px', marginBottom: '3px' }}>5. عداد المذاكرة وبومودورو والإنجازات ⏱️🏆</strong>
                  <span style={{ fontSize: '12.5px', opacity: 0.85 }}>تابع ساعات مذاكرتك اليومية بنظام التركيز (25/5)، وافتح أوسمة الإنجاز مع كل تقدم.</span>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: '12px', background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc' }}>
                  <strong style={{ display: 'block', fontSize: '14px', marginBottom: '3px' }}>6. لوحة الشرف والإشعارات الذكية 🔔🏅</strong>
                  <span style={{ fontSize: '12.5px', opacity: 0.85 }}>نافس زمايلك في لوحة الشرف الشهرية، وفعّل الإشعارات عشان نفكّرك كل 4 ساعات بالمواد اللي وراك.</span>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: '12px', background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc' }}>
                  <strong style={{ display: 'block', fontSize: '14px', marginBottom: '3px' }}>7. اقتراحاتك والدعم المباشر 💬🛠️</strong>
                  <span style={{ fontSize: '12.5px', opacity: 0.85 }}>شاركنا أفكارك لتطوير المنصة، أو تواصل مع الأدمن مباشرة من زرار الدعم في أعلى الصفحة.</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                style={{
                  width: '100%',
                  padding: '11px',
                  borderRadius: '12px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '14px',
                  cursor: 'pointer',
                }}
              >
                تمام، يلا نبدأ المذاكرة
              </button>
            </div>
          </div>
        )}

        <style dangerouslySetInnerHTML={{
          __html: `
  @media (max-width: 640px) {
    .topbar-row {
      flex-wrap: wrap !important;
      gap: 10px !important;
    }
    .topbar-row > .brand {
      flex: 1 1 100% !important;
      min-width: 0 !important;
    }
    .topbar-actions {
      flex: 1 1 100% !important;
      width: 100% !important;
      justify-content: space-between !important;
      gap: 6px !important;
    }
    .topbar-actions .icon-btn {
      flex: 1 1 0 !important;
      max-width: none !important;
      height: 38px !important;
    }
  }
` }} />
        {showTrialWelcomeModal && !isPaidSub && (
          <div
            dir="rtl"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(2, 6, 23, 0.78)',
              backdropFilter: 'blur(6px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '430px',
                borderRadius: '18px',
                background: dark ? '#0f172a' : '#ffffff',
                color: dark ? '#f8fafc' : '#0f172a',
                border: '1px solid rgba(59,130,246,0.35)',
                boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
                padding: '20px',
              }}
            >
              <div style={{ fontSize: '28px', marginBottom: '6px' }}>🎁</div>
              <h3 style={{ margin: '0 0 8px', fontSize: '18px', fontWeight: 800 }}>
                أهلاً بك في منصة دفتري!
              </h3>
              <p style={{ margin: '0 0 12px', fontSize: '13.5px', lineHeight: 1.65, opacity: 0.9 }}>
                ليك <strong>تجربة مجانية لمدة 7 دقائق</strong> تتصفح فيها كل المحاضرات والمكتبة والفيديوهات، وتجرب المساعد الذكي بنفسك:
              </p>
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '12px',
                  background: dark ? 'rgba(30,41,59,0.75)' : '#f1f5f9',
                  fontSize: '12.5px',
                  lineHeight: 1.7,
                  marginBottom: '14px',
                }}
              >
                • 📘 <strong>1 ملخص شامل</strong> + 💡 <strong>1 شرح مبسط</strong>
                <br />• ❓ <strong>1 كويز سريع</strong> + 📝 <strong>1 امتحان متوقع</strong>
                <br />• 📥 <strong>تنزيل ملف واحد</strong> + 📤 <strong>رفع ملف واحد</strong> من جهازك<br />• 📖 بعد البدء هيفتحلك <strong>دليل الاستخدام</strong> تلقائياً
              </div>
              <button
                type="button"
                onClick={startFreeTrial}
                style={{
                  width: '100%',
                  padding: '12px',
                  borderRadius: '12px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '14px',
                  cursor: 'pointer',
                  marginBottom: '8px',
                }}
              >
                ابدأ التجربة المجانية (7 دقائق) 🚀
              </button>
              <div style={{ display: 'flex', gap: '8px' }}>
                <a
                  href={WA_CHANNEL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    flex: 1,
                    textAlign: 'center',
                    padding: '9px',
                    borderRadius: '10px',
                    background: 'rgba(22,163,74,0.16)',
                    border: '1px solid rgba(34,197,94,0.35)',
                    color: 'inherit',
                    fontSize: '12px',
                    fontWeight: 700,
                    textDecoration: 'none',
                  }}
                >
                  📢 قناة الواتساب
                </a>
                <button
                  type="button"
                  onClick={() => setShowTrialWelcomeModal(false)}
                  style={{
                    flex: 1,
                    padding: '9px',
                    borderRadius: '10px',
                    border: '1px solid rgba(148,163,184,0.35)',
                    background: 'transparent',
                    color: 'inherit',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  عندي كود تفعيل 🔑
                </button>
              </div>
            </div>
          </div>
        )}

        {showTrialEndedModal && !isPaidSub && (
          <div
            dir="rtl"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(2, 6, 23, 0.82)',
              backdropFilter: 'blur(6px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '430px',
                borderRadius: '18px',
                background: dark ? '#0f172a' : '#ffffff',
                color: dark ? '#f8fafc' : '#0f172a',
                border: '1px solid rgba(239,68,68,0.4)',
                boxShadow: '0 24px 60px rgba(0,0,0,0.5)',
                padding: '20px',
              }}
            >
              <div style={{ fontSize: '28px', marginBottom: '6px' }}>⏳</div>
              <h3 style={{ margin: '0 0 8px', fontSize: '18px', fontWeight: 800 }}>
                انتهت مدة التجربة المجانية (7 دقائق)
              </h3>
              <p style={{ margin: '0 0 12px', fontSize: '13.5px', lineHeight: 1.65, opacity: 0.9 }}>
                نتمنى تكون المنصة عجبتك! تقدر تشترك دلوقتي وتفتح كل المواد والمساعد الذكي بالكامل، أو تتابع التحديثات على قناة واتساب:
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                <a
                  href={WA_CHANNEL_URL}
                  style={{
                    textAlign: 'center',
                    padding: '11px 12px',
                    borderRadius: '12px',
                    background: 'linear-gradient(135deg, #16a34a, #15803d)',
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: '13.5px',
                    textDecoration: 'none',
                  }}
                >
                  📢 الانتقال إلى قناة دفتري على واتساب
                </a>
                <a
                  href={WA_DIRECT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    textAlign: 'center',
                    padding: '10px 12px',
                    borderRadius: '12px',
                    background: 'rgba(37, 99, 235, 0.16)',
                    border: '1px solid rgba(59, 130, 246, 0.4)',
                    color: 'inherit',
                    fontWeight: 700,
                    fontSize: '13px',
                    textDecoration: 'none',
                  }}
                >
                  💬 تواصل للاشتراك ومعرفة التفاصيل (01122479813)
                </a>
              </div>

              {!autoRedirectCancelled ? (
                <div
                  style={{
                    padding: '9px 10px',
                    borderRadius: '10px',
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid rgba(245, 158, 11, 0.35)',
                    fontSize: '12px',
                    textAlign: 'center',
                  }}
                >
                  <div>
                    سيتم تحويلك تلقائياً إلى <strong>قناة الواتساب</strong> خلال{' '}
                    <strong>{redirectCountdown}</strong> ثوانٍ...
                  </div>
                  <button
                    type="button"
                    onClick={() => setAutoRedirectCancelled(true)}
                    style={{
                      marginTop: '6px',
                      background: 'transparent',
                      border: 'none',
                      color: '#38bdf8',
                      fontWeight: 700,
                      fontSize: '12px',
                      cursor: 'pointer',
                      textDecoration: 'underline',
                    }}
                  >
                    إلغاء التحويل التلقائي (عندي كود تفعيل)
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowTrialEndedModal(false)}
                  style={{
                    width: '100%',
                    padding: '9px',
                    borderRadius: '10px',
                    border: '1px solid rgba(148,163,184,0.35)',
                    background: 'transparent',
                    color: 'inherit',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  إغلاق وإدخال كود التفعيل 🔑
                </button>
              )}
            </div>
          </div>
        )}

        {showFeedbackNudge && !showFeedbackModal && (
          <div
            dir="rtl"
            style={{
              position: 'fixed',
              bottom: '84px',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 9990,
              background: dark ? 'rgba(15, 23, 42, 0.96)' : '#ffffff',
              color: dark ? '#f8fafc' : '#0f172a',
              border: '1px solid rgba(59, 130, 246, 0.45)',
              borderRadius: '999px',
              padding: '9px 16px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              boxShadow: '0 12px 30px rgba(0,0,0,0.35)',
              fontSize: '13px',
              maxWidth: '92vw',
            }}
          >
            <span>عاش! 👏 عندك اقتراح؟</span>
            <button
              type="button"
              onClick={() => {
                setShowFeedbackNudge(false);
                setShowFeedbackModal(true);
                fetchReviews();
              }}
              style={{
                background: '#2563eb',
                color: '#fff',
                border: 'none',
                borderRadius: '999px',
                padding: '5px 12px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              شاركنا رأيك 💬
            </button>
            <button
              type="button"
              onClick={() => setShowFeedbackNudge(false)}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'inherit',
                opacity: 0.65,
                cursor: 'pointer',
                fontSize: '15px',
              }}
            >
              ×
            </button>
          </div>
        )}

        {showLeaderboardModal && (
          <div
            onClick={() => setShowLeaderboardModal(false)}
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(2, 6, 23, 0.78)',
              backdropFilter: 'blur(6px)',
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              style={{
                width: '100%',
                maxWidth: '430px',
                maxHeight: '86vh',
                overflowY: 'auto',
                background: dark ? '#0f172a' : '#ffffff',
                color: dark ? '#f8fafc' : '#0f172a',
                border: dark ? '1px solid rgba(148, 163, 184, 0.2)' : '1px solid #e2e8f0',
                borderRadius: '20px',
                padding: '22px',
                boxShadow: '0 20px 45px rgba(0, 0, 0, 0.45)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>
                  🏆 لوحة شرف الشهر
                </h3>
                <button
                  type="button"
                  onClick={() => setShowLeaderboardModal(false)}
                  style={{ background: 'transparent', border: 'none', color: 'inherit', fontSize: '20px', cursor: 'pointer', padding: '4px 8px' }}
                >
                  ×
                </button>
              </div>

              <p style={{ margin: '0 0 12px', fontSize: '13px', opacity: 0.85, lineHeight: 1.5 }}>
                أكتر 10 طلاب اجتهدوا الشهر ده (كل دقيقة مذاكرة = 1 نقطة • كل محاضرة ✓ = 15 نقطة).
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
                {loadingLeaderboard ? (
                  <div style={{ textAlign: 'center', padding: '16px', opacity: 0.75, fontSize: '13px' }}>
                    جاري تحميل أبطال الشهر... ⏳
                  </div>
                ) : leaderboardList.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '14px', borderRadius: '12px', background: dark ? 'rgba(30,41,59,0.7)' : '#f8fafc', fontSize: '13px' }}>
                    لسه مفيش حد سجل اسمه الشهر ده — اكتب اسمك تحت وابقى المركز الأول! 🥇
                  </div>
                ) : (
                  leaderboardList.slice(0, 10).map((item, idx) => {
                    const medals = ['🥇', '🥈', '🥉'];
                    const isMe = item.id === deviceId;
                    const hrs = Math.floor((item.m || 0) / 60);
                    const mins = (item.m || 0) % 60;
                    return (
                      <div
                        key={item.id || idx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 12px',
                          borderRadius: '12px',
                          background: isMe
                            ? 'rgba(37, 99, 235, 0.22)'
                            : dark
                              ? 'rgba(30, 41, 59, 0.7)'
                              : '#f8fafc',
                          border: isMe ? '1px solid #3b82f6' : '1px solid transparent',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span style={{ fontSize: idx < 3 ? '18px' : '12.5px', fontWeight: 800, minWidth: '24px', textAlign: 'center', opacity: idx < 3 ? 1 : 0.8 }}>{medals[idx] || `#${idx + 1}`}</span>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '14px' }}>
                              {item.n} {isMe ? '(أنت)' : ''}
                            </div>
                            <div style={{ fontSize: '11.5px', opacity: 0.75 }}>
                              Level {item.l || '1'} • {hrs > 0 ? `${hrs} س ` : ''}{mins} د • ✓ {item.c || 0}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontWeight: 800, fontSize: '13.5px', color: '#facc15' }}>
                            {item.s || 0} نقطة
                          </span>
                          {adminKeySaved && (
                            <button
                              type="button"
                              onClick={() => handleDeleteLeaderboardRow(item.id)}
                              title="حذف (إدارة)"
                              style={{ background: 'rgba(239,68,68,0.2)', border: 'none', borderRadius: '6px', padding: '3px 6px', cursor: 'pointer', fontSize: '12px' }}
                            >
                              🗑️
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div
                style={{
                  padding: '12px',
                  borderRadius: '12px',
                  background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc',
                }}
              >
                <div style={{ fontSize: '12.5px', fontWeight: 700, marginBottom: '8px' }}>
                  🎯 رصيدك اليوم: {Math.floor((Number(dailyStudySec) || 0) / 60)} دقيقة • {Object.keys(completedIds || {}).length} محاضرة ✓
                </div>
                {!isPaidSub ? (
                  <div
                    style={{
                      padding: '11px 12px',
                      borderRadius: '12px',
                      background: 'rgba(245, 158, 11, 0.14)',
                      border: '1px solid rgba(245, 158, 11, 0.38)',
                      fontSize: '12.5px',
                      lineHeight: 1.6,
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ fontWeight: 800, marginBottom: '7px' }}>
                      🔒 اشترك عشان تكتب اسمك في لوحة الشرف وتنافس مع زمايلك!
                    </div>
                    <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                      <a
                        href={WA_DIRECT_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          padding: '7px 13px',
                          borderRadius: '9px',
                          background: '#16a34a',
                          color: '#ffffff',
                          fontWeight: 700,
                          fontSize: '12px',
                          textDecoration: 'none',
                        }}
                      >
                        💬 تواصل للاشتراك
                      </a>
                      <a
                        href={WA_CHANNEL_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          padding: '7px 13px',
                          borderRadius: '9px',
                          border: '1px solid rgba(59, 130, 246, 0.45)',
                          background: 'rgba(37, 99, 235, 0.16)',
                          color: 'inherit',
                          fontWeight: 700,
                          fontSize: '12px',
                          textDecoration: 'none',
                        }}
                      >
                        📢 قناة الواتساب
                      </a>
                    </div>
                  </div>
                ) : lbLockedMonth === new Date().toISOString().slice(0, 7) && studentDisplayName.trim() ? (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: '10px',
                      background: 'rgba(22, 163, 74, 0.16)',
                      border: '1px solid rgba(34, 197, 94, 0.35)',
                      fontSize: '12.5px',
                      lineHeight: 1.5,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: '180px' }}>
                      <strong>✅ مسجل هذا الشهر باسم: {studentDisplayName}</strong>
                      <div style={{ opacity: 0.8, fontSize: '11.5px', marginTop: '2px' }}>
                        نقاطك وترتيبك بيتحدثوا تلقائياً مع كل دقيقة مذاكرة أو محاضرة ✓
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const myId = deviceId || localStorage.getItem(DEVICE_STORAGE_KEY) || '';
                        try {
                          localStorage.removeItem('daftary_student_name_v1');
                          localStorage.removeItem('daftary_lb_locked_month_v1');
                        } catch (_) { }
                        setStudentDisplayName('');
                        setLbLockedMonth('');
                        if (myId) {
                          setLeaderboardList((prev) => prev.filter((row) => row.id !== myId));
                          try {
                            const r = await fetch('/api/community', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                action: 'remove_leaderboard',
                                id: myId,
                                targetId: myId,
                              }),
                            });
                            const d = await r.json().catch(() => null);
                            if (d && Array.isArray(d.top)) {
                              setLeaderboardList(d.top);
                            }
                          } catch (_) { }
                        }
                        showToast('🗑️ تم حذف اسمك — يمكنك كتابة اسمك وإضافته من جديد', 'ok');
                      }}
                      style={{
                        flexShrink: 0,
                        padding: '6px 11px',
                        borderRadius: '8px',
                        border: '1px solid rgba(239, 68, 68, 0.45)',
                        background: 'rgba(239, 68, 68, 0.16)',
                        color: dark ? '#fca5a5' : '#b91c1c',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      🗑️ حذف اسمي
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', width: '100%' }}>
                    <input
                      type="text"
                      value={studentDisplayName}
                      onChange={(e) => setStudentDisplayName(e.target.value)}
                      placeholder="اكتب اسمك للوحة الشرف..."
                      maxLength={24}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        width: '100%',
                        padding: '9px 10px',
                        borderRadius: '10px',
                        border: '1px solid rgba(148,163,184,0.35)',
                        background: dark ? '#0f172a' : '#ffffff',
                        color: 'inherit',
                        fontSize: '13px',
                      }}
                    />
                    <button
                      type="button"
                      disabled={savingRank}
                      onClick={() => syncMyLeaderboardRank()}
                      style={{
                        flexShrink: 0,
                        whiteSpace: 'nowrap',
                        padding: '9px 13px',
                        borderRadius: '10px',
                        border: 'none',
                        background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                        color: '#ffffff',
                        fontWeight: 700,
                        fontSize: '13px',
                        cursor: 'pointer',
                      }}
                    >
                      {savingRank ? '...' : 'تسجيل 🚀'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {showFeedbackModal && (
          <div
            onClick={() => setShowFeedbackModal(false)}
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(2, 6, 23, 0.78)',
              backdropFilter: 'blur(6px)',
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              style={{
                width: '100%',
                maxWidth: '430px',
                maxHeight: '86vh',
                overflowY: 'auto',
                background: dark ? '#0f172a' : '#ffffff',
                color: dark ? '#f8fafc' : '#0f172a',
                border: dark ? '1px solid rgba(148, 163, 184, 0.2)' : '1px solid #e2e8f0',
                borderRadius: '20px',
                padding: '22px',
                boxShadow: '0 20px 45px rgba(0, 0, 0, 0.45)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>
                  💬 آراء واقتراحات الطلبة
                </h3>
                <button
                  type="button"
                  onClick={() => setShowFeedbackModal(false)}
                  style={{ background: 'transparent', border: 'none', color: 'inherit', fontSize: '20px', cursor: 'pointer', padding: '4px 8px' }}
                >
                  ×
                </button>
              </div>

              <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                {[
                  { id: 'suggestion', label: '💡 اقتراح ميزة' },
                  { id: 'review', label: '⭐ رأي وتقييم' },
                  { id: 'bug', label: '🐞 مشكلة' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFeedbackType(tab.id)}
                    style={{
                      flex: 1,
                      padding: '8px 6px',
                      borderRadius: '10px',
                      border: feedbackType === tab.id ? '1px solid #3b82f6' : '1px solid rgba(148,163,184,0.25)',
                      background: feedbackType === tab.id ? 'rgba(37, 99, 235, 0.2)' : 'transparent',
                      color: 'inherit',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={studentDisplayName}
                onChange={(e) => setStudentDisplayName(e.target.value)}
                placeholder="اسمك (اختياري)..."
                maxLength={28}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '9px 12px',
                  borderRadius: '10px',
                  border: '1px solid rgba(148,163,184,0.3)',
                  background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc',
                  color: 'inherit',
                  fontSize: '13px',
                  marginBottom: '8px',
                }}
              />

              <textarea
                rows={3}
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="اكتب رأيك أو اقتراحك هنا (بيظهر للطلبة بعد المراجعة)..."
                maxLength={500}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '10px 12px',
                  borderRadius: '12px',
                  border: '1px solid rgba(148,163,184,0.3)',
                  background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc',
                  color: 'inherit',
                  fontSize: '13.5px',
                  resize: 'vertical',
                  marginBottom: '10px',
                }}
              />

              <button
                type="button"
                disabled={sendingFeedback}
                onClick={handleSubmitFeedback}
                style={{
                  width: '100%',
                  padding: '10px',
                  borderRadius: '12px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '14px',
                  cursor: 'pointer',
                  marginBottom: '16px',
                }}
              >
                {sendingFeedback ? 'جاري الإرسال...' : 'إرسال للمراجعة 🚀'}
              </button>

              <div style={{ borderTop: '1px solid rgba(148,163,184,0.2)', paddingTop: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <strong style={{ fontSize: '13.5px' }}>
                    {adminKeySaved ? '🛡️ إدارة الآراء (معلقة ومنشورة)' : '⭐ آراء واقتراحات الطلبة'}
                  </strong>
                  <button
                    type="button"
                    onClick={() => setShowAdminUnlock((v) => !v)}
                    style={{ background: 'transparent', border: 'none', color: 'inherit', opacity: 0.55, fontSize: '11.5px', cursor: 'pointer' }}
                  >
                    {adminKeySaved ? '🔓 وضع الإدارة مفعل' : '🔐 إدارة'}
                  </button>
                </div>

                {showAdminUnlock && (
                  <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                    <input
                      type="password"
                      value={adminKeyInput}
                      onChange={(e) => setAdminKeyInput(e.target.value)}
                      placeholder="رمز الإدارة..."
                      style={{
                        flex: 1,
                        padding: '6px 10px',
                        borderRadius: '8px',
                        border: '1px solid rgba(148,163,184,0.35)',
                        background: dark ? '#1e293b' : '#f1f5f9',
                        color: 'inherit',
                        fontSize: '12px',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const k = adminKeyInput.trim();
                        setAdminKeySaved(k);
                        localStorage.setItem('daftary_admin_key_v1', k);
                        setShowAdminUnlock(false);
                        fetchReviews(k);
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        background: '#2563eb',
                        color: '#fff',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      دخول
                    </button>
                  </div>
                )}

                {loadingReviews ? (
                  <div style={{ textAlign: 'center', fontSize: '12.5px', opacity: 0.7, padding: '10px' }}>جاري التحميل...</div>
                ) : publicReviews.length === 0 ? (
                  <div style={{ textAlign: 'center', fontSize: '12.5px', opacity: 0.7, padding: '10px' }}>
                    لسه مفيش آراء منشورة — ابعت أول رأي!
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {publicReviews.map((rev, i) => (
                      <div
                        key={rev.id || i}
                        style={{
                          padding: '10px 12px',
                          borderRadius: '12px',
                          background: dark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc',
                          border: rev.status === 'pending' ? '1px dashed #eab308' : '1px solid transparent',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}>
                          <strong>{rev.name} • Level {rev.level}</strong>
                          <span style={{ opacity: 0.65 }}>{rev.status === 'pending' ? '⏳ معلق' : '✅ منشور'}</span>
                        </div>
                        <div style={{ fontSize: '13px', lineHeight: 1.5, opacity: 0.9 }}>{rev.msg}</div>
                        {adminKeySaved && (
                          <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                            {rev.status !== 'approved' && (
                              <button
                                type="button"
                                onClick={() => handleModerateReview(rev.id, 'approve')}
                                style={{ background: '#16a34a', color: '#fff', border: 'none', borderRadius: '8px', padding: '4px 10px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
                              >
                                ✅ موافقة ونشر
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleModerateReview(rev.id, 'delete')}
                              style={{ background: '#dc2626', color: '#fff', border: 'none', borderRadius: '8px', padding: '4px 10px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
                            >
                              🗑️ حذف
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <main className="shell">
          {renderCover()}

          <div key={activeTab} className="view">
            {!isSubscribed && activeTab !== 'downloads' ? (
              <div className="view-gap">{renderActivationCard()}</div>
            ) : activeTab === 'drive' ? (
              <>
                {renderPageHead({
                  title: current.name,
                  sub: `${formatArNum(foldersCount)} مجلد و${formatArNum(filesCount)} ملف`,
                  actions: stack.length > 1 ? renderBackBtn(() => navigateTo(stack.length - 2)) : null,
                })}

                {renderCrumbs(
                  stack.map((s, i) => ({ key: i, label: s.name })),
                  (_, i) => navigateTo(i)
                )}

                <div className="toolbar">
                  {renderSearch(search, setSearch, `ابحث عن مادة أو محاضرة داخل ${current.name}...`)}
                  <div className="segmented" role="tablist" aria-label="تصفية العناصر">
                    {[
                      { id: 'all', label: 'الكل', n: foldersCount + filesCount },
                      { id: 'folder', label: 'المجلدات', n: foldersCount },
                      { id: 'file', label: 'الملفات', n: filesCount },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={filterType === tab.id}
                        className={`seg ${filterType === tab.id ? 'active' : ''}`}
                        onClick={() => setFilterType(tab.id)}
                      >
                        <span>{tab.label}</span>
                        <span className="seg-n">{formatArNum(tab.n)}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {loading
                  ? renderLoading('جاري مزامنة المحاضرات من Drive...')
                  : filtered.length === 0
                    ? renderEmpty('folder', 'لا توجد ملفات مطابقة هنا')
                    : (() => {
                      const folderEls = [];
                      const fileEls = [];
                      filtered.forEach((item, idx) => {
                        if (item.type === 'folder') {
                          const isFolderDownloading = downloadingIds[item.id];
                          const stats = getFolderStats(item);
                          folderEls.push(
                            renderFolderCard({
                              id: idx,
                              name: item.name,
                              sub:
                                stats.total > 0
                                  ? `يحتوي على ${formatArNum((item.children || []).length)} عناصر • أنجزت ${formatArNum(stats.done)} من ${formatArNum(stats.total)}`
                                  : `يحتوي على ${formatArNum((item.children || []).length)} عناصر`,
                              onOpen: () => {
                                setStack([...stack, item]);
                                setSearch('');
                                setFilterType('all');
                              },
                              foot: (
                                <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                  {stats.total > 0 && (
                                    <div style={{ width: '100%' }}>
                                      <div
                                        style={{
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          fontSize: '11.5px',
                                          marginBottom: '4px',
                                          opacity: 0.9,
                                        }}
                                      >
                                        <span>نسبة الإنجاز</span>
                                        <strong style={{ color: stats.pct === 100 ? '#4ade80' : '#60a5fa' }}>
                                          {formatArNum(stats.pct)}%
                                        </strong>
                                      </div>
                                      <div
                                        style={{
                                          width: '100%',
                                          height: '6px',
                                          borderRadius: '999px',
                                          background: dark ? 'rgba(148, 163, 184, 0.2)' : '#e2e8f0',
                                          overflow: 'hidden',
                                        }}
                                      >
                                        <div
                                          style={{
                                            width: `${stats.pct}%`,
                                            height: '100%',
                                            borderRadius: '999px',
                                            background:
                                              stats.pct === 100
                                                ? '#22c55e'
                                                : 'linear-gradient(90deg, #2563eb, #38bdf8)',
                                            transition: 'width 0.3s ease',
                                          }}
                                        />
                                      </div>
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    className="btn sm soft"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      saveEntireFolderOffline(item);
                                    }}
                                    disabled={isFolderDownloading}
                                  >
                                    {isFolderDownloading ? (
                                      <>
                                        <Icon name="loader" size={15} className="spin-icon" />
                                        <span>جاري الحفظ...</span>
                                      </>
                                    ) : (
                                      <>
                                        <Icon name="download" size={15} />
                                        <span>تنزيل الكل</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              ),
                            })
                          );
                          return;
                        }

                        const meta = getFileIcon(item.name);
                        const isSaved = savedIdsSet.has(item.id);
                        const isBusy = downloadingIds[item.id];
                        const canAi = isAiSupportedFile(item.name, item.mimeType);
                        const isDone = Boolean(completedIds[item.id]);

                        fileEls.push(
                          <article key={idx} className={`file ${isSaved ? 'saved' : ''}`}>
                            <div className="file-row">
                              <button type="button" className="file-main" onClick={() => handleOpenFile(item, false)}>
                                {renderFileTile({ name: item.name, color: meta.color })}
                                <span className="file-text">
                                  <span
                                    className="file-name"
                                    style={isDone ? { textDecoration: 'line-through', opacity: 0.78 } : undefined}
                                  >
                                    {item.name}
                                  </span>
                                  <span className="file-meta">
                                    {meta.label} {isDone ? '• ✓ تمت المذاكرة' : ''}
                                  </span>
                                </span>
                              </button>
                              <div className="file-actions">
                                <button
                                  type="button"
                                  className={`btn sm ${isDone ? 'ok' : 'soft'}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleCompletedItem(item);
                                  }}
                                  title={isDone ? 'إلغاء علامة الإنجاز' : 'تحديد كـ تمت المذاكرة'}
                                  style={
                                    isDone
                                      ? {
                                        background: 'rgba(34, 197, 94, 0.18)',
                                        color: '#4ade80',
                                        border: '1px solid rgba(34, 197, 94, 0.45)',
                                      }
                                      : undefined
                                  }
                                >
                                  <span>{isDone ? '✓ تم' : '○ إنجاز'}</span>
                                </button>
                                {canAi && renderAiButton(item)}
                                <button
                                  type="button"
                                  className={`btn sm ${isSaved ? 'ok' : 'soft'}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (isSaved) setActiveTab('downloads');
                                    else saveSingleFileOffline(item);
                                  }}
                                  disabled={isBusy}
                                >
                                  {renderSaveLabel(isBusy, isSaved, 'تنزيل')}
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      });
                      return (
                        <>
                          {folderEls.length > 0 && <div className="folders">{folderEls}</div>}
                          {fileEls.length > 0 && <div className="files">{fileEls}</div>}
                        </>
                      );
                    })()}
              </>
            ) : activeTab === 'downloads' ? (
              <>
                {!isSubscribed && <div className="view-gap">{renderActivationCard()}</div>}

                {renderPageHead({
                  title: !isSubscribed
                    ? 'محاضرات الـ PDF المحفوظة'
                    : currentOfflineFolder === 'root'
                      ? 'قسم التنزيلات المحفوظة'
                      : currentFolderObj?.name || 'مجلد محفوظ',
                  sub: (
                    <>
                      <Icon name={isSubscribed ? 'bolt' : 'clock'} size={15} />
                      <span>
                        {isSubscribed
                          ? 'متاح بدون إنترنت داخل التطبيق'
                          : 'وضع القراءة المحدود — ملفات الـ PDF المحفوظة من المحاضرات فقط'}
                      </span>
                    </>
                  ),
                  actions:
                    isSubscribed && currentOfflineFolder !== 'root'
                      ? renderBackBtn(() => setCurrentOfflineFolder(currentFolderObj?.parentId || 'root'))
                      : null,
                })}

                {isSubscribed && (
                  <>
                    {renderCrumbs(
                      [
                        { key: 'root', label: 'التنزيلات', id: 'root' },
                        ...offlinePath.map((f) => ({ key: f.id, label: f.name, id: f.id })),
                      ],
                      (step) => setCurrentOfflineFolder(step.id)
                    )}

                    <div className="vault-bar">
                      <button
                        type="button"
                        className="btn primary lg"
                        onClick={() => fileInputRef.current && fileInputRef.current.click()}
                        disabled={uploading}
                      >
                        {uploading ? (
                          <>
                            <Icon name="loader" size={18} className="spin-icon" />
                            <span>جاري الرفع...</span>
                          </>
                        ) : (
                          <>
                            <Icon name="upload" size={18} />
                            <span>رفع ملف من جهازك</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn lg"
                        onClick={() => setShowNewFolderInput(!showNewFolderInput)}
                        aria-expanded={showNewFolderInput}
                      >
                        <Icon name="folderPlus" size={18} />
                        <span>مجلد جديد</span>
                      </button>
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.txt,.pptx,.ppt,.docx,.doc,.xlsx,.xls,application/pdf,text/plain,audio/*,image/*,video/*"
                      onChange={handleUploadFiles}
                      style={{ display: 'none' }}
                    />

                    {showNewFolderInput && (
                      <div className="inline-form">
                        <input
                          type="text"
                          className="text-input"
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleCreateCustomFolder()}
                          placeholder="اسم المجلد الجديد..."
                          aria-label="اسم المجلد الجديد"
                          autoFocus
                        />
                        <button type="button" className="btn primary" onClick={handleCreateCustomFolder}>
                          إنشاء
                        </button>
                      </div>
                    )}
                  </>
                )}

                {visibleOfflineFolders.length === 0 && visibleOfflineFiles.length === 0 ? (
                  renderEmpty(
                    'download',
                    isSubscribed ? 'المجلد فاضي حالياً' : 'لا توجد ملفات PDF محفوظة من المحاضرات',
                    isSubscribed ? (
                      <>
                        اضغط <strong>&quot;رفع ملف من جهازك&quot;</strong> لإضافة PDF أو ملفات من موبايلك هنا،
                        <br />
                        أو نزّل أي محاضرة من قسم المواد وهتتحفظ تفتحها من غير نت!
                      </>
                    ) : (
                      'يظهر هنا فقط ملفات الـ PDF التي تم تنزيلها من داخل المحاضرات للقراءة.'
                    )
                  )
                ) : (
                  <>
                    {visibleOfflineFolders.length > 0 && (
                      <div className="folders">
                        {visibleOfflineFolders.map((fld) => {
                          const countInside = savedFiles.filter((f) => f.folderId === fld.id).length;
                          const subCount = savedFolders.filter((f) => f.parentId === fld.id).length;
                          return renderFolderCard({
                            id: fld.id,
                            name: fld.name,
                            sub: `${formatArNum(countInside)} ملفات${subCount > 0 ? ` و${formatArNum(subCount)} مجلدات` : ''
                              }`,
                            onOpen: () => setCurrentOfflineFolder(fld.id),
                            foot: (
                              <button
                                type="button"
                                className="btn sm danger"
                                onClick={() => handleDeleteOfflineFolder(fld.id)}
                              >
                                <Icon name="trash" size={15} />
                                <span>حذف</span>
                              </button>
                            ),
                          });
                        })}
                      </div>
                    )}

                    {visibleOfflineFiles.length > 0 && (
                      <div className="files">
                        {visibleOfflineFiles.map((fileObj) => {
                          const kindTagInfo = fileObj.kind && AI_KIND_TAGS[fileObj.kind];
                          const meta = kindTagInfo
                            ? { icon: kindTagInfo.icon, color: kindTagInfo.color }
                            : getFileIcon(fileObj.name);
                          const sizeMB = fileObj.size ? (fileObj.size / (1024 * 1024)).toFixed(1) + ' MB' : '';
                          const canAi = isAiSupportedFile(fileObj.name, fileObj.mimeType);
                          const isProtectedItem = Boolean(
                            fileObj.isGithub ||
                            fileObj.aiGenerated ||
                            String(fileObj.id || '').startsWith('gh_') ||
                            String(fileObj.id || '').startsWith('ai_')
                          );
                          const kindColor = (fileObj.kind && AI_KIND_TAGS[fileObj.kind]?.color) || '#38bdf8';
                          return (
                            <article key={fileObj.id} className="file saved-vault">
                              <div className="file-row">
                                <button
                                  type="button"
                                  className="file-main"
                                  onClick={() => handleOpenFile(fileObj, true)}
                                >
                                  {renderFileTile({
                                    name: fileObj.name,
                                    color: meta.color,
                                    special: fileObj.aiGenerated
                                      ? AI_KIND_ICON[fileObj.kind] || 'sparkle'
                                      : undefined,
                                  })}
                                  <span className="file-text">
                                    <span className="file-name">{fileObj.title || fileObj.name}</span>
                                    <span className="file-meta file-meta--ok">
                                      {fileObj.aiGenerated ? (
                                        <>
                                          <span
                                            className="tag"
                                            style={{ background: `${kindColor}26`, color: 'var(--ink)' }}
                                          >
                                            {fileObj.kindTag || 'نتيجة'}
                                          </span>
                                          <span>
                                            {new Date(fileObj.savedAt || Date.now()).toLocaleDateString('ar-EG')}
                                          </span>
                                          <span className="meta-lock">
                                            <Icon name="lock" size={12} /> محمي
                                          </span>
                                        </>
                                      ) : isProtectedItem ? (
                                        <span className="meta-lock">
                                          <Icon name="lock" size={12} /> من المكتبة، محمي داخل التطبيق
                                        </span>
                                      ) : (
                                        <>
                                          <span>{fileObj.uploaded ? 'مرفوع من جهازك' : 'محفوظ أوفلاين'}</span>
                                          {sizeMB && <span>{sizeMB}</span>}
                                        </>
                                      )}
                                    </span>
                                  </span>
                                </button>

                                <div className="file-actions">
                                  {isSubscribed && canAi && !fileObj.aiGenerated && renderAiButton(fileObj)}
                                  <button
                                    type="button"
                                    className="btn sm soft"
                                    onClick={() => handleOpenFile(fileObj, true)}
                                  >
                                    <Icon name="open" size={15} />
                                    <span>فتح</span>
                                  </button>
                                  {isSubscribed && (
                                    <button
                                      type="button"
                                      className="btn sm danger icon"
                                      onClick={() => handleDeleteOfflineFile(fileObj.id)}
                                      aria-label="حذف"
                                      title="حذف"
                                    >
                                      <Icon name="trash" size={16} />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {isSubscribed && (sortedSavedFolders.length > 0 || fileObj.folderId !== 'root') && (
                                <div className="move-row">
                                  <span>نقل إلى مجلد:</span>
                                  <select
                                    className="select"
                                    value={fileObj.folderId}
                                    onChange={(e) => handleMoveSavedFile(fileObj, e.target.value)}
                                  >
                                    <option value="root">الرئيسية (التنزيلات)</option>
                                    {sortedSavedFolders.map((f) => (
                                      <option key={f.id} value={f.id}>
                                        {f.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </>
            ) : activeTab === 'library' ? (
              <>
                {renderPageHead({
                  title: currentLibrary.name,
                  sub: (
                    <>
                      <Icon name="shield" size={15} />
                      <span>المراجعات والامتحانات المشتركة (محمية داخل التطبيق)</span>
                    </>
                  ),
                  actions: (
                    <>
                      <button
                        type="button"
                        className="btn soft"
                        onClick={() => loadLibraryFolder(currentLibrary, true, false)}
                        disabled={libraryLoading}
                      >
                        <Icon name="refresh" size={16} className={libraryLoading ? 'spin-icon' : ''} />
                        <span>{libraryLoading ? 'جاري التحديث...' : 'تحديث'}</span>
                      </button>
                      {libraryStack.length > 1 && renderBackBtn(() => navigateLibraryTo(libraryStack.length - 2))}
                    </>
                  ),
                })}

                {renderCrumbs(
                  libraryStack.map((s, i) => ({ key: i, label: s.name })),
                  (_, i) => navigateLibraryTo(i)
                )}

                <div className="toolbar">
                  {renderSearch(librarySearch, setLibrarySearch, `ابحث داخل ${currentLibrary.name}...`)}
                </div>

                {libraryLoading ? (
                  renderLoading('جاري تحميل ملفات المكتبة...')
                ) : filteredLibraryItems.length === 0 ? (
                  renderEmpty(
                    'library',
                    'لا توجد ملفات أو مجلدات هنا حالياً',
                    libraryError || (
                      <>
                        أي مجلد أو ملف PDF يُرفع داخل مجلد <strong>pdfs</strong> سيظهر هنا للجميع تلقائياً.
                      </>
                    )
                  )
                ) : (
                  (() => {
                    const folderEls = [];
                    const fileEls = [];
                    filteredLibraryItems.forEach((item) => {
                      const openFolder = () => {
                        setLibrarySearch('');
                        loadLibraryFolder(item, false, true);
                      };
                      if (item.type === 'folder') {
                        folderEls.push(
                          renderFolderCard({
                            id: item.id,
                            name: item.name,
                            sub: 'مجلد مراجعات',
                            onOpen: openFolder,
                            foot: (
                              <button type="button" className="btn sm soft" onClick={openFolder}>
                                <Icon name="open" size={15} />
                                <span>فتح</span>
                              </button>
                            ),
                          })
                        );
                        return;
                      }

                      const isSaved = savedIdsSet.has(item.id);
                      const isBusy = downloadingIds[item.id];
                      const sizeMB = item.size ? (item.size / (1024 * 1024)).toFixed(1) + ' MB' : 'ملف PDF';

                      fileEls.push(
                        <article key={item.id} className={`file ${isSaved ? 'saved' : ''}`}>
                          <div className="file-row">
                            <button type="button" className="file-main" onClick={() => handleOpenGithubFile(item)}>
                              {renderFileTile({ name: 'x.pdf', color: '#fb7185' })}
                              <span className="file-text">
                                <span className="file-name">{item.name}</span>
                                <span className="file-meta">
                                  <span>{sizeMB}</span>
                                  <span className="meta-lock">
                                    <Icon name="lock" size={12} /> قراءة داخل التطبيق فقط
                                  </span>
                                </span>
                              </span>
                            </button>
                            <div className="file-actions">
                              {renderAiButton(item)}
                              <button
                                type="button"
                                className={`btn sm ${isSaved ? 'ok' : 'soft'}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (isSaved) setActiveTab('downloads');
                                  else saveGithubFileOffline(item);
                                }}
                                disabled={isBusy}
                              >
                                {renderSaveLabel(isBusy, isSaved, 'حفظ أوفلاين')}
                              </button>
                            </div>
                          </div>
                        </article>
                      );
                    });
                    return (
                      <>
                        {folderEls.length > 0 && <div className="folders">{folderEls}</div>}
                        {fileEls.length > 0 && <div className="files">{fileEls}</div>}
                      </>
                    );
                  })()
                )}
              </>
            ) : activeTab === 'videos' ? (
              <>
                {renderPageHead({
                  title: currentVideos.name,
                  sub: (
                    <>
                      <Icon name="video" size={15} />
                      <span>شروحات وكورسات يوتيوب</span>
                    </>
                  ),
                  actions: (
                    <>
                      <button
                        type="button"
                        className="btn soft"
                        onClick={() => loadVideosFolder(currentVideos, true, false)}
                        disabled={videosLoading}
                      >
                        <Icon name="refresh" size={16} className={videosLoading ? 'spin-icon' : ''} />
                        <span>{videosLoading ? 'جاري التحديث...' : 'تحديث'}</span>
                      </button>
                      {videosStack.length > 1 && renderBackBtn(() => navigateVideosTo(videosStack.length - 2))}
                    </>
                  ),
                })}

                {renderCrumbs(
                  videosStack.map((s, i) => ({ key: i, label: s.name })),
                  (_, i) => navigateVideosTo(i)
                )}

                <div className="toolbar">
                  {renderSearch(videosSearch, setVideosSearch, `ابحث داخل ${currentVideos.name}...`)}
                </div>

                {videosLoading ? (
                  renderLoading('جاري تحميل الفيديوهات...')
                ) : filteredVideosItems.length === 0 ? (
                  renderEmpty(
                    'video',
                    'لا توجد فيديوهات أو مجلدات هنا حالياً',
                    videosError || 'أي مادة أو ترم يُضاف مستقبلاً سيظهر هنا تلقائياً.'
                  )
                ) : (
                  (() => {
                    const folderEls = [];
                    const fileEls = [];
                    filteredVideosItems.forEach((item) => {
                      const openFolder = () => {
                        setVideosSearch('');
                        loadVideosFolder(item, false, true);
                      };
                      if (item.type === 'folder') {
                        folderEls.push(
                          renderFolderCard({
                            id: item.id,
                            name: item.name,
                            sub: 'مجلد فيديوهات',
                            onOpen: openFolder,
                            foot: (
                              <button type="button" className="btn sm soft" onClick={openFolder}>
                                <Icon name="open" size={15} />
                                <span>فتح</span>
                              </button>
                            ),
                          })
                        );
                        return;
                      }
                      const watch = () => item.url && window.open(item.url, '_blank', 'noopener,noreferrer');
                      fileEls.push(
                        <article key={item.id} className="file video">
                          <div className="file-row">
                            <button type="button" className="file-main" onClick={watch}>
                              <span className="ft ft--video">
                                <Icon name="video" size={24} />
                              </span>
                              <span className="file-text">
                                <span className="file-name">{item.name}</span>
                                <span className="file-meta">{item.subtitle}</span>
                              </span>
                            </button>
                            <div className="file-actions">
                              <button type="button" className="btn sm soft" onClick={watch}>
                                <Icon name="external" size={15} />
                                <span>مشاهدة</span>
                              </button>
                            </div>
                          </div>
                        </article>
                      );
                    });
                    return (
                      <>
                        {folderEls.length > 0 && <div className="folders">{folderEls}</div>}
                        {fileEls.length > 0 && <div className="files">{fileEls}</div>}
                      </>
                    );
                  })()
                )}
              </>
            ) : (
              <>
                <div className="ai-head">
                  <span className="ai-head-ico">
                    <Icon name="sparkle" size={26} />
                  </span>
                  <div className="ai-head-text">
                    <h2 className="page-title">مساعد المذاكرة الذكي</h2>
                    <p className="page-sub">
                      {aiSelectedLecture ? 'اختر أمراً جاهزاً أو اسأل عن أي جزء في الملف' : 'اختر محاضرة أو ملف للبدء'}
                    </p>
                  </div>
                </div>

                {aiSelectedLecture && (
                  <div className="ai-file">
                    <span className="ai-file-ico">
                      <Icon name="fileText" size={20} />
                    </span>
                    <div className="ai-file-text">
                      <div className="ai-file-name">{aiSelectedLecture.name}</div>
                      <div className="ai-file-status">
                        {aiExtracting ? (
                          <span className="st st-wait">
                            <Icon name="loader" size={14} className="spin-icon" /> جاري استخراج النص من الملف...
                          </span>
                        ) : aiExtractedText ? (
                          <span className="st st-ok">
                            <Icon name="checkCircle" size={14} /> تم قراءة{' '}
                            {aiExtractedText.length.toLocaleString('ar-EG')} حرف من الملف
                          </span>
                        ) : (
                          <span className="st st-bad">
                            <Icon name="alert" size={14} /> تعذر استخراج نص من هذا الملف
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setAiSelectedLecture(null);
                        setAiExtractedText('');
                        setAiResponse('');
                        setAiResultAction('');
                      }}
                    >
                      <Icon name="back" size={16} />
                      <span>تغيير الملف</span>
                    </button>
                  </div>
                )}

                {!aiSelectedLecture ? (
                  <div className="ai-pick">
                    <div className="ai-picker">
                      <div className="segmented segmented--full" role="tablist" aria-label="مصدر الملفات">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={aiSourceTab === 'drive'}
                          className={`seg ${aiSourceTab === 'drive' ? 'active' : ''}`}
                          onClick={() => setAiSourceTab('drive')}
                        >
                          <span>ملفات الدرايف</span>
                          <span className="seg-n">{formatArNum(allDriveAiFiles.length)}</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={aiSourceTab === 'downloads'}
                          className={`seg ${aiSourceTab === 'downloads' ? 'active' : ''}`}
                          onClick={() => setAiSourceTab('downloads')}
                        >
                          <span>قسم التنزيلات</span>
                          <span className="seg-n">{formatArNum(allOfflineAiFiles.length)}</span>
                        </button>
                      </div>

                      <div className="toolbar toolbar--tight">
                        {renderSearch(aiSearch, setAiSearch, 'ابحث باسم المحاضرة أو الملف...')}
                      </div>

                      {aiCandidates.length === 0 ? (
                        renderEmpty(
                          'fileText',
                          'لا توجد ملفات مدعومة متاحة هنا',
                          aiSourceTab === 'downloads'
                            ? 'نزّل أو ارفع ملف PDF أو PowerPoint أو Word أو Excel في قسم التنزيلات ليظهر هنا'
                            : 'تأكد من اتصال الإنترنت لتحميل قائمة ملفات الدرايف'
                        )
                      ) : (
                        <div className="pick-list">
                          {aiCandidates.map((item, idx) => {
                            const meta = getFileIcon(item.name);
                            return (
                              <article key={item.id || idx} className="file">
                                <div className="file-row">
                                  <button
                                    type="button"
                                    className="file-main"
                                    onClick={() => handleSelectLectureForAi(item)}
                                  >
                                    {renderFileTile({ name: item.name, color: meta.color })}
                                    <span className="file-text">
                                      <span className="file-name">{item.name}</span>
                                      <span className="file-meta">
                                        {item.folderPath || (item.uploaded ? 'مرفوع من جهازك' : 'محفوظ أوفلاين')}
                                      </span>
                                    </span>
                                  </button>
                                  <div className="file-actions">
                                    <button
                                      type="button"
                                      className="btn sm soft"
                                      onClick={() => handleSelectLectureForAi(item)}
                                    >
                                      <Icon name="sparkle" size={15} />
                                      <span>اختيار</span>
                                    </button>
                                  </div>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <aside className="ai-intro">
                      <p className="ai-intro-lead">
                        اختر أي ملف <strong>PDF أو PowerPoint (pptx) أو Word (docx) أو Excel (xlsx)</strong> من{' '}
                        <strong>مواد الدرايف</strong> أو <strong>قسم التنزيلات</strong> لعمل ملخص أو شرح أو كويز عليه
                        فوراً.
                      </p>
                      <ul className="ai-caps">
                        {AI_ACTIONS.map((a) => (
                          <li key={a.id} style={{ '--c': AI_KIND_TAGS[a.id].color }}>
                            <span className="cap-ico">
                              <Icon name={a.icon} size={19} />
                            </span>
                            <span className="cap-text">
                              <b>{a.label}</b>
                              <span>{a.desc}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </aside>
                  </div>
                ) : (
                  <div className="ai-work">
                    <section className="ai-actions" style={{ gridArea: 'actions' }}>
                      <div className="panel-head">
                        <h3>أوامر جاهزة للملف</h3>
                        <span className="panel-hint">تُحفظ للدفعة تلقائياً</span>
                      </div>
                      <div className="act-grid">
                        {AI_ACTIONS.map((btn) => (
                          <button
                            key={btn.id}
                            type="button"
                            className={`act ${aiActiveAction === btn.id ? 'active' : ''}`}
                            style={{ '--c': AI_KIND_TAGS[btn.id].color }}
                            onClick={() => handleRunAiAction(btn.id)}
                            disabled={aiExtracting || aiGenerating || !aiExtractedText}
                          >
                            <span className="act-ico">
                              {aiGenerating && aiActiveAction === btn.id ? (
                                <Icon name="loader" size={20} className="spin-icon" />
                              ) : (
                                <Icon name={btn.icon} size={20} />
                              )}
                            </span>
                            <span className="act-label">
                              {btn.label}
                              {!isPaidSub && trialAiUsed?.[btn.id] ? ' ✓' : ''}
                            </span>
                            <span className="act-desc">{btn.desc}</span>
                          </button>
                        ))}
                      </div>
                    </section>

                    <section className="ai-composer" style={{ gridArea: 'composer' }}>
                      <div className="panel-head">
                        <h3>اسأل سؤالاً مخصصاً في الملف</h3>
                      </div>
                      <div className="composer">
                        <textarea
                          className="composer-input"
                          value={aiCustomQuestion}
                          onChange={(e) => setAiCustomQuestion(e.target.value)}
                          placeholder="اكتب سؤالك هنا (مثلاً: اشرحلي الجزئية بتاعة كذا أو لخصلي الجزء ده)..."
                          aria-label="سؤالك عن الملف"
                          disabled={aiExtracting || aiGenerating || !aiExtractedText}
                        />
                        <div className="composer-foot">
                          <div className={`quota ${remainingQuestions > 0 ? '' : 'quota--empty'}`}>
                            <span className="quota-dots" aria-hidden="true">
                              {Array.from({ length: DAILY_AI_LIMIT }).map((_, i) => (
                                <i key={i} className={i < remainingQuestions ? 'on' : ''} />
                              ))}
                            </span>
                            <span className="quota-text">
                              متبقي {remainingQuestions} من {DAILY_AI_LIMIT} أسئلة اليوم
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn primary"
                            onClick={() => handleRunAiAction('custom')}
                            disabled={
                              aiExtracting ||
                              aiGenerating ||
                              !aiExtractedText ||
                              remainingQuestions <= 0 ||
                              !aiCustomQuestion.trim()
                            }
                          >
                            {aiGenerating && aiActiveAction === 'custom' ? (
                              <>
                                <Icon name="loader" size={17} className="spin-icon" />
                                <span>جاري تجهيز الإجابة...</span>
                              </>
                            ) : remainingQuestions <= 0 ? (
                              <>
                                <span>انتهت أسئلتك الـ 5 اليوم — كمل بالأسفل</span>
                                <Icon name="arrowDown" size={16} />
                              </>
                            ) : (
                              <>
                                <Icon name="send" size={17} className="flip" />
                                <span>إرسال السؤال</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </section>

                    <section className="ai-external" style={{ gridArea: 'external' }}>
                      <div className="panel-head">
                        <h3>متابعة بلا حدود خارج التطبيق</h3>
                      </div>
                      <p className="panel-note">ينسخ نص المحاضرة وسؤالك تلقائياً ويفتحلك الموقع مباشرة:</p>
                      <div className="ext-grid">
                        <button
                          type="button"
                          className="btn"
                          onClick={() => handleOpenExternalAi('chatgpt')}
                          disabled={!aiExtractedText}
                        >
                          <Icon name="clipboard" size={17} />
                          <span>متابعة في ChatGPT</span>
                        </button>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => handleOpenExternalAi('gemini')}
                          disabled={!aiExtractedText}
                        >
                          <Icon name="sparkle" size={17} />
                          <span>متابعة في Gemini</span>
                        </button>
                      </div>
                    </section>

                    <section className="ai-output" style={{ gridArea: 'output' }}>
                      {aiGenerating ? (
                        <div className="sheet sheet--wait" role="status">
                          <div className="wait-msg">
                            <Icon name="sparkle" size={22} className="pulse" />
                            <span>المساعد الذكي يقرأ الملف ويجهز الرد...</span>
                          </div>
                          <div className="lines" aria-hidden="true">
                            <i />
                            <i />
                            <i />
                            <i />
                            <i />
                          </div>
                        </div>
                      ) : aiResponse ? (
                        <div
                          className="sheet no-select"
                          onCopy={(e) => e.preventDefault()}
                          onCut={(e) => e.preventDefault()}
                          onContextMenu={(e) => e.preventDefault()}
                        >
                          <SecurityWatermark label={subData?.code || 'دفتري'} />

                          <div className="sheet-head">
                            <div className="sheet-title">
                              {AI_ACTION_LABELS[aiResultAction] ? <h3>{AI_ACTION_LABELS[aiResultAction]}</h3> : null}
                              <span className={`status-chip ${aiWasCached ? 'is-ok' : 'is-info'}`}>
                                {aiWasCached ? 'محفوظ جاهز من الدفعة' : 'تم التوليد الآن'}
                              </span>
                              {aiResultAction && !aiGenerating ? (
                                <button
                                  type="button"
                                  onClick={() => handleRunAiAction(aiResultAction, true)}
                                  title="تجاهل الكاش وتوليد إجابة جديدة"
                                  style={{
                                    padding: '4px 10px',
                                    fontSize: '12px',
                                    borderRadius: '8px',
                                    border: '1px solid rgba(56,189,248,0.4)',
                                    background: 'rgba(56,189,248,0.12)',
                                    color: '#38bdf8',
                                    cursor: 'pointer',
                                  }}
                                >
                                  🔄 إعادة توليد
                                </button>
                              ) : null}
                              <span className="meta-lock">
                                <Icon name="lock" size={13} /> محمي
                              </span>
                            </div>

                            {AI_ACTION_LABELS[aiResultAction] && (
                              <button type="button" className="btn ok" onClick={handleSaveAiResult}>
                                <Icon name="bookmark" size={16} />
                                <span>حفظ في التنزيلات</span>
                              </button>
                            )}
                          </div>
                          <div className="sheet-body">
                            {aiResultAction === 'quiz' || aiResultAction === 'exam' ? (
                              <InteractiveQuizView
                                content={aiResponse}
                                dark={dark}
                                onReset={() => showToast('تمت إعادة ضبط الكويز — ابدأ من جديد 🔄', 'info')}
                              />
                            ) : (
                              <TypedAiContent content={aiResponse} />
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="output-idle">
                          <span className="empty-ico">
                            <Icon name="sparkle" size={26} />
                          </span>
                          <p className="empty-title">النتيجة ستظهر هنا</p>
                          <p className="empty-desc">
                            اختر أحد الأوامر الجاهزة أو اكتب سؤالك، وسيقرأ المساعد الملف ويجهز لك الرد.
                          </p>
                        </div>
                      )}
                    </section>
                  </div>
                )}
              </>
            )}
          </div>

          <footer className="colophon">
            جميع حقوق الطبع والنشر محفوظة © <strong>مهندس/ أحمد حسين علي</strong>
          </footer>
        </main>

        <nav className="dock" aria-label="التنقل الرئيسي">
          <div className="dock-track">
            <span
              className="dock-ind"
              style={{ transform: `translateX(${navIndex * -100}%)` }}
              aria-hidden="true"
            />
            {NAV_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`dock-btn ${activeTab === t.id ? 'active' : ''}`}
                onClick={() => handleNavClick(t.id)}
                aria-current={activeTab === t.id ? 'page' : undefined}
              >
                <span className="dock-icon">
                  <Icon name={t.icon} size={22} />
                  {t.id === 'downloads' && savedFiles.length > 0 && (
                    <span className="dock-badge">{formatArNum(savedFiles.length)}</span>
                  )}
                </span>
                <span className="dock-label">{t.label}</span>
              </button>
            ))}
          </div>
        </nav>
      </div>
    </>
  );
}
