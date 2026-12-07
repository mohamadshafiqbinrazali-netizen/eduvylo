// Eduvylo Worker: serves the web app (static assets) and the public student play API.
//   GET  /api/health
//   GET  /api/play/activity/:code          → activity info for the join screen
//   POST /api/play/join                    → { code, nickname, class_label } → token + items (no answers)
//   GET  /api/play/session                 → resume (Authorization: Bearer <token>)
//   POST /api/play/hint                    → { item_id, index }
//   POST /api/play/answer                  → { item_id, option_id, time_ms, confidence, request_id }
//   POST /api/play/answer-open             → { item_id, text, time_ms, request_id } (written answer, ≤ 1200 characters)
//   POST /api/play/finish
//   GET  /api/ai/status                    → AI availability + quota (teacher JWT)
//   POST /api/ai/questions                 → generate draft questions with Gemini (teacher JWT)
//   POST /api/ai/rph                       → draft Smart RPH content from subject, level, title and SK/SP (teacher JWT)
import { EdvError, EDV_ERROR_STATUS, type EdvErrorCode } from '@eduvylo/shared';
import { rpc, type SupabaseEnv } from './supabase';
import { allow, sha256Hex, type RateLimitEnv } from './ratelimit';
import { buildPrompt, callGemini, modelOf, sanitizeAiQuestions, validateRequest, type AiEnv, type AiUsage } from './ai';
import { RPH_SCHEMA, buildRphPrompt, sanitizeRph, validateRphRequest } from './ai-rph';

export interface Env extends SupabaseEnv, RateLimitEnv, AiEnv {
  ASSETS?: { fetch(req: Request): Promise<Response> };
}

const MAX_BODY = 4096;
const MAX_BODY_OPEN = 16384;        // a 1200-character answer, JSON-escaped
const MAX_BODY_AI = 65536;          // AI requests carry up to 10 SK/SP statements of 2000 characters
const OPEN_MAX_CHARS = 1200;
const TOKEN_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPTION_RE = /^[a-z0-9]{1,12}$/;

const API_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
const fail = (code: EdvErrorCode, detail?: string) =>
  json({ error: { code, ...(detail ? { detail } : {}) } }, EDV_ERROR_STATUS[code]);

async function readJson(req: Request, max = MAX_BODY): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > max) throw new EdvError('PAYLOAD_TOO_LARGE');
  const text = await req.text();
  if (text.length > max) throw new EdvError('PAYLOAD_TOO_LARGE');
  try {
    const v = JSON.parse(text || '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new EdvError('INVALID_INPUT', 'json');
  }
}

function str(v: unknown, max: number, field: string): string {
  if (typeof v !== 'string' || v.length > max) throw new EdvError('INVALID_INPUT', field);
  return v;
}

function bearer(req: Request): string {
  const h = req.headers.get('authorization') ?? '';
  const t = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!TOKEN_RE.test(t)) throw new EdvError('SESSION_INVALID');
  return t;
}

const clientIp = (req: Request) => req.headers.get('cf-connecting-ip') ?? '0.0.0.0';

async function limitSession(env: Env, req: Request, token: string) {
  if (!(await allow(env, 'RL_IP', `ip:${clientIp(req)}`))) throw new EdvError('RATE_LIMITED');
  if (!(await allow(env, 'RL_SESSION', `s:${(await sha256Hex(token)).slice(0, 24)}`))) throw new EdvError('RATE_LIMITED');
}

/** Verify a teacher's Supabase access token and return the user id. */
async function verifyTeacher(env: Env, req: Request): Promise<string> {
  const h = req.headers.get('authorization') ?? '';
  const jwt = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(jwt)) throw new EdvError('AUTH_REQUIRED');
  let res: Response;
  try {
    res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_SECRET_KEY, authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new EdvError('UPSTREAM_UNAVAILABLE');
  }
  if (res.status >= 500) throw new EdvError('UPSTREAM_UNAVAILABLE');
  const user = (await res.json().catch(() => null)) as { id?: string } | null;
  if (!res.ok || !user?.id) throw new EdvError('AUTH_REQUIRED');
  return user.id;
}

