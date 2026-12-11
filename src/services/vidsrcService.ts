import { sanitizeSafeUrl, stripHtmlAndScriptContent } from '../utils/securityValidator';
import { CLIENT_PROXIES, buildCorsProxyHeaders, buildProxiedUrl } from './movieBoxDirectApi';
import {
  fetchTmdbNowPlayingMovies,
  fetchTmdbOnTheAirTvShows,
  fetchTmdbMediaById,
} from './tmdbService';

export interface VidSrcContentInfo {
  tmdbId: number;
  title: string;
  year: string;
  poster: string;
  quality: string;
  embedUrl: string;
  fallback2EmbedUrl: string;
}

export interface VidSrcContentInfoResult {
  ok: boolean;
  statusCode: number;
  notAvailable: boolean;
  info: VidSrcContentInfo | null;
  errorMessage: string | null;
}

export interface VidSrcLatestFeedItem {
  tmdbId: number;
  imdbId?: string;
  title: string;
  year: string;
  quality: string;
  embedUrlTmdb: string;
  posterUrl: string;
  mediaType: 'movie' | 'tv';
}

export interface VidSrcLatestFeedResult {
  ok: boolean;
  items: VidSrcLatestFeedItem[];
  errorMessage: string | null;
}

export interface VidSrcPlayerEventPayload {
  type: 'PLAYER_EVENT';
  event: 'play' | 'pause' | 'timeupdate' | 'ended' | 'seeked' | string;
  currentTime: number;
  duration: number;
  watchedPercent: number;
  tmdbId?: number;
  mediaType?: 'movie' | 'tv';
  season?: number;
  episode?: number;
}

export const VIDSRC_RESUME_STORAGE_KEY = 'cinebox_vidsrc_resume_v1';

/**
 * Builds a clean, dynamic title-based cinema SVG placeholder poster.
 * Never assigns an unrelated movie's poster (e.g. Deadpool to an unrelated film).
 */
