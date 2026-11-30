import fs from 'fs';
import path from 'path';
import Head from 'next/head';
import { useState } from 'react';

export async function getStaticProps() {
  const publicDir = path.join(process.cwd(), 'public');

  // دالة لدمج الملفات في شجرة فولدرات متقسمة
  function insertIntoTree(root, parts, fileUrl) {
    let current = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isFile = i === parts.length - 1;
      if (isFile) {
        current.push({ name: part, type: 'file', url: fileUrl });
      } else {
        let folder = current.find((item) => item.type === 'folder' && item.name === part);
        if (!folder) {
          folder = { name: part, type: 'folder', children: [] };
          current.push(folder);
        }
        current = folder.children;
      }
    }
  }

  function sortTree(nodes) {
    nodes.sort((a, b) => {
      if (a.type === b.type) return a.name.localeCompare(b.name, 'ar');
      return a.type === 'folder' ? -1 : 1;
    });
    nodes.forEach((n) => {
      if (n.type === 'folder') sortTree(n.children);
    });
    return nodes;
  }

  function scanDir(dir, baseUrl = '') {
    if (!fs.existsSync(dir)) return [];
    const items = fs.readdirSync(dir, { withFileTypes: true });
    let result = [];

    for (const item of items) {
      if (item.name.startsWith('.') || item.name === 'readme.txt') continue;
      const fullPath = path.join(dir, item.name);
      const url = `${baseUrl}/${encodeURIComponent(item.name)}`;

      if (item.isDirectory()) {
        result.push({
          name: item.name,
          type: 'folder',
          children: scanDir(fullPath, url),
        });
      } else if (item.name !== 'archive.txt') {
        result.push({ name: item.name, type: 'file', url });
      }
    }
    return result;
  }

  let tree = scanDir(publicDir);

  // سحب كل ملفات وفولدرات Archive.org أوتوماتيك من كلمة واحدة في archive.txt
  const archiveFile = path.join(publicDir, 'archive.txt');
  if (fs.existsSync(archiveFile)) {
    const ids = fs
      .readFileSync(archiveFile, 'utf8')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const id of ids) {
      try {
        const res = await fetch(`https://archive.org/metadata/${id}`);
        const data = await res.json();
        if (data && Array.isArray(data.files)) {
          for (const f of data.files) {
            // تجاهل ملفات النظام الخاصة بـ Archive وعرض ملفات المحاضرات فقط
            if (
              f.source === 'original' &&
              !f.name.endsWith('_meta.xml') &&
              !f.name.endsWith('_files.xml') &&
              !f.name.endsWith('.sqlite')
            ) {
              const parts = f.name.split('/').filter(Boolean);
              const fileUrl = `https://archive.org/download/${id}/${f.name
                .split('/')
                .map(encodeURIComponent)
                .join('/')}`;
              insertIntoTree(tree, parts, fileUrl);
            }
          }
        }
      } catch (e) {
        console.error('Archive fetch error:', e);
      }
    }
  }

  return { props: { tree: sortTree(tree) } };
}

