// HTTP fetch helper using curl subprocess (Node fetch gets 403 on some sites due to TLS fingerprint).
// Polite rate-limiting per host + retry with exponential backoff.

import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';

const execFileP = promisify(execFile);

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const LAST_REQUEST_TS: Record<string, number> = {};
const MIN_INTERVAL_MS = 800; // per-host rate limit

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'unknown';
  }
}

export interface FetchOptions {
  debug?: boolean;
  debugDir?: string;
}

export async function fetchHtml(url: string, opts: FetchOptions = {}): Promise<string> {
  const host = hostOf(url);
  const last = LAST_REQUEST_TS[host] ?? 0;
  const wait = MIN_INTERVAL_MS - (Date.now() - last);
  if (wait > 0) await sleep(wait);

  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      // Use curl with full browser-like headers to bypass naive TLS/UA filters.
      const { stdout } = await execFileP('curl', [
        '-sSL',
        '--max-time', '30',
        '--retry', '2',
        '-A', UA,
        '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        '-H', 'Accept-Language: en-US,en;q=0.9,ar;q=0.8,id;q=0.7',
        '-H', 'Accept-Encoding: gzip, deflate',
        '--compressed',
        url,
      ], { maxBuffer: 20 * 1024 * 1024 });
      LAST_REQUEST_TS[host] = Date.now();
      if (!stdout || stdout.length < 100) {
        throw new Error('empty response');
      }
      if (opts.debug && opts.debugDir) {
        fs.mkdirSync(opts.debugDir, { recursive: true });
        const slug = url.replace(/[^a-z0-9]+/gi, '-').slice(-100);
        fs.writeFileSync(path.join(opts.debugDir, `${slug}.html`), stdout);
      }
      return stdout;
    } catch (err) {
      lastErr = err as Error;
      await sleep(500 * attempt);
    }
  }
  throw new Error(`Failed to fetch ${url} after 3 attempts: ${lastErr?.message}`);
}