export function buildFallbackPosterPlaceholder(title: string, tmdbId: number): string {
  const cleanTitle = (title || `Movie #${tmdbId}`).replace(/[<>&"']/g, '').slice(0, 32);
  const encodedTitle = encodeURIComponent(cleanTitle);
  return `data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22500%22%20height%3D%22750%22%20viewBox%3D%220%200%20500%20750%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22g%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%23111827%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%23030712%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%22500%22%20height%3D%22750%22%20fill%3D%22url(%23g)%22%2F%3E%3Ctext%20x%3D%2250%25%22%20y%3D%2244%25%22%20font-family%3D%22sans-serif%22%20font-size%3D%2226%22%20font-weight%3D%22bold%22%20fill%3D%22%2310d97b%22%20text-anchor%3D%22middle%22%3E%F0%9F%8E%AC%20VidSrc.sh%3C%2Ftext%3E%3Ctext%20x%3D%2250%25%22%20y%3D%2254%25%22%20font-family%3D%22sans-serif%22%20font-size%3D%2218%22%20fill%3D%22%23e2e8f0%22%20text-anchor%3D%22middle%22%3E${encodedTitle}%3C%2Ftext%3E%3C%2Fsvg%3E`;
}

/**
 * Builds the official VidSrc.sh Content Info endpoint URL:
 * - Movie Info: `https://vidsrc.sh/info/movie/{tmdb_id}.json`
 * - TV Info: `https://vidsrc.sh/info/tv/{tmdb_id}/{season}/{episode}.json`
 */
export function buildVidSrcInfoUrl(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const safeId = Math.max(1, Math.floor(Number(params.tmdbId) || 1));
  if (params.mediaType === 'tv') {
    const safeSeason = Math.max(1, Math.floor(Number(params.season) || 1));
    const safeEpisode = Math.max(1, Math.floor(Number(params.episode) || 1));
    return `https://vidsrc.sh/info/tv/${safeId}/${safeSeason}/${safeEpisode}.json`;
  }
  return `https://vidsrc.sh/info/movie/${safeId}.json`;
}

/**
 * Builds the official VidSrc.sh Embed Player URL with `?ds_lang=en` for default English subtitles:
 * - Movie: `https://vidsrc.sh/embed/movie/{tmdb_id}?ds_lang=en`
 * - TV: `https://vidsrc.sh/embed/tv/{tmdb_id}/{season}/{episode}?ds_lang=en`
 */
export function buildVidSrcEmbedUrl(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
  dsLang?: string;
}): string {
  const safeId = Math.max(1, Math.floor(Number(params.tmdbId) || 1));
  const cleanLang = /^[a-zA-Z]{2,5}$/.test((params.dsLang || '').trim())
    ? params.dsLang!.trim().toLowerCase()
    : 'en';

  if (params.mediaType === 'tv') {
    const safeSeason = Math.max(1, Math.floor(Number(params.season) || 1));
    const safeEpisode = Math.max(1, Math.floor(Number(params.episode) || 1));
    return `https://vidsrc.sh/embed/tv/${safeId}/${safeSeason}/${safeEpisode}?ds_lang=${cleanLang}`;
  }
  return `https://vidsrc.sh/embed/movie/${safeId}?ds_lang=${cleanLang}`;
}

/**
 * Builds the 2Embed fallback URL (Source 4):
 * - Movie: `https://www.2embed.cc/embed/{tmdb_id}`
 * - TV: `https://www.2embed.cc/embedtv/{tmdb_id}&s={season}&e={episode}`
 */
export function build2EmbedFallbackUrl(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const safeId = Math.max(1, Math.floor(Number(params.tmdbId) || 1));
  if (params.mediaType === 'tv') {
    const safeSeason = Math.max(1, Math.floor(Number(params.season) || 1));
    const safeEpisode = Math.max(1, Math.floor(Number(params.episode) || 1));
    return `https://www.2embed.cc/embedtv/${safeId}&s=${safeSeason}&e=${safeEpisode}`;
  }
  return `https://www.2embed.cc/embed/${safeId}`;
}

/**
 * Builds the VidLink.pro Embed URL (Source 2) with exact theme & playback parameters:
 * - Movie: `https://vidlink.pro/movie/{tmdb_id}?primaryColor=10d97b&secondaryColor=000000&iconColor=ffffff&autoplay=true&nextbutton=true`
 * - TV: `https://vidlink.pro/tv/{tmdb_id}/{season}/{episode}?primaryColor=10d97b&autoplay=true&nextbutton=true`
 */
export function buildVidLinkEmbedUrl(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const safeId = Math.max(1, Math.floor(Number(params.tmdbId) || 1));
  if (params.mediaType === 'tv') {
    const safeSeason = Math.max(1, Math.floor(Number(params.season) || 1));
    const safeEpisode = Math.max(1, Math.floor(Number(params.episode) || 1));
    return `https://vidlink.pro/tv/${safeId}/${safeSeason}/${safeEpisode}?primaryColor=10d97b&autoplay=true&nextbutton=true`;
  }
  return `https://vidlink.pro/movie/${safeId}?primaryColor=10d97b&secondaryColor=000000&iconColor=ffffff&autoplay=true&nextbutton=true`;
}

/**
 * Builds the VidFast Embed URL (Source 3 — Preferred Default with Original Audio & Rapid/Blaze servers):
 * - Movie: `https://vidfast.vc/movie/{tmdb_id}?theme=10d97b&autoPlay=true&title=true&poster=true`
 * - TV: `https://vidfast.vc/tv/{tmdb_id}/{season}/{episode}?theme=10d97b&autoPlay=true&nextButton=true&autoNext=true`
 */
export function buildVidFastEmbedUrl(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): string {
  const safeId = Math.max(1, Math.floor(Number(params.tmdbId) || 1));
  if (params.mediaType === 'tv') {
    const safeSeason = Math.max(1, Math.floor(Number(params.season) || 1));
    const safeEpisode = Math.max(1, Math.floor(Number(params.episode) || 1));
    return `https://vidfast.vc/tv/${safeId}/${safeSeason}/${safeEpisode}?theme=10d97b&autoPlay=true&nextButton=true&autoNext=true`;
  }
  return `https://vidfast.vc/movie/${safeId}?theme=10d97b&autoPlay=true&title=true&poster=true`;
}

/**
 * Pure parser for VidSrc.sh Content Info responses (`/info/movie/{tmdb_id}.json` & `/info/tv/{tmdb_id}/{s}/{e}.json`).
 * - If `status_code === 200` (or HTTP 200 with valid content), extracts `title`, `year`, `poster`, and `quality`.
 * - If `status_code === 404` or HTTP 404, returns `notAvailable: true` and `errorMessage: 'Movie Not Available'`.
 * - Otherwise returns `errorMessage: 'Content Unavailable, Try Again'`.
 */
export function parseVidSrcContentInfo(
  rawJson: unknown,
  httpStatus: number,
  params: {
    tmdbId: number;
    mediaType: 'movie' | 'tv';
    season?: number;
    episode?: number;
    fallbackTitle?: string;
    fallbackYear?: string;
    fallbackPoster?: string;
  }
): VidSrcContentInfoResult {
  const safeId = Math.max(1, Math.floor(Number(params.tmdbId) || 1));
  const embedUrl = buildVidSrcEmbedUrl(params);
  const fallback2EmbedUrl = build2EmbedFallbackUrl(params);

  const obj = rawJson && typeof rawJson === 'object' ? (rawJson as Record<string, any>) : null;
  const payloadStatusCode = Number(obj?.status_code ?? obj?.status ?? httpStatus) || httpStatus;

  if (payloadStatusCode === 404 || httpStatus === 404) {
    return {
      ok: false,
      statusCode: 404,
      notAvailable: true,
      info: null,
      errorMessage: 'Movie Not Available',
    };
  }

  if (payloadStatusCode !== 200 || !obj) {
    return {
      ok: false,
      statusCode: payloadStatusCode || 500,
      notAvailable: false,
      info: null,
      errorMessage: 'Content Unavailable, Try Again',
    };
  }

  const inner =
    obj.result && typeof obj.result === 'object' && !Array.isArray(obj.result)
      ? (obj.result as Record<string, any>)
      : obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, any>)
      : obj;

  const rawTitle =
    inner.title || inner.name || obj.title || params.fallbackTitle || `Title #${safeId}`;
  const rawYear = String(
    inner.year || inner.release_year || obj.year || params.fallbackYear || '2026'
  );
  const rawQuality = String(inner.quality || obj.quality || 'HD');
  const rawPoster =
    inner.poster ||
    inner.poster_url ||
    inner.poster_path ||
    obj.poster ||
    params.fallbackPoster;

  const resolvedPoster =
    typeof rawPoster === 'string' && rawPoster.startsWith('/')
      ? `https://image.tmdb.org/t/p/w500${rawPoster}`
      : sanitizeSafeUrl(String(rawPoster)) ||
        params.fallbackPoster ||
        buildFallbackPosterPlaceholder(rawTitle, safeId);

  return {
    ok: true,
    statusCode: 200,
    notAvailable: false,
    info: {
      tmdbId: safeId,
      title: stripHtmlAndScriptContent(rawTitle, 120) || `Title #${safeId}`,
      year: stripHtmlAndScriptContent(rawYear, 12) || '2026',
      poster: resolvedPoster,
      quality: stripHtmlAndScriptContent(rawQuality, 24).toUpperCase() || 'HD',
      embedUrl,
      fallback2EmbedUrl,
    },
    errorMessage: null,
  };
}

