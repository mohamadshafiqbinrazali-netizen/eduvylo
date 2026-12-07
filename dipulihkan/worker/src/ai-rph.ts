// AI draft for Smart RPH (ported from SKMB+ rphAi_): objectives, success criteria, activities and elements
// from the subject, level, title and the chosen SK/SP. No student data is ever sent — only curriculum text.
import { EdvError } from '@eduvylo/shared';

export interface RphAiRequest {
  subject: string;
  level: string;
  tajuk: string;
  minutes: number;
  note: string;
  standards: { kod_sk: string; sk: string; kod_sp: string; sp: string; tema: string; topik: string; kemahiran: string }[];
}

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');

export function validateRphRequest(b: Record<string, unknown>): RphAiRequest {
  const standards = Array.isArray(b.standards) ? b.standards.slice(0, 5).map((x) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    return { kod_sk: clip(o.kod_sk, 20), sk: clip(o.sk, 2000), kod_sp: clip(o.kod_sp, 20), sp: clip(o.sp, 2000), tema: clip(o.tema, 120), topik: clip(o.topik, 160), kemahiran: clip(o.kemahiran, 120) };
  }).filter((x) => x.kod_sp && x.sp) : [];
  const minutes = Number(b.minutes);
  const r: RphAiRequest = {
    subject: clip(b.subject, 80), level: clip(b.level, 40), tajuk: clip(b.tajuk, 160),
    minutes: Number.isInteger(minutes) && minutes >= 20 && minutes <= 180 ? minutes : 60,
    note: clip(b.note, 500), standards,
  };
  if (!r.subject || !r.level || !r.tajuk || !r.standards.length) throw new EdvError('INVALID_INPUT', 'rph');
  return r;
}

export const RPH_KEYS = ['objektif', 'kriteriaKejayaan', 'aktivitiPermulaan', 'aktivitiUtama', 'aktivitiPenutup', 'bbm', 'strategi', 'kbat', 'petaPemikiran', 'kemahiranBerfikir', 'emkNilai', 'emkIlmu', 'pengayaan', 'pengukuhan', 'pemulihan'] as const;
const LIST_KEYS = new Set(['objektif', 'kriteriaKejayaan', 'aktivitiPermulaan', 'aktivitiUtama', 'aktivitiPenutup']);

export const RPH_SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(RPH_KEYS.map((k) => [k, LIST_KEYS.has(k) ? { type: 'array', items: { type: 'string' } } : { type: 'string' }])),
  required: [...LIST_KEYS],
};

export function buildRphPrompt(r: RphAiRequest): { system: string; user: string } {
  return {
    system: [
      'Anda pembantu penyedia Rancangan Pengajaran Harian sekolah Malaysia (KSSR / KSSM).',
      'Gunakan Bahasa Melayu profesional. Ayat aktiviti bermula dengan perkataan "Murid". Jangan cipta atau ubah kod Standard Kandungan atau Standard Pembelajaran.',
      `Sediakan kandungan realistik untuk ${r.minutes} minit, dengan aktiviti yang dibezakan mengikut tahap murid. Jangan masukkan nama atau data peribadi murid.`,
      'Nilai objektif, kriteriaKejayaan, aktivitiPermulaan, aktivitiUtama dan aktivitiPenutup ialah senarai ayat; nilai lain ialah teks ringkas.',
    ].join('\n'),
    user: [
      `Mata pelajaran: ${r.subject}`,
      `Tahap: ${r.level}`,
      `Tajuk: ${r.tajuk}`,
      `Standard: ${r.standards.map((s) => `${s.kemahiran ? `${s.kemahiran}: ` : ''}SK ${s.kod_sk} ${s.sk} | SP ${s.kod_sp} ${s.sp}`).join(' ; ')}`,
      `Tema / topik: ${r.standards.map((s) => [s.tema, s.topik].filter(Boolean).join(' › ')).find(Boolean) || '-'}`,
      `Arahan guru: ${r.note || '-'}`,
    ].join('\n'),
  };
}

/** Numbered lines for list fields; plain text otherwise; unknown keys dropped. */
export function sanitizeRph(raw: unknown): Record<string, string> {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const k of RPH_KEYS) {
    let v = o[k];
    if (Array.isArray(v)) v = v.filter((x) => typeof x === 'string' && x.trim()).map((line, n) => `${n + 1}. ${String(line).replace(/^\d+[.)]\s*/, '').trim()}`).join('\n');
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, k === 'aktivitiUtama' ? 5000 : 2000);
  }
  if (!out.objektif) throw new EdvError('AI_INVALID_OUTPUT');
  return out;
}
