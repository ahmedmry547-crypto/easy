import fs from 'fs';
import path from 'path';
import Head from 'next/head';
import { useState, useMemo } from 'react';

export async function getStaticProps() {
  const publicDir = path.join(process.cwd(), 'public');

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

  let tree = [];

  // قراءة شجرة الفولدرات والملفات من رابط Google Drive
  const driveFile = path.join(publicDir, 'drive.txt');
  if (fs.existsSync(driveFile)) {
    const urls = fs
      .readFileSync(driveFile, 'utf8')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const scriptUrl of urls) {
      try {
        const res = await fetch(scriptUrl);
        const data = await res.json();
        if (Array.isArray(data)) {
          tree = tree.concat(data);
        }
      } catch (e) {
        console.error('Drive fetch error:', e);
      }
    }
  }

  return { props: { tree: sortTree(tree) } };
}

export default function Home({ tree }) {
  const [stack, setStack] = useState([{ name: 'الرئيسية', children: tree }]);
  const [dark, setDark] = useState(true);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [activeFile, setActiveFile] = useState(null);

  const current = stack[stack.length - 1];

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

  const theme = dark
    ? {
        bg: '#0b1120',
        surface: '#162032',
        surfaceHover: '#1e2c45',
        border: '#24324d',
        text: '#f8fafc',
        subText: '#8ea2c8',
        pillActiveBg: '#ffffff',
        pillActiveText: '#0b1120',
        pillBg: '#162032',
        accent: '#38bdf8',
        folderBadge: 'rgba(56, 189, 248, 0.14)',
        fileBadge: 'rgba(244, 63, 94, 0.14)',
        arrowBg: '#0f172a',
      }
    : {
        bg: '#f1f5f9',
        surface: '#ffffff',
        surfaceHover: '#f8fafc',
        border: '#e2e8f0',
        text: '#0f172a',
        subText: '#64748b',
        pillActiveBg: '#0f172a',
        pillActiveText: '#ffffff',
        pillBg: '#ffffff',
        accent: '#2563eb',
        folderBadge: 'rgba(37, 99, 235, 0.1)',
        fileBadge: 'rgba(225, 29, 72, 0.1)',
        arrowBg: '#f1f5f9',
      };

  const navigateTo = (index) => {
    setStack(stack.slice(0, index + 1));
    setSearch('');
    setFilterType('all');
  };

  return (
    <>
      <Head>
        <title>Campus Hub | المنصة الدراسية</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@500;600;700;800&display=swap"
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
        }
        .hub-card {
          transition: transform 0.18s ease, border-color 0.18s ease, background-color 0.18s ease;
        }
        .hub-card:hover {
          transform: translateY(-2px);
          border-color: ${theme.accent} !important;
          background-color: ${theme.surfaceHover} !important;
        }
        .hub-card:active {
          transform: scale(0.99);
        }
      `}</style>

      {/* شاشة عرض الملفات (PDF / MP3 / صور) جوه المنصة */}
      {activeFile && (
        <div
          dir="rtl"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100,
            background: '#0b1120',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div
            style={{
              padding: '12px 16px',
              background: '#162032',
              borderBottom: '1px solid #24324d',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <button
              onClick={() => setActiveFile(null)}
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                border: 'none',
                background: '#ef4444',
                color: '#fff',
                fontFamily: 'inherit',
                fontWeight: 700,
                fontSize: 13,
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
              href={activeFile.downloadUrl || activeFile.url}
              target="_blank"
              rel="noreferrer"
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                background: '#38bdf8',
                color: '#0b1120',
                textDecoration: 'none',
                fontWeight: 800,
                fontSize: 13,
                whiteSpace: 'nowrap',
              }}
            >
              تحميل ⬇
            </a>
          </div>

          <iframe
            src={activeFile.url}
            style={{ flex: 1, width: '100%', border: 'none', background: '#0b1120' }}
            title={activeFile.name}
            allow="autoplay"
          />
        </div>
      )}

      <div dir="rtl" style={{ minHeight: '100vh', paddingBottom: 80 }}>
        <header
          style={{
            background: dark ? 'rgba(11, 17, 32, 0.88)' : 'rgba(241, 245, 249, 0.9)',
            backdropFilter: 'blur(12px)',
            borderBottom: `1px solid ${theme.border}`,
            padding: '14px 18px',
            position: 'sticky',
            top: 0,
            zIndex: 20,
          }}
        >
          <div
            style={{
              maxWidth: 680,
              margin: '0 auto',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div
              onClick={() => navigateTo(0)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
            >
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 14,
                  background: 'linear-gradient(135deg, #2563eb, #38bdf8)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 20,
                  boxShadow: '0 4px 14px rgba(56, 189, 248, 0.25)',
                }}
              >
                🎓
              </div>
              <div>
                <h1 style={{ fontSize: 19, fontWeight: 800 }}>Campus Hub</h1>
                <p style={{ fontSize: 12, color: theme.subText, fontWeight: 600 }}>
                  منصة المحاضرات والملخصات
                </p>
              </div>
            </div>

            <button
              onClick={() => setDark(!dark)}
              style={{
                padding: '8px 14px',
                borderRadius: 999,
                border: `1px solid ${theme.border}`,
                background: theme.surface,
                color: theme.text,
                fontFamily: 'inherit',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <span>{dark ? '☀️' : '🌙'}</span>
              <span>{dark ? 'الوضع الفاتح' : 'الوضع الليلي'}</span>
            </button>
          </div>
        </header>

        <main style={{ maxWidth: 680, margin: '20px auto', padding: '0 16px' }}>
          <div
            style={{
              background: theme.surface,
              border: `1px solid ${theme.border}`,
              borderRadius: 20,
              padding: '18px 20px',
              marginBottom: 18,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <div>
                <span style={{ fontSize: 12, color: theme.accent, fontWeight: 700 }}>
                  المجلد الحالي
                </span>
                <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 2 }}>{current.name}</h2>
              </div>

              {stack.length > 1 && (
                <button
                  onClick={() => navigateTo(stack.length - 2)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: 999,
                    border: `1px solid ${theme.border}`,
                    background: theme.arrowBg,
                    color: theme.text,
                    fontFamily: 'inherit',
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  رجوع ↩
                </button>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                color: theme.subText,
              }}
            >
              {stack.map((step, i) => (
                <span key={i} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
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
                  {i < stack.length - 1 && <span>/</span>}
                </span>
              ))}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              gap: 8,
              marginBottom: 14,
              overflowX: 'auto',
              paddingBottom: 4,
            }}
          >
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
                    padding: '8px 18px',
                    borderRadius: 999,
                    border: `1px solid ${active ? theme.pillActiveBg : theme.border}`,
                    background: active ? theme.pillActiveBg : theme.pillBg,
                    color: active ? theme.pillActiveText : theme.subText,
                    fontFamily: 'inherit',
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div style={{ marginBottom: 18 }}>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`🔍 ابحث داخل ${current.name}...`}
              style={{
                width: '100%',
                padding: '13px 18px',
                borderRadius: 16,
                border: `1px solid ${theme.border}`,
                background: theme.surface,
                color: theme.text,
                fontFamily: 'inherit',
                fontSize: 14,
                outline: 'none',
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {filtered.length === 0 ? (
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
                <div style={{ fontSize: 32, marginBottom: 8 }}>📂</div>
                <p style={{ fontSize: 15, fontWeight: 700, color: theme.text }}>
                  لا توجد عناصر مطابقة هنا
                </p>
              </div>
            ) : (
              filtered.map((item, idx) =>
                item.type === 'folder' ? (
                  <div
                    key={idx}
                    className="hub-card"
                    onClick={() => {
                      setStack([...stack, item]);
                      setSearch('');
                      setFilterType('all');
                    }}
                    style={{
                      padding: '16px 18px',
                      borderRadius: 18,
                      background: theme.surface,
                      border: `1px solid ${theme.border}`,
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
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
                        <div style={{ fontWeight: 800, fontSize: 16 }}>{item.name}</div>
                        <div style={{ fontSize: 12, color: theme.subText, marginTop: 2 }}>
                          يحتوي على {(item.children || []).length} عناصر
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: '50%',
                        background: theme.arrowBg,
                        border: `1px solid ${theme.border}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 13,
                        color: theme.subText,
                      }}
                    >
                      ❮
                    </div>
                  </div>
                ) : (
                  <div
                    key={idx}
                    className="hub-card"
                    onClick={() => setActiveFile(item)}
                    style={{
                      padding: '16px 18px',
                      borderRadius: 18,
                      background: theme.surface,
                      border: `1px solid ${theme.border}`,
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                      <div
                        style={{
                          width: 46,
                          height: 46,
                          borderRadius: 14,
                          background: theme.fileBadge,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 22,
                          flexShrink: 0,
                        }}
                      >
                        📄
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontWeight: 700,
                            fontSize: 15,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.name}
                        </div>
                        <div style={{ fontSize: 12, color: theme.subText, marginTop: 2 }}>
                          اضغط للعرض والتشغيل داخل المنصة
                        </div>
                      </div>
                    </div>

                    <span
                      style={{
                        padding: '7px 14px',
                        borderRadius: 999,
                        background: theme.folderBadge,
                        color: theme.accent,
                        fontWeight: 800,
                        fontSize: 12,
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      فتح 📖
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