type Reservation = { id: string; remaining: number };
// Until migration 0900 runs, the database only has the 3-argument ai_reserve (one shared AI quota).
async function reserveRph(env: Env, uid: string): Promise<Reservation> {
  try {
    return await rpc<Reservation>(env, 'ai_reserve', { p_user: uid, p_items: 1, p_model: modelOf(env), p_kind: 'rph' });
  } catch (e) {
    if (e instanceof EdvError && e.code === 'INTERNAL') return rpc<Reservation>(env, 'ai_reserve', { p_user: uid, p_items: 1, p_model: modelOf(env) });
    throw e;
  }
}

// Until migration 0930 runs, ai_finish has no p_usage argument: then finish without the token counts.
async function finish(env: Env, id: string, ok: boolean, items: number, usage: AiUsage) {
  try {
    await rpc(env, 'ai_finish', { p_id: id, p_ok: ok, p_items: items, p_usage: usage });
  } catch (e) {
    if (e instanceof EdvError && e.code === 'INTERNAL') await rpc(env, 'ai_finish', { p_id: id, p_ok: ok, p_items: items });
    else throw e;
  }
}

async function handleAi(req: Request, env: Env, path: string): Promise<Response> {
  if (path === '/api/ai/status' && req.method === 'GET') {
    const uid = await verifyTeacher(env, req);
    const s = await rpc<Record<string, unknown>>(env, 'ai_status', { p_user: uid });
    return json({ ...s, configured: Boolean(env.GEMINI_API_KEY), model: modelOf(env) });
  }
  if (path === '/api/ai/questions' && req.method === 'POST') {
    const uid = await verifyTeacher(env, req);
    if (!(await allow(env, 'RL_AI', `u:${uid}`))) throw new EdvError('RATE_LIMITED');
    const r = validateRequest(await readJson(req, MAX_BODY_AI));
    if (!env.GEMINI_API_KEY) throw new EdvError('AI_NOT_CONFIGURED');
    const reservation = await rpc<{ id: string; remaining: number }>(env, 'ai_reserve', { p_user: uid, p_items: r.count, p_model: modelOf(env) });
    const usage: AiUsage = {};
    try {
      const raw = await callGemini(env, buildPrompt(r), undefined, usage);
      const { questions, dropped } = sanitizeAiQuestions(raw, r);
      if (!questions.length) throw new EdvError('AI_INVALID_OUTPUT');
      await finish(env, reservation.id, true, questions.length, usage);
      return json({ questions, dropped, model: modelOf(env), remaining: reservation.remaining });
    } catch (e) {
      // Failed generations do not count toward the quota (their tokens are still recorded).
      await finish(env, reservation.id, false, 0, usage).catch(() => {});
      throw e;
    }
  }
  if (path === '/api/ai/rph' && req.method === 'POST') {
    const uid = await verifyTeacher(env, req);
    if (!(await allow(env, 'RL_AI', `u:${uid}`))) throw new EdvError('RATE_LIMITED');
    const r = validateRphRequest(await readJson(req, MAX_BODY_AI));
    if (!env.GEMINI_API_KEY) throw new EdvError('AI_NOT_CONFIGURED');
    // one RPH draft = one generation in the monthly RPH-draft quota (separate from question drafts)
    const reservation = await reserveRph(env, uid);
    const usage: AiUsage = {};
    try {
      const fields = sanitizeRph(await callGemini(env, buildRphPrompt(r), RPH_SCHEMA, usage));
      await finish(env, reservation.id, true, 1, usage);
      return json({ fields, model: modelOf(env), remaining: reservation.remaining });
    } catch (e) {
      await finish(env, reservation.id, false, 0, usage).catch(() => {});
      throw e;
    }
  }
  return fail('NOT_FOUND');
}

