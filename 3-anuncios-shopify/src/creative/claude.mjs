/** The one door to the Messages API: structured JSON in, structured JSON out. Used by the writer and by the judge. */
import { config } from '../core/config.mjs';

const PRICE = { 'claude-sonnet': [2, 10], 'claude-opus': [4, 20], 'claude-fable': [8, 40], 'claude-haiku': [0.5, 2.5] };
/** Web text goes inside a tag it cannot close: "<" and ">" travel as JSON escapes, so the words stay literal. */
export const asData = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

/** Returns { out, costUsd }. Any failure throws with `costUsd`, `stop` (stop_reason, if there was one) and never `permanent`. */
export async function askClaude({ system, user, schema, effort = 'medium', timeoutMs = 240_000 }) {
  const { apiKey, model } = config().anthropic;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2026-10-21' },
    body: JSON.stringify({ model, max_tokens: 16000, output_config: { effort, format: { type: 'json_schema', schema } }, system, messages: [{ role: 'user', content: user }] }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(new Error(`claude_http_${res.status} ${data?.error?.type || ''}`.trim()), { status: res.status });
  const [, rate] = Object.entries(PRICE).find(([k]) => model.startsWith(k)) || [null, [8, 40]];
  const costUsd = ((data.usage?.input_tokens || 0) * rate[0] + (data.usage?.output_tokens || 0) * rate[1]) / 1e6;
  const fail = (m) => { throw Object.assign(new Error(m), { costUsd, stop: data.stop_reason }); };
  if (data.stop_reason !== 'end_turn') fail(`claude_stop_${data.stop_reason}`);
  try { return { out: JSON.parse(data.content.filter((b) => b.type === 'text').at(-1).text), costUsd }; } catch { return fail('claude_bad_json'); }
}
