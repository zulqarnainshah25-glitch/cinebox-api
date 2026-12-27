import type { VercelRequest, VercelResponse } from '@vercel/node';
import { fetchNxshaDownloadLinks } from '../src/utils/nxshaDownloader';

export default async function (req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed, use POST' });
  }

  try {
    const body = req.body || {};
    const type = String(body.type || body.mediaType || 'movie');
    const tmdbId = Number(body.tmdb_id || body.tmdbId || body.id);
    const season = body.season ? Number(body.season) : undefined;
    const episode = body.episode ? Number(body.episode) : undefined;

    if (!tmdbId || isNaN(tmdbId)) {
      return res.status(400).json({ ok: false, error: 'Missing or invalid type/tmdb_id' });
    }

    const result = await fetchNxshaDownloadLinks({ type, tmdbId, season, episode });
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');

    if (!result.ok) {
      return res.status(result.httpStatus || 502).json({
        ok: false,
        error: result.error || 'Download link extraction failed',
        cloudflare: Boolean(result.cloudflare),
      });
    }

    return res.json({ ok: true, items: result.items });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: err?.message || 'Download link extraction failed' });
  }
}
