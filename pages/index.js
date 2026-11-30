import fs from 'fs';
import path from 'path';
import { useState } from 'react';

export async function getStaticProps() {
  const publicDir = path.join(process.cwd(), 'public');
  function scanDir(dir, baseUrl = '') {
    if (!fs.existsSync(dir)) return [];
    const items = fs.readdirSync(dir, { withFileTypes: true });
    return items
      .filter((item) => !item.name.startsWith('.') && item.name !== 'readme.txt')
      .map((item) => {
        const fullPath = path.join(dir, item.name);
        const url = `${baseUrl}/${encodeURIComponent(item.name)}`;
        if (item.isDirectory()) {
          return {
            name: item.name,
            type: 'folder',
            children: scanDir(fullPath, url),
          };
        }
        return {
          name: item.name,
          type: 'file',
          url,
        };
      });
  }
  return { props: { tree: scanDir(publicDir) } };
}

export default function Home({ tree }) {
  const [stack, setStack] = useState([{ name: 'المنصة الدراسية', children: tree }]);
  const current = stack[stack.length - 1];

  return (
    <div dir="rtl" style={{ maxWidth: 700, margin: '20px auto', padding: 16, fontFamily: 'sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h1 style={{ fontSize: 24, fontWeight: 'bold' }}>📚 {current.name}</h1>
        {stack.length > 1 && (
          <button
            onClick={() => setStack(stack.slice(0, -1))}
            style={{ padding: '8px 16px', borderRadius: 8, background: '#2563eb', color: '#fff', border: 'none', cursor: 'pointer' }}
          >
            رجوع ↩
          </button>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {current.children.length === 0 && <p>لا توجد ملفات هنا بعد.</p>}
        {current.children.map((item, idx) =>
          item.type === 'folder' ? (
            <div
              key={idx}
              onClick={() => setStack([...stack, item])}
              style={{ padding: 16, borderRadius: 12, border: '1px solid #444', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 'bold' }}
            >
              <span>📁 {item.name}</span>
              <span>⬅</span>
            </div>
          ) : (
            <a
              key={idx}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              style={{ padding: 16, borderRadius: 12, border: '1px solid #444', textDecoration: 'none', color: 'inherit', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
            >
              <span>📄 {item.name}</span>
              <span style={{ color: '#3b82f6', fontWeight: 'bold' }}>فتح / تحميل</span>
            </a>
          )
        )}
      </div>
    </div>
  );
}
