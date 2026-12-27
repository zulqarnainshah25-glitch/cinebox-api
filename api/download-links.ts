import type { VercelRequest, VercelResponse } from '@vercel/node';
import { fetchNxshaDownloadLinks } from '../src/utils/nxshaDownloader';

/* Vercel Serverless: default export async (req, res) */;

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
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

  // ----- Body: safe parse, guard against missing fields -----
  let body: any;
  try {
    body = req.body || {};
  } catch (e) {
    body = {};
  }

  const type = String(body.type || body.mediaType || 'movie');
  const tmdbId = Number(body.tmdb_id || body.tmdbId || body.id);
  const season = body.season != null ? Number(body.season) : undefined;
  const episode = body.episode != null ? Number(body.episode) : undefined;

  if (!tmdbId || isNaN(tmdbId)) {
    res.status(400).json({ ok: false, error: 'Missing or invalid type/tmdb_id' });
    return;
  }

  // ----- Fast path: use cached WASM module (warm invocations) -----
  let result: {
    ok: boolean;
    items: {
      label: string;
      quality: string;
      size: string;
      sizeMB?: number;
      server: string;
      url: string;
      isDirect: boolean;
    }[];
    error?: string;
    cloudflare?: boolean;
    httpStatus?: number;
  };

  try {
    result = await fetchNxshaDownloadLinks({ type, tmdbId, season, episode });
  } catch (fetchErr: any) {
    // Never let fetchNxshaDownloadLinks escape; always return structured JSON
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
    res.json({ ok: true, items: result.items });
  } else {
    const status = result.httpStatus || 502;
    res.status(status).json({
      ok: false,
      error: result.error || 'Download link extraction failed',
      cloudflare: Boolean(result.cloudflare),
    });
  }
}
