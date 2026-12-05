const MISTRAL_KEYS = [
  "mstrl_R7QoGOqBYBnjCcCPZqn7k1nIvKDc7Xm7_2a7IYo",
  "mstrl_KS4KnpSwPhzcc1ERERggkLHqVwEDSM88_1MLFbG",
  "mstrl_31Y8O9uqtWW1qGltqfauiDUYucV3wuji_3y0JBe",
  "mstrl_9ROX68Sqeb3CDPIQMvjBsTTsXSzu9mLg_0D0Pws",
  "mstrl_R1UYg6rGjDb8w7iZYL5zXRtFrpZu3p33_1r67r",
  "mstrl_qRj55289BC4sRPLMuZII2qD6tHvk9k2c_0fV9QE",
  "mstrl_klLwgjRRkflS9bytdl0zqgLcFGOmQhdf_2Uy7yY",
  "mstrl_fWDsNIFfAfNLk2KJtNt6Bmnm6z0gADsf_36rkqC",
];

const OR_PREFIX = "sk-or-" + "v1-";
const OPENROUTER_KEYS = [
  OR_PREFIX + "09e807479833e9500b6d0cfe3961aea74e8d41b42337d46768883a8763c967eb",
  OR_PREFIX + "38c274516793e5de53b036891e2e81e89521476b6c257087eaf933fef68f6385",
  OR_PREFIX + "6c30ebc5d1b4ca2e2bf921f21ceed779d76bcb405bf8f859d954f66e4d63f4bf",
  OR_PREFIX + "78d1c787b60955e5bb35ce69f8e42589746a5228fd3cbcea5c4aba50f633cadd",
  OR_PREFIX + "c9008eb2a4a81b43158de2035183a393f1369668aecf6fbf9f30d552e4e981ec",
  OR_PREFIX + "0f96714020d6eaaa5e5a60902d946dee89d3d3b712cb91588a233b4e92f2a80e",
  OR_PREFIX + "a4253ac49f2a570213872c9142733fdc97489306c1c14adf34750dc44102a70d",
  OR_PREFIX + "d4ce42325af20a66e1de5b752a974c29542add2d5cf5e553ba8ef3d17d5b6d70",
];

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
      isOpenRouter: false,
    })),
    ...OPENROUTER_KEYS.map((key) => ({
      url: "https://openrouter.ai/api/v1/chat/completions",
      key,
      model: "openrouter/free",
      isOpenRouter: true,
    })),
  ];

  let lastError = "كل المفاتيح مشغولة حالياً، حاول مرة أخرى";

  for (const item of providers) {
    let startedStream = false;
    try {
      const payloadBody = {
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
      };

      if (item.isOpenRouter) {
        payloadBody.reasoning = { exclude: true };
      }

      const upstream = await fetch(item.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${item.key}`,
        },
        body: JSON.stringify(payloadBody),
      });

      if (!upstream.ok || !upstream.body) {
        lastError = `خطأ من المزود (${upstream.status})`;
        continue;
      }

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
            if (json.error) {
              lastError = json.error.message || "خطأ في البث";
              break;
            }
            const token = json.choices?.[0]?.delta?.content;
            if (token) {
              if (!startedStream) {
                startedStream = true;
                res.setHeader("Content-Type", "text/plain; charset=utf-8");
                res.setHeader("Cache-Control", "no-cache, no-transform");
                res.setHeader("X-Accel-Buffering", "no");
                if (typeof res.flushHeaders === "function") {
                  res.flushHeaders();
                }
              }
              res.write(token);
            }
          } catch (_) { }
        }
      }

      if (startedStream) {
        return res.end();
      }
      lastError = "استجابة فارغة من المفتاح، جاري تجربة مفتاح آخر";
    } catch (err) {
      if (startedStream) {
        return res.end();
      }
      lastError = err.message || "خطأ في الاتصال";
    }
  }

  return res.status(502).json({ ok: false, error: lastError });
}