async function handleApi(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, '');
  const method = req.method;

  if (path === '/api/health' && method === 'GET') return json({ ok: true });
  if (path.startsWith('/api/ai/')) return handleAi(req, env, path);

  const lookup = /^\/api\/play\/activity\/([A-Za-z0-9 -]{1,20})$/.exec(path);
  if (lookup && method === 'GET') {
    if (!(await allow(env, 'RL_JOIN', `ip:${clientIp(req)}`))) throw new EdvError('RATE_LIMITED');
    return json(await rpc(env, 'play_lookup', { p_code: lookup[1] }));
  }

  if (path === '/api/play/join' && method === 'POST') {
    if (!(await allow(env, 'RL_JOIN', `ip:${clientIp(req)}`))) throw new EdvError('RATE_LIMITED');
    const b = await readJson(req);
    return json(await rpc(env, 'play_join', {
      p_code: str(b.code, 20, 'code'),
      p_nickname: str(b.nickname, 60, 'nickname'),
      p_class_label: str(b.class_label, 60, 'class_label'),
    }));
  }

  if (path === '/api/play/session' && method === 'GET') {
    const token = bearer(req);
    await limitSession(env, req, token);
    return json(await rpc(env, 'play_state', { p_token: token }));
  }

  if (path === '/api/play/hint' && method === 'POST') {
    const token = bearer(req);
    await limitSession(env, req, token);
    const b = await readJson(req);
    if (typeof b.index !== 'number' || !Number.isInteger(b.index) || b.index < 0 || b.index > 10) throw new EdvError('INVALID_INPUT', 'index');
    return json(await rpc(env, 'play_hint', { p_token: token, p_item_id: str(b.item_id, 64, 'item_id'), p_hint_index: b.index }));
  }

  if (path === '/api/play/answer' && method === 'POST') {
    const token = bearer(req);
    await limitSession(env, req, token);
    const b = await readJson(req);
    const optionId = str(b.option_id, 12, 'option_id');
    if (!OPTION_RE.test(optionId)) throw new EdvError('INVALID_OPTION');
    const requestId = str(b.request_id, 36, 'request_id');
    if (!UUID_RE.test(requestId)) throw new EdvError('INVALID_INPUT', 'request_id');
    const time = typeof b.time_ms === 'number' && Number.isFinite(b.time_ms) ? Math.round(b.time_ms) : 0;
    const confidence = b.confidence === 'sure' || b.confidence === 'unsure' ? b.confidence : null;
    return json(await rpc(env, 'play_answer', {
      p_token: token, p_item_id: str(b.item_id, 64, 'item_id'), p_option_id: optionId,
      p_time_ms: time, p_confidence: confidence, p_request_id: requestId,
    }));
  }

  if (path === '/api/play/answer-open' && method === 'POST') {
    const token = bearer(req);
    await limitSession(env, req, token);
    const b = await readJson(req, MAX_BODY_OPEN);
    if (typeof b.text !== 'string') throw new EdvError('INVALID_INPUT', 'text');
    // the database checks the question's own limit (200 / 600 / 1200); this is only the outer bound
    if ([...b.text.trim()].length > OPEN_MAX_CHARS) throw new EdvError('ANSWER_TOO_LONG', String(OPEN_MAX_CHARS));
    const requestId = str(b.request_id, 36, 'request_id');
    if (!UUID_RE.test(requestId)) throw new EdvError('INVALID_INPUT', 'request_id');
    const time = typeof b.time_ms === 'number' && Number.isFinite(b.time_ms) ? Math.round(b.time_ms) : 0;
    return json(await rpc(env, 'play_answer_open', {
      p_token: token, p_item_id: str(b.item_id, 64, 'item_id'), p_text: b.text.trim(),
      p_time_ms: time, p_request_id: requestId,
    }));
  }

  if (path === '/api/play/finish' && method === 'POST') {
    const token = bearer(req);
    await limitSession(env, req, token);
    return json(await rpc(env, 'play_finish', { p_token: token }));
  }

  return fail('NOT_FOUND');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(req, env, url);
      } catch (e) {
        if (e instanceof EdvError) return fail(e.code, e.detail);
        console.error('unhandled', e);
        return fail('INTERNAL');
      }
    }
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response('Not found', { status: 404 });
  },
};
