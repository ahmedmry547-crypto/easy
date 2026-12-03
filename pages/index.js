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

// ===== مُنسّق ردود المساعد الذكي (يحول Markdown لعناوين وجداول وصناديق منظمة) =====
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

      // 3. عناوين # / ## / ###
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

      // 4. جداول Markdown
      if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const headers = parseTableRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(parseTableRow(lines[i]));
          i++;
        }
        out.push({ type: 'table', headers, rows });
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
        if (blk.type === 'table') {
          return (
            <div key={idx} className="md-table-wrap">
              <table className="md-table">
                <thead>
                  <tr>
                    {blk.headers.map((h, hIdx) => (
                      <th key={hIdx} dir="auto">
                        {renderInlineMarkdown(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {blk.rows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {blk.headers.map((_, cIdx) => (
                        <td key={cIdx} dir="auto">
                          {renderInlineMarkdown(row[cIdx] || '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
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
          <FormattedAiContent content="{cleanedAiText}"/>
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
          cMapUrl: '[https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/](https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/)',
          cMapPacked: true,
          standardFontDataUrl: '[https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/standard_fonts/](https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/standard_fonts/)',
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

  // حالة الاشتراك الفردي المرتبط بجهاز واحد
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

  // حالات قسم المكتبة (GitHub PDFs)
  const [libraryStack, setLibraryStack] = useState([{ name: 'المكتبة', path: 'pdfs', items: [] }]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryError, setLibraryError] = useState('');

  // حالات قسم الفيديوهات (GitHub links.json)
  const [videosStack, setVideosStack] = useState([{ name: 'الفيديوهات', path: 'pdfs', items: [] }]);
  const [videosLoading, setVideosLoading] = useState(false);
  const [videosSearch, setVideosSearch] = useState('');
  const [videosError, setVideosError] = useState('');

  // حالات قسم الذكاء الاصطناعي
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

  // تحديد هل الشاشة الحالية تعرض محتوى محمي (ملف مكتبة أو نتيجة مساعد ذكي)
  const isProtectedFile = Boolean(activeFile && (activeFile.isGithub || activeFile.aiGenerated));
  const isProtectedScreen = Boolean(isProtectedFile || (activeTab === 'ai' && aiResponse));

  // ===== نظام التعتيم ومنع التصوير والنسخ =====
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
        } catch (err) {}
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
    } catch (e) {}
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
    } catch (e) {}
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

  // ===== دوال قسم المكتبة (GitHub PDFs فقط) =====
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
      } catch (e) {}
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
      } catch (e) {}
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
      } catch (e) {}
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

  // ===== دوال قسم الفيديوهات (GitHub links.json) =====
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
      } catch (e) {}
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
      } catch (e) {}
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
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }

    loadExternalScript('[https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js').catch](https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js').catch)(() => {});
    loadExternalScript('[https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js').catch](https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js').catch)(() => {});
    loadExternalScript('[https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js').catch](https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js').catch)(() => {});
    loadExternalScript('[https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js').catch](https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js').catch)(() => {});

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
    } catch (e) {}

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
            } catch (e) {}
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
            } catch (e) {}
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
    } catch (e) {}
  }, [dark]);

  useEffect(() => {
    try {
      localStorage.setItem('daftary_active_tab', activeTab);
    } catch (e) {}
  }, [activeTab]);

  useEffect(() => {
    if (!pathRestoredRef.current) return;
    try {
      localStorage.setItem('daftary_drive_path', JSON.stringify(stack.map((s) => s.name)));
    } catch (e) {}
  }, [stack]);

  useEffect(() => {
    if (!pathRestoredRef.current) return;
    try {
      localStorage.setItem('daftary_offline_folder', currentOfflineFolder);
    } catch (e) {}
  }, [currentOfflineFolder]);

  useEffect(() => {
    if (!pathRestoredRef.current) return;
    try {
      localStorage.setItem(
        'daftary_library_path',
        JSON.stringify(libraryStack.map((s) => ({ name: s.name, path: s.path })))
      );
    } catch (e) {}
  }, [libraryStack]);

  useEffect(() => {
    if (!pathRestoredRef.current) return;
    try {
      localStorage.setItem(
        'daftary_videos_path',
        JSON.stringify(videosStack.map((s) => ({ name: s.name, path: s.path })))
      );
    } catch (e) {}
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
          } catch (e) {}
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

    // منع تنزيل ملفات المكتبة أو نتائج المساعد الذكي على الهاتف نهائياً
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

  // ===== دوال قسم الذكاء الاصطناعي (PDF / PPTX / DOCX / XLSX / TXT) =====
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

    const url = target === 'chatgpt' ? '[https://chatgpt.com/](https://chatgpt.com/)' : '[https://gemini.google.com/app](https://gemini.google.com/app)';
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

  // ===== زرار الرجوع بتاع الجهاز (Back) =====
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
        <meta name="theme-color" content={dark ? '#070a18' : '#f3f4fb'} />
        <link rel="manifest" href="/manifest.json" />
        <link
          href="[https://fonts.googleapis.com/css2?family=Cairo:wght@500;600;700;800;900&display=swap](https://fonts.googleapis.com/css2?family=Cairo:wght@500;600;700;800;900&display=swap)"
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
          background: #070a18;
        }
        body {
          font-family: 'Cairo', sans-serif;
          overflow-x: hidden;
        }
        button {
          font-family: inherit;
        }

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

        .app {
          --bg: #070a18;
          --bg-glow-1: rgba(124, 58, 237, 0.22);
          --bg-glow-2: rgba(6, 182, 212, 0.16);
          --surface: rgba(255, 255, 255, 0.05);
          --surface-hover: rgba(255, 255, 255, 0.085);
          --solid: #11162e;
          --border: rgba(255, 255, 255, 0.09);
          --text: #f4f6ff;
          --sub: #8f9bc4;
          --accent: #a78bfa;
          --accent-soft: rgba(167, 139, 250, 0.16);
          --grad: linear-gradient(135deg, #7c3aed 0%, #06b6d4 100%);
          --ok: #34d399;
          --ok-soft: rgba(52, 211, 153, 0.15);
          --danger: #fb7185;
          --danger-soft: rgba(251, 113, 133, 0.15);
          --warn: #fbbf24;
          --shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
          --header-bg: rgba(7, 10, 24, 0.78);
          --nav-bg: rgba(17, 22, 46, 0.86);
        }
        .app[data-theme='light'] {
          --bg: #f3f4fb;
          --bg-glow-1: rgba(124, 58, 237, 0.12);
          --bg-glow-2: rgba(6, 182, 212, 0.1);
          --surface: #ffffff;
          --surface-hover: #f8f7ff;
          --solid: #ffffff;
          --border: #e4e6f3;
          --text: #141833;
          --sub: #6b7194;
          --accent: #6d28d9;
          --accent-soft: rgba(109, 40, 217, 0.1);
          --ok: #059669;
          --ok-soft: rgba(5, 150, 105, 0.12);
          --danger: #e11d48;
          --danger-soft: rgba(225, 29, 72, 0.1);
          --warn: #d97706;
          --shadow: 0 8px 24px rgba(60, 50, 120, 0.1);
          --header-bg: rgba(243, 244, 251, 0.82);
          --nav-bg: rgba(255, 255, 255, 0.9);
        }

        .app {
          position: relative;
          min-height: 100vh;
          padding-bottom: 108px;
          color: var(--text);
          background: radial-gradient(900px 420px at 100% -10%, var(--bg-glow-1), transparent 60%),
            radial-gradient(800px 420px at -10% 10%, var(--bg-glow-2), transparent 60%), var(--bg);
          transition: background-color 0.25s ease, color 0.25s ease;
        }

        /* خلفية حقوق الملكية الخفيفة */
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
          font-weight: 900;
          font-size: 16px;
          text-align: center;
          user-select: none;
        }
        .app[data-theme='light'] .bg-copyright {
          opacity: 0.055;
        }

        .copyright-footer {
          margin-top: 28px;
          padding: 12px 16px;
          border-radius: 16px;
          border: 1px dashed var(--border);
          background: var(--surface);
          text-align: center;
          font-size: 12px;
          font-weight: 800;
          color: var(--sub);
          line-height: 1.7;
        }
        .copyright-footer strong {
          color: var(--accent);
        }

        /* العلامة المائية الأمنية للمكتبة والمساعد الذكي */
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
          font-weight: 900;
          color: #94a3b8;
          letter-spacing: 1px;
        }

        /* شاشة التعتيم الأسود عند محاولة التصوير أو الخروج */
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

        @keyframes fadeSlideUp {
          from {
            opacity: 0;
            transform: translateY(12px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        @keyframes toastPopIn {
          from {
            opacity: 0;
            transform: translate(-50%, -44%) scale(0.92);
          }
          to {
            opacity: 1;
            transform: translate(-50%, -50%) scale(1);
          }
        }
        @keyframes toastFadeOut {
          from {
            opacity: 1;
            transform: translate(-50%, -50%) scale(1);
          }
          to {
            opacity: 0;
            transform: translate(-50%, -56%) scale(0.95);
          }
        }
        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }
        .animate-item {
          animation: fadeSlideUp 0.3s ease both;
        }
        .spin-icon {
          display: inline-block;
          animation: spin 0.9s linear infinite;
        }

        /* Header */
        .header {
          position: sticky;
          top: 0;
          z-index: 30;
          background: var(--header-bg);
          backdrop-filter: blur(16px);
          -webkit-backdrop-filter: blur(16px);
          border-bottom: 1px solid var(--border);
          padding: 12px 16px;
        }
        .header-row {
          max-width: 700px;
          margin: 0 auto;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
        }
        .brand {
          display: flex;
          align-items: center;
          gap: 12px;
          cursor: pointer;
        }
        .logo {
          width: 46px;
          height: 46px;
          border-radius: 16px;
          background: var(--grad);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 23px;
          box-shadow: 0 8px 22px rgba(124, 58, 237, 0.4);
        }
        .brand h1 {
          font-size: 21px;
          font-weight: 900;
          letter-spacing: -0.3px;
        }
        .brand p {
          font-size: 11px;
          color: var(--sub);
          font-weight: 600;
        }
        .badge {
          font-size: 10px;
          padding: 2px 9px;
          border-radius: 999px;
          font-weight: 800;
        }
        .round-btn {
          width: 40px;
          height: 40px;
          border-radius: 50%;
          border: 1px solid var(--border);
          background: var(--surface);
          color: var(--text);
          font-size: 16px;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: transform 0.15s ease, background 0.2s ease;
        }
        .round-btn:active,
        .pill-btn:active,
        .chip:active {
          transform: scale(0.94);
        }

        .main {
          position: relative;
          z-index: 1;
          max-width: 700px;
          margin: 18px auto;
          padding: 0 16px;
        }

        /* Lock / Subscription Card */
        .lock-card {
          padding: 20px;
          margin-bottom: 16px;
          position: relative;
          overflow: hidden;
        }
        .lock-card::before {
          content: '';
          position: absolute;
          inset: 0 auto auto 0;
          width: 100%;
          height: 3px;
          background: var(--grad);
        }
        .lock-badge {
          display: inline-block;
          font-size: 11px;
          font-weight: 800;
          padding: 4px 11px;
          border-radius: 999px;
          background: var(--danger-soft);
          color: var(--danger);
          margin-bottom: 10px;
        }
        .lock-card h2 {
          font-size: 18px;
          font-weight: 900;
          margin-bottom: 8px;
        }
        .lock-desc {
          font-size: 13px;
          color: var(--sub);
          line-height: 1.75;
          margin-bottom: 14px;
        }
        .code-form {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
        }
        .code-input {
          flex: 1;
          min-width: 210px;
          text-transform: uppercase;
          font-weight: 800;
          letter-spacing: 0.8px;
        }
        .code-error {
          margin-top: 10px;
          padding: 10px 13px;
          border-radius: 14px;
          background: var(--danger-soft);
          color: var(--danger);
          font-size: 12.5px;
          font-weight: 800;
        }

        /* Cards */
        .card {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 22px;
          box-shadow: var(--shadow);
        }
        .hero {
          padding: 18px;
          margin-bottom: 14px;
          position: relative;
          overflow: hidden;
        }
        .hero::before {
          content: '';
          position: absolute;
          inset: 0 auto auto 0;
          width: 100%;
          height: 3px;
          background: var(--grad);
        }
        .hero-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          margin-bottom: 12px;
        }
        .eyebrow {
          font-size: 11px;
          font-weight: 800;
          color: var(--accent);
        }
        .hero h2 {
          font-size: 20px;
          font-weight: 900;
          margin-top: 2px;
        }
        .crumbs {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 4px;
          font-size: 12px;
        }
        .crumb {
          background: transparent;
          color: var(--sub);
          border: none;
          padding: 4px 10px;
          border-radius: 999px;
          font-weight: 700;
          cursor: pointer;
        }
        .crumb.active {
          background: var(--accent-soft);
          color: var(--accent);
        }

        .pill-btn {
          padding: 8px 15px;
          border-radius: 999px;
          border: 1px solid var(--border);
          background: var(--surface);
          color: var(--text);
          font-weight: 800;
          font-size: 12px;
          cursor: pointer;
          white-space: nowrap;
          transition: transform 0.15s ease;
        }
        .pill-btn.soft {
          background: var(--accent-soft);
          border-color: transparent;
          color: var(--accent);
        }
        .pill-btn.ok {
          background: var(--ok-soft);
          border-color: transparent;
          color: var(--ok);
        }
        .pill-btn.danger {
          background: var(--danger-soft);
          border-color: transparent;
          color: var(--danger);
        }
        .pill-btn:disabled {
          opacity: 0.6;
        }

        .chips {
          display: flex;
          gap: 8px;
          margin-bottom: 12px;
          overflow-x: auto;
          padding-bottom: 2px;
        }
        .chip {
          padding: 8px 17px;
          border-radius: 999px;
          border: 1px solid var(--border);
          background: var(--surface);
          color: var(--sub);
          font-weight: 800;
          font-size: 12px;
          cursor: pointer;
          white-space: nowrap;
          transition: transform 0.15s ease;
        }
        .chip.active {
          background: var(--grad);
          color: #fff;
          border-color: transparent;
          box-shadow: 0 6px 16px rgba(124, 58, 237, 0.35);
        }

        .search {
          width: 100%;
          padding: 13px 17px;
          border-radius: 16px;
          border: 1px solid var(--border);
          background: var(--surface);
          color: var(--text);
          font-family: inherit;
          font-size: 14px;
          outline: none;
          margin-bottom: 16px;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }
        .search:focus {
          border-color: var(--accent);
          box-shadow: 0 0 0 4px var(--accent-soft);
        }
        .search::placeholder {
          color: var(--sub);
        }

        .list {
          display: flex;
          flex-direction: column;
          gap: 11px;
        }
        .item {
          padding: 13px 15px;
          border-radius: 20px;
          background: var(--surface);
          border: 1px solid var(--border);
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          transition: transform 0.2s ease, border-color 0.2s ease, background 0.2s ease;
        }
        .item:hover {
          transform: translateY(-2px);
          border-color: var(--accent);
          background: var(--surface-hover);
        }
        .item.saved {
          border-color: var(--ok);
        }
        .item-col {
          flex-direction: column;
          align-items: stretch;
        }
        .item-main {
          display: flex;
          align-items: center;
          gap: 13px;
          flex: 1;
          min-width: 0;
          cursor: pointer;
        }
        .icon-box {
          width: 48px;
          height: 48px;
          border-radius: 16px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 23px;
          flex-shrink: 0;
        }
        .item-title {
          font-weight: 800;
          font-size: 14.5px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .item-sub {
          font-size: 11.5px;
          color: var(--sub);
          margin-top: 2px;
        }
        .item-actions {
          display: flex;
          gap: 6px;
          flex-shrink: 0;
        }

        .empty {
          text-align: center;
          padding: 46px 20px;
          color: var(--sub);
        }
        .empty .big {
          font-size: 40px;
          margin-bottom: 8px;
        }
        .empty .t {
          font-size: 16px;
          font-weight: 800;
          color: var(--text);
          margin-bottom: 6px;
        }

        /* Downloads hero actions */
        .actions-grid {
          display: grid;
          grid-template-columns: 1.4fr 1fr;
          gap: 10px;
          margin-top: 14px;
        }
        .cta {
          padding: 13px 14px;
          border-radius: 16px;
          border: none;
          font-weight: 900;
          font-size: 13px;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          transition: transform 0.15s ease;
        }
        .cta:active {
          transform: scale(0.96);
        }
        .cta.primary {
          background: var(--grad);
          color: #fff;
          box-shadow: 0 10px 22px rgba(124, 58, 237, 0.38);
        }
        .cta.secondary {
          background: var(--accent-soft);
          color: var(--accent);
        }
        .cta:disabled {
          opacity: 0.7;
        }
        .new-folder-row {
          display: flex;
          gap: 8px;
          margin-top: 12px;
        }
        .text-input {
          flex: 1;
          padding: 11px 14px;
          border-radius: 13px;
          border: 1px solid var(--border);
          background: var(--surface);
          color: var(--text);
          font-family: inherit;
          font-size: 13px;
          outline: none;
        }
        .text-input:focus {
          border-color: var(--accent);
        }
        .move-row {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 8px;
          border-top: 1px solid var(--border);
          padding-top: 9px;
          font-size: 11px;
          color: var(--sub);
        }
        .select {
          background: var(--solid);
          color: var(--text);
          border: 1px solid var(--border);
          border-radius: 10px;
          padding: 4px 9px;
          font-family: inherit;
          font-size: 11px;
          max-width: 55%;
        }

        /* AI Section Styles */
        .ai-actions-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 9px;
          margin-top: 12px;
        }
        .ai-action-btn {
          padding: 12px 10px;
          border-radius: 16px;
          border: 1px solid var(--border);
          background: var(--surface);
          color: var(--text);
          font-weight: 800;
          font-size: 13px;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          transition: all 0.2s ease;
        }
        .ai-action-btn:hover:not(:disabled) {
          border-color: var(--accent);
          background: var(--surface-hover);
        }
        .ai-action-btn.active {
          background: var(--grad);
          color: #fff;
          border-color: transparent;
          box-shadow: 0 8px 20px rgba(124, 58, 237, 0.35);
        }
        .ai-action-btn:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }
        .ai-box {
          padding: 16px;
          margin-bottom: 14px;
        }
        .ai-textarea {
          width: 100%;
          min-height: 76px;
          padding: 12px 14px;
          border-radius: 15px;
          border: 1px solid var(--border);
          background: var(--surface);
          color: var(--text);
          font-family: inherit;
          font-size: 13.5px;
          resize: vertical;
          outline: none;
          margin-top: 10px;
        }
        .ai-textarea:focus {
          border-color: var(--accent);
          box-shadow: 0 0 0 4px var(--accent-soft);
        }
        .ai-result-card {
          position: relative;
          overflow: hidden;
          padding: 18px 16px;
          margin-bottom: 14px;
        }
        .ext-ai-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
          margin-top: 10px;
        }

        /* ===== تنسيق رد الذكاء الاصطناعي (Markdown Study Layout) ===== */
        .md-body {
          display: flex;
          flex-direction: column;
          gap: 11px;
          font-size: 14.5px;
          line-height: 1.85;
          word-break: break-word;
        }
        .md-h1 {
          font-size: 18px;
          font-weight: 900;
          color: var(--accent);
          margin-top: 6px;
          padding-bottom: 6px;
          border-bottom: 1px solid var(--border);
        }
        .md-h2 {
          font-size: 16px;
          font-weight: 900;
          color: var(--accent);
          background: var(--accent-soft);
          padding: 8px 13px;
          border-radius: 13px;
          border-inline-start: 4px solid var(--accent);
          margin-top: 6px;
        }
        .md-h3 {
          font-size: 15px;
          font-weight: 800;
          color: var(--text);
          margin-top: 4px;
        }
        .md-p {
          margin: 0;
        }
        .md-hr {
          border: none;
          border-top: 1px dashed var(--border);
          margin: 4px 0;
        }
        .md-bold {
          font-weight: 900;
          color: var(--text);
          unicode-bidi: isolate;
        }
        .md-italic {
          font-style: italic;
          color: var(--sub);
          unicode-bidi: isolate;
        }
        .md-inline-code {
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 12.5px;
          background: var(--accent-soft);
          color: var(--accent);
          padding: 2px 7px;
          border-radius: 7px;
          unicode-bidi: isolate;
        }
        .md-code-block {
          background: #0a0f24;
          color: #e2e8f0;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 14px;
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
          color: var(--accent);
        }
        .md-ol li::marker {
          color: var(--accent);
          font-weight: 800;
        }
        .md-sub-li {
          margin-inline-start: 16px;
          list-style-type: circle;
          font-size: 14px;
        }
        .md-quote {
          background: var(--accent-soft);
          border-inline-start: 4px solid var(--accent);
          border-radius: 13px;
          padding: 11px 14px;
          display: flex;
          flex-direction: column;
          gap: 4px;
          font-size: 14px;
        }
        .md-table-wrap {
          width: 100%;
          overflow-x: auto;
          border-radius: 14px;
          border: 1px solid var(--border);
          margin: 4px 0;
        }
        .md-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13.5px;
          min-width: 320px;
        }
        .md-table th {
          background: var(--accent-soft);
          color: var(--accent);
          font-weight: 900;
          padding: 10px 12px;
          text-align: start;
          border-bottom: 1px solid var(--border);
          white-space: nowrap;
        }
        .md-table td {
          padding: 9px 12px;
          border-bottom: 1px solid var(--border);
          vertical-align: top;
          line-height: 1.65;
        }
        .md-table tr:last-child td {
          border-bottom: none;
        }
        .md-table tbody tr:nth-child(even) {
          background: rgba(124, 58, 237, 0.04);
        }

        /* Bottom nav */
        .bottom-nav {
          position: fixed;
          bottom: 12px;
          left: 50%;
          transform: translateX(-50%);
          width: min(560px, calc(100vw - 16px));
          z-index: 40;
          display: grid;
          grid-template-columns: repeat(5, minmax(0, 1fr));
          gap: 3px;
          padding: 5px;
          border-radius: 22px;
          background: var(--nav-bg);
          backdrop-filter: blur(18px);
          -webkit-backdrop-filter: blur(18px);
          border: 1px solid var(--border);
          box-shadow: 0 14px 40px rgba(0, 0, 0, 0.4);
        }
        .nav-btn {
          position: relative;
          padding: 7px 2px;
          border-radius: 17px;
          border: none;
          background: transparent;
          color: var(--sub);
          font-weight: 800;
          font-size: 10px;
          line-height: 1.2;
          cursor: pointer;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 3px;
          transition: all 0.2s ease;
          min-width: 0;
        }
        .nav-icon {
          font-size: 16px;
          line-height: 1;
        }
        .nav-label {
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 100%;
        }
        .nav-btn.active {
          background: var(--grad);
          color: #fff;
          box-shadow: 0 6px 16px rgba(124, 58, 237, 0.4);
        }
        .nav-count {
          position: absolute;
          top: 4px;
          left: 6px;
          background: rgba(255, 255, 255, 0.28);
          padding: 0 5px;
          border-radius: 999px;
          font-size: 9px;
          line-height: 1.4;
        }
        .nav-btn:not(.active) .nav-count {
          background: var(--accent-soft);
          color: var(--accent);
        }

        /* Toast (Full-screen visible banner card) */
        .toast-backdrop {
          position: fixed;
          inset: 0;
          z-index: 199;
          background: rgba(7, 10, 24, 0.35);
          backdrop-filter: blur(2px);
          -webkit-backdrop-filter: blur(2px);
        }
        .toast {
          position: fixed;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          z-index: 200;
          color: #fff;
          padding: 20px 22px;
          border-radius: 24px;
          border: 1px solid rgba(255, 255, 255, 0.2);
          font-weight: 800;
          font-size: 15px;
          line-height: 1.75;
          text-align: center;
          box-shadow: 0 22px 55px rgba(0, 0, 0, 0.65);
          white-space: normal;
          word-break: break-word;
          width: min(440px, 92vw);
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 10px;
          cursor: pointer;
          animation: toastPopIn 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .toast.closing {
          animation: toastFadeOut 0.28s ease forwards;
        }
        .toast-icon {
          width: 52px;
          height: 52px;
          border-radius: 18px;
          background: rgba(255, 255, 255, 0.18);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 28px;
        }
        .toast-hint {
          font-size: 11px;
          font-weight: 700;
          opacity: 0.85;
          margin-top: 2px;
        }

        /* Viewer */
        .viewer {
          position: fixed;
          inset: 0;
          z-index: 150;
          background: #060914;
          display: flex;
          flex-direction: column;
          color: #f4f6ff;
        }
        .viewer-body {
          position: relative;
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .viewer-bar {
          padding: 12px 14px;
          background: rgba(17, 22, 46, 0.95);
          border-bottom: 1px solid rgba(255, 255, 255, 0.09);
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
        }
        .close-btn {
          padding: 9px 14px;
          border-radius: 999px;
          border: none;
          background: #ef4444;
          color: #fff;
          font-weight: 800;
          font-size: 12.5px;
          cursor: pointer;
          white-space: nowrap;
        }
        .viewer-title {
          text-align: center;
          min-width: 0;
          flex: 1;
        }
        .viewer-title .n {
          font-weight: 800;
          font-size: 14px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .viewer-title .s {
          font-size: 11px;
          color: #34d399;
          font-weight: 700;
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

        /* PDF viewer */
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
          background: #060914;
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
          font-weight: 700;
          margin-top: 40px;
          text-align: center;
          padding: 0 20px;
        }
        .pdf-page-badge {
          position: absolute;
          top: 12px;
          left: 12px;
          background: rgba(17, 22, 46, 0.85);
          border: 1px solid rgba(255, 255, 255, 0.1);
          color: #cbd5ff;
          font-size: 12px;
          font-weight: 800;
          padding: 4px 12px;
          border-radius: 999px;
          z-index: 20;
          pointer-events: none;
        }
        .pdf-toolbar {
          position: absolute;
          bottom: 18px;
          left: 50%;
          transform: translateX(-50%);
          background: rgba(17, 22, 46, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 999px;
          padding: 6px 10px;
          display: flex;
          align-items: center;
          gap: 8px;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
          z-index: 20;
        }
        .zoom-btn {
          width: 36px;
          height: 36px;
          border-radius: 50%;
          border: none;
          background: linear-gradient(135deg, #7c3aed, #06b6d4);
          color: #fff;
          font-weight: 900;
          font-size: 19px;
          cursor: pointer;
          line-height: 1;
        }
        .zoom-btn:disabled {
          background: #1e2442;
          color: #5b6389;
        }
        .zoom-label {
          background: transparent;
          border: none;
          color: #f4f6ff;
          font-weight: 800;
          font-size: 13px;
          min-width: 52px;
          cursor: pointer;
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
        {/* علامة حقوق الملكية في الخلفية */}
        <div className="bg-copyright" aria-hidden="true">
          <div>جميع حقوق الطبع والنشر محفوظة © مهندس/ أحمد حسين علي</div>
          <div>دفتري • مهندس/ أحمد حسين علي</div>
          <div>جميع حقوق الطبع والنشر محفوظة © مهندس/ أحمد حسين علي</div>
        </div>

        {/* شاشة التعتيم الأسود الفوري عند محاولة التقاط الشاشة أو الخروج من التطبيق */}
        {isPrivacyBlackout && isProtectedScreen && (
          <div className="privacy-blackout" onClick={() => setIsPrivacyBlackout(false)}>
            <div style={{ fontSize: 54 }}>🔒</div>
            <h3 style={{ fontSize: 20, fontWeight: 900 }}>المحتوى محمي ضد التصوير والنسخ</h3>
            <p style={{ fontSize: 13.5, color: '#94a3b8', maxWidth: 340, lineHeight: 1.8 }}>
              ملفات المكتبة ونتائج المساعد الذكي متاحة للقراءة داخل التطبيق فقط.
            </p>
            <button
              className="cta primary"
              style={{ marginTop: 8, padding: '12px 26px' }}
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
              className={`toast ${toast.closing ? 'closing' : ''}`}
              onClick={dismissToast}
              style={{
                background:
                  toast.type === 'success'
                    ? 'linear-gradient(135deg, #059669, #047857)'
                    : toast.type === 'warn'
                    ? 'linear-gradient(135deg, #d97706, #b45309)'
                    : 'linear-gradient(135deg, #1e2442, #11162e)',
              }}
            >
              <div className="toast-icon">
                {toast.type === 'success' ? '✅' : toast.type === 'warn' ? '⚠️' : 'ℹ️'}
              </div>
              <div>{toast.msg}</div>
              <div className="toast-hint">اضغط في أي مكان للإغلاق</div>
            </div>
          </>
        )}

        {activeFile && (
          <div
            className={`viewer ${isProtectedFile ? 'no-select' : ''}`}
            onContextMenu={(e) => isProtectedFile && e.preventDefault()}
          >
            <div className="viewer-bar">
              <button className="close-btn" onClick={closeViewer}>
                ✕ إغلاق
              </button>

              <div className="viewer-title">
                <div className="n">{activeFile.title || activeFile.name}</div>
                {isProtectedFile ? (
                  <span className="s" style={{ color: '#fbbf24' }}>
                    🔒 محمي — للقراءة داخل التطبيق فقط
                  </span>
                ) : (
                  activeFile.isLocal && (
                    <span className="s">⚡ يعمل بدون إنترنت من ذاكرة التطبيق</span>
                  )
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {isSubscribed && (!activeFile.isLocal || activeFile.isGithub) && !activeFile.aiGenerated && (
                  <button
                    className="pill-btn"
                    onClick={() =>
                      activeFile.isGithub
                        ? saveGithubFileOffline(activeFile)
                        : saveSingleFileOffline(activeFile)
                    }
                    disabled={savedIdsSet.has(activeFile.id) || downloadingIds[activeFile.id]}
                    style={{
                      background: savedIdsSet.has(activeFile.id) ? '#10b981' : '#a78bfa',
                      color: '#0b1120',
                      border: 'none',
                    }}
                  >
                    {savedIdsSet.has(activeFile.id) ? 'محفوظ ✓' : 'حفظ أوفلاين 📥'}
                  </button>
                )}

                {!isProtectedFile && (
                  <button
                    className="pill-btn"
                    onClick={handleSaveActiveToDevice}
                    style={{
                      background: 'rgba(167, 139, 250, 0.2)',
                      color: '#c4b5fd',
                      border: '1px solid rgba(167, 139, 250, 0.35)',
                    }}
                  >
                    حفظ على الهاتف 📲
                  </button>
                )}
              </div>
            </div>

            <div className="viewer-body">
              {isProtectedFile && <SecurityWatermark 'دفتري'} label="{subData?.code" ||/>}

              {isLocalPdf && activeFile.blob ? (
                <OfflinePdfCanvasViewer blob="{activeFile.blob}" protectedMode="{isProtectedFile}"/>
              ) : isLocalOffice && activeFile.blob ? (
                <OfflineOfficeViewer blob="{activeFile.blob}" fileName="{activeFile.name}"/>
              ) : isLocalText && activeFile.blob ? (
                <OfflineTextViewer blob="{activeFile.blob}" isAi="{Boolean(activeFile.aiGenerated)}" protectedMode="{isProtectedFile}"/>
              ) : isLocalAudio ? (
                <div className="viewer-center">
                  <div style={{ fontSize: 68 }}>🎧</div>
                  <p style={{ fontWeight: 800, textAlign: 'center' }}>{activeFile.name}</p>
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
                  style={{ flex: 1, width: '100%', border: 'none', background: '#060914' }}
                  title={activeFile.name}
                  allow="autoplay"
                />
              )}
            </div>
          </div>
        )}

        <header className="header">
          <div className="header-row">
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
              <div className="logo">📚</div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <h1>دفتري</h1>
                  <span
                    className="badge"
                    style={{
                      background: !isSubscribed
                        ? 'var(--danger-soft)'
                        : isOfflineMode
                        ? 'rgba(245, 158, 11, 0.18)'
                        : 'var(--ok-soft)',
                      color: !isSubscribed ? 'var(--danger)' : isOfflineMode ? 'var(--warn)' : 'var(--ok)',
                    }}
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

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                className="round-btn"
                onClick={() => {
                  if (!isSubscribed) {
                    showToast('هذه الميزة متاحة للمشتركين فقط', 'warn');
                    return;
                  }
                  fetchDriveLive(true);
                }}
                aria-label="تحديث"
              >
                <span className={syncing ? 'spin-icon' : ''}>🔄</span>
              </button>
              <button className="round-btn" onClick={() => setDark(!dark)} aria-label="تبديل المظهر">
                {dark ? '☀️' : '🌙'}
              </button>
            </div>
          </div>
        </header>

        <main className="main">
          {!isSubscribed && activeTab !== 'downloads' ? (
            renderActivationCard()
          ) : activeTab === 'drive' ? (
            <>
              <div className="card hero">
                <div className="hero-top">
                  <div>
                    <span className="eyebrow">المجلد الحالي</span>
                    <h2>{current.name}</h2>
                  </div>
                  {stack.length > 1 && (
                    <button className="pill-btn" onClick={() => navigateTo(stack.length - 2)}>
                      رجوع ↩
                    </button>
                  )}
                </div>

                <div className="crumbs">
                  {stack.map((step, i) => (
                    <span key={i} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        className={`crumb ${i === stack.length - 1 ? 'active' : ''}`}
                        onClick={() => navigateTo(i)}
                      >
                        {step.name}
                      </button>
                      {i < stack.length - 1 && <span style={{ color: 'var(--sub)' }}>/</span>}
                    </span>
                  ))}
                </div>
              </div>

              <div className="chips">
                {[
                  { id: 'all', label: `الكل (${foldersCount + filesCount})` },
                  { id: 'folder', label: `المجلدات (${foldersCount})` },
                  { id: 'file', label: `الملفات (${filesCount})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    className={`chip ${filterType === tab.id ? 'active' : ''}`}
                    onClick={() => setFilterType(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                className="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`🔍 ابحث عن مادة أو محاضرة داخل ${current.name}...`}
              />

              {loading ? (
                <div className="empty">
                  <div className="big spin-icon">⏳</div>
                  <p style={{ fontWeight: 700 }}>جاري مزامنة المحاضرات من Drive...</p>
                </div>
              ) : filtered.length === 0 ? (
                <div className="card empty">
                  <div className="big">📂</div>
                  <p className="t">لا توجد ملفات مطابقة هنا</p>
                </div>
              ) : (
                <div className="list">
                  {filtered.map((item, idx) => {
                    if (item.type === 'folder') {
                      const isFolderDownloading = downloadingIds[item.id];
                      return (
                        <div key={idx} className="item animate-item">
                          <div
                            className="item-main"
                            onClick={() => {
                              setStack([...stack, item]);
                              setSearch('');
                              setFilterType('all');
                            }}
                          >
                            <div className="icon-box" style={{ background: 'var(--accent-soft)' }}>
                              📁
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div className="item-title">{item.name}</div>
                              <div className="item-sub">يحتوي على {(item.children || []).length} عناصر</div>
                            </div>
                          </div>

                          <button
                            className="pill-btn soft"
                            onClick={(e) => {
                              e.stopPropagation();
                              saveEntireFolderOffline(item);
                            }}
                            disabled={isFolderDownloading}
                          >
                            {isFolderDownloading ? 'جاري الحفظ...' : 'تنزيل الكل 📥'}
                          </button>
                        </div>
                      );
                    }

                    const meta = getFileIcon(item.name);
                    const isSaved = savedIdsSet.has(item.id);
                    const isBusy = downloadingIds[item.id];
                    const canAi = isAiSupportedFile(item.name, item.mimeType);

                    return (
                      <div key={idx} className={`item animate-item ${isSaved ? 'saved' : ''}`}>
                        <div className="item-main" onClick={() => handleOpenFile(item, false)}>
                          <div className="icon-box" style={{ background: `${meta.color}22` }}>
                            {meta.icon}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div className="item-title">{item.name}</div>
                            <div className="item-sub">{meta.label} • اضغط للفتح</div>
                          </div>
                        </div>

                        <div className="item-actions">
                          {canAi && (
                            <button
                              className="pill-btn soft"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectLectureForAi(item);
                              }}
                              title="اسأل الذكاء الاصطناعي"
                            >
                              🤖
                            </button>
                          )}
                          <button
                            className={`pill-btn ${isSaved ? 'ok' : 'soft'}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isSaved) setActiveTab('downloads');
                              else saveSingleFileOffline(item);
                            }}
                            disabled={isBusy}
                          >
                            {isBusy ? '⏳...' : isSaved ? 'محفوظ ✓' : 'تنزيل 📥'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : activeTab === 'downloads' ? (
            <div className="animate-item">
              {!isSubscribed && renderActivationCard()}

              <div className="card hero">
                <div className="hero-top">
                  <div>
                    <span className="eyebrow" style={{ color: 'var(--ok)' }}>
                      {isSubscribed
                        ? '⚡ متاح بدون إنترنت داخل التطبيق'
                        : '📖 وضع القراءة المحدود — ملفات الـ PDF المحفوظة من المحاضرات فقط'}
                    </span>
                    <h2>
                      {!isSubscribed
                        ? 'محاضرات الـ PDF المحفوظة'
                        : currentOfflineFolder === 'root'
                        ? 'قسم التنزيلات المحفوظة'
                        : currentFolderObj?.name || 'مجلد محفوظ'}
                    </h2>
                  </div>

                  {isSubscribed && currentOfflineFolder !== 'root' && (
                    <button
                      className="pill-btn"
                      onClick={() => setCurrentOfflineFolder(currentFolderObj?.parentId || 'root')}
                    >
                      رجوع ↩
                    </button>
                  )}
                </div>

                {isSubscribed && (
                  <>
                    <div className="crumbs">
                      <button
                        className={`crumb ${currentOfflineFolder === 'root' ? 'active' : ''}`}
                        onClick={() => setCurrentOfflineFolder('root')}
                      >
                        التنزيلات
                      </button>
                      {offlinePath.map((f, i) => (
                        <span key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span style={{ color: 'var(--sub)' }}>/</span>
                          <button
                            className={`crumb ${i === offlinePath.length - 1 ? 'active' : ''}`}
                            onClick={() => setCurrentOfflineFolder(f.id)}
                          >
                            {f.name}
                          </button>
                        </span>
                      ))}
                    </div>

                    <div className="actions-grid">
                      <button
                        className="cta primary"
                        onClick={() => fileInputRef.current && fileInputRef.current.click()}
                        disabled={uploading}
                      >
                        {uploading ? (
                          <>
                            <span className="spin-icon">⏳</span> جاري الرفع...
                          </>
                        ) : (
                          <>⬆️ رفع ملف من جهازك</>
                        )}
                      </button>
                      <button className="cta secondary" onClick={() => setShowNewFolderInput(!showNewFolderInput)}>
                        📁 مجلد جديد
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
                      <div className="new-folder-row">
                        <input
                          type="text"
                          className="text-input"
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleCreateCustomFolder()}
                          placeholder="اسم المجلد الجديد..."
                          autoFocus
                        />
                        <button
                          className="cta primary"
                          style={{ padding: '10px 20px', boxShadow: 'none' }}
                          onClick={handleCreateCustomFolder}
                        >
                          إنشاء
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              {visibleOfflineFolders.length === 0 && visibleOfflineFiles.length === 0 ? (
                <div className="card empty">
                  <div className="big">📥</div>
                  <p className="t">
                    {isSubscribed ? 'المجلد فاضي حالياً' : 'لا توجد ملفات PDF محفوظة من المحاضرات'}
                  </p>
                  <p style={{ fontSize: 13, lineHeight: 1.7 }}>
                    {isSubscribed ? (
                      <>
                        اضغط <strong>"رفع ملف من جهازك"</strong> لإضافة PDF أو ملفات من موبايلك هنا،
                        <br />
                        أو نزّل أي محاضرة من قسم المواد وهتتحفظ تفتحها من غير نت!
                      </>
                    ) : (
                      'يظهر هنا فقط ملفات الـ PDF التي تم تنزيلها من داخل المحاضرات للقراءة.'
                    )}
                  </p>
                </div>
              ) : (
                <div className="list">
                  {visibleOfflineFolders.map((fld) => {
                    const countInside = savedFiles.filter((f) => f.folderId === fld.id).length;
                    const subCount = savedFolders.filter((f) => f.parentId === fld.id).length;
                    return (
                      <div key={fld.id} className="item animate-item">
                        <div className="item-main" onClick={() => setCurrentOfflineFolder(fld.id)}>
                          <div className="icon-box" style={{ background: 'var(--accent-soft)' }}>
                            📁
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div className="item-title">{fld.name}</div>
                            <div className="item-sub">
                              {countInside} ملفات{subCount > 0 ? ` • ${subCount} مجلدات` : ''}
                            </div>
                          </div>
                        </div>

                        <button className="pill-btn danger" onClick={() => handleDeleteOfflineFolder(fld.id)}>
                          حذف 🗑️
                        </button>
                      </div>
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
                      <div key={fileObj.id} className="item item-col animate-item">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                          <div className="item-main" onClick={() => handleOpenFile(fileObj, true)}>
                            <div className="icon-box" style={{ background: `${meta.color}22` }}>
                              {meta.icon}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div className="item-title">{fileObj.title || fileObj.name}</div>
                              <div className="item-sub" style={{ color: 'var(--ok)', fontWeight: 700 }}>
                                {fileObj.aiGenerated ? (
                                  <>
                                    <span
                                      className="badge"
                                      style={{
                                        background: `${(fileObj.kind && AI_KIND_TAGS[fileObj.kind]?.color) || '#38bdf8'}22`,
                                        color: (fileObj.kind && AI_KIND_TAGS[fileObj.kind]?.color) || '#38bdf8',
                                        marginInlineEnd: 6,
                                      }}
                                    >
                                      {fileObj.kindTag || 'نتيجة'}
                                    </span>
                                    {new Date(fileObj.savedAt || Date.now()).toLocaleDateString('ar-EG')} • محمي 🔒
                                  </>
                                ) : isProtectedItem ? (
                                  'من المكتبة • محمي داخل التطبيق 🔒'
                                ) : fileObj.uploaded ? (
                                  'مرفوع من جهازك'
                                ) : (
                                  'محفوظ أوفلاين'
                                )}
                                {!fileObj.aiGenerated && sizeMB && ` • ${sizeMB}`}
                              </div>
                            </div>
                          </div>

                          <div className="item-actions">
                            {isSubscribed && canAi && !fileObj.aiGenerated && (
                              <button
                                className="pill-btn soft"
                                onClick={() => handleSelectLectureForAi(fileObj)}
                                title="اسأل الذكاء الاصطناعي"
                              >
                                🤖
                              </button>
                            )}
                            <button className="pill-btn soft" onClick={() => handleOpenFile(fileObj, true)}>
                              فتح 📖
                            </button>
                            {isSubscribed && (
                              <button
                                className="pill-btn danger"
                                onClick={() => handleDeleteOfflineFile(fileObj.id)}
                                aria-label="حذف"
                              >
                                🗑️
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
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : activeTab === 'library' ? (
            <div className="animate-item">
              <div className="card hero">
                <div className="hero-top">
                  <div>
                    <span className="eyebrow">📚 المراجعات والامتحانات المشتركة (محمية داخل التطبيق)</span>
                    <h2>{currentLibrary.name}</h2>
                  </div>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="pill-btn soft"
                      onClick={() => loadLibraryFolder(currentLibrary, true, false)}
                      disabled={libraryLoading}
                    >
                      {libraryLoading ? 'جاري التحديث...' : 'تحديث 🔄'}
                    </button>
                    {libraryStack.length > 1 && (
                      <button className="pill-btn" onClick={() => navigateLibraryTo(libraryStack.length - 2)}>
                        رجوع ↩
                      </button>
                    )}
                  </div>
                </div>

                <div className="crumbs">
                  {libraryStack.map((step, i) => (
                    <span key={i} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        className={`crumb ${i === libraryStack.length - 1 ? 'active' : ''}`}
                        onClick={() => navigateLibraryTo(i)}
                      >
                        {step.name}
                      </button>
                      {i < libraryStack.length - 1 && <span style={{ color: 'var(--sub)' }}>/</span>}
                    </span>
                  ))}
                </div>
              </div>

              <input
                type="text"
                className="search"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder={`🔍 ابحث داخل ${currentLibrary.name}...`}
              />

              {libraryLoading ? (
                <div className="empty">
                  <div className="big spin-icon">⏳</div>
                  <p style={{ fontWeight: 700 }}>جاري تحميل ملفات المكتبة...</p>
                </div>
              ) : filteredLibraryItems.length === 0 ? (
                <div className="card empty">
                  <div className="big">📚</div>
                  <p className="t">لا توجد ملفات أو مجلدات هنا حالياً</p>
                  <p style={{ fontSize: 12.5, lineHeight: 1.7 }}>
                    {libraryError || (
                      <>
                        أي مجلد أو ملف PDF يُرفع داخل مجلد <strong>pdfs</strong> سيظهر هنا للجميع تلقائياً.
                      </>
                    )}
                  </p>
                </div>
              ) : (
                <div className="list">
                  {filteredLibraryItems.map((item) => {
                    if (item.type === 'folder') {
                      return (
                        <div key={item.id} className="item animate-item">
                          <div
                            className="item-main"
                            onClick={() => {
                              setLibrarySearch('');
                              loadLibraryFolder(item, false, true);
                            }}
                          >
                            <div className="icon-box" style={{ background: 'var(--accent-soft)' }}>
                              📁
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div className="item-title">{item.name}</div>
                              <div className="item-sub">مجلد مراجعات • اضغط للفتح</div>
                            </div>
                          </div>
                          <button
                            className="pill-btn soft"
                            onClick={() => {
                              setLibrarySearch('');
                              loadLibraryFolder(item, false, true);
                            }}
                          >
                            فتح 📂
                          </button>
                        </div>
                      );
                    }

                    const isSaved = savedIdsSet.has(item.id);
                    const isBusy = downloadingIds[item.id];
                    const sizeMB = item.size ? (item.size / (1024 * 1024)).toFixed(1) + ' MB' : 'ملف PDF';

                    return (
                      <div key={item.id} className={`item animate-item ${isSaved ? 'saved' : ''}`}>
                        <div className="item-main" onClick={() => handleOpenGithubFile(item)}>
                          <div className="icon-box" style={{ background: 'rgba(251, 113, 133, 0.15)' }}>
                            📕
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div className="item-title">{item.name}</div>
                            <div className="item-sub">{sizeMB} • قراءة داخل التطبيق فقط 🔒</div>
                          </div>
                        </div>

                        <div className="item-actions">
                          <button
                            className="pill-btn soft"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectLectureForAi(item);
                            }}
                            title="اسأل الذكاء الاصطناعي"
                          >
                            🤖
                          </button>
                          <button
                            className={`pill-btn ${isSaved ? 'ok' : 'soft'}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isSaved) setActiveTab('downloads');
                              else saveGithubFileOffline(item);
                            }}
                            disabled={isBusy}
                          >
                            {isBusy ? '⏳...' : isSaved ? 'محفوظ ✓' : 'حفظ أوفلاين 📥'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : activeTab === 'videos' ? (
            <div className="animate-item">
              <div className="card hero">
                <div className="hero-top">
                  <div>
                    <span className="eyebrow">🎬 شروحات وكورسات يوتيوب</span>
                    <h2>{currentVideos.name}</h2>
                  </div>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="pill-btn soft"
                      onClick={() => loadVideosFolder(currentVideos, true, false)}
                      disabled={videosLoading}
                    >
                      {videosLoading ? 'جاري التحديث...' : 'تحديث 🔄'}
                    </button>
                    {videosStack.length > 1 && (
                      <button className="pill-btn" onClick={() => navigateVideosTo(videosStack.length - 2)}>
                        رجوع ↩
                      </button>
                    )}
                  </div>
                </div>

                <div className="crumbs">
                  {videosStack.map((step, i) => (
                    <span key={i} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        className={`crumb ${i === videosStack.length - 1 ? 'active' : ''}`}
                        onClick={() => navigateVideosTo(i)}
                      >
                        {step.name}
                      </button>
                      {i < videosStack.length - 1 && <span style={{ color: 'var(--sub)' }}>/</span>}
                    </span>
                  ))}
                </div>
              </div>

              <input
                type="text"
                className="search"
                value={videosSearch}
                onChange={(e) => setVideosSearch(e.target.value)}
                placeholder={`🔍 ابحث داخل ${currentVideos.name}...`}
              />

              {videosLoading ? (
                <div className="empty">
                  <div className="big spin-icon">⏳</div>
                  <p style={{ fontWeight: 700 }}>جاري تحميل الفيديوهات...</p>
                </div>
              ) : filteredVideosItems.length === 0 ? (
                <div className="card empty">
                  <div className="big">🎬</div>
                  <p className="t">لا توجد فيديوهات أو مجلدات هنا حالياً</p>
                  <p style={{ fontSize: 12.5, lineHeight: 1.7 }}>
                    {videosError || 'أي مادة أو ترم يُضاف مستقبلاً سيظهر هنا تلقائياً.'}
                  </p>
                </div>
              ) : (
                <div className="list">
                  {filteredVideosItems.map((item) => {
                    if (item.type === 'folder') {
                      return (
                        <div key={item.id} className="item animate-item">
                          <div
                            className="item-main"
                            onClick={() => {
                              setVideosSearch('');
                              loadVideosFolder(item, false, true);
                            }}
                          >
                            <div className="icon-box" style={{ background: 'var(--accent-soft)' }}>
                              📁
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div className="item-title">{item.name}</div>
                              <div className="item-sub">مجلد فيديوهات • اضغط للفتح</div>
                            </div>
                          </div>
                          <button
                            className="pill-btn soft"
                            onClick={() => {
                              setVideosSearch('');
                              loadVideosFolder(item, false, true);
                            }}
                          >
                            فتح 📂
                          </button>
                        </div>
                      );
                    }

                    return (
                      <div key={item.id} className="item animate-item">
                        <div
                          className="item-main"
                          onClick={() => item.url && window.open(item.url, '_blank', 'noopener,noreferrer')}
                        >
                          <div className="icon-box" style={{ background: 'rgba(239, 68, 68, 0.16)' }}>
                            ▶️
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div className="item-title">{item.name}</div>
                            <div className="item-sub">{item.subtitle}</div>
                          </div>
                        </div>

                        <button
                          className="pill-btn soft"
                          onClick={() => item.url && window.open(item.url, '_blank', 'noopener,noreferrer')}
                        >
                          مشاهدة 🎬
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="animate-item">
              <div className="card hero">
                <div className="hero-top">
                  <div>
                    <span className="eyebrow">🤖 مساعد المذاكرة الذكي</span>
                    <h2>{aiSelectedLecture ? aiSelectedLecture.name : 'اختر محاضرة أو ملف للبدء'}</h2>
                  </div>
                  {aiSelectedLecture && (
                    <button
                      className="pill-btn"
                      onClick={() => {
                        setAiSelectedLecture(null);
                        setAiExtractedText('');
                        setAiResponse('');
                        setAiResultAction('');
                      }}
                    >
                      تغيير الملف ↩
                    </button>
                  )}
                </div>

                {!aiSelectedLecture ? (
                  <p style={{ fontSize: 12.5, color: 'var(--sub)', lineHeight: 1.7 }}>
                    اختر أي ملف <strong>PDF أو PowerPoint (pptx) أو Word (docx) أو Excel (xlsx)</strong> من{' '}
                    <strong>مواد الدرايف</strong> أو <strong>قسم التنزيلات</strong> لعمل ملخص أو شرح أو كويز عليه فوراً.
                  </p>
                ) : aiExtracting ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, fontWeight: 700 }}>
                    <span className="spin-icon">⏳</span>
                    <span>جاري استخراج النص من الملف...</span>
                  </div>
                ) : aiExtractedText ? (
                  <span className="badge" style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}>
                    ✅ تم قراءة {aiExtractedText.length.toLocaleString('ar-EG')} حرف من الملف
                  </span>
                ) : (
                  <span className="badge" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>
                    ⚠️ تعذر استخراج نص من هذا الملف
                  </span>
                )}
              </div>

              {!aiSelectedLecture ? (
                <>
                  <div className="chips">
                    <button
                      className={`chip ${aiSourceTab === 'drive' ? 'active' : ''}`}
                      onClick={() => setAiSourceTab('drive')}
                    >
                      ☁️ ملفات الدرايف ({allDriveAiFiles.length})
                    </button>
                    <button
                      className={`chip ${aiSourceTab === 'downloads' ? 'active' : ''}`}
                      onClick={() => setAiSourceTab('downloads')}
                    >
                      📥 قسم التنزيلات ({allOfflineAiFiles.length})
                    </button>
                  </div>

                  <input
                    type="text"
                    className="search"
                    value={aiSearch}
                    onChange={(e) => setAiSearch(e.target.value)}
                    placeholder="🔍 ابحث باسم المحاضرة أو الملف..."
                  />

                  {aiCandidates.length === 0 ? (
                    <div className="card empty">
                      <div className="big">📕</div>
                      <p className="t">لا توجد ملفات مدعومة متاحة هنا</p>
                      <p style={{ fontSize: 12.5 }}>
                        {aiSourceTab === 'downloads'
                          ? 'نزّل أو ارفع ملف PDF أو PowerPoint أو Word أو Excel في قسم التنزيلات ليظهر هنا'
                          : 'تأكد من اتصال الإنترنت لتحميل قائمة ملفات الدرايف'}
                      </p>
                    </div>
                  ) : (
                    <div className="list">
                      {aiCandidates.map((item, idx) => {
                        const meta = getFileIcon(item.name);
                        return (
                          <div
                            key={item.id || idx}
                            className="item animate-item"
                            onClick={() => handleSelectLectureForAi(item)}
                          >
                            <div className="item-main">
                              <div className="icon-box" style={{ background: `${meta.color}22` }}>
                                {meta.icon}
                              </div>
                              <div style={{ minWidth: 0 }}>
                                <div className="item-title">{item.name}</div>
                                <div className="item-sub">
                                  {item.folderPath || (item.uploaded ? 'مرفوع من جهازك' : 'محفوظ أوفلاين')}
                                </div>
                              </div>
                            </div>
                            <span className="pill-btn soft">اختيار 🤖</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="card ai-box">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className="eyebrow">⚡ أوامر جاهزة للملف</span>
                      <span style={{ fontSize: 11, color: 'var(--sub)', fontWeight: 700 }}>
                        تُحفظ للدفعة تلقائياً
                      </span>
                    </div>

                    <div className="ai-actions-grid">
                      {[
                        { id: 'summary', icon: '📝', label: 'ملخص شامل' },
                        { id: 'explain', icon: '💡', label: 'شرح مبسط' },
                        { id: 'quiz', icon: '❓', label: 'كويز سريع' },
                        { id: 'exam', icon: '📋', label: 'امتحان متوقع' },
                      ].map((btn) => (
                        <button
                          key={btn.id}
                          className={`ai-action-btn ${aiActiveAction === btn.id ? 'active' : ''}`}
                          onClick={() => handleRunAiAction(btn.id)}
                          disabled={aiExtracting || aiGenerating || !aiExtractedText}
                        >
                          <span>{btn.icon}</span>
                          <span>{btn.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="card ai-box">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className="eyebrow">💬 اسأل سؤالاً مخصصاً في الملف</span>
                      <span
                        className="badge"
                        style={{
                          background: remainingQuestions > 0 ? 'var(--accent-soft)' : 'var(--danger-soft)',
                          color: remainingQuestions > 0 ? 'var(--accent)' : 'var(--danger)',
                        }}
                      >
                        متبقي {remainingQuestions} من {DAILY_AI_LIMIT} أسئلة اليوم
                      </span>
                    </div>

                    <textarea
                      className="ai-textarea"
                      value={aiCustomQuestion}
                      onChange={(e) => setAiCustomQuestion(e.target.value)}
                      placeholder="اكتب سؤالك هنا (مثلاً: اشرحلي الجزئية بتاعة كذا أو لخصلي الجدول ده)..."
                      disabled={aiExtracting || aiGenerating || !aiExtractedText}
                    />

                    <div style={{ marginTop: 10 }}>
                      <button
                        className="cta primary"
                        style={{ width: '100%' }}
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
                            <span className="spin-icon">⏳</span> جاري تجهيز الإجابة...
                          </>
                        ) : remainingQuestions <= 0 ? (
                          'انتهت أسئلتك الـ 5 اليوم — كمل بالأسفل 👇'
                        ) : (
                          'إرسال السؤال ✨'
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="card ai-box">
                    <span className="eyebrow">🚀 متابعة بلا حدود خارج التطبيق</span>
                    <p style={{ fontSize: 12, color: 'var(--sub)', marginTop: 4 }}>
                      ينسخ نص المحاضرة وسؤالك تلقائياً ويفتحلك الموقع مباشرة:
                    </p>
                    <div className="ext-ai-grid">
                      <button
                        className="cta secondary"
                        onClick={() => handleOpenExternalAi('chatgpt')}
                        disabled={!aiExtractedText}
                      >
                        📋 متابعة في ChatGPT
                      </button>
                      <button
                        className="cta secondary"
                        onClick={() => handleOpenExternalAi('gemini')}
                        disabled={!aiExtractedText}
                      >
                        ✨ متابعة في Gemini
                      </button>
                    </div>
                  </div>

                  {aiGenerating && (
                    <div className="card empty">
                      <div className="big spin-icon">🤖</div>
                      <p className="t">المساعد الذكي يقرأ الملف ويجهز الرد...</p>
                    </div>
                  )}

                  {!aiGenerating && aiResponse && (
                    <div
                      className="card ai-result-card animate-item no-select"
                      onCopy={(e) => e.preventDefault()}
                      onCut={(e) => e.preventDefault()}
                      onContextMenu={(e) => e.preventDefault()}
                    >
                      <SecurityWatermark 'دفتري'} label="{subData?.code" ||/>

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginBottom: 14,
                          paddingBottom: 10,
                          borderBottom: '1px solid var(--border)',
                          gap: 8,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span
                          className="badge"
                          style={{
                            background: aiWasCached ? 'var(--ok-soft)' : 'var(--accent-soft)',
                            color: aiWasCached ? 'var(--ok)' : 'var(--accent)',
                          }}
                        >
                          {aiWasCached ? '⚡ محفوظ جاهز من الدفعة' : '✨ تم التوليد الآن'} • محمي 🔒
                        </span>

                        {AI_ACTION_LABELS[aiResultAction] && (
                          <button className="pill-btn ok" onClick={handleSaveAiResult}>
                            حفظ في التنزيلات 💾
                          </button>
                        )}
                      </div>
                      <div style={{ position: 'relative', zIndex: 1 }}>
                        <FormattedAiContent content="{aiResponse}"/>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <footer className="copyright-footer">
            جميع حقوق الطبع والنشر محفوظة © <strong>مهندس/ أحمد حسين علي</strong>
          </footer>
        </main>

        <nav className="bottom-nav">
          <button
            className={`nav-btn ${activeTab === 'drive' ? 'active' : ''}`}
            onClick={() => setActiveTab('drive')}
          >
            <span className="nav-icon">☁️</span>
            <span className="nav-label">المواد</span>
          </button>
          <button
            className={`nav-btn ${activeTab === 'downloads' ? 'active' : ''}`}
            onClick={() => setActiveTab('downloads')}
          >
            <span className="nav-icon">📥</span>
            <span className="nav-label">التنزيلات</span>
            {savedFiles.length > 0 && <span className="nav-count">{savedFiles.length}</span>}
          </button>
          <button
            className={`nav-btn ${activeTab === 'library' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('library');
              if (isSubscribed && libraryStack[libraryStack.length - 1]?.items?.length === 0) {
                const target = libraryStack[libraryStack.length - 1] || { name: 'المكتبة', path: 'pdfs' };
                loadLibraryFolder({ name: target.name, path: target.path }, false, false);
              }
            }}
          >
            <span className="nav-icon">📚</span>
            <span className="nav-label">المكتبة</span>
          </button>
          <button
            className={`nav-btn ${activeTab === 'videos' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('videos');
              if (isSubscribed && videosStack[videosStack.length - 1]?.items?.length === 0) {
                const target = videosStack[videosStack.length - 1] || { name: 'الفيديوهات', path: 'pdfs' };
                loadVideosFolder({ name: target.name, path: target.path }, false, false);
              }
            }}
          >
            <span className="nav-icon">🎬</span>
            <span className="nav-label">فيديوهات</span>
          </button>
          <button
            className={`nav-btn ${activeTab === 'ai' ? 'active' : ''}`}
            onClick={() => setActiveTab('ai')}
          >
            <span className="nav-icon">🤖</span>
            <span className="nav-label">المساعد الذكي</span>
          </button>
        </nav>
      </div>
    </>
  );
}
