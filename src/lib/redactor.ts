// Zero-dependency deterministic PII & secret redaction core.
// Runs in pure JS/CPU with 0 model downloads, designed to pair with optional ML
// token-classification models (openai/privacy-filter, nym-pii-multilingual-ONNX).

export type CanonicalLabel =
  | "private_person"
  | "private_email"
  | "private_phone"
  | "private_address"
  | "account_number"
  | "private_date"
  | "private_url"
  | "secret";

export interface Span {
  label: CanonicalLabel | string;
  score: number;
  text: string;
  start: number;
  end: number;
  source?: string;
  priority?: number;
}

export interface CustomRule {
  label: CanonicalLabel;
  pattern: string;
  flags?: string;
}

export interface ScanOptions {
  customWords?: string[];
  customRules?: CustomRule[];
}

export interface TokenVault {
  valueToToken: Map<string, string>;
  tokenToValue: Map<string, string>;
  counters: Map<string, number>;
}

export const CANONICAL_LABELS: CanonicalLabel[] = [
  "account_number",
  "private_address",
  "private_email",
  "private_person",
  "private_phone",
  "private_url",
  "private_date",
  "secret"
];

const CANONICAL_LABEL_SET = new Set<string>(CANONICAL_LABELS);

const NYM_LABEL_MAP: Record<string, CanonicalLabel> = {
  GIVEN_NAME: "private_person",
  SURNAME: "private_person",
  FIRST_NAME: "private_person",
  LAST_NAME: "private_person",
  NAME: "private_person",
  PERSON: "private_person",
  USERNAME: "private_person",
  EMAIL: "private_email",
  EMAIL_ADDRESS: "private_email",
  PHONE: "private_phone",
  PHONE_NUMBER: "private_phone",
  TELEPHONE: "private_phone",
  MOBILE: "private_phone",
  FAX: "private_phone",
  STREET_ADDRESS: "private_address",
  STREET_NAME: "private_address",
  BUILDING_NUMBER: "private_address",
  CITY: "private_address",
  STATE: "private_address",
  COUNTY: "private_address",
  COUNTRY: "private_address",
  ZIP_CODE: "private_address",
  POSTAL_CODE: "private_address",
  ADDRESS: "private_address",
  LOCATION: "private_address",
  SECONDARY_ADDRESS: "private_address",
  ACCOUNT_NUMBER: "account_number",
  BANK_ACCOUNT: "account_number",
  CUSTOMER_ID: "account_number",
  USER_ID: "account_number",
  EMPLOYEE_ID: "account_number",
  ROUTING_NUMBER: "account_number",
  IBAN: "account_number",
  CREDIT_CARD: "account_number",
  CARD_NUMBER: "account_number",
  TAX_ID: "account_number",
  SSN: "account_number",
  NATIONAL_ID: "account_number",
  PASSPORT: "account_number",
  DRIVER_LICENSE: "account_number",
  LICENSE_NUMBER: "account_number",
  DATE: "private_date",
  DATE_OF_BIRTH: "private_date",
  DOB: "private_date",
  TIME: "private_date",
  URL: "private_url",
  WEBSITE: "private_url",
  IP_ADDRESS: "private_url",
  IPV4: "private_url",
  IPV6: "private_url",
  PASSWORD: "secret",
  SECRET: "secret",
  API_KEY: "secret",
  TOKEN: "secret",
  PIN: "secret",
  CVV: "secret",
  ACCESS_KEY: "secret",
  PRIVATE_KEY: "secret"
};

export function mapToCanonicalLabel(rawLabel: string): string {
  if (CANONICAL_LABEL_SET.has(rawLabel)) return rawLabel;
  const normalized = String(rawLabel || "")
    .replace(/^[BIES]-/i, "")
    .trim()
    .toUpperCase();
  return NYM_LABEL_MAP[normalized] || rawLabel;
}

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/;

/**
 * Normalize text with NFKC and strip zero-width characters while keeping an index
 * map back to the original string so returned span offsets always slice `source`.
 */
