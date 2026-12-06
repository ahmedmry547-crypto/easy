import * as webpushModule from 'web-push';

const webpush = webpushModule.default || webpushModule;

const PUBLIC_KEY =
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
    'BNl2YhlculBGPtH3L9fke6H8iPbD6HYhWmPGxy2HdKQAenDZszuTArOJQemCnUjuWC9MGegnJWtHdxFGssRSpEk';
const PRIVATE_KEY =
    process.env.VAPID_PRIVATE_KEY ||
    'hgAVA1YgfNnwOPJewCaroKTbme-JhnEZpFTTCyN1k6g';
const APPS_SCRIPT_URL =
    process.env.APPS_SCRIPT_PUSH_URL ||
    'https://script.google.com/macros/s/AKfycbzppdVzpI7rpGdgpz3XNujGC9_lSp4edTMQckFH9r9dic4QkAeOz5ysPJOsnmiQuVwObQ/exec';
const CRON_SECRET = process.env.PUSH_CRON_SECRET || 'daftary_push_2026';

try {
    if (webpush && typeof webpush.setVapidDetails === 'function') {
        webpush.setVapidDetails('mailto:daftary.study@gmail.com', PUBLIC_KEY, PRIVATE_KEY);
    }
} catch (_) { }

async function safeAppsScriptGet(url) {
    const r = await fetch(url, { redirect: 'follow' });
    const text = await r.text();
    try {
        return JSON.parse(text);
    } catch (_) {
        throw new Error(`Apps Script non-JSON response (HTTP ${r.status}): ${text.slice(0, 120)}`);
    }
}

async function safeAppsScriptPost(url, payload) {
    const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'follow',
        body: JSON.stringify(payload),
    });
    const text = await r.text();
    try {
        return JSON.parse(text);
    } catch (_) {
        return { ok: r.ok, raw: text.slice(0, 120) };
    }
}

export default async function handler(req, res) {
    if (req.method === 'POST') {
        const { action, subscription, endpoint, level, summary, pendingList } = req.body || {};
        const cleanList = Array.isArray(pendingList)
            ? pendingList.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 15)
            : [];
        const packedSummary =
            cleanList.length > 0
                ? JSON.stringify({ list: cleanList, idx: 0 })
                : summary || '';

        try {
            if (action === 'subscribe' && subscription && subscription.endpoint) {
                await safeAppsScriptPost(APPS_SCRIPT_URL, {
                    action: 'save_push_sub',
                    endpoint: subscription.endpoint,
                    subscription: JSON.stringify(subscription),
                    level: level || '1',
                    summary: packedSummary || 'عندك محاضرات لسه ما خلصتهاش — ادخل ذاكر دلوقتي!',
                });

                try {
                    await webpush.sendNotification(
                        subscription,
                        JSON.stringify({
                            title: `دفتري • تم تفعيل إشعارات Level ${level || '1'} 🔔`,
                            body: cleanList[0] || summary || 'هفكّرك كل 4 ساعات بالمحاضرات اللي وراك حتى لو التطبيق مقفول!',
                            url: '/',
                        })
                    );
                } catch (_) { }

                return res.status(200).json({ ok: true });
            }

            if (action === 'sync' && endpoint) {
                await safeAppsScriptPost(APPS_SCRIPT_URL, {
                    action: 'sync_push_sub',
                    endpoint,
                    level: level || '1',
                    summary: packedSummary || '',
                });
                return res.status(200).json({ ok: true });
            }

            return res.status(400).json({ ok: false, error: 'Invalid action' });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    }

    if (req.method === 'GET') {
        const { action, secret } = req.query || {};
        if (action !== 'broadcast' || secret !== CRON_SECRET) {
            return res.status(401).json({ ok: false, error: 'Unauthorized' });
        }

        try {
            const data = await safeAppsScriptGet(`${APPS_SCRIPT_URL}?action=get_push_subs`);
            const subs = Array.isArray(data?.subs) ? data.subs : [];

            let sent = 0;
            let removed = 0;
            const sentMessages = [];

            for (const row of subs) {
                try {
                    const subObj =
                        typeof row.subscription === 'string' ? JSON.parse(row.subscription) : row.subscription;
                    if (!subObj || !subObj.endpoint) continue;

                    const lvlText = row.level === '2' ? 'Level 2' : 'Level 1';
                    let bodyText = `راجع محاضرات ${lvlText} دلوقتي وكمّل اللي وراك!`;
                    const rawSummary = (row.summary || '').trim();

                    if (rawSummary.startsWith('{') || rawSummary.startsWith('[')) {
                        try {
                            const parsed = JSON.parse(rawSummary);
                            const list = Array.isArray(parsed)
                                ? parsed
                                : Array.isArray(parsed?.list)
                                  ? parsed.list
                                  : [];
                            const curIdx =
                                !Array.isArray(parsed) && Number.isFinite(Number(parsed?.idx))
                                    ? Math.max(0, Math.floor(Number(parsed.idx)))
                                    : 0;

                            if (list.length > 0) {
                                const activeIdx = curIdx % list.length;
                                bodyText = String(list[activeIdx] || bodyText);
                                const nextIdx = (activeIdx + 1) % list.length;
                                await safeAppsScriptPost(APPS_SCRIPT_URL, {
                                    action: 'sync_push_sub',
                                    endpoint: row.endpoint,
                                    level: row.level || '1',
                                    summary: JSON.stringify({ list, idx: nextIdx }),
                                });
                            }
                        } catch (_) {
                            bodyText = rawSummary;
                        }
                    } else if (rawSummary) {
                        bodyText = rawSummary;
                    }

                    await webpush.sendNotification(
                        subObj,
                        JSON.stringify({
                            title: `دفتري (${lvlText}) • تذكير المذاكرة 🤖`,
                            body: bodyText,
                            url: '/',
                        })
                    );
                    sent += 1;
                    sentMessages.push(bodyText);
                } catch (err) {
                    if (err && (err.statusCode === 410 || err.statusCode === 404)) {
                        removed += 1;
                        try {
                            await safeAppsScriptPost(APPS_SCRIPT_URL, {
                                action: 'remove_push_sub',
                                endpoint: row.endpoint,
                            });
                        } catch (_) { }
                    }
                }
            }

            return res.status(200).json({ ok: true, total: subs.length, sent, removed, sentMessages });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err.message });
        }
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
}
