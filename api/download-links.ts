type NxshaLinkKind = 'direct' | 'proxy' | 'mirror';

interface NxshaDownloadItem {
  label: string;
  quality: string;
  size: string;
  sizeMB?: number;
  server: string;
  url: string;
  isDirect: boolean;
  linkKind: NxshaLinkKind;
}

interface NxshaDownloadResult {
  ok: boolean;
  items: NxshaDownloadItem[];
  error?: string;
  cloudflare?: boolean;
  httpStatus?: number;
}

interface NxshaCipherExports {
  memory: WebAssembly.Memory;
  k0: (len: number) => number;
  u8: () => number;
  w3: (ptr: number, len: number) => void;
  d1: (ptr: number, len: number) => number;
  f6: (ptr: number, len: number) => number;
}

const NXSHA_ORIGIN = 'https://nxsha.space';
const NXSHA_WASM_URL = `${NXSHA_ORIGIN}/24cf4298479ae452.wasm`;
const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const WASM_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

let cachedWasmModule: WebAssembly.Module | null = null;
let cachedWasmAt = 0;

async function getNxshaWasmModule(): Promise<WebAssembly.Module> {
  const now = Date.now();
  if (cachedWasmModule && now - cachedWasmAt < WASM_CACHE_TTL_MS) {
    return cachedWasmModule;
  }
  const res = await fetch(NXSHA_WASM_URL, {
    headers: { 'User-Agent': CHROME_UA },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`nxsha_wasm_http_${res.status}`);
  }
  const bytes = await res.arrayBuffer();
  cachedWasmModule = await WebAssembly.compile(bytes);
  cachedWasmAt = now;
  return cachedWasmModule;
}

async function createNxshaCipher(): Promise<{
  encode: (payload: Record<string, unknown>) => string;
  decode: (hash: string) => Record<string, unknown> | null;
}> {
  const mod = await getNxshaWasmModule();
  let memory: WebAssembly.Memory;
  const instance = await WebAssembly.instantiate(mod, {
    env: {
      z4(ptr: number, len: number) {
        const view = new Uint8Array(memory.buffer, ptr, len);
        for (let i = 0; i < view.length; i += 65536) {
          globalThis.crypto.getRandomValues(view.subarray(i, i + 65536));
        }
      },
    },
  });
  const exp = instance.exports as unknown as NxshaCipherExports;
  memory = exp.memory;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const callCipher = (fn: (ptr: number, len: number) => number, input: string): string | null => {
    const bytes = encoder.encode(input);
    const inPtr = exp.k0(bytes.length);
    new Uint8Array(memory.buffer, inPtr, bytes.length).set(bytes);
    let outPtr = 0;
    let outLen = 0;
    try {
      outPtr = fn(inPtr, bytes.length);
      outLen = exp.u8();
      if (!outPtr || !outLen) return null;
      return decoder.decode(new Uint8Array(memory.buffer, outPtr, outLen).slice());
    } finally {
      exp.w3(inPtr, bytes.length);
      if (outPtr) exp.w3(outPtr, outLen);
    }
  };

  return {
    encode(payload: Record<string, unknown>): string {
      return callCipher(exp.f6, JSON.stringify(payload)) || '';
    },
    decode(hash: string): Record<string, unknown> | null {
      if (!hash) return null;
      try {
        const raw = callCipher(exp.d1, hash);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
  };
}

function parseSizeToMB(sizeStr: string): number {
  const match = sizeStr.match(/([\d,]+\.?\d*)\s*(TB|GB|MB|KB)/i);
  if (!match) return Number.POSITIVE_INFINITY;
  const value = Number.parseFloat(match[1].replace(/,/g, ''));
  if (!Number.isFinite(value) || value <= 0) return Number.POSITIVE_INFINITY;
  const unit = match[2].toUpperCase();
  if (unit === 'TB') return value * 1024 * 1024;
  if (unit === 'GB') return value * 1024;
  if (unit === 'KB') return value / 1024;
  return value;
}

function isWorkersDevUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'workers.dev' || host.endsWith('.workers.dev');
  } catch {
    return false;
  }
}

async function probeWorkersDevHealth(rawUrl: string): Promise<boolean> {
  if (!isWorkersDevUrl(rawUrl)) return true;
  try {
    const res = await fetch(rawUrl, {
      method: 'GET',
      headers: {
        'User-Agent': CHROME_UA,
        Range: 'bytes=0-0',
      },
      signal: AbortSignal.timeout(2500),
    });
    res.body?.cancel().catch(() => {});
    if (res.status === 403 || res.status === 404 || res.status === 429 || res.status >= 500) {
      return false;
    }
    return res.ok || res.status === 206 || res.status === 416;
  } catch {
    return false;
  }
}