export function normalizeWithOffsetMap(source: string): {
  normalized: string;
  toOrigStart: number[];
  toOrigEnd: number[];
} {
  let normalized = "";
  const toOrigStart: number[] = [];
  const toOrigEnd: number[] = [];

  for (let i = 0; i < source.length; ) {
    const codePoint = source.codePointAt(i)!;
    const charLen = codePoint > 0xffff ? 2 : 1;
    const ch = source.slice(i, i + charLen);
    if (!ZERO_WIDTH_RE.test(ch)) {
      const nfkc = ch.normalize("NFKC");
      for (let j = 0; j < nfkc.length; j++) {
        normalized += nfkc[j];
        toOrigStart.push(i);
        toOrigEnd.push(i + charLen);
      }
    }
    i += charLen;
  }

  return { normalized, toOrigStart, toOrigEnd };
}

export function luhnValid(raw: string): boolean {
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export function ibanMod97Valid(raw: string): boolean {
  const iban = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      const val = code - 55; // A=10..Z=35
      remainder = (remainder * (val >= 10 ? 100 : 10) + val) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

export function cnIdCardValid(raw: string): boolean {
  const id = raw.toUpperCase();
  if (!/^[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX]$/.test(id)) {
    return false;
  }
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checkMap = ["1", "0", "X", "9", "8", "7", "6", "5", "4", "3", "2"];
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += (id.charCodeAt(i) - 48) * weights[i];
  }
  return checkMap[sum % 11] === id[17];
}

export function shannonEntropy(input: string): number {
  if (!input.length) return 0;
  const counts = new Map<string, number>();
  for (const ch of input) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / input.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

interface RuleDef {
  label: CanonicalLabel;
  source: string;
  priority: number;
  regex: RegExp;
  validate?: (match: string) => boolean;
}

const BUILTIN_RULES: RuleDef[] = [
  {
    label: "secret",
    source: "private_key",
    priority: 110,
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g
  },
  {
    label: "secret",
    source: "api_key",
    priority: 100,
    regex:
      /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{12,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bsk-(?:live|test|proj|ant-api\d+)?-?[A-Za-z0-9_-]{12,}\b|\bglpat-[A-Za-z0-9-]{20,}\b|\bxox[bpors]-[A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[A-Za-z0-9_-]{35}\b|\bhf_[A-Za-z0-9]{20,}\b|\bnpm_[A-Za-z0-9]{20,}\b|\bpypi-[A-Za-z0-9_-]{20,}\b|\bwhsec_[A-Za-z0-9]{16,}\b|\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b|\bBearer\s+[A-Za-z0-9._~+/-]{20,512}=*/g
  },
  {
    label: "secret",
    source: "connection_string",
    priority: 100,
    regex: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis(?:s)?|amqp(?:s)?):\/\/[^:\s/@]+:[^@\s/]+@[^\s"'<>]+/gi
  },
  {
    label: "secret",
    source: "http_auth_header",
    priority: 104,
    regex: /\b(?:authorization|proxy-authorization|x-api-key|x-auth-token|x-access-token|cookie|set-cookie)\s*:\s*([^\r\n"']+)/gi
  },
  {
    label: "secret",
    source: "kv_secret",
    priority: 99,
    regex:
      /\b(?:api[_-]?key|secret|password|passwd|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["']?([A-Za-z0-9._~+/=!@#$%^&*-]{12,128})["']?/gi,
    validate: (val) => shannonEntropy(val) >= 3.2
  },
  {
    label: "secret",
    source: "ssn",
    priority: 98,
    regex: /\b(?!000|666|9\d{2})\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g
  },
  {
    label: "secret",
    source: "mac",
    priority: 96,
    regex: /\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g
  },
  {
    label: "secret",
    source: "ipv4",
    priority: 96,
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\b/g
  },
  {
    label: "secret",
    source: "eth_wallet",
    priority: 96,
    regex: /\b0x(?!0{40}\b)[0-9A-Fa-f]{40}\b/g
  },
  {
    label: "private_url",
    source: "url",
    priority: 95,
    regex: /https?:\/\/[^\s<>"{}|\\^`]+/g
  },
  {
    label: "private_email",
    source: "email",
    priority: 94,
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
  },
  {
    label: "account_number",
    source: "credit_card",
    priority: 93,
    regex: /\b(?:\d[ -]*?){13,19}\b/g,
    validate: luhnValid
  },
  {
    label: "account_number",
    source: "iban",
    priority: 92,
    regex: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g,
    validate: ibanMod97Valid
  },
  {
    label: "account_number",
    source: "cn_id",
    priority: 91,
    regex: /\b[1-9]\d{16}[\dXx]\b/g,
    validate: cnIdCardValid
  },
  {
    label: "account_number",
    source: "structured_id",
    priority: 85,
    regex: /\b(?:[A-Z]{2,6}-){1,3}\d{4,}(?:-\d{2,})*\b/g
  },
  {
    label: "private_phone",
    source: "phone",
    priority: 82,
    regex:
      /\+\d{1,3}(?:[\s.-]\(?\d{1,10}\)?){2,5}\b|(?:\(\d{2,4}\)[\s.-]?)?\d{2,4}[\s.-]\d{3,4}[\s.-]\d{3,4}\b/g,
    validate: (val) => {
      const digits = val.replace(/\D/g, "");
      return digits.length >= 7 && digits.length <= 15;
    }
  },
  {
    label: "private_date",
    source: "date",
    priority: 75,
    regex:
      /\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b|\b\d{1,2}\.?\s+(?:de\s+)?(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|janeiro|fevereiro|março|maio|junho|julho|outubro|novembro|dezembro|Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря|يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر)(?:\s+de)?\s+\d{4}(?:\s*года)?(?=$|[\s.,;:!?)]|$)|\d{4}\s*[年년]\s*\d{1,2}\s*[月월]\s*\d{1,2}\s*[日일]/gi
  }
];

interface KeyRuleDef {
  label: CanonicalLabel;
  source: string;
  priority: number;
  keys: RegExp;
}

// Match sensitive key names in JSON ("api_key": "val"), JS ({ apiKey: 'val' }),
// YAML (api_key: val), and ENV (API_KEY=val), masking only the value.
const SENSITIVE_KEY_RULES: KeyRuleDef[] = [
  {
    label: "secret",
    source: "object_key_secret",
    priority: 102,
    keys: /^(?:[a-z0-9_.-]*(?:api[_-]?key|apikey|secret[_-]?key|client[_-]?secret|webhook[_-]?secret|signing[_-]?secret|app[_-]?secret|private[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|bearer[_-]?token|bot[_-]?token|api[_-]?token|session[_-]?token|id[_-]?token|csrf[_-]?token|password|passwd|pwd|passphrase|secret|token|authorization|cookie|set[_-]?cookie|x[_-]?api[_-]?key|cvv|cvc|pin|session[_-]?id|dsn|database[_-]?url|redis[_-]?url|mongodb[_-]?uri))$/i
  },
  {
    label: "account_number",
    source: "object_key_account",
    priority: 90,
    keys: /^(?:ssn|social[_-]?security|id[_-]?card|id[_-]?number|national[_-]?id|passport(?:[_-]?number)?|driver[_-]?license|bank[_-]?account|account[_-]?number|account[_-]?no|card[_-]?number|credit[_-]?card|iban|routing[_-]?number|tax[_-]?id|vat[_-]?number)$/i
  },
  {
    label: "private_email",
    source: "object_key_email",
    priority: 88,
    keys: /^(?:email|e[_-]?mail|user[_-]?email|contact[_-]?email|billing[_-]?email|recovery[_-]?email|work[_-]?email)$/i
  },
  {
    label: "private_phone",
    source: "object_key_phone",
    priority: 86,
    keys: /^(?:phone|phone[_-]?number|mobile|mobile[_-]?number|tel|telephone|cell|cell[_-]?phone|fax|contact[_-]?phone)$/i
  },
  {
    label: "private_address",
    source: "object_key_address",
    priority: 84,
    keys: /^(?:address|home[_-]?address|street|street[_-]?address|shipping[_-]?address|billing[_-]?address|mailing[_-]?address|postal[_-]?address)$/i
  },
  {
    label: "private_person",
    source: "object_key_person",
    priority: 80,
    keys: /^(?:full[_-]?name|first[_-]?name|last[_-]?name|given[_-]?name|surname|customer[_-]?name|user[_-]?name|recipient[_-]?name|real[_-]?name)$/i
  }
];

const NON_SECRET_PLACEHOLDER_RE =
  /^(?:null|undefined|true|false|none|n\/a|nil|nan|\[[A-Z_]+\]|\{\{[A-Z0-9_]+\}\}|<[^>]+>|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|process\.env\.[A-Za-z0-9_]+|os\.environ(?:\.get)?.*)$/i;

function isMaskableKeyValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (NON_SECRET_PLACEHOLDER_RE.test(trimmed)) return false;
  if (/^\*+$/.test(trimmed)) return false;
  return true;
}

const OBJECT_KV_RE =
  /(?:["']([A-Za-z_][A-Za-z0-9_.-]{1,64})["']|\b([A-Za-z_][A-Za-z0-9_.-]{1,64})\b)\s*([:=])\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^\s,}\]#;]+))/g;

function scanSensitiveObjectKeys(
  normalized: string,
  source: string,
  toOrigStart: number[],
  toOrigEnd: number[]
): Span[] {
  const hits: Span[] = [];
  OBJECT_KV_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = OBJECT_KV_RE.exec(normalized)) !== null) {
    const key = match[1] ?? match[2] ?? "";
    const sep = match[3];
    const value = match[4] ?? match[5] ?? match[6] ?? "";
    if (!key || !isMaskableKeyValue(value)) continue;

    // Avoid false positives on URL query params / prose when key is unquoted and sep is '='
    // (Wait: ENV vars like API_KEY=foo ARE valid, so allow unquoted '=' for all matching keys!)
    const matchedRule = SENSITIVE_KEY_RULES.find((rule) => rule.keys.test(key));
    if (!matchedRule) continue;

    // Locate the exact value inside the full match (skipping opening quote if quoted)
    const isQuoted = match[4] !== undefined || match[5] !== undefined;
    const sepIdx = match[0].indexOf(sep);
    if (sepIdx < 0) continue;
    const afterSep = match[0].slice(sepIdx + 1);
    const valOffsetInAfter = afterSep.indexOf(value);
    if (valOffsetInAfter < 0) continue;

    // Guard against matching an opening quote as part of value offset when empty
    const valueStart = match.index + sepIdx + 1 + valOffsetInAfter;
    const valueEnd = valueStart + value.length;
    if (valueEnd <= valueStart) continue;

    // Skip single-char noise unless it's a quoted secret/password
    if (!isQuoted && value.length < 3 && matchedRule.label !== "secret") continue;

    const origStart = toOrigStart[valueStart];
    const origEnd = toOrigEnd[valueEnd - 1];
    if (origStart === undefined || origEnd === undefined || origEnd <= origStart) continue;

    hits.push({
      label: matchedRule.label,
      score: 0.99,
      text: source.slice(origStart, origEnd),
      start: origStart,
      end: origEnd,
      source: matchedRule.source,
      priority: matchedRule.priority
    });
  }

  return hits;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Scan text deterministically with zero model downloads.
 * Returns normalized spans whose `start`/`end` indices map cleanly onto `source`.
 */
export function scanDeterministic(source: string, options: ScanOptions = {}): Span[] {
  if (!source) return [];
  const { normalized, toOrigStart, toOrigEnd } = normalizeWithOffsetMap(source);
  const hits: Span[] = [];

  for (const rule of BUILTIN_RULES) {
    rule.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.regex.exec(normalized)) !== null) {
      let startIdx = match.index;
      let rawText = match[0];

      // For key-value secret & HTTP auth header rules, redact only the value (group 1)
      if ((rule.source === "kv_secret" || rule.source === "http_auth_header") && match[1]) {
        const valueOffset = match[0].indexOf(match[1]);
        if (valueOffset >= 0) {
          startIdx += valueOffset;
          rawText = match[1].trim();
        }
      }

      if (rule.validate && !rule.validate(rawText)) continue;

      const endIdx = startIdx + rawText.length;
      if (endIdx <= startIdx) continue;
      const origStart = toOrigStart[startIdx];
      const origEnd = toOrigEnd[endIdx - 1];
      if (origStart === undefined || origEnd === undefined || origEnd <= origStart) continue;

      hits.push({
        label: rule.label,
        score: 0.99,
        text: source.slice(origStart, origEnd),
        start: origStart,
        end: origEnd,
        source: rule.source,
        priority: rule.priority
      });
    }
  }

  hits.push(...scanSensitiveObjectKeys(normalized, source, toOrigStart, toOrigEnd));

  for (const word of options.customWords ?? []) {
    const trimmed = word.trim();
    if (!trimmed) continue;
    const wordRe = new RegExp(escapeRegex(trimmed), "gi");
    let match: RegExpExecArray | null;
    while ((match = wordRe.exec(normalized)) !== null) {
      const origStart = toOrigStart[match.index];
      const origEnd = toOrigEnd[match.index + match[0].length - 1];
      hits.push({
        label: "secret",
        score: 1,
        text: source.slice(origStart, origEnd),
        start: origStart,
        end: origEnd,
        source: "custom_word",
        priority: 120
      });
    }
  }

  for (const custom of options.customRules ?? []) {
    if (!custom.pattern) continue;
    try {
      const flags = custom.flags?.includes("g") ? custom.flags : `${custom.flags ?? ""}g`;
      const customRe = new RegExp(custom.pattern, flags);
      let match: RegExpExecArray | null;
      while ((match = customRe.exec(normalized)) !== null) {
        if (!match[0]) {
          customRe.lastIndex++;
          continue;
        }
        const origStart = toOrigStart[match.index];
        const origEnd = toOrigEnd[match.index + match[0].length - 1];
        hits.push({
          label: custom.label,
          score: 1,
          text: source.slice(origStart, origEnd),
          start: origStart,
          end: origEnd,
          source: "custom_rule",
          priority: 115
        });
      }
    } catch {
      // Ignore invalid user-supplied regex
    }
  }

  return hits;
}

export function mergeAdjacentSameLabelSpans(source: string, spans: Span[]): Span[] {
  const sorted = spans
    .filter((span) => span.start >= 0 && span.end > span.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const merged: Span[] = [];
  for (const span of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && prev.label === span.label && span.start >= prev.end) {
      const gap = source.slice(prev.end, span.start);
      if (gap === "" || /^\s+$/.test(gap)) {
        prev.end = span.end;
        prev.text = source.slice(prev.start, prev.end);
        prev.score = Math.min(prev.score, span.score);
        continue;
      }
    }
    merged.push({ ...span });
  }
  return merged;
}

export function resolveSpanConflicts(modelSpans: Span[], deterministicSpans: Span[]): Span[] {
  const accepted = [...deterministicSpans].sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0) || b.end - b.start - (a.end - a.start)
  );
  const chosen: Span[] = [];

  for (const det of accepted) {
    const overlaps = chosen.some((c) => det.start < c.end && det.end > c.start);
    if (!overlaps) {
      chosen.push({
        label: det.label,
        score: det.score,
        text: det.text,
        start: det.start,
        end: det.end,
        source: det.source
      });
    }
  }

  for (const span of modelSpans) {
    if (span.start < 0 || span.end <= span.start) continue;
    if (!CANONICAL_LABEL_SET.has(span.label)) continue;
    const overlaps = chosen.some((c) => span.start < c.end && span.end > c.start);
    if (!overlaps) {
      chosen.push(span);
    }
  }

  return chosen.sort((a, b) => a.start - b.start || b.end - a.end);
}

export function getEffectiveSpans(spans: Span[]): Span[] {
  const sorted = spans
    .filter((span) => span.start >= 0 && span.end > span.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const effective: Span[] = [];
  let cursor = 0;
  for (const span of sorted) {
    if (span.start < cursor) continue;
    effective.push(span);
    cursor = span.end;
  }
  return effective;
}

export function createTokenVault(): TokenVault {
  return {
    valueToToken: new Map(),
    tokenToValue: new Map(),
    counters: new Map()
  };
}

export function tokenForValue(vault: TokenVault, label: string, originalValue: string): string {
  const key = `${label}\u0000${originalValue}`;
  const existing = vault.valueToToken.get(key);
  if (existing) return existing;

  const next = (vault.counters.get(label) ?? 0) + 1;
  vault.counters.set(label, next);
  const token = `{{${label.toUpperCase()}_${next}}}`;
  vault.valueToToken.set(key, token);
  vault.tokenToValue.set(token, originalValue);
  return token;
}

export function redactWithVault(
  source: string,
  effectiveSpans: Span[],
  vault: TokenVault
): string {
  let cursor = 0;
  let output = "";
  for (const span of effectiveSpans) {
    output += source.slice(cursor, span.start);
    const original = source.slice(span.start, span.end);
    output += tokenForValue(vault, span.label, original);
    cursor = span.end;
  }
  return output + source.slice(cursor);
}

export function restoreWithVault(text: string, vault: TokenVault): string {
  if (!text || vault.tokenToValue.size === 0) return text;
  return text.replace(/\{\{[A-Z0-9_]+\}\}/g, (token) => vault.tokenToValue.get(token) ?? token);
}