/**
 * Fetches Movie or TV Content Info from `https://vidsrc.sh/info/...`
 * Handles 200, 404 ("Movie Not Available"), and network/CORS failures ("Content Unavailable, Try Again").
 */
export async function fetchVidSrcContentInfo(
  params: {
    tmdbId: number;
    mediaType: 'movie' | 'tv';
    season?: number;
    episode?: number;
    fallbackTitle?: string;
    fallbackYear?: string;
    fallbackPoster?: string;
  },
  customFetch?: typeof fetch
): Promise<VidSrcContentInfoResult> {
  const targetUrl = buildVidSrcInfoUrl(params);
  const fetchFn = customFetch || fetch;

  // 1. Try direct fetch first
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const response = await fetchFn(targetUrl, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (response.status === 404) {
      return parseVidSrcContentInfo({ status_code: 404 }, 404, params);
    }

    const json = await response.json().catch(() => null);
    if (json) {
      return parseVidSrcContentInfo(json, response.status, params);
    }
    if (!response.ok) {
      return parseVidSrcContentInfo(null, response.status, params);
    }
  } catch {
    // If customFetch was explicitly passed (e.g., in unit tests), do not try external CORS proxies
    if (customFetch) {
      return {
        ok: false,
        statusCode: 500,
        notAvailable: false,
        info: null,
        errorMessage: 'Content Unavailable, Try Again',
      };
    }
  }

  // 2. Try client-side CORS proxy if direct browser request was blocked by CORS
  for (const proxy of CLIENT_PROXIES) {
    try {
      const proxiedUrl = buildProxiedUrl(targetUrl, proxy.prefix);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetchFn(proxiedUrl, { signal: controller.signal });
      clearTimeout(timer);

      if (res.status === 404) {
        return parseVidSrcContentInfo({ status_code: 404 }, 404, params);
      }
      if (!res.ok) continue;

      const json = await res.json().catch(() => null);
      if (json) {
        return parseVidSrcContentInfo(json, res.status, params);
      }
    } catch {
      // continue to next proxy
    }
  }

  return {
    ok: false,
    statusCode: 503,
    notAvailable: false,
    info: null,
    errorMessage: 'Content Unavailable, Try Again',
  };
}

