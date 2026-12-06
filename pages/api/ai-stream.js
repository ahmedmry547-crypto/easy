const MISTRAL_KEYS = (process.env.MISTRAL_KEYS || process.env.MISTRAL_API_KEY || "")
  .split(",")
  .map((k) => k.trim())
  .filter(Boolean);

const OR_PREFIX = "sk-or-" + "v1-";
const OPENROUTER_KEYS = (process.env.OPENROUTER_KEYS || process.env.OPENROUTER_API_KEY || "")
  .split(",")
  .map((k) => k.trim())
  .filter(Boolean);

function buildPrompt(action, lectureName, text, question) {
  const rules = [
    "قواعد التنسيق والأسلوب:",
    "1. اكتب باللغة العربية الواضحة والمنظمة، وضع المصطلح الإنجليزي بين قوسين فقط عند الحاجة.",
    "2. ممنوع تماماً استخدام الجداول (|---|) أو علامة الخط العمودي `|` نهائياً.",
    "3. عند شرح أي مكونات أو أنواع أو مقارنات، اكتب كل عنصر في سطور رأسية واضحة بهذا الشكل:",
    "### 1. اسم العنصر (English Name)",
    "- **الوصف:** شرح مختصر ومباشر.",
    "- **أمثلة:** أمثلة واضحة.",
    "4. استخدم `##` للعناوين الرئيسية و `>` للملاحظات المهمة.",
    "5. كن مركزاً ومباشراً ومفيداً بدون مقدمات طويلة أو تكرار.",
    `اسم المحاضرة: ${lectureName}\n\n`,
  ].join("\n");

  if (action === "summary") {
    return `${rules}لخّص أهم الأفكار والتعريفات والنقاط الأساسية في المحاضرة التالية بشكل واضح ومركز:\n\n${text}`;
  }
  if (action === "explain") {
    return `${rules}اشرح أهم مفاهيم المحاضرة التالية بأسلوب مبسط ومباشر مع مثال واضح لكل فكرة:\n\n${text}`;
  }
  if (action === "quiz") {
    return `${rules}اكتب 6 أسئلة اختيار من متعدد مركّزة على أهم نقاط المحاضرة، وفي النهاية قسم "## الإجابات النموذجية والتفسير":\n\n${text}`;
  }
  if (action === "exam") {
    return `${rules}اكتب امتحاناً قصيراً مركزاً على المحاضرة (اختيار من متعدد + صح وخطأ + سؤال مقالي)، وفي النهاية قسم "## نموذج الإجابة":\n\n${text}`;
  }
  return `${rules}سؤال الطالب: ${question}\n\nأجب بدقة ووضوح بناءً على النص التالي:\n\n${text}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const body = req.body || {};
  const action = body.action || "summary";
  const lectureName = String(body.lectureName || "محاضرة");
  const text = String(body.text || "").slice(0, 12000);
  const question = String(body.question || "").trim();

  if (!text) {
    return res.status(400).json({ ok: false, error: "لا يوجد نص في الملف" });
  }

  const prompt = buildPrompt(action, lectureName, text, question);

  const providers = [
    ...MISTRAL_KEYS.map((key) => ({
      url: "https://api.mistral.ai/v1/chat/completions",
      key,
      model: "mistral-small-latest",
    })),
    ...OPENROUTER_KEYS.map((key) => ({
      url: "https://openrouter.ai/api/v1/chat/completions",
      key,
      model: "openrouter/free",
    })),
  ];

  let lastError = "كل المفاتيح مشغولة حالياً، حاول مرة أخرى";

  for (const item of providers) {
    try {
      const upstream = await fetch(item.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${item.key}`,
        },
        body: JSON.stringify({
          model: item.model,
          messages: [
            {
              role: "system",
              content:
                "أنت مساعد مذاكرة سريع ومباشر. اكتب شرحاً منظماً ومريحاً للعين ومركزاً باللغة العربية الواضحة، وضع المصطلحات الإنجليزية بين قوسين فقط. ممنوع استخدام الجداول أو علامة | أو |---|؛ اعرض كل عنصر في سطور رأسية منظمة.",
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.3,
          max_tokens: 2200,
          stream: true,
        }),
      });

      if (!upstream.ok || !upstream.body) {
        lastError = `خطأ كود ${upstream.status}`;
        continue;
      }

      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("X-Accel-Buffering", "no");

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === "[DONE]") break;
          try {
            const json = JSON.parse(payload);
            const token = json.choices?.[0]?.delta?.content;
            if (token) {
              res.write(token);
            }
          } catch (_) {}
        }
      }

      return res.end();
    } catch (err) {
      lastError = err.message || "خطأ في الاتصال";
    }
  }

  return res.status(502).json({ ok: false, error: lastError });
}
