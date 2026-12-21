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

console.log(`redactor tests passed (${demos.length} demos + validators + NFKC + vault).`);
