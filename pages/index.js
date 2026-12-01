import Head from 'next/head';
import { useState, useEffect, useMemo, useRef } from 'react';

const DB_NAME = 'DaftaryOfflineDB';
const DB_VERSION = 1;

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

function sortTree(nodes) {
  nodes.sort((a, b) => {
    if (a.type === b.type) return a.name.localeCompare(b.name, 'ar');
    return a.type === 'folder' ? -1 : 1;
  });
  nodes.forEach((n) => {
    if (n.type === 'folder' && Array.isArray(n.children)) sortTree(n.children);
  });
  return nodes;
}

function getFileIcon(name = '') {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return { icon: '📕', label: 'ملف PDF', color: '#f43f5e' };
  if (lower.match(/\.(mp3|wav|m4a|ogg)$/)) return { icon: '🎧', label: 'تسجيل صوتي', color: '#a855f7' };
  if (lower.match(/\.(jpg|jpeg|png|webp)$/)) return { icon: '🖼️', label: 'صورة / سبورة', color: '#10b981' };
  if (lower.match(/\.(mp4|mkv|webm)$/)) return { icon: '🎬', label: 'فيديو شرح', color: '#f59e0b' };
  return { icon: '📄', label: 'ملف دراسي', color: '#38bdf8' };
}

// عارض PDF مخصص للأندرويد يعمل بدون إنترنت 100% مع دعم التكبير والتصغير باللمس
function OfflinePdfCanvasViewer({ blob }) {
  const scrollRef = useRef(null);
  const containerRef = useRef(null);
  const [status, setStatus] = useState('جاري تجهيز صفحات الكتاب...');
  const [zoom, setZoom] = useState(1);
  const [baseWidth, setBaseWidth] = useState(360);

  const zoomRef = useRef(1);
  const pinchStateRef = useRef({ active: false, startDist: 0, startZoom: 1 });
  const lastTapRef = useRef(0);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    let cancelled = false;
    setZoom(1);
    zoomRef.current = 1;

    async function renderPdf() {
      try {
        if (!window.pdfjsLib) {
          await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
            script.onload = resolve;
            script.onerror = reject;
            document.head.appendChild(script);
          });
        }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc =
          'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

        const arrayBuffer = await blob.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({
          data: arrayBuffer,
          cMapUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/standard_fonts/',
          disableFontFace: true,
          useSystemFonts: false,
        }).promise;
        if (cancelled || !containerRef.current) return;

        containerRef.current.innerHTML = '';
        setStatus('');

        const desiredWidth = Math.min(window.innerWidth - 24, 800);
        setBaseWidth(desiredWidth);

        // دقة عالية للحفاظ على وضوح الخط العربي عند التكبير
        const renderMultiplier = Math.max(window.devicePixelRatio || 2, 2.5);

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
          if (cancelled) break;
          const page = await pdf.getPage(pageNum);
          const unscaledViewport = page.getViewport({ scale: 1 });
          const scale = (desiredWidth / unscaledViewport.width) * renderMultiplier;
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
          canvas.style.boxShadow = '0 4px 16px rgba(0,0,0,0.4)';

          containerRef.current.appendChild(canvas);
          const ctx = canvas.getContext('2d');
          await page.render({ canvasContext: ctx, viewport }).promise;
        }
      } catch (err) {
        if (!cancelled) {
          setStatus('تعذر عرض صفحات الـ PDF داخل التطبيق. تأكد من فتح الملف مرة واحدة أثناء وجود نت لتفعيل القارئ.');
        }
      }
    }

    renderPdf();
    return () => {
      cancelled = true;
    };
  }, [blob]);

  const applyZoom = (nextZoom, centerX = null, centerY = null) => {
    const clamped = Math.min(Math.max(nextZoom, 1), 3.5);
    const prevZoom = zoomRef.current;
    if (Math.abs(clamped - prevZoom) < 0.005) return;

    const el = scrollRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      const focalX = centerX !== null ? centerX - rect.left : rect.width / 2;
      const focalY = centerY !== null ? centerY - rect.top : rect.height / 2;
      const ratio = clamped / prevZoom;

      const targetScrollLeft = (el.scrollLeft + focalX) * ratio - focalX;
      const targetScrollTop = (el.scrollTop + focalY) * ratio - focalY;

      zoomRef.current = clamped;
      setZoom(clamped);

      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollLeft = targetScrollLeft;
          scrollRef.current.scrollTop = targetScrollTop;
        }
      });
    } else {
      zoomRef.current = clamped;
      setZoom(clamped);
    }
  };

  const getTouchDistance = (t1, t2) => {
    const dx = t1.clientX - t2.clientX;
    const dy = t1.clientY - t2.clientY;
    return Math.hypot(dx, dy);
  };

  const handleTouchStart = (e) => {
    if (e.touches.length === 2) {
      pinchStateRef.current = {
        active: true,
        startDist: getTouchDistance(e.touches[0], e.touches[1]),
        startZoom: zoomRef.current,
      };
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        const touch = e.touches[0];
        const next = zoomRef.current > 1.2 ? 1 : 2.1;
        applyZoom(next, touch.clientX, touch.clientY);
        lastTapRef.current = 0;
      } else {
        lastTapRef.current = now;
      }
    }
  };

  const handleTouchMove = (e) => {
    if (e.touches.length === 2 && pinchStateRef.current.active) {
      if (e.cancelable) e.preventDefault();
      const currentDist = getTouchDistance(e.touches[0], e.touches[1]);
      const scaleFactor = currentDist / pinchStateRef.current.startDist;
      const nextZoom = pinchStateRef.current.startZoom * scaleFactor;
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      applyZoom(nextZoom, midX, midY);
    }
  };

  const handleTouchEnd = (e) => {
    if (e.touches.length < 2) {
      pinchStateRef.current.active = false;
    }
  };

  return (
    <div style={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div
        ref={scrollRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{
          flex: 1,
          overflow: 'auto',
          WebkitOverflowScrolling: 'touch',
          touchAction: zoom > 1 ? 'pan-x pan-y' : 'pan-y',
          padding: '14px 12px 70px',
          background: '#0b1120',
        }}
      >
        {status && (
          <p style={{ color: '#94a3b8', fontWeight: 700, marginTop: 40, textAlign: 'center', padding: '0 20px' }}>
            {status}
          </p>
        )}
        <div
          ref={containerRef}
          style={{
            width: `${baseWidth * zoom}px`,
            margin: zoom <= 1 ? '0 auto' : '0',
            display: 'flex',
            flexDirection: 'column',
          }}
        />
      </div>

      {!status && (
        <div
          dir="ltr"
          style={{
            position: 'absolute',
            bottom: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(19, 29, 49, 0.92)',
            border: '1px solid #23324d',
            borderRadius: 999,
            padding: '6px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
            zIndex: 20,
          }}
        >
          <button
            onClick={() => applyZoom(zoom - 0.35)}
            disabled={zoom <= 1}
            style={{
              width: 30,
              height: 30,
              borderRadius: '50%',
              border: 'none',
              background: zoom <= 1 ? '#1e293b' : '#38bdf8',
              color: zoom <= 1 ? '#64748b' : '#0b1120',
              fontWeight: 900,
              fontSize: 16,
              cursor: 'pointer',
            }}
          >
            −
          </button>

          <button
            onClick={() => applyZoom(1)}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#f8fafc',
              fontFamily: 'inherit',
              fontWeight: 800,
              fontSize: 12,
              minWidth: 46,
              cursor: 'pointer',
            }}
          >
            {Math.round(zoom * 100)}%
          </button>

          <button
            onClick={() => applyZoom(zoom + 0.35)}
            disabled={zoom >= 3.5}
            style={{
              width: 30,
              height: 30,
              borderRadius: '50%',
              border: 'none',
              background: zoom >= 3.5 ? '#1e293b' : '#38bdf8',
              color: zoom >= 3.5 ? '#64748b' : '#0b1120',
              fontWeight: 900,
              fontSize: 16,
              cursor: 'pointer',
            }}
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

  const [activeTab, setActiveTab] = useState('drive');
  const [stack, setStack] = useState([{ name: 'الرئيسية', children: [] }]);
  const [dark, setDark] = useState(true);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');

  const [activeFile, setActiveFile] = useState(null);
  const [offlineBlobUrl, setOfflineBlobUrl] = useState(null);

  const [savedFiles, setSavedFiles] = useState([]);
  const [savedFolders, setSavedFolders] = useState([]);
  const [currentOfflineFolder, setCurrentOfflineFolder] = useState('root');
  const [downloadingIds, setDownloadingIds] = useState({});
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (msg, type = 'info') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3200);
  };

  const loadOfflineVault = async () => {
    try {
      const [files, folders] = await Promise.all([dbGetAll('files'), dbGetAll('folders')]);
      setSavedFiles(files);
      setSavedFolders(folders);
    } catch (e) {
      console.error(e);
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

      const sorted = sortTree(merged);
      setTree(sorted);
      localStorage.setItem('daftary_tree_cache', JSON.stringify(sorted));
      setIsOfflineMode(false);
      if (manual) showToast('✅ تم تحديث أحدث المحاضرات من الدرايف!', 'success');
    } catch (e) {
      const cached = localStorage.getItem('daftary_tree_cache');
      if (cached) setTree(JSON.parse(cached));
      setIsOfflineMode(true);
      setActiveTab('downloads');
      if (manual) showToast('⚠️ لا يوجد إنترنت — تم فتح قسم التنزيلات', 'warn');
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  };

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    if (!window.pdfjsLib) {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      document.head.appendChild(s);
    }

    loadOfflineVault();
    const cached = localStorage.getItem('daftary_tree_cache');
    if (cached) {
      const parsed = JSON.parse(cached);
      setTree(parsed);
      setStack([{ name: 'الرئيسية', children: parsed }]);
      setLoading(false);
    }
    if (!navigator.onLine) {
      setIsOfflineMode(true);
      setActiveTab('downloads');
      setLoading(false);
    } else {
      fetchDriveLive(false);
    }
  }, []);

  useEffect(() => {
    if (tree.length > 0) {
      setStack((prev) => {
        if (prev.length <= 1) return [{ name: 'الرئيسية', children: tree }];
        let nextStack = [{ name: 'الرئيسية', children: tree }];
        let cursor = tree;
        for (let i = 1; i < prev.length; i++) {
          const found = cursor.find((item) => item.type === 'folder' && item.name === prev[i].name);
          if (found) {
            nextStack.push(found);
            cursor = found.children || [];
          } else break;
        }
        return nextStack;
      });
    }
  }, [tree]);

  const saveSingleFileOffline = async (fileItem, targetFolderId = 'root', silent = false) => {
    if (!fileItem.id || scriptUrls.length === 0) {
      if (!silent) showToast('⚠️ تأكد من الاتصال بالإنترنت أولاً', 'warn');
      return false;
    }
    setDownloadingIds((prev) => ({ ...prev, [fileItem.id]: true }));
    if (!silent) showToast(`⏳ جاري حفظ "${fileItem.name}" داخل التطبيق...`);

    try {
      const apiUrl = `${scriptUrls[0]}?fileId=${encodeURIComponent(fileItem.id)}`;
      const res = await fetch(apiUrl, { redirect: 'follow' });
      const data = await res.json();

      if (data.error || !data.base64) throw new Error(data.error || 'فشل سحب الملف');

      const byteChars = atob(data.base64);
      const byteNumbers = new Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
      const blob = new Blob([new Uint8Array(byteNumbers)], { type: data.mimeType || 'application/pdf' });

      await dbPut('files', {
        id: fileItem.id,
        name: fileItem.name,
        mimeType: data.mimeType || 'application/pdf',
        blob,
        size: blob.size,
        folderId: targetFolderId,
        savedAt: Date.now(),
      });

      await loadOfflineVault();
      if (!silent) showToast(`📥 تم حفظ "${fileItem.name}" في قسم التنزيلات!`, 'success');
      return true;
    } catch (e) {
      if (!silent) showToast(`❌ تعذر حفظ "${fileItem.name}"`, 'warn');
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

    showToast(`📦 جاري تنزيل محتويات "${folderItem.name}" داخل التطبيق...`);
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
    showToast(`✅ تم حفظ مجلد "${folderItem.name}" (${count} ملفات) في التنزيلات!`, 'success');
  };

  const handleOpenFile = (item, isOfflineItem = false) => {
    if (offlineBlobUrl) {
      URL.revokeObjectURL(offlineBlobUrl);
      setOfflineBlobUrl(null);
    }

    const localCopy = isOfflineItem ? item : savedFiles.find((f) => f.id === item.id);
    if (localCopy && localCopy.blob && (isOfflineItem || isOfflineMode || !navigator.onLine)) {
      const url = URL.createObjectURL(localCopy.blob);
      setOfflineBlobUrl(url);
      setActiveFile({ ...localCopy, url, isLocal: true });
      return;
    }

    setActiveFile(item);
  };

  const handleCreateCustomFolder = async () => {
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
    showToast(`📁 تم إنشاء مجلد "${trimmed}"`, 'success');
  };

  const handleMoveSavedFile = async (fileObj, newFolderId) => {
    await dbPut('files', { ...fileObj, folderId: newFolderId });
    await loadOfflineVault();
    showToast('✅ تم نقل الملف للمجلد بنجاح', 'success');
  };

  const handleDeleteOfflineFile = async (id) => {
    await dbDelete('files', id);
    await loadOfflineVault();
    showToast('🗑️ تم حذف الملف من التنزيلات');
  };

  const handleDeleteOfflineFolder = async (folderId) => {
    await dbDelete('folders', folderId);
    const filesInFolder = savedFiles.filter((f) => f.folderId === folderId);
    for (const f of filesInFolder) await dbDelete('files', f.id);
    await loadOfflineVault();
    showToast('🗑️ تم حذف المجلد ومحتوياته');
  };

  const current = stack[stack.length - 1] || { name: 'الرئيسية', children: [] };

  const { foldersCount, filesCount, filtered } = useMemo(() => {
    const children = current.children || [];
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

  const theme = dark
    ? {
        bg: '#0b1120',
        surface: '#131d31',
        surfaceHover: '#1a2742',
        border: '#23324d',
        text: '#f8fafc',
        subText: '#94a3b8',
        pillActiveBg: '#38bdf8',
        pillActiveText: '#0b1120',
        pillBg: '#131d31',
        accent: '#38bdf8',
        folderBadge: 'rgba(56, 189, 248, 0.14)',
        fileBadge: 'rgba(244, 63, 94, 0.14)',
        successBadge: 'rgba(16, 185, 129, 0.16)',
        arrowBg: '#0d1526',
      }
    : {
        bg: '#f1f5f9',
        surface: '#ffffff',
        surfaceHover: '#f8fafc',
        border: '#e2e8f0',
        text: '#0f172a',
        subText: '#64748b',
        pillActiveBg: '#2563eb',
        pillActiveText: '#ffffff',
        pillBg: '#ffffff',
        accent: '#2563eb',
        folderBadge: 'rgba(37, 99, 235, 0.1)',
        fileBadge: 'rgba(225, 29, 72, 0.1)',
        successBadge: 'rgba(16, 185, 129, 0.14)',
        arrowBg: '#f1f5f9',
      };

  const navigateTo = (index) => {
    setStack(stack.slice(0, index + 1));
    setSearch('');
    setFilterType('all');
  };

  const currentFolderObj = savedFolders.find((f) => f.id === currentOfflineFolder);
  const visibleOfflineFolders = savedFolders.filter((f) => f.parentId === currentOfflineFolder);
  const visibleOfflineFiles = savedFiles.filter((f) => f.folderId === currentOfflineFolder);

  const isLocalPdf =
    activeFile?.isLocal &&
    (activeFile?.name?.toLowerCase().endsWith('.pdf') || activeFile?.mimeType === 'application/pdf');
  const isLocalAudio =
    activeFile?.isLocal &&
    (activeFile?.name?.toLowerCase().match(/\.(mp3|wav|m4a|ogg)$/) ||
      activeFile?.mimeType?.startsWith('audio/'));

  return (
    <>
      <Head>
        <title>دفتري | المنصة الدراسية</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5" />
        <meta name="theme-color" content="#0b1120" />
        <link rel="manifest" href="/manifest.json" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@500;600;700;800;900&display=swap"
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
        body {
          background-color: ${theme.bg};
          color: ${theme.text};
          font-family: 'Cairo', sans-serif;
          transition: background-color 0.25s ease, color 0.25s ease;
          overflow-x: hidden;
        }
        @keyframes fadeSlideUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
        .animate-item { animation: fadeSlideUp 0.28s ease forwards; }
        .spin-icon { display: inline-block; animation: spin 0.9s linear infinite; }
        .hub-card {
          transition: transform 0.2s ease, border-color 0.2s ease, background-color 0.2s ease;
        }
        .hub-card:hover {
          transform: translateY(-2px);
          border-color: ${theme.accent} !important;
          background-color: ${theme.surfaceHover} !important;
        }
        .action-btn:active { transform: scale(0.93); }
      `}</style>

      {toast && (
        <div
          dir="rtl"
          style={{
            position: 'fixed',
            bottom: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 200,
            background: toast.type === 'success' ? '#059669' : toast.type === 'warn' ? '#d97706' : '#1e293b',
            color: '#fff',
            padding: '11px 20px',
            borderRadius: 999,
            fontWeight: 700,
            fontSize: 13,
            boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
            whiteSpace: 'nowrap',
            maxWidth: '92vw',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {toast.msg}
        </div>
      )}

      {activeFile && (
        <div
          dir="rtl"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 150,
            background: '#0b1120',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div
            style={{
              padding: '12px 16px',
              background: '#131d31',
              borderBottom: '1px solid #23324d',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <button
              onClick={() => {
                setActiveFile(null);
                if (offlineBlobUrl) {
                  URL.revokeObjectURL(offlineBlobUrl);
                  setOfflineBlobUrl(null);
                }
              }}
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                border: 'none',
                background: '#ef4444',
                color: '#fff',
                fontFamily: 'inherit',
                fontWeight: 800,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              ✕ إغلاق
            </button>

            <div style={{ textAlign: 'center', minWidth: 0, flex: 1 }}>
              <div
                style={{
                  color: '#f8fafc',
                  fontWeight: 800,
                  fontSize: 14,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {activeFile.name}
              </div>
              {activeFile.isLocal && (
                <span style={{ fontSize: 11, color: '#34d399', fontWeight: 700 }}>
                  ⚡ يعمل بدون إنترنت من ذاكرة التطبيق
                </span>
              )}
            </div>

            {!activeFile.isLocal && (
              <button
                onClick={() => saveSingleFileOffline(activeFile)}
                disabled={savedIdsSet.has(activeFile.id) || downloadingIds[activeFile.id]}
                style={{
                  padding: '8px 14px',
                  borderRadius: 999,
                  border: 'none',
                  background: savedIdsSet.has(activeFile.id) ? '#10b981' : '#38bdf8',
                  color: '#0b1120',
                  fontFamily: 'inherit',
                  fontWeight: 800,
                  fontSize: 12,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {savedIdsSet.has(activeFile.id) ? 'محفوظ ✓' : 'حفظ أوفلاين 📥'}
              </button>
            )}
          </div>

          {isLocalPdf && activeFile.blob ? (
            <OfflinePdfCanvasViewer blob={activeFile.blob} />
          ) : isLocalAudio ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                gap: 20,
              }}
            >
              <div style={{ fontSize: 64 }}>🎧</div>
              <p style={{ color: '#f8fafc', fontWeight: 800, textAlign: 'center' }}>{activeFile.name}</p>
              <audio controls autoPlay src={activeFile.url} style={{ width: '100%', maxWidth: 420 }} />
            </div>
          ) : (
            <iframe
              src={activeFile.url}
              style={{ flex: 1, width: '100%', border: 'none', background: '#0b1120' }}
              title={activeFile.name}
              allow="autoplay"
            />
          )}
        </div>
      )}

      <div dir="rtl" style={{ minHeight: '100vh', paddingBottom: 90 }}>
        <header
          style={{
            background: dark ? 'rgba(11, 17, 32, 0.88)' : 'rgba(241, 245, 249, 0.92)',
            backdropFilter: 'blur(14px)',
            borderBottom: `1px solid ${theme.border}`,
            padding: '12px 16px',
            position: 'sticky',
            top: 0,
            zIndex: 30,
          }}
        >
          <div
            style={{
              maxWidth: 700,
              margin: '0 auto',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <div
              onClick={() => {
                setActiveTab('drive');
                navigateTo(0);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 11, cursor: 'pointer' }}
            >
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 15,
                  background: 'linear-gradient(135deg, #2563eb, #38bdf8)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 22,
                }}
              >
                📚
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <h1 style={{ fontSize: 20, fontWeight: 900 }}>دفتري</h1>
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: isOfflineMode ? 'rgba(245, 158, 11, 0.18)' : theme.successBadge,
                      color: isOfflineMode ? '#fbbf24' : '#10b981',
                      fontWeight: 800,
                    }}
                  >
                    {isOfflineMode ? 'أوفلاين' : 'مُحدّث تلقائياً'}
                  </span>
                </div>
                <p style={{ fontSize: 11, color: theme.subText, fontWeight: 600 }}>
                  منصة المحاضرات والملخصات
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                onClick={() => fetchDriveLive(true)}
                className="action-btn"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  border: `1px solid ${theme.border}`,
                  background: theme.surface,
                  color: theme.accent,
                  fontSize: 16,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <span className={syncing ? 'spin-icon' : ''}>🔄</span>
              </button>

              <button
                onClick={() => setDark(!dark)}
                className="action-btn"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  border: `1px solid ${theme.border}`,
                  background: theme.surface,
                  color: theme.text,
                  fontSize: 16,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {dark ? '☀️' : '🌙'}
              </button>
            </div>
          </div>

          <div
            style={{
              maxWidth: 700,
              margin: '12px auto 0',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 8,
              background: theme.surface,
              padding: 5,
              borderRadius: 16,
              border: `1px solid ${theme.border}`,
            }}
          >
            <button
              onClick={() => setActiveTab('drive')}
              style={{
                padding: '9px 12px',
                borderRadius: 12,
                border: 'none',
                background: activeTab === 'drive' ? theme.pillActiveBg : 'transparent',
                color: activeTab === 'drive' ? theme.pillActiveText : theme.subText,
                fontFamily: 'inherit',
                fontWeight: 800,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              ☁️ المواد والمحاضرات
            </button>

            <button
              onClick={() => setActiveTab('downloads')}
              style={{
                padding: '9px 12px',
                borderRadius: 12,
                border: 'none',
                background: activeTab === 'downloads' ? theme.pillActiveBg : 'transparent',
                color: activeTab === 'downloads' ? theme.pillActiveText : theme.subText,
                fontFamily: 'inherit',
                fontWeight: 800,
                fontSize: 13,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <span>📥 قسم التنزيلات</span>
              {savedFiles.length > 0 && (
                <span
                  style={{
                    background: activeTab === 'downloads' ? 'rgba(0,0,0,0.2)' : theme.folderBadge,
                    color: activeTab === 'downloads' ? 'inherit' : theme.accent,
                    padding: '1px 8px',
                    borderRadius: 999,
                    fontSize: 11,
                  }}
                >
                  {savedFiles.length}
                </span>
              )}
            </button>
          </div>
        </header>

        <main style={{ maxWidth: 700, margin: '18px auto', padding: '0 16px' }}>
          {activeTab === 'drive' ? (
            <>
              <div
                style={{
                  background: theme.surface,
                  border: `1px solid ${theme.border}`,
                  borderRadius: 20,
                  padding: '16px 18px',
                  marginBottom: 14,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 10,
                  }}
                >
                  <div>
                    <span style={{ fontSize: 11, color: theme.accent, fontWeight: 800 }}>
                      المجلد الحالي
                    </span>
                    <h2 style={{ fontSize: 19, fontWeight: 900, marginTop: 2 }}>{current.name}</h2>
                  </div>

                  {stack.length > 1 && (
                    <button
                      onClick={() => navigateTo(stack.length - 2)}
                      className="action-btn"
                      style={{
                        padding: '8px 15px',
                        borderRadius: 999,
                        border: `1px solid ${theme.border}`,
                        background: theme.arrowBg,
                        color: theme.text,
                        fontFamily: 'inherit',
                        fontWeight: 800,
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                    >
                      رجوع ↩
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5, fontSize: 12 }}>
                  {stack.map((step, i) => (
                    <span key={i} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <button
                        onClick={() => navigateTo(i)}
                        style={{
                          background: i === stack.length - 1 ? theme.folderBadge : 'transparent',
                          color: i === stack.length - 1 ? theme.accent : theme.subText,
                          border: 'none',
                          padding: '3px 10px',
                          borderRadius: 999,
                          fontFamily: 'inherit',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {step.name}
                      </button>
                      {i < stack.length - 1 && <span style={{ color: theme.subText }}>/</span>}
                    </span>
                  ))}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginBottom: 12, overflowX: 'auto' }}>
                {[
                  { id: 'all', label: `الكل (${(current.children || []).length})` },
                  { id: 'folder', label: `المجلدات (${foldersCount})` },
                  { id: 'file', label: `الملفات (${filesCount})` },
                ].map((tab) => {
                  const active = filterType === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setFilterType(tab.id)}
                      style={{
                        padding: '7px 16px',
                        borderRadius: 999,
                        border: `1px solid ${active ? theme.pillActiveBg : theme.border}`,
                        background: active ? theme.pillActiveBg : theme.pillBg,
                        color: active ? theme.pillActiveText : theme.subText,
                        fontFamily: 'inherit',
                        fontWeight: 800,
                        fontSize: 12,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div style={{ marginBottom: 16 }}>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`🔍 ابحث عن مادة أو محاضرة داخل ${current.name}...`}
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    borderRadius: 15,
                    border: `1px solid ${theme.border}`,
                    background: theme.surface,
                    color: theme.text,
                    fontFamily: 'inherit',
                    fontSize: 14,
                    outline: 'none',
                  }}
                />
              </div>

              {loading ? (
                <div style={{ textAlign: 'center', padding: 50, color: theme.subText }}>
                  <div style={{ fontSize: 30, marginBottom: 10 }} className="spin-icon">
                    ⏳
                  </div>
                  <p style={{ fontWeight: 700 }}>جاري مزامنة المحاضرات من Drive...</p>
                </div>
              ) : filtered.length === 0 ? (
                <div
                  style={{
                    textAlign: 'center',
                    padding: '45px 20px',
                    background: theme.surface,
                    borderRadius: 20,
                    border: `1px solid ${theme.border}`,
                    color: theme.subText,
                  }}
                >
                  <div style={{ fontSize: 34, marginBottom: 8 }}>📂</div>
                  <p style={{ fontSize: 15, fontWeight: 800, color: theme.text }}>
                    لا توجد ملفات مطابقة هنا
                  </p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                  {filtered.map((item, idx) => {
                    if (item.type === 'folder') {
                      const isFolderDownloading = downloadingIds[item.id];
                      return (
                        <div
                          key={idx}
                          className="hub-card animate-item"
                          style={{
                            padding: '14px 16px',
                            borderRadius: 18,
                            background: theme.surface,
                            border: `1px solid ${theme.border}`,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 10,
                          }}
                        >
                          <div
                            onClick={() => {
                              setStack([...stack, item]);
                              setSearch('');
                              setFilterType('all');
                            }}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 13,
                              flex: 1,
                              cursor: 'pointer',
                              minWidth: 0,
                            }}
                          >
                            <div
                              style={{
                                width: 46,
                                height: 46,
                                borderRadius: 14,
                                background: theme.folderBadge,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 22,
                                flexShrink: 0,
                              }}
                            >
                              📁
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontWeight: 800,
                                  fontSize: 15,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {item.name}
                              </div>
                              <div style={{ fontSize: 12, color: theme.subText, marginTop: 2 }}>
                                يحتوي على {(item.children || []).length} عناصر
                              </div>
                            </div>
                          </div>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              saveEntireFolderOffline(item);
                            }}
                            disabled={isFolderDownloading}
                            className="action-btn"
                            style={{
                              padding: '7px 12px',
                              borderRadius: 999,
                              border: `1px solid ${theme.border}`,
                              background: theme.arrowBg,
                              color: theme.accent,
                              fontFamily: 'inherit',
                              fontWeight: 800,
                              fontSize: 11,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                              flexShrink: 0,
                            }}
                          >
                            {isFolderDownloading ? 'جاري الحفظ...' : 'تنزيل الكل 📥'}
                          </button>
                        </div>
                      );
                    }

                    const meta = getFileIcon(item.name);
                    const isSaved = savedIdsSet.has(item.id);
                    const isBusy = downloadingIds[item.id];

                    return (
                      <div
                        key={idx}
                        className="hub-card animate-item"
                        style={{
                          padding: '14px 16px',
                          borderRadius: 18,
                          background: theme.surface,
                          border: `1px solid ${isSaved ? '#10b981' : theme.border}`,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <div
                          onClick={() => handleOpenFile(item, false)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 13,
                            minWidth: 0,
                            flex: 1,
                            cursor: 'pointer',
                          }}
                        >
                          <div
                            style={{
                              width: 46,
                              height: 46,
                              borderRadius: 14,
                              background: `${meta.color}20`,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 22,
                              flexShrink: 0,
                            }}
                          >
                            {meta.icon}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 800,
                                fontSize: 14,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {item.name}
                            </div>
                            <div style={{ fontSize: 11, color: theme.subText, marginTop: 2 }}>
                              {meta.label} • اضغط للفتح
                            </div>
                          </div>
                        </div>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isSaved) setActiveTab('downloads');
                            else saveSingleFileOffline(item);
                          }}
                          disabled={isBusy}
                          className="action-btn"
                          style={{
                            padding: '8px 13px',
                            borderRadius: 999,
                            border: 'none',
                            background: isSaved ? theme.successBadge : theme.folderBadge,
                            color: isSaved ? '#10b981' : theme.accent,
                            fontFamily: 'inherit',
                            fontWeight: 800,
                            fontSize: 12,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                          }}
                        >
                          {isBusy ? '⏳...' : isSaved ? 'محفوظ ✓' : 'تنزيل 📥'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="animate-item">
              <div
                style={{
                  background: theme.surface,
                  border: `1px solid ${theme.border}`,
                  borderRadius: 20,
                  padding: '16px 18px',
                  marginBottom: 16,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    marginBottom: 10,
                  }}
                >
                  <div>
                    <span style={{ fontSize: 11, color: '#10b981', fontWeight: 800 }}>
                      ⚡ متاح بدون إنترنت داخل التطبيق
                    </span>
                    <h2 style={{ fontSize: 19, fontWeight: 900, marginTop: 2 }}>
                      {currentOfflineFolder === 'root'
                        ? 'قسم التنزيلات المحفوظة'
                        : currentFolderObj?.name || 'مجلد محفوظ'}
                    </h2>
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    {currentOfflineFolder !== 'root' && (
                      <button
                        onClick={() => setCurrentOfflineFolder(currentFolderObj?.parentId || 'root')}
                        className="action-btn"
                        style={{
                          padding: '8px 14px',
                          borderRadius: 999,
                          border: `1px solid ${theme.border}`,
                          background: theme.arrowBg,
                          color: theme.text,
                          fontFamily: 'inherit',
                          fontWeight: 800,
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        رجوع ↩
                      </button>
                    )}

                    <button
                      onClick={() => setShowNewFolderInput(!showNewFolderInput)}
                      className="action-btn"
                      style={{
                        padding: '8px 14px',
                        borderRadius: 999,
                        border: 'none',
                        background: theme.accent,
                        color: '#0b1120',
                        fontFamily: 'inherit',
                        fontWeight: 800,
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                    >
                      + مجلد جديد
                    </button>
                  </div>
                </div>

                {showNewFolderInput && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="اسم المجلد الجديد..."
                      style={{
                        flex: 1,
                        padding: '10px 14px',
                        borderRadius: 12,
                        border: `1px solid ${theme.border}`,
                        background: theme.arrowBg,
                        color: theme.text,
                        fontFamily: 'inherit',
                        fontSize: 13,
                        outline: 'none',
                      }}
                    />
                    <button
                      onClick={handleCreateCustomFolder}
                      style={{
                        padding: '10px 18px',
                        borderRadius: 12,
                        border: 'none',
                        background: '#10b981',
                        color: '#fff',
                        fontFamily: 'inherit',
                        fontWeight: 800,
                        fontSize: 13,
                        cursor: 'pointer',
                      }}
                    >
                      إنشاء
                    </button>
                  </div>
                )}
              </div>

              {visibleOfflineFolders.length === 0 && visibleOfflineFiles.length === 0 ? (
                <div
                  style={{
                    textAlign: 'center',
                    padding: '50px 20px',
                    background: theme.surface,
                    borderRadius: 20,
                    border: `1px solid ${theme.border}`,
                    color: theme.subText,
                  }}
                >
                  <div style={{ fontSize: 38, marginBottom: 10 }}>📥</div>
                  <p style={{ fontSize: 16, fontWeight: 800, color: theme.text, marginBottom: 6 }}>
                    قسم التنزيلات فاضي حالياً
                  </p>
                  <p style={{ fontSize: 13, lineHeight: 1.6 }}>
                    اضغط على <strong>"تنزيل 📥"</strong> جنب أي محاضرة وهتتحفظ هنا تفتحها من غير نت!
                  </p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                  {visibleOfflineFolders.map((fld) => {
                    const countInside = savedFiles.filter((f) => f.folderId === fld.id).length;
                    return (
                      <div
                        key={fld.id}
                        className="hub-card"
                        style={{
                          padding: '14px 16px',
                          borderRadius: 18,
                          background: theme.surface,
                          border: `1px solid ${theme.border}`,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <div
                          onClick={() => setCurrentOfflineFolder(fld.id)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 13,
                            flex: 1,
                            cursor: 'pointer',
                          }}
                        >
                          <div
                            style={{
                              width: 46,
                              height: 46,
                              borderRadius: 14,
                              background: theme.folderBadge,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 22,
                            }}
                          >
                            📁
                          </div>
                          <div>
                            <div style={{ fontWeight: 800, fontSize: 15 }}>{fld.name}</div>
                            <div style={{ fontSize: 12, color: theme.subText }}>
                              {countInside} ملفات محفوظة أوفلاين
                            </div>
                          </div>
                        </div>

                        <button
                          onClick={() => handleDeleteOfflineFolder(fld.id)}
                          style={{
                            padding: '7px 12px',
                            borderRadius: 999,
                            border: 'none',
                            background: 'rgba(239, 68, 68, 0.14)',
                            color: '#ef4444',
                            fontFamily: 'inherit',
                            fontWeight: 800,
                            fontSize: 11,
                            cursor: 'pointer',
                          }}
                        >
                          حذف 🗑️
                        </button>
                      </div>
                    );
                  })}

                  {visibleOfflineFiles.map((fileObj) => {
                    const meta = getFileIcon(fileObj.name);
                    const sizeMB = fileObj.size ? (fileObj.size / (1024 * 1024)).toFixed(1) + ' MB' : '';
                    return (
                      <div
                        key={fileObj.id}
                        className="hub-card"
                        style={{
                          padding: '14px 16px',
                          borderRadius: 18,
                          background: theme.surface,
                          border: `1px solid ${theme.border}`,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 10,
                          }}
                        >
                          <div
                            onClick={() => handleOpenFile(fileObj, true)}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 13,
                              minWidth: 0,
                              flex: 1,
                              cursor: 'pointer',
                            }}
                          >
                            <div
                              style={{
                                width: 44,
                                height: 44,
                                borderRadius: 14,
                                background: `${meta.color}20`,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 21,
                                flexShrink: 0,
                              }}
                            >
                              {meta.icon}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontWeight: 800,
                                  fontSize: 14,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {fileObj.name}
                              </div>
                              <div style={{ fontSize: 11, color: '#10b981', fontWeight: 700 }}>
                                محفوظ أوفلاين {sizeMB && `• ${sizeMB}`}
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            <button
                              onClick={() => handleOpenFile(fileObj, true)}
                              style={{
                                padding: '7px 13px',
                                borderRadius: 999,
                                border: 'none',
                                background: theme.folderBadge,
                                color: theme.accent,
                                fontFamily: 'inherit',
                                fontWeight: 800,
                                fontSize: 12,
                                cursor: 'pointer',
                              }}
                            >
                              فتح 📖
                            </button>

                            <button
                              onClick={() => handleDeleteOfflineFile(fileObj.id)}
                              style={{
                                padding: '7px 10px',
                                borderRadius: 999,
                                border: 'none',
                                background: 'rgba(239, 68, 68, 0.14)',
                                color: '#ef4444',
                                fontFamily: 'inherit',
                                fontWeight: 800,
                                fontSize: 12,
                                cursor: 'pointer',
                              }}
                            >
                              🗑️
                            </button>
                          </div>
                        </div>

                        {savedFolders.length > 0 && (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'flex-end',
                              gap: 8,
                              borderTop: `1px solid ${theme.border}`,
                              paddingTop: 8,
                              fontSize: 11,
                              color: theme.subText,
                            }}
                          >
                            <span>نقل إلى مجلد:</span>
                            <select
                              value={fileObj.folderId}
                              onChange={(e) => handleMoveSavedFile(fileObj, e.target.value)}
                              style={{
                                background: theme.arrowBg,
                                color: theme.text,
                                border: `1px solid ${theme.border}`,
                                borderRadius: 8,
                                padding: '3px 8px',
                                fontFamily: 'inherit',
                                fontSize: 11,
                              }}
                            >
                              <option value="root">الرئيسية (التنزيلات)</option>
                              {savedFolders.map((f) => (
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
          )}
        </main>
      </div>
    </>
  );
}
