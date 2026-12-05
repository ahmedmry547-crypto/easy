import Head from 'next/head';
import { useState, useEffect, useMemo, useRef } from 'react';

const DB_NAME = 'DaftaryOfflineDB';
const DB_VERSION = 1;
const AI_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbxCgKdG3KYUT0XJ_iSq44sR9n-mrwAljzhDa650EMXSalRcEXIjSmMgKHFaFqPGmT-XIg/exec';
const SUBSCRIPTION_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbz-MkkwjA6TaypH_roBHoCr5e8cO0gvX7yRDxLIj-fKFSD9udjniBTRZ2VxSLHvWkYp3w/exec';
const SUB_STORAGE_KEY = 'daftary_sub_v1';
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
  return fullText.trim();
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

export default function Home() {
  const [tree, setTree] = useState([]);
  const [scriptUrls, setScriptUrls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [isOfflineMode, setIsOfflineMode] = useState(false);

  const [deviceId, setDeviceId] = useState('');
  const [subData, setSubData] = useState(null);
  const [codeInput, setCodeInput] = useState('');
  const [activatingCode, setActivatingCode] = useState(false);
  const [codeError, setCodeError] = useState('');

  const [activeTab, setActiveTab] = useState('drive');
  const [stack, setStack] = useState([{ name: 'الرئيسية', children: [] }]);
  const [dark, setDark] = useState(true);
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

  const isSubscribed = useMemo(() => {
    if (!subData || !subData.code || !subData.expiresAt) return false;
    return Date.now() < Number(subData.expiresAt);
  }, [subData]);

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

      const activeNow = Boolean(parsedSub?.code && parsedSub?.expiresAt && Date.now() < Number(parsedSub.expiresAt));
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
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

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

  const handleRunAiAction = async (action) => {
    if (!isSubscribed) {
      showToast('المساعد الذكي متاح للمشتركين فقط', 'warn');
      return;
    }
    if (!aiSelectedLecture || !aiExtractedText) {
      showToast('اختر ملفاً قابلاً للقراءة أولاً', 'warn');
      return;
    }
    if (aiGenerating) return;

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
      const res = await fetch(AI_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action,
          lectureId: aiSelectedLecture.id || aiSelectedLecture.name,
          lectureName: aiSelectedLecture.name,
          text: aiExtractedText,
          question: action === 'custom' ? aiCustomQuestion.trim() : '',
        }),
      });
      const data = await res.json();
      if (!data.ok || !data.result) {
        throw new Error(data.error || 'حدث خطأ أثناء الاتصال بالذكاء الاصطناعي');
      }

      setAiResponse(data.result);
      setAiResultAction(action);
      setAiWasCached(Boolean(data.cached));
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

  const renderActivationCard = () => (
    <div className="card lock-card animate-item">
      <div className="lock-badge">
        {isExpiredSub ? '⏳ انتهت صلاحية الاشتراك' : '🔒 الاشتراك مطلوب لفتح باقي الأقسام'}
      </div>
      <h2>
        {isExpiredSub
          ? 'انتهت مدة الاشتراك على هذا الجهاز'
          : 'فعّل كود الاشتراك لفتح المواد والمكتبة والمساعد الذكي'}
      </h2>
      <p className="lock-desc">
        {isExpiredSub
          ? 'يمكنك الاستمرار في قراءة ملفات الـ PDF المحفوظة مسبقاً في قسم التنزيلات، أو إدخال كود جديد لتجديد الاشتراك.'
          : 'اشتراك السنة بـ 200 جنيه، واشتراك الترم الواحد بـ 100 جنيه. كل كود صالح لطالب واحد وعلى جهاز واحد فقط، ويبقى قسم التنزيلات متاحاً لقراءة الـ PDF المحفوظة مسبقاً.'}
      </p>

      <form onSubmit={handleActivateCode} className="code-form">
        <input
          type="text"
          className="text-input code-input"
          value={codeInput}
          onChange={(e) => {
            setCodeInput(e.target.value);
            if (codeError) setCodeError('');
          }}
          placeholder="أدخل كود التفعيل (مثال: DF27-XXXXXX)"
          dir="ltr"
          disabled={activatingCode}
        />
        <button type="submit" className="cta primary" disabled={activatingCode}>
          {activatingCode ? (
            <>
              <span className="spin-icon">⏳</span> جاري التحقق...
            </>
          ) : (
            'تفعيل الكود 🔓'
          )}
        </button>
      </form>

      {codeError && <div className="code-error">⚠️ {codeError}</div>}
    </div>
  );
  return (
    <>
      <Head>
        <title>دفتري | المنصة الدراسية</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5" />
        <meta name="theme-color" content={dark ? '#11201b' : '#f1f5ef'} />
        <meta name="description" content="دفتري — منصة المحاضرات والملخصات والمراجعة الذكية." />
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
          -webkit-tap-highlight-color: transparent;
        }
        html,
        body {
          min-height: 100%;
          margin: 0;
          background: #f1f5ef;
        }
        body {
          overflow-x: hidden;
          font-family: 'IBM Plex Sans Arabic', 'Cairo', sans-serif;
        }
        button,
        input,
        textarea,
        select {
          font: inherit;
        }
        button {
          color: inherit;
        }
        button:focus-visible,
        input:focus-visible,
        textarea:focus-visible,
        select:focus-visible {
          outline: 3px solid rgba(90, 191, 153, 0.72);
          outline-offset: 3px;
        }
        ::selection {
          color: #10231c;
          background: #9de1c3;
        }
        @media print {
          body {
            display: none !important;
          }
        }

        .app {
          --bg: #101d19;
          --surface: #182722;
          --surface-raised: #20332d;
          --surface-soft: #1b2d27;
          --border: rgba(226, 242, 232, 0.12);
          --border-strong: rgba(226, 242, 232, 0.2);
          --text: #eff5ef;
          --muted: #a0b4a9;
          --accent: #92d9b7;
          --accent-deep: #15382d;
          --accent-soft: rgba(128, 207, 167, 0.13);
          --gold: #e2bd75;
          --gold-soft: rgba(226, 189, 117, 0.15);
          --danger: #f08b7a;
          --danger-soft: rgba(240, 139, 122, 0.14);
          --ok: #8edab5;
          --ok-soft: rgba(142, 218, 181, 0.14);
          --input: #13221d;
          --nav-bg: rgba(22, 37, 31, 0.94);
          --banner-bg: #1b3c31;
          --banner-text: #f4f8f1;
          --banner-muted: #bfd0c5;
          --shadow: 0 16px 44px rgba(0, 0, 0, 0.19);
          position: relative;
          min-height: 100vh;
          overflow-x: hidden;
          padding-bottom: 124px;
          color: var(--text);
          background: var(--bg);
          direction: rtl;
          isolation: isolate;
          transition: background-color 220ms ease, color 220ms ease;
        }
        .app::before {
          position: absolute;
          z-index: -1;
          inset: 0;
          content: '';
          pointer-events: none;
          opacity: 0.13;
          background: repeating-linear-gradient(
            to bottom,
            transparent 0,
            transparent 39px,
            rgba(154, 194, 169, 0.08) 40px
          );
          mask-image: linear-gradient(to bottom, black 0, transparent 82%);
        }
        .app[data-theme='light'] {
          --bg: #f1f5ef;
          --surface: #ffffff;
          --surface-raised: #ffffff;
          --surface-soft: #e9f0e9;
          --border: #d9e4db;
          --border-strong: #c7d6ca;
          --text: #182820;
          --muted: #66776d;
          --accent: #15765e;
          --accent-deep: #0b604b;
          --accent-soft: #e1f1e8;
          --gold: #9c6c26;
          --gold-soft: #f6edda;
          --danger: #b85348;
          --danger-soft: #f9e9e5;
          --ok: #197254;
          --ok-soft: #e0f1e8;
          --input: #f7faf6;
          --nav-bg: rgba(255, 255, 255, 0.95);
          --banner-bg: #deeee3;
          --banner-text: #17362a;
          --banner-muted: #4f6d5d;
          --shadow: 0 16px 40px rgba(39, 70, 49, 0.08);
        }
        .app[data-theme='light']::before {
          opacity: 0.33;
          background: repeating-linear-gradient(
            to bottom,
            transparent 0,
            transparent 39px,
            rgba(36, 91, 62, 0.055) 40px
          );
        }
        .bg-copyright {
          position: fixed;
          z-index: -1;
          inset: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: space-around;
          overflow: hidden;
          padding: 100px 16px;
          color: var(--muted);
          opacity: 0.035;
          font-size: 15px;
          font-weight: 700;
          text-align: center;
          pointer-events: none;
          user-select: none;
        }
        .no-select,
        .no-select * {
          user-select: none !important;
          -webkit-user-select: none !important;
          -webkit-touch-callout: none !important;
        }

        .app-header {
          position: sticky;
          top: 0;
          z-index: 50;
          border-bottom: 1px solid var(--border);
          background: color-mix(in srgb, var(--bg) 90%, transparent);
          backdrop-filter: blur(18px);
          -webkit-backdrop-filter: blur(18px);
        }
        .header-row {
          width: min(1220px, calc(100% - 44px));
          min-height: 76px;
          margin-inline: auto;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
        }
        .brand-button {
          display: inline-flex;
          align-items: center;
          gap: 12px;
          min-width: 0;
          padding: 0;
          border: 0;
          color: var(--text);
          background: transparent;
          text-align: right;
          cursor: pointer;
        }
        .brand-mark {
          display: grid;
          place-items: center;
          width: 46px;
          height: 46px;
          flex: 0 0 auto;
          border: 1px solid rgba(146, 217, 183, 0.28);
          border-radius: 15px 15px 15px 5px;
          color: var(--accent);
          background: var(--accent-soft);
          transition: transform 180ms ease, border-radius 180ms ease;
        }
        .brand-button:hover .brand-mark {
          transform: translateY(-2px) rotate(-3deg);
          border-radius: 10px 16px 10px 16px;
        }
        .brand-mark svg {
          width: 28px;
          height: 28px;
        }
        .brand-copy {
          min-width: 0;
          display: flex;
          flex-direction: column;
          line-height: 1.3;
        }
        .brand-copy strong {
          font-size: 21px;
          font-weight: 700;
          letter-spacing: -0.5px;
        }
        .brand-copy span {
          color: var(--muted);
          font-size: 11px;
          font-weight: 500;
        }
        .header-actions {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .header-action {
          min-height: 42px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          padding: 0 13px;
          border: 1px solid var(--border);
          border-radius: 14px;
          color: var(--text);
          background: var(--surface);
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          transition: transform 160ms ease, border-color 160ms ease, background 160ms ease;
        }
        .header-action:hover {
          transform: translateY(-1px);
          border-color: var(--border-strong);
          background: var(--surface-raised);
        }
        .header-action:active,
        .btn:active,
        .nav-btn:active {
          transform: scale(0.97);
        }
        .header-action:disabled {
          cursor: wait;
          opacity: 0.64;
        }
        .header-action-icon {
          font-size: 16px;
          line-height: 1;
        }

        .main {
          position: relative;
          z-index: 1;
          width: min(1220px, calc(100% - 44px));
          margin: 26px auto 0;
          padding-bottom: 30px;
        }
        .overview-banner {
          position: relative;
          display: grid;
          grid-template-columns: minmax(0, 1.12fr) minmax(280px, 0.88fr);
          gap: 28px;
          align-items: stretch;
          min-height: 234px;
          margin-bottom: 40px;
          padding: 29px 32px;
          overflow: hidden;
          border: 1px solid rgba(149, 202, 168, 0.2);
          border-radius: 26px 26px 8px 26px;
          color: var(--banner-text);
          background: var(--banner-bg);
          box-shadow: 0 18px 38px rgba(0, 0, 0, 0.1);
        }
        .overview-banner::before {
          position: absolute;
          top: 26px;
          right: 0;
          bottom: 26px;
          width: 4px;
          content: '';
          border-radius: 5px 0 0 5px;
          background: var(--accent);
        }
        .overview-banner::after {
          position: absolute;
          left: -74px;
          bottom: -132px;
          width: 280px;
          height: 280px;
          content: '';
          border: 1px solid rgba(180, 224, 194, 0.12);
          border-radius: 50%;
          box-shadow: 0 0 0 24px rgba(180, 224, 194, 0.025), 0 0 0 50px rgba(180, 224, 194, 0.025);
          pointer-events: none;
        }
        .overview-main,
        .overview-rail {
          position: relative;
          z-index: 1;
        }
        .overview-main {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          justify-content: center;
        }
        .overview-kicker {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          margin-bottom: 11px;
          color: var(--banner-muted);
          font-size: 12px;
          font-weight: 600;
        }
        .overview-kicker-mark {
          width: 8px;
          height: 8px;
          border-radius: 2px;
          background: var(--accent);
          box-shadow: 0 0 0 4px rgba(146, 217, 183, 0.11);
        }
        .overview-main h2 {
          max-width: 650px;
          margin: 0;
          font-size: clamp(25px, 3vw, 35px);
          line-height: 1.38;
          font-weight: 700;
          letter-spacing: -0.6px;
        }
        .overview-main p {
          max-width: 570px;
          margin: 8px 0 17px;
          color: var(--banner-muted);
          font-size: 13px;
          line-height: 1.8;
        }
        .overview-status-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
        }
        .overview-status {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          min-height: 29px;
          padding: 4px 10px;
          border: 1px solid rgba(226, 242, 232, 0.16);
          border-radius: 999px;
          color: var(--banner-text);
          background: rgba(6, 22, 17, 0.16);
          font-size: 11px;
          font-weight: 600;
        }
        .overview-status-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: var(--accent);
        }
        .overview-status.offline .overview-status-dot {
          background: var(--gold);
        }
        .overview-status.locked .overview-status-dot {
          background: #f08b7a;
        }
        .overview-rail {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          align-items: stretch;
          border-inline-start: 1px solid rgba(226, 242, 232, 0.16);
        }
        .overview-metric {
          min-width: 0;
          display: flex;
          flex-direction: column;
          justify-content: center;
          gap: 5px;
          padding: 12px 22px;
        }
        .overview-metric + .overview-metric {
          border-inline-start: 1px solid rgba(226, 242, 232, 0.16);
        }
        .overview-metric-label {
          color: var(--banner-muted);
          font-size: 11px;
          font-weight: 600;
        }
        .overview-metric-value {
          display: flex;
          align-items: baseline;
          gap: 8px;
          color: var(--banner-text);
          font-size: 23px;
          font-weight: 700;
          line-height: 1.3;
        }
        .overview-metric-value.count {
          font-size: 36px;
          letter-spacing: -1px;
        }
        .overview-metric-note {
          color: var(--banner-muted);
          font-size: 11px;
          line-height: 1.6;
        }
        .metric-marker {
          width: 30px;
          height: 30px;
          display: grid;
          place-items: center;
          margin-bottom: 3px;
          border: 1px solid rgba(226, 242, 232, 0.16);
          border-radius: 10px 10px 10px 3px;
          color: var(--accent);
          font-size: 15px;
        }

        .page-section {
          margin-bottom: 32px;
          animation: sectionEnter 240ms ease both;
        }
        @keyframes sectionEnter {
          from { opacity: 0.5; transform: translateY(5px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .section-heading {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 20px;
          margin-bottom: 20px;
          padding-bottom: 18px;
          border-bottom: 1px solid var(--border);
        }
        .section-heading-main {
          min-width: 0;
          display: flex;
          align-items: center;
          gap: 15px;
        }
        .section-mark {
          width: 48px;
          height: 48px;
          display: grid;
          place-items: center;
          flex: 0 0 auto;
          border: 1px solid var(--border);
          border-radius: 16px 16px 16px 5px;
          color: var(--accent);
          background: var(--accent-soft);
          font-size: 21px;
        }
        .section-overline {
          display: block;
          margin-bottom: 3px;
          color: var(--muted);
          font-size: 11px;
          font-weight: 600;
        }
        .section-heading h2 {
          margin: 0;
          color: var(--text);
          font-size: clamp(22px, 2.5vw, 28px);
          line-height: 1.35;
          font-weight: 700;
          letter-spacing: -0.4px;
          overflow-wrap: anywhere;
        }
        .section-heading p {
          margin: 4px 0 0;
          color: var(--muted);
          font-size: 12px;
          line-height: 1.65;
        }
        .section-heading-actions {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          flex-wrap: wrap;
          gap: 8px;
        }
        .section-count {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          min-height: 36px;
          padding: 0 12px;
          border: 1px solid var(--border);
          border-radius: 12px;
          color: var(--muted);
          background: var(--surface);
          font-size: 11px;
          font-weight: 600;
          white-space: nowrap;
        }
        .section-count strong {
          color: var(--text);
          font-weight: 700;
        }

        .btn,
        .cta {
          position: relative;
          min-height: 40px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          padding: 8px 13px;
          border: 1px solid var(--border);
          border-radius: 12px;
          color: var(--text);
          background: var(--surface);
          font-size: 12px;
          font-weight: 600;
          line-height: 1.4;
          text-align: center;
          text-decoration: none;
          white-space: nowrap;
          cursor: pointer;
          transition: transform 150ms ease, border-color 160ms ease, color 160ms ease, background 160ms ease, box-shadow 160ms ease;
        }
        .btn:hover,
        .cta:hover {
          border-color: var(--border-strong);
          background: var(--surface-raised);
        }
        .btn:disabled,
        .cta:disabled {
          opacity: 0.48;
          cursor: not-allowed;
          transform: none;
        }
        .btn-primary,
        .cta.primary {
          border-color: transparent;
          color: #10251d;
          background: var(--accent);
          font-weight: 700;
          box-shadow: 0 5px 15px rgba(23, 118, 94, 0.13);
        }
        .btn-primary:hover,
        .cta.primary:hover {
          border-color: transparent;
          color: #10251d;
          background: color-mix(in srgb, var(--accent) 87%, white);
          box-shadow: 0 8px 18px rgba(23, 118, 94, 0.18);
        }
        .btn-soft,
        .cta.secondary {
          border-color: var(--border);
          color: var(--text);
          background: var(--surface-soft);
        }
        .btn-quiet {
          color: var(--accent);
          border-color: transparent;
          background: var(--accent-soft);
        }
        .btn-done {
          color: var(--ok);
          border-color: rgba(82, 172, 126, 0.26);
          background: var(--ok-soft);
        }
        .btn-danger {
          color: var(--danger);
          border-color: rgba(221, 110, 98, 0.18);
          background: var(--danger-soft);
        }
        .btn-icon {
          width: 40px;
          min-width: 40px;
          padding-inline: 0;
          font-size: 16px;
        }
        .pill-btn {
          min-height: 37px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          padding: 7px 12px;
          border: 1px solid var(--border);
          border-radius: 11px;
          color: var(--text);
          background: var(--surface-soft);
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }
        .pill-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .pill-btn.ok { color: var(--ok); background: var(--ok-soft); }
        .pill-btn.danger { color: var(--danger); background: var(--danger-soft); }
        .pill-btn.soft { color: var(--accent); background: var(--accent-soft); }
        .badge {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          max-width: 100%;
          padding: 4px 9px;
          border-radius: 8px;
          color: var(--text);
          background: var(--surface-soft);
          font-size: 10px;
          font-weight: 600;
          line-height: 1.45;
        }

        .breadcrumb-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px;
          min-height: 32px;
          margin: -5px 0 17px;
        }
        .breadcrumb-item {
          display: inline-flex;
          align-items: center;
          gap: 5px;
        }
        .breadcrumb-button {
          max-width: min(240px, 50vw);
          overflow: hidden;
          padding: 5px 9px;
          border: 0;
          border-radius: 8px;
          color: var(--muted);
          background: transparent;
          font-size: 11px;
          font-weight: 600;
          text-overflow: ellipsis;
          white-space: nowrap;
          cursor: pointer;
        }
        .breadcrumb-button:hover,
        .breadcrumb-button.active {
          color: var(--accent);
          background: var(--accent-soft);
        }
        .breadcrumb-separator {
          color: var(--muted);
          font-size: 12px;
          opacity: 0.7;
        }
        .drive-toolbar,
        .content-toolbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 20px;
        }
        .search-control {
          min-width: 200px;
          min-height: 47px;
          display: flex;
          align-items: center;
          gap: 10px;
          flex: 1 1 360px;
          padding: 0 13px;
          border: 1px solid var(--border);
          border-radius: 14px;
          color: var(--muted);
          background: var(--input);
          transition: border-color 160ms ease, box-shadow 160ms ease;
        }
        .search-control:focus-within {
          border-color: var(--accent);
          box-shadow: 0 0 0 3px var(--accent-soft);
        }
        .search-symbol {
          color: var(--accent);
          font-size: 16px;
          line-height: 1;
        }
        .search-input {
          width: 100%;
          min-width: 0;
          height: 43px;
          padding: 0;
          border: 0;
          outline: 0;
          color: var(--text);
          background: transparent;
          font-size: 12px;
          font-weight: 500;
        }
        .search-input::placeholder {
          color: var(--muted);
          opacity: 0.8;
        }
        .search-input:focus-visible { outline: none; }
        .search-clear {
          width: 27px;
          height: 27px;
          display: grid;
          place-items: center;
          flex: 0 0 auto;
          border: 0;
          border-radius: 8px;
          color: var(--muted);
          background: transparent;
          font-size: 17px;
          cursor: pointer;
        }
        .search-clear:hover { color: var(--text); background: var(--surface-soft); }
        .filter-tabs {
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 4px;
          border: 1px solid var(--border);
          border-radius: 14px;
          background: var(--surface);
        }
        .filter-tab {
          min-height: 37px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          padding: 6px 12px;
          border: 0;
          border-radius: 10px;
          color: var(--muted);
          background: transparent;
          font-size: 11px;
          font-weight: 600;
          white-space: nowrap;
          cursor: pointer;
          transition: color 150ms ease, background 150ms ease;
        }
        .filter-tab:hover { color: var(--text); }
        .filter-tab.active {
          color: var(--accent-deep);
          background: var(--accent-soft);
          box-shadow: inset 0 0 0 1px rgba(39, 127, 95, 0.1);
        }
        .filter-count {
          min-width: 19px;
          height: 19px;
          display: inline-grid;
          place-items: center;
          padding: 0 4px;
          border-radius: 6px;
          color: inherit;
          background: rgba(126, 161, 137, 0.14);
          font-size: 10px;
          font-weight: 700;
        }

        .resource-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(min(100%, 265px), 1fr));
          align-items: stretch;
          gap: 13px;
        }
        .resource-card {
          position: relative;
          min-width: 0;
          min-height: 205px;
          display: flex;
          flex-direction: column;
          align-items: stretch;
          padding: 17px;
          border: 1px solid var(--border);
          border-radius: 18px;
          color: var(--text);
          background: var(--surface);
          transition: transform 170ms ease, border-color 170ms ease, background 170ms ease;
        }
        .resource-card:hover {
          transform: translateY(-2px);
          border-color: var(--border-strong);
          background: var(--surface-raised);
        }
        .folder-card {
          border-style: dashed;
          border-color: color-mix(in srgb, var(--accent) 36%, var(--border));
          background: color-mix(in srgb, var(--accent-soft) 45%, var(--surface));
        }
        .folder-card:hover {
          border-color: var(--accent);
          background: color-mix(in srgb, var(--accent-soft) 72%, var(--surface));
        }
        .resource-card-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 13px;
        }
        .resource-icon {
          width: 42px;
          height: 42px;
          display: grid;
          place-items: center;
          flex: 0 0 auto;
          border: 1px solid var(--border);
          border-radius: 13px 13px 13px 4px;
          color: var(--accent);
          background: var(--accent-soft);
          font-size: 19px;
        }
        .resource-icon.file-type { border-radius: 12px; }
        .resource-icon.video-type { color: #d56559; background: rgba(213, 101, 89, 0.12); }
        .resource-kind {
          display: inline-flex;
          align-items: center;
          min-height: 24px;
          padding: 3px 8px;
          border: 1px solid var(--border);
          border-radius: 7px;
          color: var(--muted);
          background: var(--surface-soft);
          font-size: 10px;
          font-weight: 600;
        }
        .resource-title-button {
          display: block;
          width: 100%;
          min-height: 46px;
          margin: 0 0 4px;
          padding: 0;
          overflow: hidden;
          border: 0;
          color: var(--text);
          background: transparent;
          font-size: 15px;
          font-weight: 700;
          line-height: 1.55;
          text-align: right;
          text-overflow: ellipsis;
          cursor: pointer;
        }
        .resource-title-button:hover { color: var(--accent); }
        .resource-description {
          display: block;
          min-height: 22px;
          color: var(--muted);
          font-size: 11px;
          line-height: 1.65;
        }
        .resource-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-top: auto;
          padding-top: 14px;
        }
        .resource-footer .btn { min-height: 35px; padding: 6px 10px; font-size: 10.5px; }
        .resource-actions {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          margin-top: auto;
          padding-top: 13px;
        }
        .resource-actions .btn { min-height: 36px; padding: 6px 10px; font-size: 10.5px; }
        .resource-actions .btn-primary { margin-inline-start: auto; }
        .resource-meta {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
          margin-top: 5px;
          color: var(--muted);
          font-size: 10.5px;
          line-height: 1.55;
        }
        .offline-chip {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 4px 8px;
          border-radius: 7px;
          color: var(--ok);
          background: var(--ok-soft);
          font-size: 10px;
          font-weight: 600;
          white-space: nowrap;
        }
        .folder-open-cue {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          color: var(--accent);
          font-size: 10px;
          font-weight: 600;
        }
        .file-main-open {
          display: flex;
          flex: 1 1 auto;
          align-items: center;
          gap: 11px;
          min-width: 0;
          padding: 0;
          border: 0;
          color: inherit;
          background: transparent;
          text-align: right;
          cursor: pointer;
        }
        .file-main-open .resource-title-button { margin: 0; }
        .resource-file-copy { min-width: 0; flex: 1; }
        .resource-top-line { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }

        .state-panel {
          min-height: 184px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 9px;
          padding: 26px;
          border: 1px dashed var(--border-strong);
          border-radius: 18px;
          color: var(--muted);
          background: color-mix(in srgb, var(--surface) 72%, transparent);
          text-align: center;
        }
        .state-icon {
          display: grid;
          place-items: center;
          width: 48px;
          height: 48px;
          margin-bottom: 3px;
          border-radius: 15px 15px 15px 5px;
          color: var(--accent);
          background: var(--accent-soft);
          font-size: 23px;
        }
        .state-panel strong {
          color: var(--text);
          font-size: 14px;
          font-weight: 700;
        }
        .state-panel p {
          max-width: 440px;
          color: var(--muted);
          font-size: 11px;
          line-height: 1.75;
        }
        .spin-icon {
          display: inline-block;
          animation: spin 900ms linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }

        .lock-card {
          position: relative;
          max-width: 830px;
          margin: 0 auto 24px;
          padding: 27px;
          overflow: hidden;
          border: 1px solid var(--border);
          border-inline-start: 4px solid var(--gold);
          border-radius: 20px 20px 6px 20px;
          background: var(--surface);
          box-shadow: var(--shadow);
        }
        .lock-card::after {
          position: absolute;
          left: -25px;
          bottom: -65px;
          width: 165px;
          height: 165px;
          content: '';
          border: 1px solid var(--border);
          border-radius: 50%;
          pointer-events: none;
        }
        .lock-badge {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          margin-bottom: 12px;
          padding: 6px 10px;
          border-radius: 8px;
          color: var(--danger);
          background: var(--danger-soft);
          font-size: 11px;
          font-weight: 700;
        }
        .lock-card h2 {
          max-width: 660px;
          margin: 0 0 8px;
          color: var(--text);
          font-size: 22px;
          line-height: 1.5;
          font-weight: 700;
        }
        .lock-desc {
          max-width: 680px;
          margin: 0 0 18px;
          color: var(--muted);
          font-size: 12.5px;
          line-height: 1.85;
        }
        .code-form {
          position: relative;
          z-index: 1;
          display: flex;
          flex-wrap: wrap;
          gap: 9px;
        }
        .text-input,
        .select {
          min-height: 45px;
          padding: 10px 13px;
          border: 1px solid var(--border);
          border-radius: 12px;
          color: var(--text);
          background: var(--input);
          font-size: 12px;
        }
        .text-input { min-width: 0; }
        .text-input:focus,
        .select:focus {
          border-color: var(--accent);
          outline: 0;
          box-shadow: 0 0 0 3px var(--accent-soft);
        }
        .text-input::placeholder { color: var(--muted); opacity: 0.78; }
        .code-input {
          flex: 1 1 280px;
          text-transform: uppercase;
          font-weight: 700;
          letter-spacing: 0.8px;
        }
        .code-error {
          position: relative;
          z-index: 1;
          margin-top: 10px;
          padding: 10px 12px;
          border-radius: 10px;
          color: var(--danger);
          background: var(--danger-soft);
          font-size: 12px;
          font-weight: 600;
        }

        .download-tools {
          margin-bottom: 19px;
          padding: 16px;
          border: 1px solid var(--border);
          border-radius: 17px;
          background: var(--surface);
        }
        .download-tools-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
        }
        .download-tools-copy strong {
          display: block;
          color: var(--text);
          font-size: 13px;
          font-weight: 700;
        }
        .download-tools-copy span {
          display: block;
          margin-top: 3px;
          color: var(--muted);
          font-size: 11px;
          line-height: 1.65;
        }
        .download-tools-actions {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          flex-wrap: wrap;
          gap: 8px;
        }
        .new-folder-row {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-top: 13px;
          padding-top: 13px;
          border-top: 1px solid var(--border);
        }
        .new-folder-row .text-input { flex: 1; }
        .move-row {
          display: flex;
          align-items: center;
          justify-content: flex-start;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 12px;
          padding-top: 11px;
          border-top: 1px solid var(--border);
          color: var(--muted);
          font-size: 10.5px;
        }
        .move-row .select { min-height: 35px; padding: 5px 9px; font-size: 10.5px; }
        .download-crumbs {
          margin: 0 0 12px;
          padding: 0 4px;
        }
        .download-intro-note {
          display: flex;
          align-items: flex-start;
          gap: 9px;
          margin-bottom: 17px;
          padding: 12px 14px;
          border-inline-start: 3px solid var(--gold);
          border-radius: 7px 12px 12px 7px;
          color: var(--muted);
          background: var(--gold-soft);
          font-size: 11px;
          line-height: 1.7;
        }

        .ai-heading-count {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 8px 11px;
          border: 1px solid var(--border);
          border-radius: 11px;
          color: var(--accent);
          background: var(--accent-soft);
          font-size: 11px;
          font-weight: 700;
          white-space: nowrap;
        }
        .ai-layout {
          display: grid;
          grid-template-columns: minmax(285px, 0.78fr) minmax(0, 1.35fr);
          align-items: start;
          gap: 17px;
        }
        .ai-panel,
        .ai-workspace {
          min-width: 0;
          border: 1px solid var(--border);
          border-radius: 19px;
          background: var(--surface);
        }
        .ai-panel {
          position: sticky;
          top: 96px;
          overflow: hidden;
        }
        .ai-panel-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 18px 17px 14px;
        }
        .ai-panel-head span {
          display: block;
          color: var(--muted);
          font-size: 10.5px;
          font-weight: 600;
        }
        .ai-panel-head h3 {
          margin: 3px 0 0;
          color: var(--text);
          font-size: 16px;
          font-weight: 700;
        }
        .ai-panel-counter {
          display: grid;
          place-items: center;
          min-width: 32px;
          height: 32px;
          padding: 0 7px;
          border-radius: 10px;
          color: var(--accent);
          background: var(--accent-soft);
          font-size: 12px;
          font-weight: 700;
        }
        .ai-source-tabs {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 4px;
          margin: 0 15px 12px;
          padding: 4px;
          border: 1px solid var(--border);
          border-radius: 12px;
          background: var(--surface-soft);
        }
        .ai-source-tab {
          min-height: 38px;
          padding: 6px 8px;
          border: 0;
          border-radius: 9px;
          color: var(--muted);
          background: transparent;
          font-size: 10.5px;
          font-weight: 600;
          cursor: pointer;
          transition: color 160ms ease, background 160ms ease;
        }
        .ai-source-tab.active {
          color: var(--accent-deep);
          background: var(--surface);
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
        }
        .ai-panel-search {
          margin: 0 15px 11px;
        }
        .ai-panel-search .search-control { min-height: 41px; padding-inline: 10px; }
        .ai-panel-search .search-input { height: 39px; font-size: 11px; }
        .ai-candidate-list {
          max-height: min(57vh, 560px);
          min-height: 150px;
          overflow: auto;
          padding: 0 9px 10px;
          overscroll-behavior: contain;
        }
        .ai-candidate {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 9px;
          border: 1px solid transparent;
          border-radius: 12px;
          color: var(--text);
          background: transparent;
          text-align: right;
          cursor: pointer;
          transition: border-color 150ms ease, background 150ms ease;
        }
        .ai-candidate + .ai-candidate { margin-top: 3px; }
        .ai-candidate:hover,
        .ai-candidate.active {
          border-color: var(--border);
          background: var(--surface-soft);
        }
        .ai-candidate.active { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }
        .ai-candidate-icon {
          width: 36px;
          height: 36px;
          display: grid;
          place-items: center;
          flex: 0 0 auto;
          border-radius: 11px;
          background: var(--accent-soft);
          font-size: 16px;
        }
        .ai-candidate-copy { min-width: 0; flex: 1; }
        .ai-candidate-copy strong {
          display: block;
          overflow: hidden;
          color: var(--text);
          font-size: 11px;
          font-weight: 600;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ai-candidate-copy span {
          display: block;
          margin-top: 3px;
          overflow: hidden;
          color: var(--muted);
          font-size: 9.5px;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ai-candidate-action {
          color: var(--accent);
          font-size: 10px;
          font-weight: 700;
          white-space: nowrap;
        }
        .ai-panel-empty {
          min-height: 170px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 8px;
          padding: 20px;
          color: var(--muted);
          text-align: center;
        }
        .ai-panel-empty strong { color: var(--text); font-size: 12px; font-weight: 700; }
        .ai-panel-empty p { max-width: 260px; font-size: 10.5px; line-height: 1.7; }
        .ai-workspace { padding: 17px; }
        .ai-welcome {
          min-height: 350px;
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          justify-content: center;
          padding: clamp(20px, 4vw, 42px);
          border: 1px dashed var(--border-strong);
          border-radius: 15px;
          background: var(--surface-soft);
        }
        .ai-welcome-mark {
          width: 58px;
          height: 58px;
          display: grid;
          place-items: center;
          margin-bottom: 18px;
          border: 1px solid var(--border);
          border-radius: 18px 18px 18px 5px;
          color: var(--accent);
          background: var(--surface);
          font-size: 25px;
        }
        .ai-welcome small {
          margin-bottom: 6px;
          color: var(--accent);
          font-size: 11px;
          font-weight: 700;
        }
        .ai-welcome h3 {
          max-width: 420px;
          margin: 0;
          color: var(--text);
          font-size: clamp(21px, 2.4vw, 28px);
          line-height: 1.45;
          font-weight: 700;
        }
        .ai-welcome p {
          max-width: 510px;
          margin: 10px 0 0;
          color: var(--muted);
          font-size: 12px;
          line-height: 1.85;
        }
        .ai-welcome-steps {
          display: flex;
          flex-wrap: wrap;
          gap: 7px;
          margin-top: 22px;
        }
        .ai-welcome-steps span {
          padding: 6px 9px;
          border: 1px solid var(--border);
          border-radius: 8px;
          color: var(--muted);
          background: var(--surface);
          font-size: 10px;
        }
        .ai-selected-card {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          padding: 14px;
          border: 1px solid var(--border);
          border-radius: 14px;
          background: var(--surface-soft);
        }
        .ai-selected-copy { min-width: 0; display: flex; align-items: center; gap: 11px; }
        .ai-selected-copy .resource-icon { width: 39px; height: 39px; }
        .ai-selected-copy div { min-width: 0; }
        .ai-selected-copy span {
          display: block;
          margin-bottom: 2px;
          color: var(--muted);
          font-size: 10px;
        }
        .ai-selected-copy strong {
          display: block;
          max-width: 430px;
          overflow: hidden;
          color: var(--text);
          font-size: 13px;
          font-weight: 700;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ai-selected-copy small {
          display: block;
          margin-top: 3px;
          overflow: hidden;
          color: var(--muted);
          font-size: 10px;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ai-read-status {
          display: flex;
          align-items: flex-start;
          gap: 9px;
          margin: 12px 2px 16px;
          color: var(--muted);
          font-size: 11px;
          line-height: 1.7;
        }
        .ai-read-status.success { color: var(--ok); }
        .ai-read-status.warn { color: var(--gold); }
        .ai-block {
          margin-top: 13px;
          padding: 15px;
          border: 1px solid var(--border);
          border-radius: 15px;
          background: var(--surface);
        }
        .ai-block-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 12px;
        }
        .ai-block-head strong { color: var(--text); font-size: 12px; font-weight: 700; }
        .ai-block-head span { color: var(--muted); font-size: 10px; }
        .ai-actions-grid {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 8px;
        }
        .ai-action-btn {
          min-width: 0;
          min-height: 82px;
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          justify-content: space-between;
          gap: 10px;
          padding: 12px;
          border: 1px solid var(--border);
          border-radius: 13px;
          color: var(--text);
          background: var(--surface-soft);
          text-align: right;
          cursor: pointer;
          transition: transform 150ms ease, border-color 150ms ease, background 150ms ease;
        }
        .ai-action-btn:hover:not(:disabled) {
          transform: translateY(-2px);
          border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
          background: var(--accent-soft);
        }
        .ai-action-btn.active {
          border-color: var(--accent);
          background: var(--accent-soft);
        }
        .ai-action-btn span:first-child { font-size: 20px; }
        .ai-action-btn span:last-child { font-size: 10.5px; font-weight: 700; }
        .ai-action-btn:disabled { opacity: 0.48; cursor: not-allowed; }
        .ai-question-textarea,
        .ai-textarea {
          width: 100%;
          min-height: 120px;
          resize: vertical;
          padding: 12px 13px;
          border: 1px solid var(--border);
          border-radius: 12px;
          color: var(--text);
          background: var(--input);
          font-size: 12px;
          line-height: 1.8;
        }
        .ai-question-textarea:focus,
        .ai-textarea:focus {
          border-color: var(--accent);
          outline: 0;
          box-shadow: 0 0 0 3px var(--accent-soft);
        }
        .ai-question-textarea:disabled,
        .ai-textarea:disabled { opacity: 0.55; }
        .ai-question-textarea::placeholder,
        .ai-textarea::placeholder { color: var(--muted); opacity: 0.78; }
        .ai-submit { width: 100%; margin-top: 9px; }
        .daily-limit-badge {
          padding: 5px 8px;
          border-radius: 7px;
          color: var(--accent);
          background: var(--accent-soft);
          font-size: 10px;
          font-weight: 600;
        }
        .daily-limit-badge.limit { color: var(--danger); background: var(--danger-soft); }
        .ext-ai-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 8px;
        }
        .ai-generating {
          display: flex;
          align-items: center;
          gap: 12px;
          margin-top: 13px;
          padding: 15px;
          border: 1px dashed var(--border-strong);
          border-radius: 14px;
          color: var(--accent);
          background: var(--surface-soft);
          font-size: 12px;
          font-weight: 600;
        }
        .ai-result-card {
          position: relative;
          margin-top: 14px;
          padding: 18px;
          overflow: hidden;
          border: 1px solid var(--border-strong);
          border-radius: 16px;
          background: var(--surface-soft);
        }
        .ai-result-head {
          position: relative;
          z-index: 1;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 14px;
          padding-bottom: 12px;
          border-bottom: 1px solid var(--border);
        }
        .ai-result-head strong { color: var(--text); font-size: 13px; font-weight: 700; }
        .ai-result-badge {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 5px 8px;
          border-radius: 8px;
          color: var(--accent);
          background: var(--accent-soft);
          font-size: 10px;
          font-weight: 600;
        }
        .md-body {
          position: relative;
          z-index: 1;
          color: var(--text);
          font-size: 13px;
          line-height: 1.9;
          overflow-wrap: anywhere;
        }
        .md-h1,
        .md-h2,
        .md-h3 {
          margin: 20px 0 9px;
          color: var(--text);
          line-height: 1.55;
          font-weight: 700;
        }
        .md-h1 { font-size: 20px; }
        .md-h2 { font-size: 17px; }
        .md-h3 { font-size: 14px; }
        .md-p { margin: 0 0 12px; color: var(--text); }
        .md-bold { color: var(--text); font-weight: 700; }
        .md-italic { color: var(--muted); }
        .md-inline-code {
          padding: 2px 6px;
          border: 1px solid var(--border);
          border-radius: 6px;
          color: var(--accent);
          background: var(--surface);
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 0.92em;
        }
        .md-code-block {
          margin: 12px 0;
          padding: 14px;
          overflow: auto;
          border: 1px solid var(--border);
          border-radius: 11px;
          color: #e5eee7;
          background: #13201b;
          font: 12px/1.75 ui-monospace, SFMono-Regular, Menlo, monospace;
          white-space: pre-wrap;
        }
        .md-ul,
        .md-ol { margin: 10px 0 14px; padding-inline-start: 24px; }
        .md-ul li,
        .md-ol li { margin: 6px 0; padding-inline-start: 4px; }
        .md-ul li::marker { color: var(--accent); }
        .md-ol li::marker { color: var(--gold); font-weight: 700; }
        .md-sub-li { margin-inline-start: 18px !important; color: var(--muted); }
        .md-quote {
          margin: 12px 0;
          padding: 11px 14px;
          border-inline-start: 3px solid var(--gold);
          border-radius: 7px 12px 12px 7px;
          color: var(--muted);
          background: var(--gold-soft);
        }
        .md-cards-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 9px; margin: 12px 0; }
        .md-item-card { padding: 12px; border: 1px solid var(--border); border-radius: 11px; background: var(--surface); }
        .md-item-card-title { margin-bottom: 7px; color: var(--accent); font-weight: 700; }
        .md-hr { height: 1px; margin: 18px 0; border: 0; background: var(--border); }

        .bottom-nav {
          position: fixed;
          z-index: 80;
          right: 50%;
          bottom: max(18px, env(safe-area-inset-bottom));
          width: min(650px, calc(100% - 40px));
          display: grid;
          grid-template-columns: repeat(5, minmax(0, 1fr));
          gap: 4px;
          padding: 7px;
          transform: translateX(50%);
          border: 1px solid var(--border-strong);
          border-radius: 22px;
          background: var(--nav-bg);
          box-shadow: 0 18px 46px rgba(0, 0, 0, 0.24);
          backdrop-filter: blur(20px);
          -webkit-backdrop-filter: blur(20px);
        }
        .nav-btn {
          position: relative;
          min-width: 0;
          min-height: 58px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 3px;
          padding: 5px 4px;
          border: 1px solid transparent;
          border-radius: 15px;
          color: var(--muted);
          background: transparent;
          cursor: pointer;
          transition: color 150ms ease, background 150ms ease, transform 150ms ease;
        }
        .nav-btn:hover { color: var(--text); background: var(--surface-soft); }
        .nav-btn.active {
          color: #10251d;
          background: var(--accent);
          box-shadow: inset 0 -2px 0 rgba(12, 51, 38, 0.12);
        }
        .nav-icon { font-size: 17px; line-height: 1; }
        .nav-label {
          max-width: 100%;
          overflow: hidden;
          font-size: 10px;
          font-weight: 600;
          line-height: 1.35;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .nav-count {
          position: absolute;
          top: 2px;
          left: 4px;
          min-width: 17px;
          height: 17px;
          display: grid;
          place-items: center;
          padding: 0 4px;
          border-radius: 6px;
          color: var(--accent-deep);
          background: var(--accent);
          font-size: 9px;
          font-weight: 700;
        }
        .nav-btn.active .nav-count { color: #10251d; background: rgba(255, 255, 255, 0.5); }

        .copyright-footer {
          margin-top: 34px;
          padding: 14px 10px 4px;
          border-top: 1px solid var(--border);
          color: var(--muted);
          font-size: 10.5px;
          font-weight: 500;
          text-align: center;
        }
        .copyright-footer strong { color: var(--text); font-weight: 600; }

        .sec-watermark {
          position: absolute;
          z-index: 15;
          inset: 0;
          display: flex;
          flex-direction: column;
          justify-content: space-around;
          overflow: hidden;
          opacity: 0.12;
          pointer-events: none;
        }
        .sec-watermark-row {
          display: flex;
          justify-content: space-around;
          gap: 24px;
          transform: rotate(-22deg);
          color: #94a3b8;
          font-size: 13px;
          font-weight: 700;
          white-space: nowrap;
        }
        .privacy-blackout {
          position: fixed;
          z-index: 9999;
          inset: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 14px;
          padding: 24px;
          color: #ffffff;
          background: #000000;
          text-align: center;
        }
        .toast-backdrop {
          position: fixed;
          z-index: 199;
          inset: 0;
          background: rgba(5, 12, 9, 0.1);
          backdrop-filter: blur(1px);
          -webkit-backdrop-filter: blur(1px);
        }
        .toast {
          position: fixed;
          z-index: 200;
          top: max(88px, env(safe-area-inset-top));
          right: 50%;
          width: min(450px, calc(100% - 28px));
          display: grid;
          grid-template-columns: 40px minmax(0, 1fr) 30px;
          align-items: center;
          gap: 11px;
          padding: 12px;
          transform: translateX(50%);
          border: 1px solid var(--border-strong);
          border-radius: 15px;
          color: var(--text);
          background: var(--surface-raised);
          box-shadow: 0 16px 40px rgba(0, 0, 0, 0.28);
          cursor: pointer;
          animation: toastEnter 230ms cubic-bezier(0.2, 0.75, 0.25, 1) both;
        }
        .toast.success { border-inline-start: 3px solid var(--ok); }
        .toast.warn { border-inline-start: 3px solid var(--gold); }
        .toast.info { border-inline-start: 3px solid var(--accent); }
        .toast.closing { animation: toastLeave 220ms ease forwards; }
        .toast-icon {
          width: 38px;
          height: 38px;
          display: grid;
          place-items: center;
          border-radius: 11px;
          background: var(--surface-soft);
          font-size: 17px;
        }
        .toast-copy { min-width: 0; color: var(--text); font-size: 12px; font-weight: 600; line-height: 1.65; }
        .toast-hint { margin-top: 2px; color: var(--muted); font-size: 9.5px; font-weight: 500; }
        .toast-close {
          width: 30px;
          height: 30px;
          display: grid;
          place-items: center;
          border: 0;
          border-radius: 8px;
          color: var(--muted);
          background: transparent;
          font-size: 18px;
          cursor: pointer;
        }
        .toast-close:hover { color: var(--text); background: var(--surface-soft); }
        @keyframes toastEnter {
          from { opacity: 0; transform: translate(50%, -8px) scale(0.98); }
          to { opacity: 1; transform: translate(50%, 0) scale(1); }
        }
        @keyframes toastLeave {
          to { opacity: 0; transform: translate(50%, -7px) scale(0.98); }
        }

        .viewer {
          position: fixed;
          z-index: 150;
          inset: 0;
          display: flex;
          flex-direction: column;
          color: #edf4ee;
          background: #101a17;
        }
        .viewer-bar {
          min-height: 68px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 10px 16px;
          border-bottom: 1px solid rgba(238, 247, 239, 0.12);
          background: #182722;
        }
        .viewer-actions { display: flex; align-items: center; justify-content: flex-start; gap: 7px; flex: 0 0 auto; }
        .close-btn {
          min-height: 40px;
          padding: 8px 13px;
          border: 1px solid rgba(241, 151, 134, 0.35);
          border-radius: 11px;
          color: #ffd6cf;
          background: rgba(175, 69, 55, 0.22);
          font-size: 11px;
          font-weight: 700;
          white-space: nowrap;
          cursor: pointer;
        }
        .viewer-title { min-width: 0; flex: 1; text-align: center; }
        .viewer-title .n {
          overflow: hidden;
          color: #f3f6f0;
          font-size: 13px;
          font-weight: 700;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .viewer-title .s { color: #8fd2b0; font-size: 10px; font-weight: 500; }
        .viewer-body { position: relative; flex: 1; display: flex; flex-direction: column; overflow: hidden; }
        .viewer-center {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 18px;
          overflow: auto;
          padding: 24px;
          color: #e6eee7;
        }
        .pdf-wrap { position: relative; flex: 1; display: flex; flex-direction: column; overflow: hidden; }
        .pdf-scroll {
          flex: 1;
          overflow: auto;
          overscroll-behavior: contain;
          -webkit-overflow-scrolling: touch;
          touch-action: pan-x pan-y;
          background: #101a17;
        }
        .pdf-sizer { position: relative; min-width: 100%; }
        .pdf-inner { position: absolute; transform-origin: 0 0; will-change: transform; }
        .pdf-status { margin-top: 40px; padding: 0 20px; color: #aabbb0; font-weight: 600; text-align: center; }
        .pdf-page-badge {
          position: absolute;
          z-index: 20;
          top: 12px;
          left: 12px;
          padding: 5px 10px;
          border: 1px solid rgba(255, 255, 255, 0.13);
          border-radius: 8px;
          color: #e8f3e9;
          background: rgba(24, 39, 34, 0.9);
          font-size: 11px;
          font-weight: 700;
          pointer-events: none;
        }
        .pdf-toolbar {
          position: absolute;
          z-index: 20;
          bottom: max(18px, env(safe-area-inset-bottom));
          left: 50%;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 6px 9px;
          transform: translateX(-50%);
          border: 1px solid rgba(226, 242, 232, 0.18);
          border-radius: 15px;
          background: rgba(24, 39, 34, 0.95);
          box-shadow: 0 12px 26px rgba(0, 0, 0, 0.35);
        }
        .zoom-btn {
          width: 35px;
          height: 35px;
          border: 1px solid rgba(226, 242, 232, 0.17);
          border-radius: 10px;
          color: #15241c;
          background: #92d9b7;
          font-size: 19px;
          font-weight: 700;
          line-height: 1;
          cursor: pointer;
        }
        .zoom-btn:disabled { color: #75867c; background: #26372f; cursor: not-allowed; }
        .zoom-label { min-width: 52px; border: 0; color: #f0f5ef; background: transparent; font-size: 11px; font-weight: 600; cursor: pointer; }
        .docx-paper h1,
        .docx-paper h2,
        .docx-paper h3 { margin: 14px 0 8px; color: #183b2d; }
        .docx-paper p { margin-bottom: 10px; }
        .docx-paper ul,
        .docx-paper ol { padding-inline-start: 22px; margin-bottom: 10px; }
        .docx-paper table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
        .docx-paper td,
        .docx-paper th { border: 1px solid #cedbd1; padding: 7px 10px; }
        .docx-paper img { max-width: 100%; height: auto; border-radius: 8px; margin: 8px 0; }

        @media (max-width: 980px) {
          .overview-banner { grid-template-columns: minmax(0, 1fr) minmax(230px, 0.8fr); gap: 12px; padding: 24px; }
          .overview-metric { padding-inline: 15px; }
          .ai-layout { grid-template-columns: minmax(250px, 0.85fr) minmax(0, 1.2fr); }
          .ai-actions-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @media (max-width: 720px) {
          .header-row,
          .main { width: min(100% - 28px, 600px); }
          .header-row { min-height: 67px; }
          .main { margin-top: 16px; }
          .overview-banner { grid-template-columns: 1fr; gap: 15px; min-height: 0; margin-bottom: 31px; padding: 23px 21px; border-radius: 22px 22px 6px 22px; }
          .overview-main h2 { font-size: 27px; }
          .overview-main p { margin-bottom: 13px; }
          .overview-rail { grid-template-columns: repeat(2, minmax(0, 1fr)); border-inline-start: 0; border-top: 1px solid rgba(226, 242, 232, 0.16); }
          .overview-metric { min-height: 104px; padding: 13px 12px 5px; }
          .overview-metric + .overview-metric { border-inline-start: 1px solid rgba(226, 242, 232, 0.16); }
          .section-heading { align-items: flex-start; flex-direction: column; gap: 13px; margin-bottom: 16px; }
          .section-heading-actions { width: 100%; justify-content: flex-start; }
          .drive-toolbar,
          .content-toolbar { align-items: stretch; flex-direction: column; }
          .search-control { min-height: 45px; }
          .filter-tabs { width: 100%; justify-content: space-between; }
          .filter-tab { flex: 1; padding-inline: 6px; }
          .resource-grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr)); gap: 10px; }
          .resource-card { min-height: 195px; padding: 14px; }
          .ai-layout { grid-template-columns: 1fr; }
          .ai-panel { position: static; }
          .ai-candidate-list { max-height: 300px; }
          .ai-workspace { padding: 12px; }
          .ai-welcome { min-height: 290px; padding: 22px; }
          .bottom-nav { width: calc(100% - 18px); bottom: max(10px, env(safe-area-inset-bottom)); gap: 1px; padding: 5px; border-radius: 18px; }
          .nav-btn { min-height: 55px; gap: 3px; padding-inline: 1px; border-radius: 13px; }
          .nav-icon { font-size: 16px; }
          .nav-label { font-size: 9px; }
          .viewer-bar { flex-wrap: wrap; gap: 8px; padding: 8px 10px; }
          .viewer-title { order: -1; flex: 1 1 100%; padding-inline: 4px; }
          .viewer-actions { flex: 1; justify-content: flex-start; }
          .viewer-bar > .close-btn { margin-inline-start: auto; }
          .toast { top: max(78px, env(safe-area-inset-top)); }
        }
        @media (max-width: 470px) {
          .header-row,
          .main { width: calc(100% - 22px); }
          .brand-mark { width: 41px; height: 41px; border-radius: 13px 13px 13px 4px; }
          .brand-copy strong { font-size: 19px; }
          .brand-copy span { font-size: 9px; }
          .header-actions { gap: 5px; }
          .header-action { width: 39px; min-width: 39px; min-height: 39px; padding: 0; border-radius: 12px; }
          .header-action-label { display: none; }
          .overview-banner { padding: 20px 17px; }
          .overview-main h2 { font-size: 24px; }
          .overview-main p { font-size: 11px; }
          .overview-metric-value { font-size: 18px; }
          .overview-metric-value.count { font-size: 31px; }
          .section-heading-main { gap: 10px; }
          .section-mark { width: 42px; height: 42px; border-radius: 13px 13px 13px 4px; font-size: 18px; }
          .section-heading h2 { font-size: 22px; }
          .section-heading p { font-size: 11px; }
          .section-heading-actions .section-count { min-height: 34px; }
          .resource-grid { grid-template-columns: 1fr; }
          .resource-card { min-height: 184px; }
          .resource-actions { gap: 5px; }
          .resource-actions .btn { flex: 1 1 auto; }
          .resource-actions .btn-icon { flex: 0 0 38px; }
          .download-tools { padding: 13px; }
          .download-tools-row { align-items: flex-start; flex-direction: column; }
          .download-tools-actions { width: 100%; justify-content: flex-start; }
          .new-folder-row { align-items: stretch; flex-direction: column; }
          .lock-card { padding: 20px 17px; }
          .lock-card h2 { font-size: 19px; }
          .ai-selected-card { align-items: flex-start; flex-direction: column; }
          .ai-selected-card > .btn { align-self: flex-start; }
          .ai-block { padding: 12px; }
          .ai-action-btn { min-height: 72px; padding: 10px; }
          .ai-action-btn span:last-child { font-size: 10px; }
          .ext-ai-grid { grid-template-columns: 1fr; }
          .ai-result-head { align-items: flex-start; flex-direction: column; }
          .toast { grid-template-columns: 35px minmax(0, 1fr) 26px; gap: 8px; padding: 10px; }
          .toast-icon { width: 34px; height: 34px; }
          .toast-copy { font-size: 11px; }
        }
        @media (prefers-reduced-motion: reduce) {
          *,
          *::before,
          *::after {
            scroll-behavior: auto !important;
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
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
            <div style={{ fontSize: 48 }}>🔒</div>
            <h3 style={{ fontSize: 20, fontWeight: 700 }}>المحتوى محمي ضد التصوير والنسخ</h3>
            <p style={{ fontSize: 13, color: '#a6b7ac', maxWidth: 340, lineHeight: 1.8 }}>
              ملفات المكتبة ونتائج المساعد الذكي متاحة للقراءة داخل التطبيق فقط.
            </p>
            <button
              className="cta primary"
              style={{ marginTop: 8, padding: '12px 23px' }}
              onClick={() => setIsPrivacyBlackout(false)}
            >
              العودة للقراءة 📖
            </button>
          </div>
        )}

        {toast && (
          <>
            <div className="toast-backdrop" onClick={dismissToast} />
            <div
              className={`toast ${toast.type || 'info'} ${toast.closing ? 'closing' : ''}`}
              onClick={dismissToast}
              role="status"
              aria-live="polite"
            >
              <div className="toast-icon">
                {toast.type === 'success' ? '✓' : toast.type === 'warn' ? '!' : 'i'}
              </div>
              <div className="toast-copy">
                <div>{toast.msg}</div>
                <div className="toast-hint">اضغط للإغلاق</div>
              </div>
              <button
                type="button"
                className="toast-close"
                aria-label="إغلاق الإشعار"
                onClick={dismissToast}
              >
                ×
              </button>
            </div>
          </>
        )}

        {activeFile && (
          <div
            className={`viewer ${isProtectedFile ? 'no-select' : ''}`}
            onContextMenu={(e) => isProtectedFile && e.preventDefault()}
          >
            <div className="viewer-bar">
              <button type="button" className="close-btn" onClick={closeViewer}>
                ✕ إغلاق
              </button>

              <div className="viewer-title">
                <div className="n">{activeFile.title || activeFile.name}</div>
                {isProtectedFile ? (
                  <span className="s" style={{ color: '#e2bd75' }}>
                    🔒 محمي — للقراءة داخل التطبيق فقط
                  </span>
                ) : (
                  activeFile.isLocal && <span className="s">⚡ يعمل بدون إنترنت من ذاكرة التطبيق</span>
                )}
              </div>

              <div className="viewer-actions">
                {isSubscribed && (!activeFile.isLocal || activeFile.isGithub) && !activeFile.aiGenerated && (
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() =>
                      activeFile.isGithub
                        ? saveGithubFileOffline(activeFile)
                        : saveSingleFileOffline(activeFile)
                    }
                    disabled={savedIdsSet.has(activeFile.id) || downloadingIds[activeFile.id]}
                  >
                    {savedIdsSet.has(activeFile.id) ? 'محفوظ ✓' : 'حفظ أوفلاين 📥'}
                  </button>
                )}

                {!isProtectedFile && (
                  <button type="button" className="pill-btn" onClick={handleSaveActiveToDevice}>
                    حفظ على الهاتف 📲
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
                  <div style={{ fontSize: 60 }}>🎧</div>
                  <p style={{ fontWeight: 700, textAlign: 'center' }}>{activeFile.name}</p>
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
                  style={{ flex: 1, width: '100%', border: 'none', background: '#101a17' }}
                  title={activeFile.name}
                  allow="autoplay"
                />
              )}
            </div>
          </div>
        )}

        <header className="app-header">
          <div className="header-row">
            <button
              type="button"
              className="brand-button"
              onClick={() => {
                if (isSubscribed) {
                  setActiveTab('drive');
                  navigateTo(0);
                } else {
                  setActiveTab('downloads');
                }
              }}
              aria-label="العودة إلى الرئيسية"
            >
              <span className="brand-mark" aria-hidden="true">
                <svg viewBox="0 0 28 28" fill="none">
                  <path d="M5.5 6.5c3.5-1.4 7-.9 8.5.8v15c-1.5-1.7-5-2.2-8.5-.8v-15Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
                  <path d="M22.5 6.5c-3.5-1.4-7-.9-8.5.8v15c1.5-1.7 5-2.2 8.5-.8v-15Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
                  <path d="M9 10.2c1.3-.2 2.4 0 3.2.5M9 13.4c1.3-.2 2.4 0 3.2.5M19 10.2c-1.3-.2-2.4 0-3.2.5M19 13.4c-1.3-.2-2.4 0-3.2.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
                </svg>
              </span>
              <span className="brand-copy">
                <strong>دفتري</strong>
                <span>دفترك الدراسي، أينما كنت</span>
              </span>
            </button>

            <div className="header-actions">
              <button
                type="button"
                className="header-action"
                onClick={() => {
                  if (!isSubscribed) {
                    showToast('هذه الميزة متاحة للمشتركين فقط', 'warn');
                    return;
                  }
                  fetchDriveLive(true);
                }}
                aria-label="تحديث المحاضرات"
                title="تحديث المحاضرات"
                disabled={syncing}
              >
                <span className={`header-action-icon ${syncing ? 'spin-icon' : ''}`}>↻</span>
                <span className="header-action-label">{syncing ? 'جارٍ التحديث' : 'تحديث'}</span>
              </button>
              <button
                type="button"
                className="header-action"
                onClick={() => setDark(!dark)}
                aria-label={dark ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن'}
                title={dark ? 'الوضع الفاتح' : 'الوضع الداكن'}
              >
                <span className="header-action-icon" aria-hidden="true">{dark ? '☼' : '☾'}</span>
                <span className="header-action-label">{dark ? 'فاتح' : 'داكن'}</span>
              </button>
            </div>
          </div>
        </header>

        <main className="main">
          <section className="overview-banner" aria-label="نظرة عامة على دراستك">
            <div className="overview-main">
              <div className="overview-kicker">
                <span className="overview-kicker-mark" aria-hidden="true" />
                مساحة دراستك
                <span aria-hidden="true">/</span>
                كل شيء في مكانه
              </div>
              <h2>من المحاضرة إلى الفكرة الواضحة.</h2>
              <p>
                ملفاتك، مراجعاتك، ومساعد المذاكرة في دفتر واحد — جاهز تفتحه وقت ما تحتاجه.
              </p>
              <div className="overview-status-row">
                <span className={`overview-status ${isSubscribed ? '' : 'locked'}`}>
                  <span className="overview-status-dot" aria-hidden="true" />
                  {isSubscribed
                    ? 'الاشتراك نشط'
                    : isExpiredSub
                      ? 'انتهت صلاحية الاشتراك'
                      : 'الاشتراك غير مفعّل'}
                </span>
                <span className={`overview-status ${isOfflineMode ? 'offline' : ''}`}>
                  <span className="overview-status-dot" aria-hidden="true" />
                  {isOfflineMode ? 'تعمل الآن دون اتصال' : syncing ? 'جارٍ تحديث المواد' : 'المزامنة جاهزة'}
                </span>
              </div>
            </div>
            <div className="overview-rail">
              <div className="overview-metric">
                <span className="metric-marker" aria-hidden="true">⌁</span>
                <span className="overview-metric-label">حالة الاشتراك</span>
                <strong className="overview-metric-value">
                  {isSubscribed ? 'مفعّل' : isExpiredSub ? 'منتهي' : 'غير مفعّل'}
                </strong>
                <span className="overview-metric-note">
                  {isSubscribed ? 'المواد والمكتبة والمساعد متاحة' : 'أدخل كودك لفتح كامل المنصة'}
                </span>
              </div>
              <div className="overview-metric">
                <span className="metric-marker" aria-hidden="true">↓</span>
                <span className="overview-metric-label">ملفات محفوظة أوفلاين</span>
                <strong className="overview-metric-value count">{savedFiles.length}</strong>
                <span className="overview-metric-note">جاهزة للقراءة من التنزيلات</span>
              </div>
            </div>
          </section>

          {!isSubscribed && activeTab !== 'downloads' ? (
            <section className="page-section locked-page" aria-labelledby="locked-title">
              <div className="section-heading">
                <div className="section-heading-main">
                  <span className="section-mark" aria-hidden="true">🔐</span>
                  <div>
                    <span className="section-overline">استكمل إعداد دفترِك</span>
                    <h2 id="locked-title">افتح مساحة الدراسة كاملة</h2>
                    <p>التنزيلات المحفوظة تظل متاحة، وباقي الأقسام تفتح بعد التفعيل.</p>
                  </div>
                </div>
              </div>
              {renderActivationCard()}
            </section>
          ) : activeTab === 'drive' ? (
            <section className="page-section" aria-labelledby="drive-title">
              <div className="section-heading">
                <div className="section-heading-main">
                  <span className="section-mark" aria-hidden="true">☁️</span>
                  <div>
                    <span className="section-overline">مساحة المحاضرات</span>
                    <h2 id="drive-title">{current.name}</h2>
                    <p>رتّب ملفات المقرر، افتحها مباشرة، أو احفظها لوقت انقطاع الإنترنت.</p>
                  </div>
                </div>
                <div className="section-heading-actions">
                  <span className="section-count">{foldersCount + filesCount} <strong>عنصر</strong></span>
                  {stack.length > 1 && (
                    <button type="button" className="btn btn-soft" onClick={() => navigateTo(stack.length - 2)}>
                      رجوع ↩
                    </button>
                  )}
                </div>
              </div>

              <nav className="breadcrumb-row" aria-label="مسار المجلد">
                {stack.map((step, i) => (
                  <span key={i} className="breadcrumb-item">
                    <button
                      type="button"
                      className={`breadcrumb-button ${i === stack.length - 1 ? 'active' : ''}`}
                      aria-current={i === stack.length - 1 ? 'page' : undefined}
                      onClick={() => navigateTo(i)}
                    >
                      {step.name}
                    </button>
                    {i < stack.length - 1 && <span className="breadcrumb-separator" aria-hidden="true">/</span>}
                  </span>
                ))}
              </nav>

              <div className="drive-toolbar">
                <label className="search-control">
                  <span className="search-symbol" aria-hidden="true">⌕</span>
                  <input
                    type="search"
                    className="search-input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={`ابحث في ${current.name}...`}
                    aria-label={`ابحث في ${current.name}`}
                  />
                  {search && (
                    <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="مسح البحث">
                      ×
                    </button>
                  )}
                </label>
                <div className="filter-tabs" role="tablist" aria-label="تصفية المواد">
                  {[
                    { id: 'all', label: 'الكل', count: foldersCount + filesCount },
                    { id: 'folder', label: 'المجلدات', count: foldersCount },
                    { id: 'file', label: 'الملفات', count: filesCount },
                  ].map((tab) => (
                    <button
                      type="button"
                      key={tab.id}
                      role="tab"
                      aria-selected={filterType === tab.id}
                      className={`filter-tab ${filterType === tab.id ? 'active' : ''}`}
                      onClick={() => setFilterType(tab.id)}
                    >
                      {tab.label}<span className="filter-count">{tab.count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {loading ? (
                <div className="state-panel" role="status">
                  <span className="state-icon spin-icon">◌</span>
                  <strong>جارٍ مزامنة المحاضرات</strong>
                  <p>نجهّز قائمة المواد من Drive. يمكنك متابعة تنزيلاتك المحفوظة في هذه الأثناء.</p>
                </div>
              ) : filtered.length === 0 ? (
                <div className="state-panel">
                  <span className="state-icon">⌕</span>
                  <strong>{search ? 'ما لقيناش نتيجة مطابقة' : 'لا توجد ملفات في هذا المجلد بعد'}</strong>
                  <p>{search ? 'جرّب كلمة أقصر أو غيّر نوع العناصر من خيارات التصفية.' : 'عند إضافة محاضرات للمقرر، ستظهر هنا مرتبة حسب المجلد.'}</p>
                  {search && <button type="button" className="btn btn-soft" onClick={() => setSearch('')}>مسح البحث</button>}
                </div>
              ) : (
                <div className="resource-grid">
                  {filtered.map((item, idx) => {
                    if (item.type === 'folder') {
                      const isFolderDownloading = downloadingIds[item.id];
                      return (
                        <article key={item.id || idx} className="resource-card folder-card">
                          <div className="resource-card-top">
                            <span className="resource-icon" aria-hidden="true">📁</span>
                            <span className="resource-kind">مجلد</span>
                          </div>
                          <button
                            type="button"
                            className="resource-title-button"
                            onClick={() => {
                              setStack([...stack, item]);
                              setSearch('');
                              setFilterType('all');
                            }}
                          >
                            {item.name}
                          </button>
                          <span className="resource-description">يحتوي على {(item.children || []).length} عناصر</span>
                          <div className="resource-footer">
                            <span className="folder-open-cue">فتح المجلد <span aria-hidden="true">↖</span></span>
                            <button
                              type="button"
                              className="btn btn-soft"
                              onClick={() => saveEntireFolderOffline(item)}
                              disabled={isFolderDownloading}
                            >
                              {isFolderDownloading ? 'جارٍ الحفظ...' : 'تنزيل الكل 📥'}
                            </button>
                          </div>
                        </article>
                      );
                    }

                    const meta = getFileIcon(item.name);
                    const isSaved = savedIdsSet.has(item.id);
                    const isBusy = downloadingIds[item.id];
                    const canAi = isAiSupportedFile(item.name, item.mimeType);

                    return (
                      <article key={item.id || idx} className="resource-card file-card">
                        <div className="resource-card-top">
                          <span className="resource-icon file-type" style={{ color: meta.color, background: `${meta.color}20` }} aria-hidden="true">
                            {meta.icon}
                          </span>
                          {isSaved ? <span className="offline-chip">✓ محفوظ أوفلاين</span> : <span className="resource-kind">ملف</span>}
                        </div>
                        <button type="button" className="resource-title-button" onClick={() => handleOpenFile(item, false)}>
                          {item.name}
                        </button>
                        <span className="resource-description">{meta.label} · اضغط لفتح الملف</span>
                        <div className="resource-actions">
                          {canAi && (
                            <button
                              type="button"
                              className="btn btn-icon btn-quiet"
                              onClick={() => handleSelectLectureForAi(item)}
                              title="اسأل المساعد الذكي عن هذا الملف"
                              aria-label={`اسأل المساعد الذكي عن ${item.name}`}
                            >
                              🤖
                            </button>
                          )}
                          <button type="button" className="btn btn-soft" onClick={() => handleOpenFile(item, false)}>
                            فتح 📖
                          </button>
                          <button
                            type="button"
                            className={`btn ${isSaved ? 'btn-done' : 'btn-primary'}`}
                            onClick={() => {
                              if (isSaved) setActiveTab('downloads');
                              else saveSingleFileOffline(item);
                            }}
                            disabled={isBusy}
                          >
                            {isBusy ? '⏳ جارٍ الحفظ' : isSaved ? 'في التنزيلات ✓' : 'حفظ أوفلاين'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : activeTab === 'downloads' ? (
            <section className="page-section" aria-labelledby="downloads-title">
              {!isSubscribed && renderActivationCard()}

              <div className="section-heading">
                <div className="section-heading-main">
                  <span className="section-mark" aria-hidden="true">📥</span>
                  <div>
                    <span className="section-overline">خزنتك على هذا الجهاز</span>
                    <h2 id="downloads-title">
                      {!isSubscribed
                        ? 'محاضرات الـ PDF المحفوظة'
                        : currentOfflineFolder === 'root'
                          ? 'التنزيلات المحفوظة'
                          : currentFolderObj?.name || 'مجلد محفوظ'}
                    </h2>
                    <p>
                      {isSubscribed
                        ? 'ملفاتك المحفوظة تبقى قريبة منك حتى دون اتصال.'
                        : 'يمكنك قراءة ملفات PDF التي حفظتها من المحاضرات مسبقاً.'}
                    </p>
                  </div>
                </div>
                <div className="section-heading-actions">
                  <span className="section-count">{visibleOfflineFiles.length} <strong>ملف محفوظ</strong></span>
                  {isSubscribed && currentOfflineFolder !== 'root' && (
                    <button
                      type="button"
                      className="btn btn-soft"
                      onClick={() => setCurrentOfflineFolder(currentFolderObj?.parentId || 'root')}
                    >
                      رجوع ↩
                    </button>
                  )}
                </div>
              </div>

              {isSubscribed && (
                <>
                  <nav className="breadcrumb-row download-crumbs" aria-label="مسار التنزيلات">
                    <span className="breadcrumb-item">
                      <button
                        type="button"
                        className={`breadcrumb-button ${currentOfflineFolder === 'root' ? 'active' : ''}`}
                        onClick={() => setCurrentOfflineFolder('root')}
                        aria-current={currentOfflineFolder === 'root' ? 'page' : undefined}
                      >
                        التنزيلات
                      </button>
                    </span>
                    {offlinePath.map((f, i) => (
                      <span key={f.id} className="breadcrumb-item">
                        <span className="breadcrumb-separator" aria-hidden="true">/</span>
                        <button
                          type="button"
                          className={`breadcrumb-button ${i === offlinePath.length - 1 ? 'active' : ''}`}
                          onClick={() => setCurrentOfflineFolder(f.id)}
                          aria-current={i === offlinePath.length - 1 ? 'page' : undefined}
                        >
                          {f.name}
                        </button>
                      </span>
                    ))}
                  </nav>

                  <div className="download-tools">
                    <div className="download-tools-row">
                      <div className="download-tools-copy">
                        <strong>أضف ما تحتاجه للمراجعة</strong>
                        <span>ارفع ملفاً من جهازك أو أنشئ مجلداً لتنظيم المحاضرات المحفوظة.</span>
                      </div>
                      <div className="download-tools-actions">
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          accept=".pdf,.txt,.pptx,.ppt,.docx,.doc,.xlsx,.xls,application/pdf,text/plain,audio/*,image/*,video/*"
                          onChange={handleUploadFiles}
                          style={{ display: 'none' }}
                        />
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploading}
                        >
                          {uploading ? '⏳ جارٍ الرفع...' : '＋ رفع ملف من جهازك'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-soft"
                          onClick={() => setShowNewFolderInput(!showNewFolderInput)}
                        >
                          {showNewFolderInput ? 'إلغاء' : '＋ مجلد جديد'}
                        </button>
                      </div>
                    </div>

                    {showNewFolderInput && (
                      <div className="new-folder-row">
                        <input
                          type="text"
                          className="text-input"
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleCreateCustomFolder()}
                          placeholder="اسم المجلد الجديد..."
                          autoFocus
                          aria-label="اسم المجلد الجديد"
                        />
                        <button type="button" className="btn btn-primary" onClick={handleCreateCustomFolder}>
                          إنشاء المجلد
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}

              {!isSubscribed && (
                <div className="download-intro-note">
                  <span aria-hidden="true">ⓘ</span>
                  تظهر هنا فقط ملفات PDF التي حفظتها من المحاضرات. فعّل اشتراكك لتنظيم الملفات والمجلدات.
                </div>
              )}

              {visibleOfflineFolders.length === 0 && visibleOfflineFiles.length === 0 ? (
                <div className="state-panel">
                  <span className="state-icon">📥</span>
                  <strong>{isSubscribed ? 'المجلد فاضي حالياً' : 'لا توجد ملفات PDF محفوظة من المحاضرات'}</strong>
                  <p>
                    {isSubscribed
                      ? 'ارفع ملفاً من جهازك، أو احفظ محاضرة من قسم المواد لتظهر هنا.'
                      : 'يمكنك العودة إلى قراءة ملفات PDF التي نزّلتها من المواد عند الاتصال.'}
                  </p>
                </div>
              ) : (
                <div className="resource-grid">
                  {visibleOfflineFolders.map((fld) => {
                    const countInside = savedFiles.filter((f) => f.folderId === fld.id).length;
                    const subCount = savedFolders.filter((f) => f.parentId === fld.id).length;
                    return (
                      <article key={fld.id} className="resource-card folder-card">
                        <div className="resource-card-top">
                          <span className="resource-icon" aria-hidden="true">📁</span>
                          <span className="resource-kind">مجلد محفوظ</span>
                        </div>
                        <button type="button" className="resource-title-button" onClick={() => setCurrentOfflineFolder(fld.id)}>
                          {fld.name}
                        </button>
                        <span className="resource-description">
                          {countInside} ملفات{subCount > 0 ? ` · ${subCount} مجلدات` : ''}
                        </span>
                        <div className="resource-footer">
                          <button type="button" className="btn btn-soft" onClick={() => setCurrentOfflineFolder(fld.id)}>
                            فتح المجلد ↖
                          </button>
                          <button type="button" className="btn btn-danger" onClick={() => handleDeleteOfflineFolder(fld.id)}>
                            حذف 🗑️
                          </button>
                        </div>
                      </article>
                    );
                  })}

                  {visibleOfflineFiles.map((fileObj) => {
                    const meta = fileObj.kind && AI_KIND_TAGS[fileObj.kind]
                      ? { icon: AI_KIND_TAGS[fileObj.kind].icon, color: AI_KIND_TAGS[fileObj.kind].color }
                      : getFileIcon(fileObj.name);
                    const sizeMB = fileObj.size ? (fileObj.size / (1024 * 1024)).toFixed(1) + ' MB' : '';
                    const canAi = isAiSupportedFile(fileObj.name, fileObj.mimeType);
                    const isProtectedItem = Boolean(
                      fileObj.isGithub ||
                      fileObj.aiGenerated ||
                      String(fileObj.id || '').startsWith('gh_') ||
                      String(fileObj.id || '').startsWith('ai_')
                    );

                    return (
                      <article key={fileObj.id} className="resource-card file-card">
                        <div className="resource-card-top">
                          <span className="resource-icon file-type" style={{ color: meta.color, background: `${meta.color}20` }} aria-hidden="true">
                            {meta.icon}
                          </span>
                          {fileObj.aiGenerated ? (
                            <span className="resource-kind" style={{ color: meta.color, background: `${meta.color}18` }}>
                              {fileObj.kindTag || 'نتيجة ذكية'}
                            </span>
                          ) : isProtectedItem ? (
                            <span className="resource-kind">مكتبة محمية 🔒</span>
                          ) : fileObj.uploaded ? (
                            <span className="resource-kind">مرفوع من جهازك</span>
                          ) : (
                            <span className="offline-chip">✓ محفوظ أوفلاين</span>
                          )}
                        </div>
                        <button type="button" className="resource-title-button" onClick={() => handleOpenFile(fileObj, true)}>
                          {fileObj.title || fileObj.name}
                        </button>
                        <span className="resource-description">
                          {fileObj.aiGenerated
                            ? `${new Date(fileObj.savedAt || Date.now()).toLocaleDateString('ar-EG')} · محمي داخل التطبيق`
                            : isProtectedItem
                              ? 'من المكتبة · القراءة داخل التطبيق فقط'
                              : fileObj.uploaded
                                ? 'ملف من جهازك'
                                : 'محفوظ على هذا الجهاز'}
                          {sizeMB && !fileObj.aiGenerated ? ` · ${sizeMB}` : ''}
                        </span>
                        <div className="resource-actions">
                          {isSubscribed && canAi && !fileObj.aiGenerated && (
                            <button
                              type="button"
                              className="btn btn-icon btn-quiet"
                              onClick={() => handleSelectLectureForAi(fileObj)}
                              title="اسأل الذكاء الاصطناعي"
                              aria-label={`اسأل الذكاء الاصطناعي عن ${fileObj.name}`}
                            >
                              🤖
                            </button>
                          )}
                          <button type="button" className="btn btn-soft" onClick={() => handleOpenFile(fileObj, true)}>
                            فتح 📖
                          </button>
                          {isSubscribed && (
                            <button
                              type="button"
                              className="btn btn-danger btn-icon"
                              onClick={() => handleDeleteOfflineFile(fileObj.id)}
                              aria-label={`حذف ${fileObj.name}`}
                            >
                              🗑️
                            </button>
                          )}
                        </div>
                        {isSubscribed && (sortedSavedFolders.length > 0 || fileObj.folderId !== 'root') && (
                          <label className="move-row">
                            <span>نقل إلى مجلد:</span>
                            <select
                              className="select"
                              value={fileObj.folderId}
                              onChange={(e) => handleMoveSavedFile(fileObj, e.target.value)}
                              aria-label={`نقل ${fileObj.name} إلى مجلد`}
                            >
                              <option value="root">الرئيسية (التنزيلات)</option>
                              {sortedSavedFolders.map((f) => (
                                <option key={f.id} value={f.id}>{f.name}</option>
                              ))}
                            </select>
                          </label>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : activeTab === 'library' ? (
            <section className="page-section" aria-labelledby="library-title">
              <div className="section-heading">
                <div className="section-heading-main">
                  <span className="section-mark" aria-hidden="true">📚</span>
                  <div>
                    <span className="section-overline">مراجعات وامتحانات مشتركة · قراءة محمية</span>
                    <h2 id="library-title">{currentLibrary.name}</h2>
                    <p>ملفات المراجعة التي أُضيفت للمكتبة تظهر هنا للجميع.</p>
                  </div>
                </div>
                <div className="section-heading-actions">
                  <button
                    type="button"
                    className="btn btn-soft"
                    onClick={() => loadLibraryFolder(currentLibrary, true, false)}
                    disabled={libraryLoading}
                  >
                    {libraryLoading ? '⏳ جارٍ التحديث' : 'تحديث القائمة ↻'}
                  </button>
                  {libraryStack.length > 1 && (
                    <button type="button" className="btn btn-soft" onClick={() => navigateLibraryTo(libraryStack.length - 2)}>
                      رجوع ↩
                    </button>
                  )}
                </div>
              </div>

              <nav className="breadcrumb-row" aria-label="مسار المكتبة">
                {libraryStack.map((step, i) => (
                  <span key={i} className="breadcrumb-item">
                    <button
                      type="button"
                      className={`breadcrumb-button ${i === libraryStack.length - 1 ? 'active' : ''}`}
                      aria-current={i === libraryStack.length - 1 ? 'page' : undefined}
                      onClick={() => navigateLibraryTo(i)}
                    >
                      {step.name}
                    </button>
                    {i < libraryStack.length - 1 && <span className="breadcrumb-separator" aria-hidden="true">/</span>}
                  </span>
                ))}
              </nav>

              <div className="content-toolbar">
                <label className="search-control">
                  <span className="search-symbol" aria-hidden="true">⌕</span>
                  <input
                    type="search"
                    className="search-input"
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    placeholder={`ابحث داخل ${currentLibrary.name}...`}
                    aria-label={`ابحث داخل ${currentLibrary.name}`}
                  />
                  {librarySearch && (
                    <button type="button" className="search-clear" onClick={() => setLibrarySearch('')} aria-label="مسح البحث">×</button>
                  )}
                </label>
              </div>

              {libraryLoading ? (
                <div className="state-panel" role="status">
                  <span className="state-icon spin-icon">◌</span>
                  <strong>جارٍ تحميل المكتبة</strong>
                  <p>يتم تجهيز ملفات المراجعة والامتحانات.</p>
                </div>
              ) : filteredLibraryItems.length === 0 ? (
                <div className="state-panel">
                  <span className="state-icon">📚</span>
                  <strong>لا توجد ملفات أو مجلدات هنا حالياً</strong>
                  <p>
                    {libraryError || 'أي ملف PDF أو مجلد يُضاف داخل مكتبة المراجعات سيظهر هنا تلقائياً.'}
                  </p>
                </div>
              ) : (
                <div className="resource-grid">
                  {filteredLibraryItems.map((item) => {
                    if (item.type === 'folder') {
                      return (
                        <article key={item.id} className="resource-card folder-card">
                          <div className="resource-card-top">
                            <span className="resource-icon" aria-hidden="true">📁</span>
                            <span className="resource-kind">مجلد مراجعات</span>
                          </div>
                          <button
                            type="button"
                            className="resource-title-button"
                            onClick={() => {
                              setLibrarySearch('');
                              loadLibraryFolder(item, false, true);
                            }}
                          >
                            {item.name}
                          </button>
                          <span className="resource-description">افتح المجلد لمشاهدة محتواه</span>
                          <div className="resource-footer">
                            <button
                              type="button"
                              className="btn btn-soft"
                              onClick={() => {
                                setLibrarySearch('');
                                loadLibraryFolder(item, false, true);
                              }}
                            >
                              فتح المجلد ↖
                            </button>
                          </div>
                        </article>
                      );
                    }

                    const isSaved = savedIdsSet.has(item.id);
                    const isBusy = downloadingIds[item.id];
                    const sizeMB = item.size ? (item.size / (1024 * 1024)).toFixed(1) + ' MB' : 'ملف PDF';

                    return (
                      <article key={item.id} className="resource-card file-card">
                        <div className="resource-card-top">
                          <span className="resource-icon file-type" style={{ color: '#c16d5f', background: 'rgba(193,109,95,0.13)' }} aria-hidden="true">📕</span>
                          {isSaved ? <span className="offline-chip">✓ محفوظ أوفلاين</span> : <span className="resource-kind">PDF · محمي 🔒</span>}
                        </div>
                        <button type="button" className="resource-title-button" onClick={() => handleOpenGithubFile(item)}>
                          {item.name}
                        </button>
                        <span className="resource-description">{sizeMB} · للقراءة داخل التطبيق فقط</span>
                        <div className="resource-actions">
                          <button
                            type="button"
                            className="btn btn-icon btn-quiet"
                            onClick={() => handleSelectLectureForAi(item)}
                            title="اسأل المساعد الذكي عن هذا الملف"
                            aria-label={`اسأل المساعد الذكي عن ${item.name}`}
                          >
                            🤖
                          </button>
                          <button type="button" className="btn btn-soft" onClick={() => handleOpenGithubFile(item)}>
                            فتح داخل التطبيق
                          </button>
                          <button
                            type="button"
                            className={`btn ${isSaved ? 'btn-done' : 'btn-primary'}`}
                            onClick={() => {
                              if (isSaved) setActiveTab('downloads');
                              else saveGithubFileOffline(item);
                            }}
                            disabled={isBusy}
                          >
                            {isBusy ? '⏳ جارٍ الحفظ' : isSaved ? 'في التنزيلات ✓' : 'حفظ أوفلاين'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : activeTab === 'videos' ? (
            <section className="page-section" aria-labelledby="videos-title">
              <div className="section-heading">
                <div className="section-heading-main">
                  <span className="section-mark" aria-hidden="true">🎬</span>
                  <div>
                    <span className="section-overline">مكتبة الشروحات المرئية</span>
                    <h2 id="videos-title">{currentVideos.name}</h2>
                    <p>انتقل بين المواد وافتح شرح الفيديو مباشرة.</p>
                  </div>
                </div>
                <div className="section-heading-actions">
                  <button
                    type="button"
                    className="btn btn-soft"
                    onClick={() => loadVideosFolder(currentVideos, true, false)}
                    disabled={videosLoading}
                  >
                    {videosLoading ? '⏳ جارٍ التحديث' : 'تحديث القائمة ↻'}
                  </button>
                  {videosStack.length > 1 && (
                    <button type="button" className="btn btn-soft" onClick={() => navigateVideosTo(videosStack.length - 2)}>
                      رجوع ↩
                    </button>
                  )}
                </div>
              </div>

              <nav className="breadcrumb-row" aria-label="مسار الفيديوهات">
                {videosStack.map((step, i) => (
                  <span key={i} className="breadcrumb-item">
                    <button
                      type="button"
                      className={`breadcrumb-button ${i === videosStack.length - 1 ? 'active' : ''}`}
                      aria-current={i === videosStack.length - 1 ? 'page' : undefined}
                      onClick={() => navigateVideosTo(i)}
                    >
                      {step.name}
                    </button>
                    {i < videosStack.length - 1 && <span className="breadcrumb-separator" aria-hidden="true">/</span>}
                  </span>
                ))}
              </nav>

              <div className="content-toolbar">
                <label className="search-control">
                  <span className="search-symbol" aria-hidden="true">⌕</span>
                  <input
                    type="search"
                    className="search-input"
                    value={videosSearch}
                    onChange={(e) => setVideosSearch(e.target.value)}
                    placeholder={`ابحث داخل ${currentVideos.name}...`}
                    aria-label={`ابحث داخل ${currentVideos.name}`}
                  />
                  {videosSearch && (
                    <button type="button" className="search-clear" onClick={() => setVideosSearch('')} aria-label="مسح البحث">×</button>
                  )}
                </label>
              </div>

              {videosLoading ? (
                <div className="state-panel" role="status">
                  <span className="state-icon spin-icon">◌</span>
                  <strong>جارٍ تحميل الفيديوهات</strong>
                  <p>نجهّز قائمة الشروحات.</p>
                </div>
              ) : filteredVideosItems.length === 0 ? (
                <div className="state-panel">
                  <span className="state-icon">🎬</span>
                  <strong>لا توجد فيديوهات أو مجلدات هنا حالياً</strong>
                  <p>{videosError || 'أي مادة أو ترم يضاف هنا سيظهر تلقائياً.'}</p>
                </div>
              ) : (
                <div className="resource-grid">
                  {filteredVideosItems.map((item) => {
                    if (item.type === 'folder') {
                      return (
                        <article key={item.id} className="resource-card folder-card">
                          <div className="resource-card-top">
                            <span className="resource-icon" aria-hidden="true">📁</span>
                            <span className="resource-kind">مجلد فيديوهات</span>
                          </div>
                          <button
                            type="button"
                            className="resource-title-button"
                            onClick={() => {
                              setVideosSearch('');
                              loadVideosFolder(item, false, true);
                            }}
                          >
                            {item.name}
                          </button>
                          <span className="resource-description">افتح المجلد لاستعراض الشروحات</span>
                          <div className="resource-footer">
                            <button
                              type="button"
                              className="btn btn-soft"
                              onClick={() => {
                                setVideosSearch('');
                                loadVideosFolder(item, false, true);
                              }}
                            >
                              فتح المجلد ↖
                            </button>
                          </div>
                        </article>
                      );
                    }

                    return (
                      <article key={item.id} className="resource-card file-card">
                        <div className="resource-card-top">
                          <span className="resource-icon video-type" aria-hidden="true">▶</span>
                          <span className="resource-kind">شرح فيديو</span>
                        </div>
                        <button
                          type="button"
                          className="resource-title-button"
                          onClick={() => item.url && window.open(item.url, '_blank', 'noopener,noreferrer')}
                        >
                          {item.name}
                        </button>
                        <span className="resource-description">{item.subtitle}</span>
                        <div className="resource-footer">
                          <span className="folder-open-cue">يفتح في YouTube ↗</span>
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => item.url && window.open(item.url, '_blank', 'noopener,noreferrer')}
                          >
                            مشاهدة 🎬
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <section className="page-section" aria-labelledby="ai-title">
              <div className="section-heading">
                <div className="section-heading-main">
                  <span className="section-mark" aria-hidden="true">✦</span>
                  <div>
                    <span className="section-overline">مساعد المذاكرة الذكي</span>
                    <h2 id="ai-title">حوّل محاضرتك إلى فهم وخطة مراجعة</h2>
                    <p>اختر ملفاً، ثم اطلب ملخصاً أو شرحاً أو اختباراً قصيراً.</p>
                  </div>
                </div>
                <span className="ai-heading-count">{remainingQuestions} من {DAILY_AI_LIMIT} أسئلة مخصصة اليوم</span>
              </div>

              <div className="ai-layout">
                <aside className="ai-panel" aria-label="اختيار ملف للمساعد الذكي">
                  <div className="ai-panel-head">
                    <div>
                      <span>مصادر المذاكرة</span>
                      <h3>اختر ملفاً للدراسة</h3>
                    </div>
                    <span className="ai-panel-counter">{aiCandidates.length}</span>
                  </div>

                  <div className="ai-source-tabs" role="tablist" aria-label="مصدر الملفات">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={aiSourceTab === 'drive'}
                      className={`ai-source-tab ${aiSourceTab === 'drive' ? 'active' : ''}`}
                      onClick={() => setAiSourceTab('drive')}
                    >
                      مواد الدرايف · {allDriveAiFiles.length}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={aiSourceTab === 'downloads'}
                      className={`ai-source-tab ${aiSourceTab === 'downloads' ? 'active' : ''}`}
                      onClick={() => setAiSourceTab('downloads')}
                    >
                      التنزيلات · {allOfflineAiFiles.length}
                    </button>
                  </div>

                  <label className="search-control ai-panel-search">
                    <span className="search-symbol" aria-hidden="true">⌕</span>
                    <input
                      type="search"
                      className="search-input"
                      value={aiSearch}
                      onChange={(e) => setAiSearch(e.target.value)}
                      placeholder="ابحث باسم المحاضرة..."
                      aria-label="ابحث عن ملف للمساعد الذكي"
                    />
                    {aiSearch && (
                      <button type="button" className="search-clear" onClick={() => setAiSearch('')} aria-label="مسح البحث">×</button>
                    )}
                  </label>

                  {aiCandidates.length === 0 ? (
                    <div className="ai-panel-empty">
                      <span aria-hidden="true">📄</span>
                      <strong>لا توجد ملفات مدعومة هنا</strong>
                      <p>
                        {aiSourceTab === 'downloads'
                          ? 'ارفع أو احفظ ملف PDF أو PowerPoint أو Word أو Excel ليظهر هنا.'
                          : 'تحقق من اتصال الإنترنت أو اختر ملفاً محفوظاً من التنزيلات.'}
                      </p>
                    </div>
                  ) : (
                    <div className="ai-candidate-list">
                      {aiCandidates.map((item, idx) => {
                        const meta = getFileIcon(item.name);
                        const selected = Boolean(aiSelectedLecture && aiSelectedLecture.id === item.id);
                        return (
                          <button
                            type="button"
                            key={item.id || idx}
                            className={`ai-candidate ${selected ? 'active' : ''}`}
                            onClick={() => handleSelectLectureForAi(item)}
                            aria-pressed={selected}
                          >
                            <span className="ai-candidate-icon" style={{ color: meta.color, background: `${meta.color}20` }} aria-hidden="true">
                              {meta.icon}
                            </span>
                            <span className="ai-candidate-copy">
                              <strong>{item.name}</strong>
                              <span>{item.folderPath || (item.uploaded ? 'مرفوع من جهازك' : 'محفوظ أوفلاين')}</span>
                            </span>
                            <span className="ai-candidate-action">{selected ? 'محدد ✓' : 'اختيار'}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </aside>

                <div className="ai-workspace">
                  {!aiSelectedLecture ? (
                    <div className="ai-welcome">
                      <span className="ai-welcome-mark" aria-hidden="true">✦</span>
                      <small>مساحة المذاكرة الذكية</small>
                      <h3>ابدأ من ملف، والباقي علينا.</h3>
                      <p>
                        اختر محاضرة من القائمة. يقرأ دفتري محتواها، ثم يجهّز لك ملخصاً أو شرحاً أو أسئلة تدريبية. يمكنك أيضاً كتابة سؤالك الخاص أو متابعة العمل في ChatGPT وGemini.
                      </p>
                      <div className="ai-welcome-steps" aria-label="خطوات استخدام المساعد">
                        <span>اختيار ملف</span>
                        <span>قراءة المحتوى</span>
                        <span>مراجعة ذكية</span>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="ai-selected-card">
                        <div className="ai-selected-copy">
                          <span className="resource-icon" aria-hidden="true">📘</span>
                          <div>
                            <span>الملف المحدد</span>
                            <strong>{aiSelectedLecture.name}</strong>
                            <small>{aiSelectedLecture.folderPath || (aiSelectedLecture.uploaded ? 'مرفوع من جهازك' : 'مصدر محفوظ')}</small>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-soft"
                          onClick={() => {
                            setAiSelectedLecture(null);
                            setAiExtractedText('');
                            setAiResponse('');
                            setAiResultAction('');
                          }}
                        >
                          تغيير الملف ↩
                        </button>
                      </div>

                      {aiExtracting ? (
                        <div className="ai-read-status" role="status">
                          <span className="spin-icon" aria-hidden="true">◌</span>
                          <span>جارٍ استخراج النص من الملف وتجهيزه للمراجعة...</span>
                        </div>
                      ) : aiExtractedText ? (
                        <div className="ai-read-status success">
                          <span aria-hidden="true">✓</span>
                          <span>تمت قراءة {aiExtractedText.length.toLocaleString('ar-EG')} حرفاً — الملف جاهز.</span>
                        </div>
                      ) : (
                        <div className="ai-read-status warn">
                          <span aria-hidden="true">!</span>
                          <span>تعذر استخراج نص من الملف. جرّب ملفاً نصياً أو PDF قابلاً للبحث.</span>
                        </div>
                      )}

                      <div className="ai-block">
                        <div className="ai-block-head">
                          <strong>أوامر جاهزة للملف</strong>
                          <span>النتائج قابلة للحفظ في التنزيلات</span>
                        </div>
                        <div className="ai-actions-grid">
                          {[
                            { id: 'summary', icon: '📝', label: 'ملخص شامل' },
                            { id: 'explain', icon: '💡', label: 'شرح مبسط' },
                            { id: 'quiz', icon: '❓', label: 'كويز سريع' },
                            { id: 'exam', icon: '📋', label: 'امتحان متوقع' },
                          ].map((btn) => (
                            <button
                              type="button"
                              key={btn.id}
                              className={`ai-action-btn ${aiActiveAction === btn.id ? 'active' : ''}`}
                              onClick={() => handleRunAiAction(btn.id)}
                              disabled={aiExtracting || aiGenerating || !aiExtractedText}
                            >
                              <span aria-hidden="true">{btn.icon}</span>
                              <span>{btn.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="ai-block">
                        <div className="ai-block-head">
                          <strong>اسأل سؤالاً عن الملف</strong>
                          <span className={`daily-limit-badge ${remainingQuestions <= 0 ? 'limit' : ''}`}>
                            متبقي {remainingQuestions} من {DAILY_AI_LIMIT}
                          </span>
                        </div>
                        <textarea
                          className="ai-question-textarea"
                          value={aiCustomQuestion}
                          onChange={(e) => setAiCustomQuestion(e.target.value)}
                          placeholder="مثال: وضّح لي الفرق بين المفهومين في الصفحة الخامسة..."
                          disabled={aiExtracting || aiGenerating || !aiExtractedText}
                          aria-label="اكتب سؤالك عن المحاضرة"
                        />
                        <button
                          type="button"
                          className="cta primary ai-submit"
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
                            <><span className="spin-icon">◌</span> جارٍ تجهيز الإجابة...</>
                          ) : remainingQuestions <= 0 ? (
                            'انتهت أسئلتك الخمسة اليوم — تابع عبر ChatGPT أو Gemini'
                          ) : (
                            'إرسال السؤال ✦'
                          )}
                        </button>
                      </div>

                      <div className="ai-block">
                        <div className="ai-block-head">
                          <strong>تابع من خارج دفتري</strong>
                          <span>ننسخ محتوى المحاضرة قبل فتح الخدمة</span>
                        </div>
                        <div className="ext-ai-grid">
                          <button
                            type="button"
                            className="btn btn-soft"
                            onClick={() => handleOpenExternalAi('chatgpt')}
                            disabled={!aiExtractedText}
                          >
                            📋 متابعة في ChatGPT
                          </button>
                          <button
                            type="button"
                            className="btn btn-soft"
                            onClick={() => handleOpenExternalAi('gemini')}
                            disabled={!aiExtractedText}
                          >
                            ✨ متابعة في Gemini
                          </button>
                        </div>
                      </div>

                      {aiGenerating && (
                        <div className="ai-generating" role="status">
                          <span className="spin-icon" aria-hidden="true">◌</span>
                          <span>المساعد يراجع الملف ويجهّز الرد...</span>
                        </div>
                      )}

                      {!aiGenerating && aiResponse && (
                        <div
                          className="ai-result-card no-select"
                          onCopy={(e) => e.preventDefault()}
                          onCut={(e) => e.preventDefault()}
                          onContextMenu={(e) => e.preventDefault()}
                        >
                          <SecurityWatermark label={subData?.code || 'دفتري'} />
                          <div className="ai-result-head">
                            <div>
                              <strong>ملاحظات المساعد</strong>
                              <div className="ai-result-badge">
                                {aiWasCached ? '⚡ جاهز من الدفعة' : '✦ تم التوليد الآن'} · محمي 🔒
                              </div>
                            </div>
                            {AI_ACTION_LABELS[aiResultAction] && (
                              <button type="button" className="btn btn-done" onClick={handleSaveAiResult}>
                                حفظ في التنزيلات 💾
                              </button>
                            )}
                          </div>
                          <FormattedAiContent content={aiResponse} />
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </section>
          )}

          <footer className="copyright-footer">
            جميع حقوق الطبع والنشر محفوظة © <strong>مهندس/ أحمد حسين علي</strong>
          </footer>
        </main>

        <nav className="bottom-nav" aria-label="التنقل الرئيسي">
          <button
            type="button"
            className={`nav-btn ${activeTab === 'drive' ? 'active' : ''}`}
            onClick={() => setActiveTab('drive')}
            aria-current={activeTab === 'drive' ? 'page' : undefined}
          >
            <span className="nav-icon" aria-hidden="true">☁️</span>
            <span className="nav-label">المواد</span>
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === 'downloads' ? 'active' : ''}`}
            onClick={() => setActiveTab('downloads')}
            aria-current={activeTab === 'downloads' ? 'page' : undefined}
          >
            <span className="nav-icon" aria-hidden="true">📥</span>
            <span className="nav-label">التنزيلات</span>
            {savedFiles.length > 0 && <span className="nav-count">{savedFiles.length}</span>}
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === 'library' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('library');
              if (isSubscribed && libraryStack[libraryStack.length - 1]?.items?.length === 0) {
                const target = libraryStack[libraryStack.length - 1] || { name: 'المكتبة', path: 'pdfs' };
                loadLibraryFolder({ name: target.name, path: target.path }, false, false);
              }
            }}
            aria-current={activeTab === 'library' ? 'page' : undefined}
          >
            <span className="nav-icon" aria-hidden="true">📚</span>
            <span className="nav-label">المكتبة</span>
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === 'videos' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('videos');
              if (isSubscribed && videosStack[videosStack.length - 1]?.items?.length === 0) {
                const target = videosStack[videosStack.length - 1] || { name: 'الفيديوهات', path: 'pdfs' };
                loadVideosFolder({ name: target.name, path: target.path }, false, false);
              }
            }}
            aria-current={activeTab === 'videos' ? 'page' : undefined}
          >
            <span className="nav-icon" aria-hidden="true">🎬</span>
            <span className="nav-label">فيديوهات</span>
          </button>
          <button
            type="button"
            className={`nav-btn ${activeTab === 'ai' ? 'active' : ''}`}
            onClick={() => setActiveTab('ai')}
            aria-current={activeTab === 'ai' ? 'page' : undefined}
          >
            <span className="nav-icon" aria-hidden="true">✦</span>
            <span className="nav-label">المساعد الذكي</span>
          </button>
        </nav>
      </div>
    </>
  );
}
