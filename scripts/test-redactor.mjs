import assert from "node:assert/strict";
import {
  cnIdCardValid,
  createTokenVault,
  getEffectiveSpans,
  ibanMod97Valid,
  luhnValid,
  mapToCanonicalLabel,
  mergeAdjacentSameLabelSpans,
  redactWithVault,
  resolveSpanConflicts,
  restoreWithVault,
  scanDeterministic,
  shannonEntropy
} from "../src/lib/redactor.ts";
import { demos } from "../src/lib/i18n.js";

// 1. Checksums
assert.equal(luhnValid("4532-0151-1283-0366"), true);
assert.equal(luhnValid("4532-0151-1283-0367"), false);
assert.equal(ibanMod97Valid("DE89 3704 0044 0532 0130 00"), true);
assert.equal(ibanMod97Valid("DE89 3704 0044 0532 0130 01"), false);
assert.equal(cnIdCardValid("11010519491231002X"), true);
assert.equal(cnIdCardValid("110105194912310029"), false);
assert.ok(shannonEntropy("aB3$kL9!pQ2@zX7#") > 3.5);
assert.ok(shannonEntropy("aaaaaaaaaaaa") < 0.5);

// 2. NFKC + zero-width obfuscation mapping back to exact original slice
const obfuscated = "Email: \u200B１３８-００１３-８０００ and test@example.com";
const obfHits = scanDeterministic(obfuscated);
const phoneHit = obfHits.find((h) => h.label === "private_phone");
assert.ok(phoneHit, "should detect full-width phone");
assert.equal(obfuscated.slice(phoneHit.start, phoneHit.end), "１３８-００１３-８０００");
const emailHit = obfHits.find((h) => h.label === "private_email");
assert.ok(emailHit, "should detect email");
assert.equal(emailHit.text, "test@example.com");

// 3. Private key PEM block + kv_secret + custom words
const secretSample = [
  "api_key=AbCdEfGhIjKl1234567890!@",
  "password=password123",
  "ProjectTitan is confidential.",
  "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0\n-----END PRIVATE KEY-----"
].join("\n");
const secretHits = scanDeterministic(secretSample, { customWords: ["ProjectTitan"] });
assert.ok(secretHits.some((h) => h.source === "kv_secret" && h.text === "AbCdEfGhIjKl1234567890!@"));
assert.ok(!secretHits.some((h) => h.source === "kv_secret" && h.text === "password123"));
assert.ok(secretHits.some((h) => h.source === "custom_word" && h.text === "ProjectTitan"));
assert.ok(secretHits.some((h) => h.source === "private_key"));

// 4. Label mapping + adjacent merge + reversible token vault round-trip
assert.equal(mapToCanonicalLabel("GIVEN_NAME"), "private_person");
assert.equal(mapToCanonicalLabel("SURNAME"), "private_person");
assert.equal(mapToCanonicalLabel("CUSTOMER_ID"), "account_number");
assert.equal(mapToCanonicalLabel("PASSWORD"), "secret");

const nameSrc = "Hello Jordan Lee and Jordan Lee!";
const nameSpans = mergeAdjacentSameLabelSpans(nameSrc, [
  { label: "private_person", score: 1, text: "Jordan", start: 6, end: 12 },
  { label: "private_person", score: 1, text: "Lee", start: 13, end: 16 },
  { label: "private_person", score: 1, text: "Jordan Lee", start: 21, end: 31 }
]);
assert.equal(nameSpans.length, 2);
assert.equal(nameSpans[0].text, "Jordan Lee");

const vault = createTokenVault();
const redacted = redactWithVault(nameSrc, getEffectiveSpans(nameSpans), vault);
assert.equal(redacted, "Hello {{PRIVATE_PERSON_1}} and {{PRIVATE_PERSON_1}}!");
assert.equal(restoreWithVault("Reply for {{PRIVATE_PERSON_1}}.", vault), "Reply for Jordan Lee.");

