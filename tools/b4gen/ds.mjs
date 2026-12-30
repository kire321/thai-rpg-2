import fs from 'fs';

function getKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY;
  const sk = fs.readFileSync('/app/.user/skills/deepseek/SKILL.md', 'utf8');
  const m = sk.match(/sk-or-v1-[A-Za-z0-9]+/);
  if (!m) throw new Error('no OpenRouter key found');
  return m[0];
}
const KEY = getKey();
const MODEL = process.env.DS_MODEL || 'deepseek/deepseek-v4.1-flash-1214';

export async function dsJson({ system, user, maxTokens = 4000, temperature = 0.5, retries = 4 }) {
  let errNote = '';
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user + (errNote ? `\n\nPrevious attempt failed: ${errNote}. Return ONLY valid JSON matching the schema exactly.` : '') },
          ],
          reasoning: { effort: 'none' },
          response_format: { type: 'json_object' },
          max_tokens: maxTokens,
          temperature,
        }),
      });
      if (!resp.ok) {
        const t = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${t.slice(0, 200)}`);
      }
      const j = await resp.json();
      const txt = j.choices?.[0]?.message?.content || '';
      const clean = txt.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      return { data: JSON.parse(clean), usage: j.usage };
    } catch (e) {
      errNote = String(e.message || e).slice(0, 160);
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw new Error(`dsJson failed after ${retries} tries: ${errNote}`);
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
