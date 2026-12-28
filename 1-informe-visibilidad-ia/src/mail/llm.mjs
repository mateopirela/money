// Cliente de Claude con salida estructurada. Nunca recibe herramientas: solo devuelve datos.
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';

const TIMEOUT_MS = 60_000;
// El razonamiento cuenta para max_tokens y no se puede apagar en los modelos actuales.
const MIN_TOKENS = 4_000;
const supportsEffort = (model) => /claude-(opus|sonnet|haiku|fable|mythos)-5|claude-(opus-4-[5-8]|sonnet-4-6)/.test(model);

export class LlmError extends Error { constructor(message, reason) { super(message); this.name = 'LlmError'; this.reason = reason; } }

export function createLlm(config, { client } = {}) {
  if (!config.llm.apiKey && !client) return null;
  const api = client || new Anthropic({ apiKey: config.llm.apiKey, timeout: TIMEOUT_MS, maxRetries: 1 });
  const { model } = config.llm;

  return {
    model,
    async json({ system, prompt, schema, maxTokens = MIN_TOKENS, effort = 'low', timeoutMs = TIMEOUT_MS }) {
      const format = jsonSchemaOutputFormat(schema);
      const request = {
        model, max_tokens: Math.max(maxTokens, MIN_TOKENS), system,
        messages: [{ role: 'user', content: prompt }],
        output_config: { format: { type: format.type, schema: format.schema }, ...(supportsEffort(model) && { effort }) },
        // Si el modelo rechaza por seguridad, la API reintenta con su modelo alternativo.
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      };
      let last;
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await api.beta.messages.create(request, { timeout: timeoutMs });
        if (res.stop_reason === 'refusal') throw new LlmError('El modelo rechazó la petición', 'refusal');
        if (res.stop_reason !== 'end_turn') { last = new LlmError(`Respuesta incompleta: ${res.stop_reason}`, res.stop_reason); continue; }
        let data;
        try { data = JSON.parse(res.content.filter((b) => b.type === 'text').at(-1)?.text ?? ''); } catch { last = new LlmError('La respuesta no es JSON', 'invalid_json'); continue; }
        const problems = validate(schema, data);
        if (!problems.length) return data;
        last = new LlmError(`No cumple el esquema: ${problems.slice(0, 5).join('; ')}`, 'schema');
      }
      throw last;
    },
  };
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

/** Subconjunto de JSON Schema que usa este proyecto. Devuelve la lista de problemas. */
export function validate(schema, value, path = '$') {
  if (!schema || schema === true) return [];
  const out = [];
  const options = schema.anyOf || schema.oneOf;
  if (options && !options.some((s) => !validate(s, value, path).length)) return [`${path}: no encaja en ninguna opción`];
  for (const s of schema.allOf || []) out.push(...validate(s, value, path));
  const type = typeOf(value);
  if (schema.type && ![schema.type].flat().some((t) => t === type || (t === 'number' && type === 'integer'))) return [`${path}: ${type} en vez de ${schema.type}`];
  if (schema.enum && !schema.enum.includes(value)) out.push(`${path}: valor fuera de la lista`);
  if ('const' in schema && schema.const !== value) out.push(`${path}: valor distinto del fijado`);
  if (type === 'string') {
    if (value.length < (schema.minLength ?? 0)) out.push(`${path}: demasiado corto`);
    if (value.length > (schema.maxLength ?? Infinity)) out.push(`${path}: demasiado largo`);
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) out.push(`${path}: formato no válido`);
  }
  if (type === 'integer' || type === 'number') {
    if (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity)) out.push(`${path}: fuera de rango`);
  }
  if (type === 'array') {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) out.push(`${path}: número de elementos no válido`);
    if (schema.items) value.forEach((v, i) => out.push(...validate(schema.items, v, `${path}[${i}]`)));
  }
  if (type === 'object') {
    for (const k of schema.required || []) if (!Object.hasOwn(value, k)) out.push(`${path}.${k}: falta`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, k)) out.push(...validate(schema.properties[k], v, `${path}.${k}`));
      else if (schema.additionalProperties === false) out.push(`${path}.${k}: sobra`);
    }
  }
  return out;
}
