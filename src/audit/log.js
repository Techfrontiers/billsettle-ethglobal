// Decision log — append-only JSONL. Every state transition and every
// verdict is recorded here with timestamp, purchase id, policy version,
// verdict, risk score, reason codes and actor. Never log secrets.
//
// Day 3 publishes this log to HCS (see audit/hcs.js). Day 1 keeps it local
// so the refusal itself is already provable before any chain write.

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export class DecisionLog {
  constructor(filePath) {
    this.filePath = filePath;
    mkdirSync(dirname(filePath), { recursive: true });
  }

  record(entry) {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      ...entry,
    });
    appendFileSync(this.filePath, line + '\n');
    return line;
  }
}

export function defaultLogPath(dataDir) {
  return join(dataDir, 'decision-log.jsonl');
}
