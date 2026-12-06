const APPS_SCRIPT_URL =
  process.env.APPS_SCRIPT_PUSH_URL ||
  'https://script.google.com/macros/s/AKfycbzppdVzpI7rpGdgpz3XNujGC9_lSp4edTMQckFH9r9dic4QkAeOz5ysPJOsnmiQuVwObQ/exec';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const action = req.query?.action === 'feedback' ? 'get_feedback' : 'get_leaderboard';
    const adminKey = req.query?.adminKey ? `&adminKey=${encodeURIComponent(String(req.query.adminKey))}` : '';
    try {
      const r = await fetch(`${APPS_SCRIPT_URL}?action=${action}${adminKey}`, { redirect: 'follow' });
      const text = await r.text();
      return res.status(200).json(JSON.parse(text));
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  if (req.method === 'POST') {
    try {
      const r = await fetch(APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'follow',
        body: JSON.stringify(req.body || {}),
      });
      const text = await r.text();
      return res.status(200).json(JSON.parse(text));
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}