export default function Home({ tree }) {
  const [stack, setStack] = useState([{ name: 'الرئيسية', children: tree }]);
  const [dark, setDark] = useState(true);
  const [search, setSearch] = useState('');
  const [activeFile, setActiveFile] = useState(null); // لفتح الـ PDF جوه المنصة

  const current = stack[stack.length - 1];
  const filtered = current.children.filter((item) =>
    item.name.toLowerCase().includes(search.toLowerCase())
  );

  const theme = dark
    ? {
        bg: '#0f172a',
        header: '#1e293b',
        card: '#1e293b',
        cardHover: '#273549',
        border: '#334155',
        text: '#f8fafc',
        subText: '#94a3b8',
        accent: '#f59e0b',
        accentBg: 'rgba(245, 158, 11, 0.15)',
        btnBg: '#2563eb',
      }
    : {
        bg: '#f1f5f9',
        header: '#ffffff',
        card: '#ffffff',
        cardHover: '#f8fafc',
        border: '#e2e8f0',
        text: '#0f172a',
        subText: '#64748b',
        accent: '#d97706',
        accentBg: 'rgba(217, 119, 6, 0.12)',
        btnBg: '#2563eb',
      };

  const navigateTo = (index) => {
    setStack(stack.slice(0, index + 1));
    setSearch('');
  };

  // تجهيز رابط العرض الداخلي عشان يشتغل على الموبايل والكمبيوتر جوه المنصة
  const getViewerUrl = (url) => {
    const fullUrl = url.startsWith('http')
      ? url
      : typeof window !== 'undefined'
      ? `${window.location.origin}${url}`
      : url;
    return `https://docs.google.com/gview?url=${encodeURIComponent(fullUrl)}&embedded=true`;
  };

  return (
    <>
      <Head>
        <title>Campus Hub | المنصة الدراسية</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </Head>

      <style jsx global>{`
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          background-color: ${theme.bg};
          color: ${theme.text};
          font-family: 'Cairo', sans-serif;
          transition: background-color 0.25s ease, color 0.25s ease;
        }
        .item-card {
          transition: transform 0.18s ease, border-color 0.18s ease, background-color 0.18s ease;
        }
        .item-card:hover {
          transform: translateY(-2px);
          border-color: ${theme.accent} !important;
          background-color: ${theme.cardHover} !important;
        }
      `}</style>

      {/* شاشة عرض المحاضرة جوه المنصة (In-App PDF Viewer) */}
      {activeFile && (
        <div
          dir="rtl"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 50,
            background: '#0f172a',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div
            style={{
              padding: '12px 16px',
              background: '#1e293b',
              borderBottom: '1px solid #334155',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <button
              onClick={() => setActiveFile(null)}
              style={{
                padding: '8px 16px',
                borderRadius: 10,
                border: 'none',
                background: '#ef4444',
                color: '#fff',
                fontFamily: 'inherit',
                fontWeight: 700,
                fontSize: 14,
                cursor: 'pointer',
              }}
            >
              ✕ إغلاق
            </button>

            <span
              style={{
                color: '#f8fafc',
                fontWeight: 700,
                fontSize: 14,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {activeFile.name}
            </span>

            <a
              href={activeFile.url}
              download
              target="_blank"
              rel="noreferrer"
              style={{
                padding: '8px 14px',
                borderRadius: 10,
                background: '#2563eb',
                color: '#fff',
                textDecoration: 'none',
                fontWeight: 700,
                fontSize: 13,
                whiteSpace: 'nowrap',
              }}
            >
              تحميل ⬇
            </a>
          </div>

          <iframe
            src={getViewerUrl(activeFile.url)}
            style={{ flex: 1, width: '100%', border: 'none', background: '#fff' }}
            title={activeFile.name}
          />
        </div>
      )}

      <div dir="rtl" style={{ minHeight: '100vh', paddingBottom: 40 }}>
        <header
          style={{
            background: theme.header,
            borderBottom: `1px solid ${theme.border}`,
            padding: '16px 20px',
            position: 'sticky',
            top: 0,
            zIndex: 10,
          }}
        >
          <div style={{ maxWidth: 760, margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h1 style={{ fontSize: 22, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>🎓</span>
                <span>Campus Hub</span>
              </h1>
              <p style={{ fontSize: 13, color: theme.subText }}>منصة المحاضرات والملخصات الدراسية</p>
            </div>

            <button
              onClick={() => setDark(!dark)}
              style={{
                padding: '8px 14px',
                borderRadius: 999,
                border: `1px solid ${theme.border}`,
                background: theme.bg,
                color: theme.text,
                fontFamily: 'inherit',
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {dark ? '☀️ الوضع الفاتح' : '🌙 الوضع الليلي'}
            </button>
          </div>
        </header>

        <main style={{ maxWidth: 760, margin: '24px auto', padding: '0 16px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 16, fontSize: 14, color: theme.subText }}>
            {stack.map((step, i) => (
              <span key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  onClick={() => navigateTo(i)}
                  style={{
                    background: i === stack.length - 1 ? theme.accentBg : 'transparent',
                    color: i === stack.length - 1 ? theme.accent : theme.subText,
                    border: 'none',
                    padding: '4px 10px',
                    borderRadius: 8,
                    fontFamily: 'inherit',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {step.name}
                </button>
                {i < stack.length - 1 && <span>/</span>}
              </span>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`ابحث في ${current.name}...`}
              style={{
                flex: 1,
                padding: '12px 16px',
                borderRadius: 12,
                border: `1px solid ${theme.border}`,
                background: theme.card,
                color: theme.text,
                fontFamily: 'inherit',
                fontSize: 15,
                outline: 'none',
              }}
            />
            {stack.length > 1 && (
              <button
                onClick={() => navigateTo(stack.length - 2)}
                style={{
                  padding: '0 18px',
                  borderRadius: 12,
                  border: 'none',
                  background: theme.btnBg,
                  color: '#fff',
                  fontFamily: 'inherit',
                  fontWeight: 700,
                  fontSize: 14,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                رجوع ↩
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {filtered.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '48px 20px', background: theme.card, borderRadius: 16, border: `1px solid ${theme.border}`, color: theme.subText }}>
                <p style={{ fontSize: 16, fontWeight: 700 }}>لا توجد ملفات أو مجلدات هنا بعد</p>
              </div>
            ) : (
              filtered.map((item, idx) =>
                item.type === 'folder' ? (
                  <div
                    key={idx}
                    className="item-card"
                    onClick={() => {
                      setStack([...stack, item]);
                      setSearch('');
                    }}
                    style={{
                      padding: '16px 20px',
                      borderRadius: 14,
                      background: theme.card,
                      border: `1px solid ${theme.border}`,
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <span style={{ width: 42, height: 42, borderRadius: 10, background: theme.accentBg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>
                        📁
                      </span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 16 }}>{item.name}</div>
                        <div style={{ fontSize: 12, color: theme.subText }}>{item.children.length} عناصر</div>
                      </div>
                    </div>
                    <span style={{ width: 32, height: 32, borderRadius: '50%', background: theme.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, color: theme.subText }}>
                      ❮
                    </span>
                  </div>
                ) : (
                  <div
                    key={idx}
                    className="item-card"
                    onClick={() => setActiveFile(item)}
                    style={{
                      padding: '16px 20px',
                      borderRadius: 14,
                      background: theme.card,
                      border: `1px solid ${theme.border}`,
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <span style={{ width: 42, height: 42, borderRadius: 10, background: 'rgba(239, 68, 68, 0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>
                        📄
                      </span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{item.name}</div>
                        <div style={{ fontSize: 12, color: theme.subText }}>اضغط للقراءة داخل المنصة</div>
                      </div>
                    </div>
                    <span style={{ padding: '6px 14px', borderRadius: 8, background: theme.accentBg, color: theme.accent, fontWeight: 700, fontSize: 13 }}>
                      عرض 📖
                    </span>
                  </div>
                )
              )
            )}
          </div>
        </main>
      </div>
    </>
  );
}
