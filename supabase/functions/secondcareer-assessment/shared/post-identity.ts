// Identity fields the post-assessment link compares against the submitted pre-assessment.
// Only fields the pre-assessment already collects are used (reg.name, reg.phone, reg.birthDate);
// nothing new is collected. The same normalization is applied in SQL
// (supabase/proposals/b01-post-identity-link.sql: secondcareer_identity_key), so keep them identical.
//
// This is identification by matching personal information, NOT proof that the person owns the
// phone number or the record (no SMS/e-mail verification). See docs/security-architecture.md.
export type PostIdentity = {name: string, phone: string, birth: string};

const PHONE_RE = /^01[016789]\d{7,8}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Name: Unicode NFC, all whitespace removed, case-folded.
export const normalizeName = (v: unknown) => typeof v === 'string' ? v.normalize('NFC').replace(/\s+/gu, '').toLowerCase() : '';
// Phone: digits only (010-1234-5678, 01012345678 and "010 1234 5678" are the same number).
export const normalizePhone = (v: unknown) => typeof v === 'string' ? v.replace(/\D/g, '') : '';
// Birth date: a real calendar date, canonical YYYY-MM-DD.
export function normalizeBirth(v: unknown) {
  const m = typeof v === 'string' ? DATE_RE.exec(v.trim()) : null;
  if (!m) return '';
  const y = +m[1], mo = +m[2], d = +m[3], dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || y < 1900 || dt.getTime() > Date.now()) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
}
// null when any field is missing or malformed. Callers answer MATCH_FAILED-style errors uniformly
// so an invalid form and a non-matching person cannot be told apart by their response.
export function normalizeIdentity(input: {name?: unknown, phone?: unknown, birthDate?: unknown}): PostIdentity | null {
  const name = normalizeName(input?.name), phone = normalizePhone(input?.phone), birth = normalizeBirth(input?.birthDate);
  if (!name || name.length > 60 || !PHONE_RE.test(phone) || !birth) return null;
  return {name, phone, birth};
}