/**
 * Extracts a numeric TMDb ID from a raw `tmdb_id` field or from an `embed_url_tmdb` string
 * (e.g. `https://vidsrc.sh/embed/movie/533535` -> `533535`).
 */
export function extractTmdbIdFromVidSrcItem(item: Record<string, any>, fallbackIndex: number = 1): number {
  const directId = Number(item.tmdb_id || item.tmdbId || item.id);
  if (Number.isFinite(directId) && directId > 0) {
    return Math.floor(directId);
  }
  const embedUrl = String(item.embed_url_tmdb || item.embed_url || '');
  const match = embedUrl.match(/\/(?:movie|tv)\/(\d+)/i) || embedUrl.match(/[?&]tmdb=(\d+)/i);
  if (match && match[1]) {
    const parsed = parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 100000 + fallbackIndex;
}

/**
 * Parses the `result` array from:
 * - `GET https://vidsrc.sh/movies/latest/page-1.json`
 * - `GET https://vidsrc.sh/tvshows/latest/page-1.json`
 * Extracts `title`, `embed_url_tmdb`, and `quality`.
 */
export function parseVidSrcLatestFeed(
  rawJson: unknown,
  mediaType: 'movie' | 'tv'
): VidSrcLatestFeedResult {
  if (!rawJson || typeof rawJson !== 'object') {
    return {
      ok: false,
      items: [],
      errorMessage: 'Content Unavailable, Try Again',
    };
  }

  const obj = rawJson as Record<string, any>;
  const rawList = Array.isArray(obj.result)
    ? obj.result
    : Array.isArray(obj.results)
    ? obj.results
    : Array.isArray(obj.data)
    ? obj.data
    : null;

  if (!rawList) {
    return {
      ok: false,
      items: [],
      errorMessage: 'Content Unavailable, Try Again',
    };
  }

  const items: VidSrcLatestFeedItem[] = [];
  const seenIds = new Set<number>();

  for (let i = 0; i < rawList.length; i++) {
    const row = rawList[i];
    if (!row || typeof row !== 'object') continue;

    const tmdbId = extractTmdbIdFromVidSrcItem(row as Record<string, any>, i + 1);
    if (seenIds.has(tmdbId)) continue;
    seenIds.add(tmdbId);

    const rawTitle = String((row as any).title || (row as any).name || '').trim();
    const cleanTitle = stripHtmlAndScriptContent(rawTitle, 120);
    if (!cleanTitle) continue;

    const yearMatch = cleanTitle.match(/\b(19\d{2}|20\d{2})\b/);
    const rawYear = String((row as any).year || (yearMatch ? yearMatch[1] : '2026'));
    const cleanQuality =
      stripHtmlAndScriptContent((row as any).quality || 'HD', 20).toUpperCase() || 'HD';

    const rawEmbedTmdb =
      sanitizeSafeUrl((row as any).embed_url_tmdb || (row as any).embed_url) ||
      buildVidSrcEmbedUrl({ tmdbId, mediaType });

    // Determine poster URL: use explicit poster if image URL, or check if embed_url_tmdb is an image, else dynamic title placeholder
    const rawPosterCandidate = String(
      (row as any).poster || (row as any).poster_url || (row as any).thumb || ''
    ).trim();
    const isEmbedUrlAnImage = /\.(?:jpg|jpeg|png|webp|avif)(?:\?|$)/i.test(rawEmbedTmdb);

    const posterUrl =
      (rawPosterCandidate.startsWith('/')
        ? `https://image.tmdb.org/t/p/w500${rawPosterCandidate}`
        : sanitizeSafeUrl(rawPosterCandidate)) ||
      (isEmbedUrlAnImage ? rawEmbedTmdb : '') ||
      buildFallbackPosterPlaceholder(cleanTitle, tmdbId);

    items.push({
      tmdbId,
      imdbId: typeof (row as any).imdb_id === 'string' ? (row as any).imdb_id : undefined,
      title: cleanTitle,
      year: stripHtmlAndScriptContent(rawYear, 10) || '2026',
      quality: cleanQuality,
      embedUrlTmdb: rawEmbedTmdb,
      posterUrl,
      mediaType,
    });
  }

  return {
    ok: items.length > 0,
    items,
    errorMessage: items.length > 0 ? null : 'Content Unavailable, Try Again',
  };
}

/**
 * Fetches Latest Movies or Latest TV Shows with verified TMDb posters and data,
 * wired to play via VidSrc.sh embed player (`https://vidsrc.sh/embed/movie/{tmdb_id}?ds_lang=en`).
 */
export async function fetchVidSrcLatestFeed(
  mediaType: 'movie' | 'tv',
  page: number = 1,
  customFetch?: typeof fetch
): Promise<VidSrcLatestFeedResult> {
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const endpoint =
    mediaType === 'tv'
      ? `https://vidsrc.sh/tvshows/latest/page-${safePage}.json`
      : `https://vidsrc.sh/movies/latest/page-${safePage}.json`;
  const fetchFn = customFetch || fetch;

  // 1. In browser runtime (when not running unit tests with customFetch),
  // fetch live latest catalog from vidsrc.sh via /api/adblock-proxy (zero CORS, guaranteed indexed on vidsrc.sh),
  // enrich with TMDb posters/titles, and fall back to filtered TMDb Now Playing / On The Air if needed.
  if (!customFetch && typeof window !== 'undefined') {
    try {
      const proxyFeedUrl = `/api/adblock-proxy?url=${encodeURIComponent(endpoint)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      let res: Response | null = null;
      try {
        res = await fetch(proxyFeedUrl, { method: 'GET', signal: controller.signal });
      } catch {
        res = null;
      } finally {
        clearTimeout(timer);
      }

      if (res && res.ok) {
        const json = await res.json().catch(() => null);
        const parsed = parseVidSrcLatestFeed(json, mediaType);
        if (parsed.ok && parsed.items.length > 0) {
          const candidates = parsed.items.slice(0, 12);
          await Promise.all(
            candidates.map(async (item) => {
              const tmdbData = await fetchTmdbMediaById(item.tmdbId, mediaType).catch(() => null);
              if (tmdbData) {
                if (tmdbData.posterUrl) item.posterUrl = tmdbData.posterUrl;
                if (tmdbData.title) item.title = tmdbData.title;
                if (tmdbData.year) item.year = tmdbData.year;
              }
            })
          );
          const withPosters = candidates.filter(
            (item) => item.posterUrl && !item.posterUrl.startsWith('data:image/svg+xml')
          );
          if (withPosters.length >= 6) {
            return { ok: true, items: withPosters, errorMessage: null };
          }
          if (candidates.length >= 6) {
            return { ok: true, items: candidates, errorMessage: null };
          }
        }
      }
    } catch {
      // fall through to filtered TMDb fallback
    }

    try {
      const tmdbItems =
        mediaType === 'tv'
          ? await fetchTmdbOnTheAirTvShows()
          : await fetchTmdbNowPlayingMovies();

      if (tmdbItems && tmdbItems.length > 0) {
        const items: VidSrcLatestFeedItem[] = tmdbItems.slice(0, 18).map((m) => ({
          tmdbId: m.id,
          title: m.title,
          year: m.releaseYear,
          quality: '1080P',
          embedUrlTmdb: buildVidSrcEmbedUrl({
            tmdbId: m.id,
            mediaType,
            season: 1,
            episode: 1,
            dsLang: 'en',
          }),
          posterUrl: m.posterUrl,
          mediaType,
        }));
        return { ok: true, items, errorMessage: null };
      }
    } catch {
      // fallback to direct vidsrc.sh endpoint
    }
  }

  // 2. Direct fetch attempt from vidsrc.sh endpoint
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetchFn(endpoint, { method: 'GET', signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const json = await res.json().catch(() => null);
      const parsed = parseVidSrcLatestFeed(json, mediaType);
      if (parsed.ok) {
        if (!customFetch && typeof window !== 'undefined') {
          // Enrich each vidsrc.sh item with its real TMDb poster and title
          await Promise.all(
            parsed.items.slice(0, 12).map(async (item) => {
              const tmdbData = await fetchTmdbMediaById(item.tmdbId, mediaType).catch(() => null);
              if (tmdbData) {
                if (tmdbData.posterUrl) item.posterUrl = tmdbData.posterUrl;
                if (tmdbData.title) item.title = tmdbData.title;
                if (tmdbData.year) item.year = tmdbData.year;
              }
            })
          );
        }
        return parsed;
      }
    } else if (customFetch) {
      return { ok: false, items: [], errorMessage: 'Content Unavailable, Try Again' };
    }
  } catch {
    if (customFetch) {
      return { ok: false, items: [], errorMessage: 'Content Unavailable, Try Again' };
    }
  }

  // 3. Proxy fallback if browser CORS blocked direct vidsrc.sh JSON fetch
  for (const proxy of CLIENT_PROXIES) {
    try {
      const proxiedUrl = buildProxiedUrl(endpoint, proxy.prefix);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const res = await fetchFn(proxiedUrl, {
        headers: buildCorsProxyHeaders(proxiedUrl),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) continue;
      const json = await res.json().catch(() => null);
      const parsed = parseVidSrcLatestFeed(json, mediaType);
      if (parsed.ok) {
        if (!customFetch && typeof window !== 'undefined') {
          await Promise.all(
            parsed.items.slice(0, 12).map(async (item) => {
              const tmdbData = await fetchTmdbMediaById(item.tmdbId, mediaType).catch(() => null);
              if (tmdbData) {
                if (tmdbData.posterUrl) item.posterUrl = tmdbData.posterUrl;
                if (tmdbData.title) item.title = tmdbData.title;
                if (tmdbData.year) item.year = tmdbData.year;
              }
            })
          );
        }
        return parsed;
      }
    } catch {
      // continue
    }
  }

  return {
    ok: false,
    items: [],
    errorMessage: 'Content Unavailable, Try Again',
  };
}

/**
 * Parses and validates `PLAYER_EVENT` postMessage payloads emitted by `vidsrc.sh` / embed iframes.
 * Supports both object and JSON-stringified payloads.
 */
export function parseVidSrcPlayerEventMessage(
  rawEventData: unknown,
  eventOrigin?: string
): VidSrcPlayerEventPayload | null {
  if (eventOrigin && typeof eventOrigin === 'string') {
    const lowerOrigin = eventOrigin.toLowerCase();
    // Reject untrusted origins if origin is explicitly non-HTTPS (except localhost in dev/tests)
    if (
      lowerOrigin &&
      !lowerOrigin.startsWith('https://') &&
      !lowerOrigin.startsWith('http://localhost')
    ) {
      return null;
    }
  }

  let parsed: any = rawEventData;
  if (typeof rawEventData === 'string') {
    try {
      parsed = JSON.parse(rawEventData);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  const isPlayerEvent =
    parsed.type === 'PLAYER_EVENT' ||
    parsed.event === 'PLAYER_EVENT' ||
    (parsed.data && parsed.type === 'PLAYER_EVENT');

  if (!isPlayerEvent) {
    return null;
  }

  const inner = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  const currentTime = Number(inner.currentTime ?? inner.time ?? inner.position ?? 0);
  const duration = Number(inner.duration ?? inner.totalDuration ?? 0);

  if (!Number.isFinite(currentTime) || currentTime < 0) {
    return null;
  }

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const watchedPercent =
    safeDuration > 0
      ? Math.min(100, Math.max(1, Math.round((currentTime / safeDuration) * 100)))
      : 0;

  const tmdbId = Number(inner.tmdbId ?? inner.tmdb_id ?? parsed.tmdbId);
  const season = Number(inner.season ?? parsed.season);
  const episode = Number(inner.episode ?? parsed.episode);

  return {
    type: 'PLAYER_EVENT',
    event: String(inner.event || inner.action || 'timeupdate').slice(0, 32),
    currentTime: Math.round(currentTime * 10) / 10,
    duration: Math.round(safeDuration * 10) / 10,
    watchedPercent,
    tmdbId: Number.isFinite(tmdbId) && tmdbId > 0 ? Math.floor(tmdbId) : undefined,
    mediaType: inner.mediaType === 'tv' || parsed.mediaType === 'tv' ? 'tv' : 'movie',
    season: Number.isFinite(season) && season > 0 ? Math.floor(season) : undefined,
    episode: Number.isFinite(episode) && episode > 0 ? Math.floor(episode) : undefined,
  };
}

export const VIDLINK_ALLOWED_ORIGIN = 'https://vidlink.pro';

export const VIDFAST_ALLOWED_ORIGINS: readonly string[] = Object.freeze([
  'https://vidfast.pro',
  'https://vidfast.in',
  'https://vidfast.io',
  'https://vidfast.me',
  'https://vidfast.net',
  'https://vidfast.pm',
  'https://vidfast.xyz',
  'https://vidfast.vc',
  'https://vidfast.bz',
]);

export interface EmbedMediaDataPayload {
  provider: 'vidlink' | 'vidfast';
  type: 'MEDIA_DATA';
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title?: string;
  watched: number;
  duration: number;
  watchedPercent: number;
  season?: number;
  episode?: number;
}

/**
 * Strictly validates `postMessage` origin for VidLink (`https://vidlink.pro`) and all 9 VidFast domains.
 */
export function isAllowedMediaDataOrigin(
  eventOrigin?: string | null
): 'vidlink' | 'vidfast' | null {
  if (!eventOrigin || typeof eventOrigin !== 'string') return null;
  const normalized = eventOrigin.trim().toLowerCase().replace(/\/+$/, '');
  if (normalized === VIDLINK_ALLOWED_ORIGIN) return 'vidlink';
  if (VIDFAST_ALLOWED_ORIGINS.includes(normalized)) return 'vidfast';
  return null;
}

/**
 * Parses and validates `MEDIA_DATA` postMessage events from VidLink (`https://vidlink.pro`)
 * and VidFast (`VIDFAST_ALLOWED_ORIGINS`) so watch progress syncs safely to Supabase `watch_history`.
 */
export function parseEmbedMediaDataMessage(
  rawEventData: unknown,
  eventOrigin?: string | null,
  fallbackContext?: {
    tmdbId?: number;
    mediaType?: 'movie' | 'tv';
    season?: number;
    episode?: number;
  }
): EmbedMediaDataPayload | null {
  const provider = isAllowedMediaDataOrigin(eventOrigin);
  if (!provider) {
    return null;
  }

  let parsed: any = rawEventData;
  if (typeof rawEventData === 'string') {
    try {
      parsed = JSON.parse(rawEventData);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  if (parsed.type !== 'MEDIA_DATA') {
    return null;
  }

  const rawData = parsed.data;
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    return null;
  }

  // Support both direct media objects (`{ id, type, progress: { watched, duration } }`)
  // and TMDB-keyed storage maps (`{ "550": { id: 550, progress: { watched, duration } } }`).
  let entry: Record<string, any> | null = null;
  if (
    (rawData.progress && typeof rawData.progress === 'object') ||
    rawData.id !== undefined ||
    rawData.tmdbId !== undefined ||
    rawData.watched !== undefined
  ) {
    entry = rawData;
  } else if (
    fallbackContext?.tmdbId &&
    rawData[String(fallbackContext.tmdbId)] &&
    typeof rawData[String(fallbackContext.tmdbId)] === 'object'
  ) {
    entry = rawData[String(fallbackContext.tmdbId)];
  } else {
    const firstValid = Object.values(rawData).find(
      (val) =>
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        ((val as any).progress || (val as any).id !== undefined)
    );
    if (firstValid) {
      entry = firstValid as Record<string, any>;
    }
  }

  if (!entry) {
    return null;
  }

  const tmdbIdNum = Number(entry.id ?? entry.tmdbId ?? entry.tmdb_id ?? fallbackContext?.tmdbId);
  if (!Number.isFinite(tmdbIdNum) || tmdbIdNum <= 0) {
    return null;
  }

  const rawMediaType = String(entry.type ?? entry.mediaType ?? fallbackContext?.mediaType ?? 'movie')
    .trim()
    .toLowerCase();
  const mediaType: 'movie' | 'tv' = rawMediaType === 'tv' ? 'tv' : 'movie';

  const rawSeason = Number(
    entry.last_season_watched ?? entry.season ?? fallbackContext?.season
  );
  const rawEpisode = Number(
    entry.last_episode_watched ?? entry.episode ?? fallbackContext?.episode
  );
  const season =
    Number.isFinite(rawSeason) && rawSeason > 0 ? Math.floor(rawSeason) : undefined;
  const episode =
    Number.isFinite(rawEpisode) && rawEpisode > 0 ? Math.floor(rawEpisode) : undefined;

  let progressObj =
    entry.progress && typeof entry.progress === 'object' ? entry.progress : null;

  if (
    mediaType === 'tv' &&
    (!progressObj || Number(progressObj.watched ?? 0) <= 0) &&
    entry.show_progress &&
    typeof entry.show_progress === 'object' &&
    season &&
    episode
  ) {
    const epKey = `s${season}e${episode}`;
    const epEntry = entry.show_progress[epKey];
    if (epEntry?.progress && typeof epEntry.progress === 'object') {
      progressObj = epEntry.progress;
    }
  }

  const watched = Number(
    progressObj?.watched ?? entry.watched ?? entry.currentTime ?? entry.position ?? 0
  );
  const duration = Number(
    progressObj?.duration ?? entry.duration ?? entry.totalDuration ?? 0
  );

  // Reject NaN, negative timestamps, or absurdly large values (> 24 hours)
  if (!Number.isFinite(watched) || watched < 0 || watched > 86400) {
    return null;
  }
  const safeDuration =
    Number.isFinite(duration) && duration > 0 && duration <= 86400 ? duration : 0;

  const watchedPercent =
    safeDuration > 0
      ? Math.min(100, Math.max(1, Math.round((watched / safeDuration) * 100)))
      : 0;

  const cleanTitle =
    typeof entry.title === 'string' && entry.title.trim()
      ? stripHtmlAndScriptContent(entry.title, 120)
      : undefined;

  return {
    provider,
    type: 'MEDIA_DATA',
    tmdbId: Math.floor(tmdbIdNum),
    mediaType,
    title: cleanTitle || undefined,
    watched: Math.round(watched * 10) / 10,
    duration: Math.round(safeDuration * 10) / 10,
    watchedPercent,
    season,
    episode,
  };
}

/**
 * Persists `PLAYER_EVENT` watch progress to `localStorage` so the user can resume later.
 */
export function saveVidSrcPlayerProgress(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
  currentTime: number;
  duration: number;
}): void {
  if (typeof window === 'undefined') return;
  const safeId = Math.max(1, Math.floor(Number(params.tmdbId) || 1));
  const safeSeason = Math.max(1, Math.floor(Number(params.season) || 1));
  const safeEpisode = Math.max(1, Math.floor(Number(params.episode) || 1));
  const key =
    params.mediaType === 'tv' ? `tv_${safeId}_s${safeSeason}_e${safeEpisode}` : `movie_${safeId}`;

  try {
    const raw = localStorage.getItem(VIDSRC_RESUME_STORAGE_KEY);
    const map: Record<
      string,
      {
        tmdbId: number;
        mediaType: 'movie' | 'tv';
        season: number;
        episode: number;
        currentTime: number;
        duration: number;
        watchedPercent: number;
        updatedAt: number;
      }
    > = raw ? JSON.parse(raw) : {};

    const duration = Math.max(0, Number(params.duration) || 0);
    const currentTime = Math.max(0, Number(params.currentTime) || 0);
    const watchedPercent =
      duration > 0 ? Math.min(100, Math.max(1, Math.round((currentTime / duration) * 100))) : 0;

    map[key] = {
      tmdbId: safeId,
      mediaType: params.mediaType,
      season: safeSeason,
      episode: safeEpisode,
      currentTime: Math.round(currentTime),
      duration: Math.round(duration),
      watchedPercent,
      updatedAt: Date.now(),
    };

    localStorage.setItem(VIDSRC_RESUME_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Reads saved `PLAYER_EVENT` progress for a movie or episode from `localStorage`.
 */
export function getVidSrcSavedProgress(params: {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  season?: number;
  episode?: number;
}): {
  currentTime: number;
  duration: number;
  watchedPercent: number;
  updatedAt: number;
} | null {
  if (typeof window === 'undefined') return null;
  const safeId = Math.max(1, Math.floor(Number(params.tmdbId) || 1));
  const safeSeason = Math.max(1, Math.floor(Number(params.season) || 1));
  const safeEpisode = Math.max(1, Math.floor(Number(params.episode) || 1));
  const key =
    params.mediaType === 'tv' ? `tv_${safeId}_s${safeSeason}_e${safeEpisode}` : `movie_${safeId}`;

  try {
    const raw = localStorage.getItem(VIDSRC_RESUME_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    const entry = map?.[key];
    if (!entry || typeof entry.currentTime !== 'number' || entry.currentTime <= 0) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}