function getDownloadLinkKind(rawUrl: string): NxshaLinkKind {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (
      host === 'r2.cloudflarestorage.com' ||
      host.endsWith('.r2.cloudflarestorage.com') ||
      host === 'googleusercontent.com' ||
      host.endsWith('.googleusercontent.com')
    ) {
      return 'direct';
    }
    if (host === 'workers.dev' || host.endsWith('.workers.dev')) {
      return 'proxy';
    }
  } catch {
    // ignore invalid URL
  }
  return 'mirror';
}

function parseSourceEntry(
  src: Record<string, unknown>,
  fallbackServerName: string
): NxshaDownloadItem | null {
  const rawUrl = String(src.url || src.org_uri || '').trim();
  if (!rawUrl) return null;
  const url = rawUrl.startsWith('http')
    ? rawUrl
    : `${NXSHA_ORIGIN}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;

  const rawLabel = String(src.label || src.quality || '').trim();
  const parts = rawLabel
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);

  const resolutionMatch = rawLabel.match(/\b(4K|2160p|1080p|720p|480p|360p)\b/i);
  const sizeMatch = rawLabel.match(/\b[\d,]+\.?\d*\s*(?:GB|MB|KB)\b/i);

  const firstPart = parts[0] || '';
  const looksLikeServer =
    firstPart &&
    !/^(4K|2160p|1080p|720p|480p|360p)$/i.test(firstPart) &&
    !/^[\d,]+\.?\d*\s*(?:GB|MB|KB)$/i.test(firstPart);

  const server = looksLikeServer
    ? firstPart
    : String(src.provider || fallbackServerName || 'Direct').trim();
  const quality = resolutionMatch ? resolutionMatch[1].toUpperCase() : parts[1] || 'HD';
  const size = sizeMatch ? sizeMatch[0].trim() : 'Direct';
  const parsedSizeMB = parseSizeToMB(size);
  const label = rawLabel || `${server} ${quality}`.trim();
  const linkKind = getDownloadLinkKind(url);
  const isDirect = linkKind === 'direct';

  return {
    label,
    quality,
    size,
    sizeMB: Number.isFinite(parsedSizeMB) ? Math.round(parsedSizeMB * 10) / 10 : undefined,
    server,
    url,
    isDirect,
    linkKind,
  };
}

async function fetchNxshaDownloadLinks(params: {
  type: string;
  tmdbId: number;
  season?: number;
  episode?: number;
}): Promise<NxshaDownloadResult> {
  const mediaType = params.type === 'tv' ? 'tv' : 'movie';
  const seasonStr = String(params.season || 1);
  const episodeStr = String(params.episode || 1);
  const refererUrl =
    mediaType === 'tv'
      ? `${NXSHA_ORIGIN}/dl/tv/${params.tmdbId}/${seasonStr}/${episodeStr}`
      : `${NXSHA_ORIGIN}/dl/movie/${params.tmdbId}`;

  const headers = {
    'User-Agent': CHROME_UA,
    Referer: refererUrl,
    Accept: 'application/json, text/plain, */*',
  };

  try {
    const cipher = await createNxshaCipher();
    const serversQuery = cipher.encode({
      tmdbId: String(params.tmdbId),
      type: mediaType,
      imdb_id: '',
      season: seasonStr,
      episode: episodeStr,
      method: 'dl',
    });

    const serversRes = await fetch(`${NXSHA_ORIGIN}/api/servers?q=${encodeURIComponent(serversQuery)}`, {
      headers,
      signal: AbortSignal.timeout(10000),
    });

    if (!serversRes.ok) {
      return {
        ok: false,
        items: [],
        httpStatus: 502,
        error: `Failed to fetch nxsha.space: http_${serversRes.status}`,
        cloudflare: serversRes.status === 403 || serversRes.status === 503,
      };
    }

    const serversJson = (await serversRes.json()) as { _hash?: string };
    const decodedServers = serversJson?._hash ? cipher.decode(serversJson._hash) : null;
    const rawServers = Array.isArray(decodedServers?.servers) ? decodedServers.servers : [];

    const enabledServers = rawServers.filter(
      (s: any) => s && s.id && s.enabled !== false && s.disabled !== true && s.isDisable !== true
    );

    const items: NxshaDownloadItem[] = [];
    const seenUrls = new Set<string>();
    const seenSignatures = new Set<string>();

    const sourceResults = await Promise.allSettled(
      enabledServers.slice(0, 10).map(async (srv: any) => {
        const srcQuery = cipher.encode({
          provider: srv.scraper || srv.id,
          tmdbId: String(params.tmdbId),
          imdb_id: '',
          type: mediaType,
          season: seasonStr,
          episode: episodeStr,
          method: 'dl',
        });
        const srcRes = await fetch(`${NXSHA_ORIGIN}/api/sources?q=${encodeURIComponent(srcQuery)}`, {
          headers,
          signal: AbortSignal.timeout(9000),
        });
        if (!srcRes.ok) return [];
        const srcJson = (await srcRes.json()) as { _hash?: string };
        const decodedSrc = srcJson?._hash ? cipher.decode(srcJson._hash) : null;
        const rawSources = Array.isArray(decodedSrc?.sources) ? decodedSrc.sources : [];
        return rawSources
          .map((entry: any) =>
            entry && typeof entry === 'object'
              ? parseSourceEntry(entry, String(srv.name || srv.scraper || srv.id))
              : null
          )
          .filter((x: NxshaDownloadItem | null): x is NxshaDownloadItem => x !== null);
      })
    );

    for (const res of sourceResults) {
      if (res.status !== 'fulfilled') continue;
      for (const item of res.value) {
        if (seenUrls.has(item.url)) continue;
        const normalizedSize = item.size.toLowerCase().replace(/\s+/g, '');
        const sig =
          normalizedSize !== 'direct'
            ? `${item.isDirect ? 'd' : 'm'}|${item.server.toLowerCase()}|${item.quality.toLowerCase()}|${normalizedSize}`
            : '';
        if (sig && seenSignatures.has(sig)) continue;
        seenUrls.add(item.url);
        if (sig) seenSignatures.add(sig);
        items.push(item);
      }
    }

    items.sort((a, b) => {
      const rank = (k: NxshaLinkKind) => (k === 'direct' ? 0 : k === 'proxy' ? 1 : 2);
      const kindDiff = rank(a.linkKind) - rank(b.linkKind);
      if (kindDiff !== 0) return kindDiff;
      const aSize = typeof a.sizeMB === 'number' ? a.sizeMB : Number.POSITIVE_INFINITY;
      const bSize = typeof b.sizeMB === 'number' ? b.sizeMB : Number.POSITIVE_INFINITY;
      return aSize - bSize;
    });

    const probeResults = await Promise.all(
      items.map((item) => probeWorkersDevHealth(item.url))
    );
    const healthyItems = items.filter((_, idx) => probeResults[idx]);

    return { ok: true, items: healthyItems.slice(0, 35) };
  } catch (err: any) {
    return {
      ok: false,
      items: [],
      httpStatus: 500,
      error: err?.message || 'Download link extraction failed',
      cloudflare: false,
    };
  }
}

function parseRequestBody(rawBody: unknown): Record<string, any> {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  if (rawBody instanceof Uint8Array) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(rawBody));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    return rawBody as Record<string, any>;
  }
  return {};
}

export default async function handler(req: any, res: any): Promise<void> {
  // ----- Headers: CORS + JSON only (no HTML leaks) -----
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  // ----- OPTIONS preflight -----
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  // ----- Enforce POST only -----
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed, use POST' });
    return;
  }

  // ----- Body: safe parse (supports object, raw JSON string, or Buffer) -----
  const body = parseRequestBody(req.body);

  const type = String(body.type || body.mediaType || 'movie');
  const tmdbId = Number(body.tmdb_id || body.tmdbId || body.id);
  const season = body.season != null ? Number(body.season) : undefined;
  const episode = body.episode != null ? Number(body.episode) : undefined;

  if (!tmdbId || isNaN(tmdbId)) {
    res.status(400).json({ ok: false, error: 'Missing or invalid type/tmdb_id' });
    return;
  }

  // ----- Lazy WASM load + extraction inside try/catch -----
  let result: NxshaDownloadResult;

  try {
    result = await fetchNxshaDownloadLinks({ type, tmdbId, season, episode });
  } catch (fetchErr: any) {
    result = {
      ok: false,
      items: [],
      error: fetchErr?.message || 'Download link extraction failed',
      cloudflare: false,
      httpStatus: 500,
    };
  }

  // ----- Structured success / error response -----
  if (result.ok) {
    res.status(200).json({ ok: true, items: result.items });
  } else {
    const status = result.httpStatus || 502;
    res.status(status).json({
      ok: false,
      error: result.error || 'Download link extraction failed',
      cloudflare: Boolean(result.cloudflare),
    });
  }
}
