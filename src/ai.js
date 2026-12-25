import { getPrivate, setPrivate } from './private.js';

// Nearly every AI service accepts OpenAI's format. Claude has its own.
export const SERVICES = {
  gemini: { name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', keys: 'https://aistudio.google.com/apikey', prefer: [/helium/, /flash(?!.*lite)/], note: "On Gemini's free plan, Google's reviewers may read what is sent, and its terms ask you not to send personal information. Use a key with billing turned on for your resume." },
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', keys: 'https://platform.openai.com/api-keys', prefer: [/^gpt-[\d.]+-sol$/, /^gpt-[\d.]+-terra$/, /^gpt-\d/] },
  claude: { name: 'Anthropic Claude', base: 'https://api.anthropic.com/v1', keys: 'https://platform.claude.com/settings/keys', prefer: [/sonnet/, /haiku/], ownFormat: true },
  other: { name: 'Another service', prefer: [/claude-sonnet/, /gpt-[\d.]+/, /gemini/, /qwen|llama|mistral|gemma/], note: 'Anything that accepts the OpenAI format, such as OpenRouter. With Ollama (http://localhost:11434/v1) nothing leaves this computer.' },
};
const NOT_FOR_TEXT = /embed|tts|whisper|transcri|audio|realtime|image|vision-preview|dall|moderation|sora|veo|imagen|video|live|aqa|robotics|computer-use/i;

async function call(ai, path, body) {
  let res;
  try {
    res = await fetch(`${ai.base}${path}`, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(180_000), redirect: 'error',
      headers: { 'content-type': 'application/json', ...(SERVICES[ai.service].ownFormat ? { 'x-api-key': ai.key, 'anthropic-version': '2023-06-01' } : ai.key ? { authorization: `Bearer ${ai.key}` } : {}) },
    });
  } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'The AI service took too long to answer. Try again, or pick a faster model in Settings.' : 'The AI service could not be reached'); }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* Not JSON; handled below. */ }
  if (res.ok && data) return data;
  const said = String((Array.isArray(data) ? data[0] : data)?.error?.message ?? data?.message ?? '').replace(/\s+/g, ' ').slice(0, 200);
  const known = { 401: "The AI service didn't accept this key", 403: "This key isn't allowed to do that", 404: "That model isn't available. Pick another in Settings", 402: 'The AI account needs credit', 429: 'The AI service says you have reached your limit. Wait a while, or check your plan' }[res.status];
  throw new Error(`${known ?? (/api key/i.test(said) ? "The AI service didn't accept this key" : `The AI service answered with error ${res.status}`)}.${said ? ` It said: ${said}` : ''}`);
}

/** Checks a key by listing the models it can use, then stores it. Leaving the key empty keeps the stored one. */
export async function connectAi({ service, key, base, model }) {
  if (!SERVICES[service]) throw new Error('Choose an AI service');
  const old = await getPrivate('ai');
  const ai = { service, key: String(key ?? '').trim() || (old?.service === service ? old.key : ''), base: SERVICES[service].base ?? String(base ?? '').trim().replace(/\/+$/, '') };
  if (service === 'other') {
    let url;
    try { url = new URL(ai.base); } catch { throw new Error('Enter the address of the service, such as https://openrouter.ai/api/v1'); }
    // A key sent over plain http could be read on the way, so that's only for this computer.
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && /^(?:localhost|127\.0\.0\.1|host\.(?:docker|containers)\.internal)$/.test(url.hostname))) throw new Error('The address has to start with https://');
  } else if (!ai.key) throw new Error('Paste your key first');
  const { data = [] } = await call(ai, `/models${SERVICES[service].ownFormat ? '?limit=100' : ''}`);
  const models = data.map((m) => String(m.id).replace(/^models\//, '')).filter((id) => !NOT_FOR_TEXT.test(id)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  if (!models.length) throw new Error('This key has no models that can write text');
  const pick = SERVICES[service].prefer?.map((p) => models.find((m) => p.test(m))).find(Boolean) ?? models[0];
  await setPrivate('ai', { ...ai, models: models.slice(0, 1000), model: models.includes(model) ? model : pick });
}
export const disconnectAi = () => setPrivate('ai', undefined);

/** What the page shows. The key never leaves the server. */
export async function aiStatus() {
  const ai = await getPrivate('ai');
  return { services: Object.entries(SERVICES).map(([id, { name, keys, note }]) => ({ id, name, keys, note })), connected: ai && { service: ai.service, name: SERVICES[ai.service].name, base: ai.base, model: ai.model, models: ai.models } };
}

/** Sends one request and returns the text of the answer. */
export async function askAi(instructions, request) {
  const ai = await getPrivate('ai');
  if (!ai) throw new Error('Add an AI key under Settings first');
  if (SERVICES[ai.service].ownFormat) {
    const r = await call(ai, '/messages', { model: ai.model, max_tokens: 16_000, system: instructions, messages: [{ role: 'user', content: request }] });
    if (r.stop_reason === 'max_tokens') throw new Error('The answer was cut short. Try again, or pick another model in Settings.');
    return { model: ai.model, text: r.content?.filter((c) => c.type === 'text').map((c) => c.text).join('') ?? '' };
  }
  const r = await call(ai, '/chat/completions', { model: ai.model, messages: [{ role: 'system', content: instructions }, { role: 'user', content: request }] });
  const answer = r.choices?.[0];
  if (answer?.finish_reason === 'length') throw new Error('The answer was cut short. Try again, or pick another model in Settings.');
  return { model: ai.model, text: String(answer?.message?.content ?? '') };
}