// 5. All 11 webpage demos: zero-model deterministic scan catches secrets/emails/phones/urls/accounts/dates
for (const demo of demos) {
  const hits = resolveSpanConflicts([], scanDeterministic(demo.text));
  const labels = new Set(hits.map((h) => h.label));
  if (demo.id === "en") {
    assert.ok(labels.has("private_email") && labels.has("private_phone") && labels.has("account_number") && labels.has("secret") && labels.has("private_date"));
  } else if (demo.id === "ja") {
    assert.ok(labels.has("private_phone") && labels.has("private_url"));
  } else if (demo.id === "zh-CN") {
    assert.ok(labels.has("private_email") && labels.has("private_phone") && labels.has("account_number") && labels.has("secret"));
  } else if (demo.id === "zh-TW") {
    assert.ok(labels.has("private_email") && labels.has("private_phone") && labels.has("account_number") && labels.has("private_date"));
  } else {
    assert.ok(labels.has("private_email") && labels.has("private_phone") && labels.has("secret") && labels.has("private_date"), `${demo.id} missing expected labels: ${[...labels]}`);
  }
}

// 6. Sensitive object keys (JSON, JS, YAML, ENV), connection strings, HTTP headers
const configSample = `{
  "api_key": "short-key-123",
  "clientSecret": "my-secret",
  "empty_secret": "",
  "null_password": null,
  "env_api_key": "process.env.OPENAI_API_KEY",
  "already_redacted": "[SECRET]",
  "user_email": "alice@corp.example",
  "fullName": "Alice Smith",
  "shipping_address": "123 Market St, SF",
  "database_url": "postgres://admin:s3cr3t@db.internal:5432/app",
  "flag_token": true
}`;
const objHits = resolveSpanConflicts([], scanDeterministic(configSample));
const hitTextSet = new Map(objHits.map((h) => [h.text, h.label]));
assert.equal(hitTextSet.get("short-key-123"), "secret");
assert.equal(hitTextSet.get("my-secret"), "secret");
assert.equal(hitTextSet.get("alice@corp.example"), "private_email");
assert.equal(hitTextSet.get("Alice Smith"), "private_person");
assert.equal(hitTextSet.get("123 Market St, SF"), "private_address");
assert.equal(hitTextSet.get("postgres://admin:s3cr3t@db.internal:5432/app"), "secret");
assert.equal(hitTextSet.has("process.env.OPENAI_API_KEY"), false);
assert.equal(hitTextSet.has("null"), false);
assert.equal(hitTextSet.has("true"), false);
assert.equal(hitTextSet.has("[SECRET]"), false);

const envAndHeaderSample = [
  "API_KEY=dev_key_999",
  "const cfg = { apiKey: 'js_secret_val', db_password: \"hunter2\" };",
  "Authorization: Basic dXNlcjpwYXNz",
  "Cookie: session=abc123def",
  "hf_AbCdEfGhIjKlMnOpQrStUvWxYz",
  "whsec_1234567890abcdef"
].join("\n");
const envHits = resolveSpanConflicts([], scanDeterministic(envAndHeaderSample));
const envTexts = envHits.map((h) => h.text);
assert.ok(envTexts.includes("dev_key_999"), `missing dev_key_999 in ${envTexts}`);
assert.ok(envTexts.includes("js_secret_val"), `missing js_secret_val in ${envTexts}`);
assert.ok(envTexts.includes("hunter2"), `missing hunter2 in ${envTexts}`);
assert.ok(envTexts.includes("Basic dXNlcjpwYXNz"), `missing Basic header in ${envTexts}`);
assert.ok(envTexts.includes("session=abc123def"), `missing Cookie value in ${envTexts}`);
assert.ok(envTexts.includes("hf_AbCdEfGhIjKlMnOpQrStUvWxYz"), `missing hf_ token in ${envTexts}`);
assert.ok(envTexts.includes("whsec_1234567890abcdef"), `missing whsec_ token in ${envTexts}`);

console.log(`redactor tests passed (${demos.length} demos + validators + NFKC + vault + object keys).`);
