// Operator key file loader — Day 2.
//
// The private key lives ONLY in a file the builder places by hand:
//   /opt/billsettle-ethglobal/.secrets/hedera-operator-key (mode 600,
//   owned by the billsettle-signer user). It is never in git, never in
//   an environment variable, never printed, never logged.
//
// The file format is forgiving on purpose: the builder may paste the key
// with surrounding whitespace, with or without a `0x` prefix, or among
// other lines (comments, a label). The loader takes the first line that
// looks like a private key — 64 hex characters, optionally 0x-prefixed —
// and ignores everything else. If no such line exists, or the file is
// missing, the loader says so with a clear error and the Signing Service
// keeps running (it refuses to sign; it does not crash-loop).
//
// The returned key is a 64-char lowercase hex string WITHOUT the 0x
// prefix, ready for PrivateKey.fromString*.

import { readFileSync } from 'node:fs';

const KEY_LINE = /^(?:0x)?([0-9a-fA-F]{64})$/;

export function parseKeyText(text) {
  if (typeof text !== 'string') return { ok: false, code: 'KEY_INVALID', detail: 'key file is not text' };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = KEY_LINE.exec(line);
    if (m) return { ok: true, keyHex: m[1].toLowerCase() };
  }
  return { ok: false, code: 'KEY_INVALID', detail: 'no 64-hex private key line found in key file' };
}

// Returns { ok: true, keyHex } or { ok: false, code, detail }.
// Codes: KEY_FILE_MISSING | KEY_UNREADABLE | KEY_INVALID.
// Never throws for a missing/invalid file — the caller decides.
export function loadOperatorKey(filePath) {
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ok: false, code: 'KEY_FILE_MISSING', detail: `key file not present: ${filePath}` };
    }
    return { ok: false, code: 'KEY_UNREADABLE', detail: `cannot read key file: ${err.message}` };
  }
  return parseKeyText(text);
}
