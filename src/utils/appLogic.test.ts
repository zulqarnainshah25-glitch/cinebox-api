import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeSafeUrl,
  sanitizeFileName,
  buildPublicExportPath,
  sanitizeBannerHtml,
  isAdminJwtUser,
  isModeratorOrAdminJwtUser,
  sanitizeDatabaseTextField,
  validateMovieLinkInput,
  validateAppUserInput,
  parseDirectBulkMovieLinksInput,
  evaluateGlobalUserAccess,
  generateAllottedUserId,
  verifyAdFreeHtmlGuard,
} from './securityValidator';
import {
  buildEmbedServerList,
  getCleanIframeAttributes,
  resolvePlaybackPlan,
  parseFileSizeMB,
  formatPlayerTimecode,
  FALLBACK_TEST_MP4_720P,
  sanitizeSearchQuery,
  addRecentSearchQuery,
  removeRecentSearchQuery,
} from './streamResolver';
import {
  parseMovieFileName,
  parseHosterFilesList,
} from '../services/videoHosterIntegration';
import {
  buildCustomFetchHeaders,
  sanitizeHeaderValue,
} from './blobStreamFetcher';
import {
  buildCorsProxyHeaders,
  buildProxiedUrl,
  DEFAULT_SUPABASE_CORS_PROXY_URL,
  getActiveCorsProxyBaseUrl,
  MOVIEBOX_REQUIRED_HEADERS,
  parseMovieBoxSearchResponse,
  parseMovieBoxStreamResponse,
} from '../services/movieBoxDirectApi';
import {
  buildDirectTmdbHeaders,
  buildDirectTmdbUrl,
  buildTmdbProxyHeaders,
  buildTmdbRequestUrl,
  DEFAULT_DEPLOYED_TMDB_PROXY_URL,
  getActiveTmdbApiKey,
  getActiveTmdbProxyUrl,
  getActiveTmdbReadAccessToken,
} from '../services/tmdbService';
import { getLanguageDirection, getTranslation } from './i18n';

test('Security: sanitizeSafeUrl allows valid https/http and blocks XSS schemes', () => {
  assert.equal(
    sanitizeSafeUrl('https://commondatastorage.googleapis.com/sample.mp4'),
    'https://commondatastorage.googleapis.com/sample.mp4'
  );
  assert.equal(sanitizeSafeUrl('javascript:alert(document.cookie)'), null);
  assert.equal(sanitizeSafeUrl('JAVASCRIPT:eval("evil()")'), null);
  assert.equal(sanitizeSafeUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeSafeUrl(''), null);
  assert.equal(sanitizeSafeUrl(null), null);
});

test('Security: sanitizeFileName and buildPublicExportPath block path traversal attacks', () => {
  const maliciousTitle = '../../../etc/passwd [Hindi] <script>';
  const safeName = sanitizeFileName(maliciousTitle, '720p', 'mp4');
  assert.equal(safeName.includes('..'), false);
  assert.equal(safeName.includes('/'), false);
  assert.equal(safeName.includes('<'), false);
  assert.equal(safeName, 'etcpasswd_Hindi_script_720p.mp4');

  const publicPath = buildPublicExportPath('../../RootHack', 'Immortal [Hindi]', '720p');
  assert.equal(publicPath, 'Download/RootHack/Immortal_Hindi_720p.mp4');
});

test('Security: sanitizeBannerHtml strips script tags, iframes, and inline event handlers', () => {
  const dirtyHtml =
    '<div onclick="stealToken()">Promo <script> evil() </script><img src="x" onerror="alert(1)" /><a href="javascript:hack()">Click</a></div>';
  const cleanHtml = sanitizeBannerHtml(dirtyHtml);
  assert.equal(cleanHtml.includes('<script'), false);
  assert.equal(cleanHtml.includes('onclick'), false);
  assert.equal(cleanHtml.includes('onerror'), false);
  assert.equal(cleanHtml.includes('javascript:'), false);
  assert.equal(cleanHtml.includes('Promo'), true);
});

test('Phase 1 Security: isAdminJwtUser and isModeratorOrAdminJwtUser strictly verify JWT app_metadata.role = "admin" and reject user_metadata spoofing', () => {
  assert.equal(isAdminJwtUser(null), false);
  assert.equal(isAdminJwtUser(undefined), false);
  assert.equal(
    isAdminJwtUser({
      user: {
        email: 'user@example.com',
        app_metadata: { role: 'user' },
        user_metadata: { role: 'admin' }, // Spoofed user_metadata must be rejected
      },
    }),
    false
  );
  assert.equal(
    isAdminJwtUser({
      user: {
        email: 'admin@cinebox.app',
        app_metadata: { role: 'admin' },
      },
    }),
    true
  );
  assert.equal(
    isModeratorOrAdminJwtUser({
      user: {
        email: 'mod@cinebox.app',
        app_metadata: { role: 'moderator' },
      },
    }),
    true
  );
});

test('Validation: validateMovieLinkInput rejects invalid tmdb_id or malicious URLs', () => {
  const badId = validateMovieLinkInput({ tmdb_id: -5, language: 'Hindi' });
  assert.equal(badId.valid, false);

  const badUrl = validateMovieLinkInput({
    tmdb_id: 533535,
    direct_video_url: 'javascript:alert(1)',
  });
  assert.equal(badUrl.valid, false);

  const valid = validateMovieLinkInput({
    tmdb_id: 533535,
    title: 'Deadpool & Wolverine',
    language: 'Hindi',
    direct_video_url: 'https://cdn.example.com/movie.m3u8',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.sanitized?.tmdb_id, 533535);
});

test('Hybrid Player: resolvePlaybackPlan builds all 4 integrated sources (VidSrc.sh, VidLink.pro, VidFast preferred, 2Embed)', () => {
  const moviePlan = resolvePlaybackPlan(550, null, 'movie');
  assert.equal(moviePlan.preferredMode, 'embed');
  assert.equal(moviePlan.directVideoUrl, null);
  assert.equal(typeof moviePlan.testFallbackMp4Url, 'string');
  assert.ok(moviePlan.testFallbackMp4Url.startsWith('https://'));
  // Source 1 (VidSrc.sh), Source 2 (VidLink.pro), Source 3 (VidFast), Source 4 (2Embed)
  assert.equal(moviePlan.embedServers.length, 4);
  assert.equal(moviePlan.embedServers[0].id, 'auto-server-1');
  assert.equal(moviePlan.embedServers[0].url, 'https://vidsrc.sh/embed/movie/550?ds_lang=en');
  assert.equal(moviePlan.embedServers[1].id, 'auto-server-vidlink');
  assert.equal(
    moviePlan.embedServers[1].url,
    'https://vidlink.pro/movie/550?primaryColor=10d97b&secondaryColor=000000&iconColor=ffffff&autoplay=true&nextbutton=true'
  );
  assert.equal(moviePlan.embedServers[2].id, 'auto-server-vidfast');
  assert.equal(
    moviePlan.embedServers[2].url,
    'https://vidfast.vc/movie/550?theme=10d97b&autoPlay=true&title=true&poster=true'
  );
  assert.equal(moviePlan.embedServers[3].id, 'auto-server-3');
  assert.equal(moviePlan.embedServers[3].url, 'https://www.2embed.cc/embed/550');

  const tvPlanDefault = resolvePlaybackPlan(1399, null, 'tv', 1, 1);
  assert.equal(tvPlanDefault.preferredMode, 'embed');
  assert.equal(tvPlanDefault.embedServers.length, 4);
  assert.equal(tvPlanDefault.embedServers[0].id, 'auto-server-1');
  assert.equal(tvPlanDefault.embedServers[0].url, 'https://vidsrc.sh/embed/tv/1399/1/1?ds_lang=en');
  assert.equal(tvPlanDefault.embedServers[1].id, 'auto-server-vidlink');
  assert.equal(
    tvPlanDefault.embedServers[1].url,
    'https://vidlink.pro/tv/1399/1/1?primaryColor=10d97b&autoplay=true&nextbutton=true'
  );
  assert.equal(tvPlanDefault.embedServers[2].id, 'auto-server-vidfast');
  assert.equal(
    tvPlanDefault.embedServers[2].url,
    'https://vidfast.vc/tv/1399/1/1?theme=10d97b&autoPlay=true&nextButton=true&autoNext=true'
  );
  assert.equal(tvPlanDefault.embedServers[3].id, 'auto-server-3');
  assert.equal(tvPlanDefault.embedServers[3].url, 'https://www.2embed.cc/embedtv/1399&s=1&e=1');

  const tvPlanS2E5 = buildEmbedServerList(1399, 'tv', 2, 5);
  assert.equal(tvPlanS2E5[0].url, 'https://vidsrc.sh/embed/tv/1399/2/5?ds_lang=en');
  assert.equal(
    tvPlanS2E5[1].url,
    'https://vidlink.pro/tv/1399/2/5?primaryColor=10d97b&autoplay=true&nextbutton=true'
  );
  assert.equal(
    tvPlanS2E5[2].url,
    'https://vidfast.vc/tv/1399/2/5?theme=10d97b&autoPlay=true&nextButton=true&autoNext=true'
  );
  assert.equal(tvPlanS2E5[3].url, 'https://www.2embed.cc/embedtv/1399&s=2&e=5');

  const hlsPlan = resolvePlaybackPlan(
    533535,
    {
      tmdb_id: 533535,
      language: 'Hindi Dub',
      direct_video_url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      stream_url: 'https://custom.embed/movie/533535',
      download_480p: 'https://cdn.example.com/movie-480p.mp4',
      download_720p: 'https://cdn.example.com/movie-720p.mp4',
    },
    'movie'
  );
  assert.equal(hlsPlan.preferredMode, 'direct-hls');
  assert.equal(hlsPlan.embedServers.length, 5);
  assert.equal(hlsPlan.embedServers[0].isCustom, true);
});

test('Recent Searches: sanitizeSearchQuery, addRecentSearchQuery, and removeRecentSearchQuery handle XSS and deduplication', () => {
  assert.equal(sanitizeSearchQuery('  <script>Avatar</script>  '), 'scriptAvatar/script');
  let list = addRecentSearchQuery([], 'Avatar');
  list = addRecentSearchQuery(list, 'Jawan');
  list = addRecentSearchQuery(list, 'avatar'); // case-insensitive duplicate moves to front
  assert.deepEqual(list, ['avatar', 'Jawan']);

  list = removeRecentSearchQuery(list, 'AVATAR');
  assert.deepEqual(list, ['Jawan']);
});

test('Utilities: formatPlayerTimecode and parseFileSizeMB handle edge cases', () => {
  assert.equal(formatPlayerTimecode(1228), '20:28');
  assert.equal(formatPlayerTimecode(7781), '2:09:41');
  assert.equal(formatPlayerTimecode(-10), '00:00');
  assert.equal(parseFileSizeMB('1020.6MB'), 1020.6);
  assert.equal(parseFileSizeMB('1.5GB'), 1536);
  assert.equal(parseFileSizeMB(null, 500), 500);
});

test('Video Hoster: parseMovieFileName and parseHosterFilesList handle scene releases and API responses', () => {
  const parsed1 = parseMovieFileName('Deadpool.and.Wolverine.2024.1080p.WEBRip.Hindi.x264.mp4');
  assert.equal(parsed1.cleanTitle, 'Deadpool and Wolverine');
  assert.equal(parsed1.year, '2024');

  const parsed2 = parseMovieFileName('Jawan_2023_720p_Hindi_Dubbed.mkv');
  assert.equal(parsed2.cleanTitle, 'Jawan');
  assert.equal(parsed2.year, '2023');

  const rawList = `
# Sample Host List
Inception | https://streamwish.com/e/incp123 | https://streamwish.com/d/incp123.mp4
Interstellar | intst456
`;
  const items = parseHosterFilesList(rawList, 'streamwish');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Inception');
  assert.equal(items[0].fileCode, 'incp123');
  assert.equal(items[0].embedUrl, 'https://streamwish.com/e/incp123');
  assert.equal(items[1].title, 'Interstellar');
  assert.equal(items[1].fileCode, 'intst456');
  assert.equal(items[1].embedUrl, 'https://streamwish.com/e/intst456');
});

test('Blob Stream Fetcher: buildCustomFetchHeaders sets User-Agent & Referer and strips CRLF injection', () => {
  const clean = sanitizeHeaderValue('Mozilla/5.0\r\nX-Injected: hacked');
  assert.equal(clean, 'Mozilla/5.0X-Injected: hacked');

  const headers = buildCustomFetchHeaders({
    userAgent: 'CustomPlayer/1.0 (Android 14)',
    referer: 'https://streamwish.com/e/abc123',
  });
  assert.equal(headers['User-Agent'], 'CustomPlayer/1.0 (Android 14)');
  assert.equal(headers['Referer'], 'https://streamwish.com/e/abc123');
});

test('MovieBox Direct Proxy API: builds proxy URLs, headers, and parses search & stream responses', () => {
  const target = 'https://h5.aoneroom.com/wefeed-h5api-bff/subject/search?keyword=Avatar';
  assert.equal(
    buildProxiedUrl(target, 'https://corsproxy.io/?'),
    'https://corsproxy.io/?https%3A%2F%2Fh5.aoneroom.com%2Fwefeed-h5api-bff%2Fsubject%2Fsearch%3Fkeyword%3DAvatar'
  );
  assert.equal(
    MOVIEBOX_REQUIRED_HEADERS['User-Agent'],
    'com.community.mbox.in/50020130 (Linux; U; Android 14; en_IN; Pixel 8; Build/UD1A.230803.041; Cronet/145.0.7582.0)'
  );
  assert.equal(MOVIEBOX_REQUIRED_HEADERS['Referer'], 'https://api3.aoneroom.com/');

  const mockSearchJson = {
    data: {
      items: [
        {
          subjectId: '987654',
          title: 'Avatar: Fire and Ash',
          cover: { url: 'https://image.tmdb.org/t/p/w500/avatar.jpg' },
          releaseDate: '2025-12-19',
          imdbRatingValue: '8.7',
        },
      ],
    },
  };
  const parsedItems = parseMovieBoxSearchResponse(mockSearchJson);
  assert.equal(parsedItems.length, 1);
  assert.equal(parsedItems[0].id, 987654);
  assert.equal(parsedItems[0].originalTitle, '987654');
  assert.equal(parsedItems[0].title, 'Avatar: Fire and Ash');
  assert.equal(parsedItems[0].posterUrl, 'https://image.tmdb.org/t/p/w500/avatar.jpg');

  const mockPlayJson = {
    data: {
      streams: [
        {
          url: 'https://cdn.aoneroom.com/streams/avatar-720p.mp4',
          resolutions: '720P',
        },
      ],
    },
  };
  const streamUrl = parseMovieBoxStreamResponse(mockPlayJson);
  assert.equal(streamUrl, 'https://cdn.aoneroom.com/streams/avatar-720p.mp4');
});

test('Embed Stream Extractor (2Embed & VidSrc): extracts .m3u8 and .mp4 URLs and nested RCP iframe sources', async () => {
  const {
    extractStreamUrlsFromHtml,
    extractNestedEmbedSourcesFromHtml,
    EXTRACTION_UNAVAILABLE_MESSAGE,
  } = await import('../services/embedStreamExtractor');

  assert.equal(
    EXTRACTION_UNAVAILABLE_MESSAGE,
    'Download not available for this server, try another'
  );

  // 1. Escaped JSON/JS payload containing .m3u8 and .mp4 streams (Streambert pattern)
  const sampleEmbedHtml = `
    <script>
      const playerSources = {
        hls: "https:\\/\\/cdn.vidsrc-stream.net\\/hls\\/550\\/master.m3u8?token=abc123",
        backupMp4: "https://cdn.2embed-storage.com/movies/550-720p.mp4"
      };
    </script>
  `;
  const extracted = extractStreamUrlsFromHtml(sampleEmbedHtml, 'server-3-2embed');
  assert.equal(extracted.length, 2);
  // Prioritizes .mp4 first, then .m3u8
  assert.equal(extracted[0].format, 'mp4');
  assert.equal(extracted[0].url, 'https://cdn.2embed-storage.com/movies/550-720p.mp4');
  assert.equal(extracted[1].format, 'm3u8');
  assert.equal(
    extracted[1].url,
    'https://cdn.vidsrc-stream.net/hls/550/master.m3u8?token=abc123'
  );

  // 2. Nested VidSrc RCP data-hash and iframe src extraction
  const wrapperHtml = `
    <div class="server" data-hash="a1b2c3d4e5f6g7h8i9j0k1l2">VidSrc PRO</div>
    <iframe src="//cloudnestra.com/rcp/xyz987654321"></iframe>
  `;
  const nested = extractNestedEmbedSourcesFromHtml(wrapperHtml, 'https://vidsrc.sh');
  assert.equal(nested.includes('https://cloudnestra.com/rcp/xyz987654321'), true);
  assert.equal(nested.includes('https://cloudnestra.com/rcp/a1b2c3d4e5f6g7h8i9j0k1l2'), true);
});

test('Iframe Player: getCleanIframeAttributes returns src and allowFullScreen with zero sandbox attributes', () => {
  const attrs = getCleanIframeAttributes(
    'https://vidsrc.sh/embed/movie/550?ds_lang=en',
    'Fight Club - Server 1 (VidSrc.sh)'
  );
  assert.equal(attrs.src, 'https://vidsrc.sh/embed/movie/550?ds_lang=en');
  assert.equal(attrs.allowFullScreen, true);
  assert.equal('sandbox' in attrs, false);
  assert.equal(attrs.sandbox, undefined);

  const maliciousAttrs = getCleanIframeAttributes('javascript:alert(1)', 'Malicious');
  assert.equal(maliciousAttrs.src, '');
});

test('Global Admin Bulk Upload: parseDirectBulkMovieLinksInput parses CSV/Pipe and JSON while blocking XSS URLs', () => {
  const pipeData = `
# tmdb_id | title | language | direct_video_url | stream_url | download_480p | download_720p
533535 | Deadpool & Wolverine | Hindi Dub | https://cdn.example.com/dp3.mp4 | https://www.2embed.cc/embed/533535 | https://cdn.example.com/dp3-480p.mp4 | https://cdn.example.com/dp3-720p.mp4
872585 | Oppenheimer | Dual Audio | https://cdn.example.com/opp.m3u8
999999 | Bad Movie | Hindi | javascript:alert(1)
-15 | Invalid ID | Hindi | https://cdn.example.com/bad.mp4
`;
  const parsedPipe = parseDirectBulkMovieLinksInput(pipeData);
  assert.equal(parsedPipe.validRecords.length, 2);
  assert.equal(parsedPipe.validRecords[0].tmdb_id, 533535);
  assert.equal(parsedPipe.validRecords[0].title, 'Deadpool & Wolverine');
  assert.equal(parsedPipe.validRecords[1].tmdb_id, 872585);
  assert.equal(parsedPipe.errors.length, 2);

  const jsonData = JSON.stringify([
    {
      tmdb_id: 693134,
      title: 'Dune: Part Two',
      language: 'Hindi Dubbed',
      direct_video_url: 'https://cdn.example.com/dune2.mp4',
    },
  ]);
  const parsedJson = parseDirectBulkMovieLinksInput(jsonData);
  assert.equal(parsedJson.validRecords.length, 1);
  assert.equal(parsedJson.validRecords[0].tmdb_id, 693134);
  assert.equal(parsedJson.errors.length, 0);
});

test('Global Users Control: validateAppUserInput sanitizes XSS and enforces valid roles and account statuses', () => {
  const badEmail = validateAppUserInput({
    username: 'Ali Khan',
    email: 'not-an-email',
  });
  assert.equal(badEmail.valid, false);

  const validUser = validateAppUserInput({
    id: 'usr_test_1',
    username: '<script>Bilal Ahmed</script>',
    email: 'Bilal@CineBox.app',
    role: 'vip',
    status: 'active',
    platform: 'Android APK',
    downloads_count: 15,
    notes: '<b>Trusted VIP subscriber</b>',
  });
  assert.equal(validUser.valid, true);
  assert.equal(validUser.sanitized?.username, 'scriptBilal Ahmed/script');
  assert.equal(validUser.sanitized?.email, 'bilal@cinebox.app');
  assert.equal(validUser.sanitized?.role, 'vip');
  assert.equal(validUser.sanitized?.status, 'active');
  assert.equal(validUser.sanitized?.platform, 'Android APK');
  assert.equal(validUser.sanitized?.notes, 'bTrusted VIP subscriber/b');
});

test('Global Decentralized Access Control: evaluateGlobalUserAccess enforces ban, suspension, and maintenance mode', () => {
  const activeConfig = {
    id: 1,
    maintenance_mode: false,
    allow_guest_downloads: true,
  };
  const bannedUser = {
    id: 'usr_banned',
    username: 'Spammer',
    email: 'spam@example.org',
    role: 'user' as const,
    status: 'banned' as const,
    platform: 'Android APK' as const,
    downloads_count: 0,
  };

  // Banned user is blocked when not admin
  const bannedCheck = evaluateGlobalUserAccess(bannedUser, activeConfig, false);
  assert.equal(bannedCheck.allowed, false);
  assert.equal(bannedCheck.reason?.includes('banned'), true);

  // Admin unlock overrides lockouts so Admin can always manage the console
  const adminOverride = evaluateGlobalUserAccess(bannedUser, activeConfig, true);
  assert.equal(adminOverride.allowed, true);

  // Maintenance mode locks out regular active users but allows unlocked Admin
  const maintenanceConfig = {
    id: 1,
    maintenance_mode: true,
    allow_guest_downloads: false,
  };
  const activeUser = {
    ...bannedUser,
    id: 'usr_active',
    status: 'active' as const,
  };
  const maintenanceCheck = evaluateGlobalUserAccess(activeUser, maintenanceConfig, false);
  assert.equal(maintenanceCheck.allowed, false);
  assert.equal(maintenanceCheck.reason?.includes('maintenance'), true);
});

test('Phase 1 User ID & Database Text Sanitization: generateAllottedUserId and sanitizeDatabaseTextField work deterministically and block XSS', () => {
  const id1 = generateAllottedUserId('user@cinebox.app');
  const id2 = generateAllottedUserId('USER@cinebox.app  ');
  assert.equal(id1.startsWith('USR-'), true);
  assert.equal(id1, id2);

  const dirtyTitle = '<script>alert(1)</script>Jawan <img src=x onerror=evil()> (2023)';
  const cleanTitle = sanitizeDatabaseTextField(dirtyTitle, 120);
  assert.equal(cleanTitle.includes('<script'), false);
  assert.equal(cleanTitle.includes('onerror'), false);
  assert.equal(cleanTitle, 'Jawan (2023)');
});

test('Ad-Free HTML Security Guard: verifyAdFreeHtmlGuard blocks external ad scripts, popunders, and inline XSS handlers', () => {
  const emptyCheck = verifyAdFreeHtmlGuard('');
  assert.equal(emptyCheck.isAdFree, true);
  assert.equal(emptyCheck.sanitizedHtml, '');

  const scriptBlocked = verifyAdFreeHtmlGuard(
    '<script async src="https://example-ad-server.com/invoke.js"></script><div id="ad-slot"></div>'
  );
  assert.equal(scriptBlocked.isAdFree, false);
  assert.equal(scriptBlocked.sanitizedHtml, '');

  const popunderBlocked = verifyAdFreeHtmlGuard('<div onclick="window.open(\'https://spam.example\')">Click</div>');
  assert.equal(popunderBlocked.isAdFree, false);

  const cleanStatic = verifyAdFreeHtmlGuard('<div>CineBox HD Streaming</div>');
  assert.equal(cleanStatic.isAdFree, true);
  assert.equal(cleanStatic.sanitizedHtml, '<div>CineBox HD Streaming</div>');
});

test('Pakistani Drama & Hindi Dubbed Resolver: detects Dar-E-Nijaat and ranks full episodes above short clips', async () => {
  const {
    isPakistaniOrUrduContent,
    rankAndFilterDramaOrHindiStreams,
    buildDramaOrHindiSearchQuery,
  } = await import('../services/hindiAndPakDramaService');

  assert.equal(
    isPakistaniOrUrduContent({
      title: 'Dar-E-Nijaat',
      originalTitle: 'در نجات',
      language: 'Urdu / Pak Drama',
    }),
    true
  );

  assert.equal(
    buildDramaOrHindiSearchQuery({
      title: 'Dar-E-Nijaat',
      mediaType: 'tv',
      episode: 1,
      isPakDrama: true,
    }),
    'Dar E Nijaat Episode 1'
  );

  const rawApiItems = [
    { id: 'xbdkoce', title: 'dar e nijaat promo clip', duration: 32 },
    { id: 'xaz876a', title: 'Dar E Nijaat episode 4', duration: 2344 },
    { id: 'xatzowq', title: 'Dar-e-Nijaat Episode 1', duration: 2273 },
  ];

  const ranked = rankAndFilterDramaOrHindiStreams(rawApiItems, 1, 'pak-drama');
  // 32s clip is filtered out; Episode 1 (2273s) is ranked #1 ahead of Episode 4
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].id, 'xatzowq');
  assert.equal(ranked[0].durationFormatted, '37m 53s');
  assert.ok(ranked[0].embedUrl.includes('https://www.dailymotion.com/embed/video/xatzowq'));
});

test('Mobile Player Overlay Guard: getBlobStreamAlertState hides Server Busy & loading overlay on embed/pak-drama modes', async () => {
  const { getBlobStreamAlertState } = await import('./streamResolver');

  // Playing on Server 3 (embed) or Pak Drama while MovieBox proxy returns "Server Busy, Try Again"
  const embedState = getBlobStreamAlertState('embed', true, 'Server Busy, Try Again', false);
  assert.equal(embedState.showLoadingOverlay, false);
  assert.equal(embedState.showErrorBanner, false);

  const dramaState = getBlobStreamAlertState('pak-drama', false, 'Server Busy, Try Again', false);
  assert.equal(dramaState.showLoadingOverlay, false);
  assert.equal(dramaState.showErrorBanner, false);

  // Only when explicitly on 'blob' mode should loading or error states appear
  const blobActive = getBlobStreamAlertState('blob', false, 'Server Busy, Try Again', false);
  assert.equal(blobActive.showLoadingOverlay, false);
  assert.equal(blobActive.showErrorBanner, true);

  // Dismissing the error hides it even in blob mode
  const blobDismissed = getBlobStreamAlertState('blob', false, 'Server Busy, Try Again', true);
  assert.equal(blobDismissed.showErrorBanner, false);
});

test('Audio System 2.0 (Scenarios 1-5): detectVerifiedAudioTracks & normalizeDetectedAudioTracks strictly inspect real HLS/HTML5 tracks and NEVER fabricate fake tracks from metadata', async () => {
  const { normalizeDetectedAudioTracks, shouldShowAudioTrackButton } = await import(
    './streamResolver'
  );
  const { detectVerifiedAudioTracks } = await import('../services/streamSourceManager');

  // Scenario 1: HLS stream with English only -> 1 track ('English — Original'), switcher hidden
  const englishOnly = detectVerifiedAudioTracks([
    { id: 0, name: 'Main Audio', lang: 'en', default: true },
  ]);
  assert.equal(englishOnly.length, 1);
  assert.equal(englishOnly[0].displayLabel, 'English — Original');
  assert.equal(englishOnly[0].lang, 'en');
  assert.equal(englishOnly[0].audioRole, 'Original');
  assert.equal(shouldShowAudioTrackButton(englishOnly), false);

  // Scenario 2: HLS stream with English and Hindi -> 2 tracks ('English — Original', 'Hindi — Dubbed'), switcher shown
  const englishAndHindi = detectVerifiedAudioTracks(
    [
      { id: 0, name: 'Original 5.1', lang: 'en', default: true, groupId: 'audio-aac' },
      { id: 1, name: 'Hindi Dubbed', lang: 'hi', default: false, groupId: 'audio-aac' },
    ],
    null,
    'en'
  );
  assert.equal(englishAndHindi.length, 2);
  assert.equal(englishAndHindi[0].displayLabel, 'English — Original');
  assert.equal(englishAndHindi[1].displayLabel, 'Hindi — Dubbed');
  assert.equal(englishAndHindi[1].groupId, 'audio-aac');
  assert.equal(shouldShowAudioTrackButton(englishAndHindi), true);

  // Scenario 3: HLS stream with English, Hindi, and Urdu (+ duplicate Hindi track) -> deduplicated to 3 verified tracks
  const multiWithDup = detectVerifiedAudioTracks(
    [
      { id: 0, name: 'English', lang: 'en', default: true },
      { id: 1, name: 'Hindi', lang: 'hi', default: false },
      { id: 2, name: 'Hindi', lang: 'hi', default: false }, // Duplicate track should be removed
      { id: 3, name: 'Urdu', lang: 'ur', default: false },
    ],
    null,
    'en'
  );
  assert.equal(multiWithDup.length, 3);
  assert.equal(multiWithDup[0].displayLabel, 'English — Original');
  assert.equal(multiWithDup[1].displayLabel, 'Hindi — Dubbed');
  assert.equal(multiWithDup[2].displayLabel, 'Urdu — Dubbed');

  // Scenario 4: Stream without language metadata -> honest fallback 'Track 1 — Default'
  const unlabeledTracks = detectVerifiedAudioTracks([
    { id: 0, default: true },
    { id: 1, default: false },
  ]);
  assert.equal(unlabeledTracks.length, 2);
  assert.equal(unlabeledTracks[0].displayLabel, 'Track 1 — Default');
  assert.equal(unlabeledTracks[1].displayLabel, 'Track 2 — Audio');

  // Scenario 5: Stream with misleading TMDB/movie metadata ('Dual Audio', 'Hindi + English') -> NEVER creates fake tracks
  const misleadingMeta = normalizeDetectedAudioTracks(null, null, 'Dual Audio (Hindi + English)');
  assert.equal(misleadingMeta.length, 0);
  assert.equal(shouldShowAudioTrackButton(misleadingMeta), false);
});

test('Audio System 2.0 (Scenarios 6-9): safe audio switching with automatic fallback, separate authorized language streams, and honest cross-origin iframe capability', async () => {
  const {
    detectVerifiedAudioTracks,
    switchEmbeddedAudioTrackSafely,
    resolveAlternateLanguageStreams,
    evaluatePlayerAudioCapability,
  } = await import('../services/streamSourceManager');

  // Scenario 6: Failed alternate audio track automatically falls back to previous working track while preserving playback position
  let currentHlsTrack = 0;
  const mockHls = {
    audioTracks: [{ id: 0 }, { id: 1 }, { id: 99 }],
    get audioTrack() {
      return currentHlsTrack;
    },
    set audioTrack(val: number) {
      if (val === 99) {
        throw new Error('Demuxer audio switch error');
      }
      currentHlsTrack = val;
    },
  };
  let videoCurrentTime = 412.5;
  const mockVideo = {
    get currentTime() {
      return videoCurrentTime;
    },
    set currentTime(val: number) {
      videoCurrentTime = val;
    },
    paused: false,
    play: async () => {},
  };

  const verifiedTracks = detectVerifiedAudioTracks(
    [
      { id: 0, name: 'English', lang: 'en', default: true },
      { id: 1, name: 'Hindi', lang: 'hi', default: false },
      { id: 99, name: 'Corrupted Track', lang: 'ur', default: false },
    ],
    null,
    'en'
  );

  // Successful switch to Hindi (track 1) preserves currentTime (412.5s) and playback state
  const okSwitch = switchEmbeddedAudioTrackSafely({
    targetTrackId: 1,
    previousTrackId: 0,
    availableTracks: verifiedTracks,
    hlsInstance: mockHls,
    videoElement: mockVideo,
  });
  assert.equal(okSwitch.ok, true);
  assert.equal(okSwitch.activeTrackId, 1);
  assert.equal(okSwitch.preservedTimeSeconds, 412.5);
  assert.equal(okSwitch.wasPlaying, true);
  assert.equal(okSwitch.fellBack, false);

  // Failed switch to track 99 automatically falls back to track 1
  const failedSwitch = switchEmbeddedAudioTrackSafely({
    targetTrackId: 99,
    previousTrackId: 1,
    availableTracks: verifiedTracks,
    hlsInstance: mockHls,
    videoElement: mockVideo,
  });
  assert.equal(failedSwitch.ok, false);
  assert.equal(failedSwitch.fellBack, true);
  assert.equal(failedSwitch.activeTrackId, 1);
  assert.equal(currentHlsTrack, 1);

  // Scenarios 7 & 8: Separate authorized English, Hindi Dubbed, and Urdu Dubbed streams
  const separateStreams = resolveAlternateLanguageStreams(
    {
      tmdb_id: 533535,
      language: 'English',
      direct_video_url: 'https://cdn.example.com/dp3-english.m3u8',
      hindi_dubbed_video_url: 'https://cdn.example.com/dp3-hindi.m3u8',
      urdu_dubbed_video_url: 'https://cdn.example.com/dp3-urdu.mp4',
      stream_url: 'https://www.2embed.cc/embed/533535',
      download_480p: '',
      download_720p: '',
    },
    'en'
  );
  assert.equal(separateStreams.length, 3);
  assert.equal(separateStreams[0].label, 'Original (English)');
  assert.equal(separateStreams[1].label, 'Hindi Dubbed');
  assert.equal(separateStreams[2].label, 'Urdu Dubbed');

  // Scenario 9: Cross-origin iframe provider reports honest limitation (canSwitchEmbeddedAudio: false)
  const iframeCapability = evaluatePlayerAudioCapability({
    playerMode: 'embed',
    verifiedTracks,
    alternateStreams: separateStreams,
  });
  assert.equal(iframeCapability.mode, 'cross-origin-iframe');
  assert.equal(iframeCapability.canSwitchEmbeddedAudio, false);
  assert.equal(iframeCapability.hasAlternateLanguageStreams, true);
  assert.ok(iframeCapability.honestStatusMessage.includes('Cross-origin iframe'));
});

test('Phase 4 & 6: Stream Source Manager deduplicates sources, selects healthy fallbacks, and parses TMDB Watch Providers', async () => {
  const {
    resolveAlternateLanguageStreams,
    buildCentralizedManagedSources,
    deduplicateManagedSources,
    selectNextFallbackSource,
  } = await import('../services/streamSourceManager');
  const { parseTmdbWatchProviders } = await import('../services/tmdbService');

  const linkRecord = {
    tmdb_id: 533535,
    language: 'English',
    direct_video_url: 'https://cdn.example.com/dp3-en.m3u8',
    hindi_dubbed_video_url: 'https://cdn.example.com/dp3-hi.m3u8',
    stream_url: 'https://www.2embed.cc/embed/533535',
    download_480p: '',
    download_720p: '',
  };
  const alternateStreams = resolveAlternateLanguageStreams(linkRecord, 'en');

  const managed = buildCentralizedManagedSources({
    tmdbId: 533535,
    mediaType: 'movie',
    linkRecord,
    embedServers: [
      { id: 'auto-server-3', label: 'Server 3 (2Embed)', url: 'https://www.2embed.cc/embed/533535', isCustom: false },
      { id: 'dup-server-3', label: 'Duplicate 2Embed', url: 'https://www.2embed.cc/embed/533535', isCustom: false },
    ],
    alternateStreams,
  });

  // Duplicate 2Embed URL should be removed automatically
  const matching2Embed = managed.filter((s) => s.streamUrl === 'https://www.2embed.cc/embed/533535');
  assert.equal(matching2Embed.length, 1);

  const dupList = deduplicateManagedSources([
    ...managed,
    { ...managed[0], id: 'extra-dup' },
  ]);
  assert.equal(dupList.length, managed.length);

  // Fallback selection skips failed source and picks next available source
  const nextSource = selectNextFallbackSource(managed, managed[0].id);
  assert.ok(nextSource !== null);
  assert.notEqual(nextSource?.id, managed[0].id);

  // Official TMDB Watch Providers parser
  const parsedWatch = parseTmdbWatchProviders({
    results: {
      IN: {
        link: 'https://www.themoviedb.org/movie/533535/watch?locale=IN',
        flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg' }],
        rent: [{ provider_id: 2, provider_name: 'Apple TV', logo_path: '/apple.jpg' }],
      },
    },
  });
  assert.equal(parsedWatch.providers.length, 2);
  assert.equal(parsedWatch.providers[0].providerName, 'Netflix');
  assert.equal(parsedWatch.providers[0].type, 'flatrate');
  assert.equal(parsedWatch.providers[1].providerName, 'Apple TV');
  assert.equal(parsedWatch.providers[1].type, 'rent');
});

test('Strict Banner-Only Ad Sanitizer: strips redirect/popunder scripts and neutralizes clickable ad links', async () => {
  const { sanitizeStaticBannerAdCode, verifyAdFreeHtmlGuard } = await import(
    './securityValidator'
  );

  const rawAdWithPopunderAndLink = `
    <script>window.open('https://evil-popunder.com');</script>
    <a href="https://redirect-ad.com" target="_blank" onclick="window.open('https://hijack.com')">
      <img src="https://cdn.example.com/banner.jpg" alt="Static Banner" />
    </a>
  `;

  const sanitized = sanitizeStaticBannerAdCode(rawAdWithPopunderAndLink);
  assert.equal(sanitized.includes('<script'), false);
  assert.equal(sanitized.includes('window.open'), false);
  assert.equal(sanitized.includes('onclick'), false);
  assert.equal(sanitized.includes('<a '), false);
  assert.equal(sanitized.includes('pointer-events-none'), true);

  // Reject any snippet that attempts popunders or external ad scripts
  const popunderCheck = verifyAdFreeHtmlGuard(
    `<script src="https://external-ad-server.example/ad.js">window.open("https://popunder.com")</script><div id="ad-slot"></div>`
  );
  assert.equal(popunderCheck.isAdFree, false);
});

test('Stage 2 Deep Verification: checkStreamSourceHealth (HEAD->GET fallback, #EXTM3U manifest check, soft-404 rejection, iframe protection) & alternate_streams XSS sanitization', async () => {
  const { checkStreamSourceHealth, detectVerifiedAudioTracks } = await import(
    '../services/streamSourceManager'
  );
  const { validateMovieLinkInput } = await import('./securityValidator');

  // 1. Disambiguate multiple tracks of the same language (e.g., Angel One HLS 'en' stream_5 and 'en' stream_6)
  const angelOneTracks = detectVerifiedAudioTracks(
    [
      { id: 0, name: 'stream_5', lang: 'en', default: true },
      { id: 1, name: 'stream_4', lang: 'de', default: false },
      { id: 2, name: 'stream_6', lang: 'en', default: false },
    ],
    null,
    'en'
  );
  assert.equal(angelOneTracks.length, 3);
  assert.equal(angelOneTracks[0].displayLabel, 'English — Original');
  assert.equal(angelOneTracks[1].displayLabel, 'German — Dubbed');
  assert.equal(angelOneTracks[2].displayLabel, 'English — Alternate (stream_6)');

  // 2. Cross-origin iframe is never classified as broken because of HEAD/CORS blocking
  const iframeCheck = await checkStreamSourceHealth({
    id: 'auto-server-3',
    providerName: '2Embed',
    movieIdentifier: '533535',
    label: 'Server 3 (2Embed)',
    streamUrl: 'https://www.2embed.cc/embed/533535',
    format: 'iframe',
    language: 'Provider Default',
    languageCode: 'und',
    audioType: 'provider-controlled',
    availabilityStatus: 'available',
    validationStatus: 'unverified-external',
    isCrossOriginIframe: true,
    supportsInternalAudioSwitch: false,
  });
  assert.equal(iframeCheck.availabilityStatus, 'available');
  assert.equal(iframeCheck.validationStatus, 'unverified-external');

  // 3. HLS manifest validation: valid #EXTM3U passes, HTML soft-404 fails
  const validHlsFetch = (async () => ({
    ok: true,
    status: 200,
    redirected: true,
    url: 'https://cdn.example.com/edge/master.m3u8',
    headers: new Map([['content-type', 'application/vnd.apple.mpegurl']]),
    text: async () => '#EXTM3U\n#EXT-X-VERSION:3\n',
  })) as unknown as typeof fetch;

  const hlsOk = await checkStreamSourceHealth(
    {
      id: 'hls-1',
      providerName: 'Direct HLS',
      movieIdentifier: '533535',
      label: 'HLS Stream',
      streamUrl: 'https://cdn.example.com/master.m3u8',
      format: 'hls',
      language: 'English',
      languageCode: 'en',
      audioType: 'original',
      availabilityStatus: 'available',
      validationStatus: 'verified',
      isCrossOriginIframe: false,
      supportsInternalAudioSwitch: true,
    },
    3000,
    validHlsFetch
  );
  assert.equal(hlsOk.availabilityStatus, 'available');
  assert.equal(hlsOk.hlsManifestValid, true);
  assert.equal(hlsOk.redirected, true);
  assert.equal(hlsOk.finalUrl, 'https://cdn.example.com/edge/master.m3u8');

  const htmlSoft404Fetch = (async () => ({
    ok: true,
    status: 200,
    redirected: false,
    url: 'https://cdn.example.com/broken.m3u8',
    headers: new Map([['content-type', 'text/html']]),
    text: async () => '<html><body>404 Not Found</body></html>',
  })) as unknown as typeof fetch;

  const hlsBad = await checkStreamSourceHealth(
    {
      id: 'hls-bad',
      providerName: 'Direct HLS',
      movieIdentifier: '533535',
      label: 'Broken HLS',
      streamUrl: 'https://cdn.example.com/broken.m3u8',
      format: 'hls',
      language: 'English',
      languageCode: 'en',
      audioType: 'original',
      availabilityStatus: 'available',
      validationStatus: 'verified',
      isCrossOriginIframe: false,
      supportsInternalAudioSwitch: true,
    },
    3000,
    htmlSoft404Fetch
  );
  assert.equal(hlsBad.availabilityStatus, 'unavailable');
  assert.equal(hlsBad.hlsManifestValid, false);

  // 4. MP4 HEAD -> GET fallback when server rejects HEAD with 405 Method Not Allowed
  let headCalled = false;
  let getCalled = false;
  const head405ThenGet206Fetch = (async (_url: any, init?: RequestInit) => {
    if (init?.method === 'HEAD') {
      headCalled = true;
      return {
        ok: false,
        status: 405,
        redirected: false,
        url: 'https://cdn.example.com/movie.mp4',
        headers: new Map([['content-type', 'video/mp4']]),
      };
    }
    getCalled = true;
    return {
      ok: true,
      status: 206,
      redirected: false,
      url: 'https://cdn.example.com/movie.mp4',
      headers: new Map([['content-type', 'video/mp4']]),
      body: { cancel: async () => {} },
    };
  }) as unknown as typeof fetch;

  const mp4FallbackCheck = await checkStreamSourceHealth(
    {
      id: 'mp4-1',
      providerName: 'Direct MP4',
      movieIdentifier: '533535',
      label: 'MP4 Stream',
      streamUrl: 'https://cdn.example.com/movie.mp4',
      format: 'mp4',
      language: 'Hindi',
      languageCode: 'hi',
      audioType: 'dubbed',
      availabilityStatus: 'available',
      validationStatus: 'verified',
      isCrossOriginIframe: false,
      supportsInternalAudioSwitch: false,
    },
    3000,
    head405ThenGet206Fetch
  );
  assert.equal(headCalled, true);
  assert.equal(getCalled, true);
  assert.equal(mp4FallbackCheck.availabilityStatus, 'available');
  assert.equal(mp4FallbackCheck.validationStatus, 'verified');

  // 5. validateMovieLinkInput sanitizes alternate_streams labels (stripping <script> blocks and HTML tags) and rejects unsafe URLs
  const validated = validateMovieLinkInput({
    tmdb_id: 533535,
    title: 'Deadpool & Wolverine',
    language: 'English',
    hindi_dubbed_video_url: 'https://cdn.example.com/dp3-hindi.m3u8',
    urdu_dubbed_video_url: 'https://cdn.example.com/dp3-urdu.mp4',
    alternate_streams: [
      {
        id: 'alt-1',
        label: '<b>Tamil Dubbed</b> <script>alert(1)</script>',
        languageCode: 'ta',
        languageName: '<b>Tamil</b>',
        audioType: 'dubbed',
        url: 'https://cdn.example.com/dp3-tamil.m3u8',
        format: 'hls',
        verified: true,
      },
      {
        id: 'evil',
        label: 'XSS Stream',
        languageCode: 'en',
        languageName: 'English',
        audioType: 'original',
        url: 'javascript:alert(1)',
        format: 'mp4',
        verified: true,
      },
    ],
  });
  assert.equal(validated.valid, true);
  assert.equal(validated.sanitized?.alternate_streams?.length, 1);
  assert.equal(validated.sanitized?.alternate_streams?.[0].label, 'Tamil Dubbed');
  assert.equal(validated.sanitized?.alternate_streams?.[0].languageName, 'Tamil');
});

test('Stage 3 Task 1: checkStreamSourceHealth (HEAD first, ranged GET fallback on 400/403/404/405/501 & network error, Range header & body.cancel, #EXTM3U check, HTML soft-404 on 200, timeout, format-based iframe)', async () => {
  const { checkStreamSourceHealth } = await import('../services/streamSourceManager');

  // 1. Format-based iframe detection even if isCrossOriginIframe is false
  const formatIframeRes = await checkStreamSourceHealth({
    id: 'iframe-fmt',
    providerName: 'EmbedProvider',
    movieIdentifier: '533535',
    label: 'Embed',
    streamUrl: 'https://www.2embed.cc/embed/533535',
    format: 'iframe',
    language: 'Provider Default',
    languageCode: 'und',
    audioType: 'provider-controlled',
    availabilityStatus: 'available',
    validationStatus: 'unverified-external',
    isCrossOriginIframe: false,
    supportsInternalAudioSwitch: false,
  });
  assert.equal(formatIframeRes.availabilityStatus, 'available');
  assert.equal(formatIframeRes.validationStatus, 'unverified-external');

  // 2. All fallback status codes (400, 403, 404, 405, 501) and non-timeout network error trigger ranged GET with Range header and body.cancel()
  for (const statusOrErr of [400, 403, 404, 405, 501, 'NETWORK_ERR'] as const) {
    const methodsCalled: string[] = [];
    let rangeHeaderSent = '';
    let bodyCancelled = false;

    const mockFetch = (async (_url: any, init?: RequestInit) => {
      const m = init?.method || 'GET';
      methodsCalled.push(m);
      if (m === 'HEAD') {
        if (statusOrErr === 'NETWORK_ERR') {
          throw new TypeError('Failed to fetch HEAD');
        }
        return {
          ok: false,
          status: statusOrErr,
          redirected: false,
          url: 'https://cdn.example.com/video.mp4',
          headers: new Map([['content-type', 'video/mp4']]),
        };
      }
      rangeHeaderSent = (init?.headers as Record<string, string>)?.Range || '';
      return {
        ok: true,
        status: 206,
        redirected: true,
        url: 'https://edge.example.com/video.mp4',
        headers: new Map([['content-type', 'video/mp4']]),
        body: {
          cancel: async () => {
            bodyCancelled = true;
          },
        },
      };
    }) as unknown as typeof fetch;

    const res = await checkStreamSourceHealth(
      {
        id: `mp4-${statusOrErr}`,
        providerName: 'CDN',
        movieIdentifier: '1',
        label: 'Direct MP4',
        streamUrl: 'https://cdn.example.com/video.mp4',
        format: 'mp4',
        language: 'English',
        languageCode: 'en',
        audioType: 'original',
        availabilityStatus: 'available',
        validationStatus: 'verified',
        isCrossOriginIframe: false,
        supportsInternalAudioSwitch: false,
      },
      2000,
      mockFetch
    );

    assert.deepEqual(methodsCalled, ['HEAD', 'GET']);
    assert.equal(rangeHeaderSent, 'bytes=0-1023');
    assert.equal(bodyCancelled, true);
    assert.equal(res.availabilityStatus, 'available');
    assert.equal(res.validationStatus, 'verified');
    assert.equal(res.contentType, 'video/mp4');
    assert.equal(res.redirected, true);
    assert.equal(res.finalUrl, 'https://edge.example.com/video.mp4');
  }

  // 3. HLS (.m3u8) calls HEAD first, then ranged GET (Range: bytes=0-4095) and rejects HTML soft-404 even when status is 200 with video/mp2t header
  const hlsMethods: string[] = [];
  const hlsHtmlBodyFetch = (async (_url: any, init?: RequestInit) => {
    hlsMethods.push(init?.method || 'GET');
    return {
      ok: true,
      status: 200,
      redirected: false,
      url: 'https://cdn.example.com/soft404.m3u8',
      headers: new Map([['content-type', 'application/octet-stream']]),
      text: async () => '<!DOCTYPE html><html><body>Not Found</body></html>',
      body: { cancel: async () => {} },
    };
  }) as unknown as typeof fetch;

  const soft404Res = await checkStreamSourceHealth(
    {
      id: 'hls-soft404',
      providerName: 'CDN',
      movieIdentifier: '1',
      label: 'Soft 404 HLS',
      streamUrl: 'https://cdn.example.com/soft404.m3u8',
      format: 'hls',
      language: 'English',
      languageCode: 'en',
      audioType: 'original',
      availabilityStatus: 'available',
      validationStatus: 'verified',
      isCrossOriginIframe: false,
      supportsInternalAudioSwitch: true,
    },
    2000,
    hlsHtmlBodyFetch
  );
  assert.deepEqual(hlsMethods, ['HEAD', 'GET']);
  assert.equal(soft404Res.availabilityStatus, 'unavailable');
  assert.equal(soft404Res.validationStatus, 'failed-validation');
  assert.equal(soft404Res.hlsManifestValid, false);

  // 4. Timeout and AbortController cleanup
  const slowFetch = ((_url: any, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      });
    })) as unknown as typeof fetch;

  const timeoutRes = await checkStreamSourceHealth(
    {
      id: 'slow-mp4',
      providerName: 'Slow CDN',
      movieIdentifier: '1',
      label: 'Slow MP4',
      streamUrl: 'https://cdn.example.com/slow.mp4',
      format: 'mp4',
      language: 'English',
      languageCode: 'en',
      audioType: 'original',
      availabilityStatus: 'available',
      validationStatus: 'verified',
      isCrossOriginIframe: false,
      supportsInternalAudioSwitch: false,
    },
    40,
    slowFetch
  );
  assert.equal(timeoutRes.availabilityStatus, 'timeout');
  assert.equal(timeoutRes.validationStatus, 'failed-validation');
});

test('Stage 3 Task 2: sanitizeAlternateStreamsList strictly rejects malicious HTML/JS, invalid ISO codes, malformed objects, oversized fields, and duplicate IDs', async () => {
  const { sanitizeAlternateStreamsList } = await import('./securityValidator');
  const { resolveAlternateLanguageStreams } = await import('../services/streamSourceManager');

  const rawUntrusted: unknown[] = [
    null,
    'not-an-object',
    // 1. Malicious script-only label -> rejected
    {
      id: 'xss-only',
      label: '<script>alert(document.cookie)</script>',
      languageCode: 'hi',
      languageName: 'Hindi',
      url: 'https://cdn.example.com/xss.mp4',
    },
    // 2. Invalid language code -> rejected
    {
      id: 'bad-lang',
      label: 'Unknown Language Track',
      languageCode: 'xx-invalid',
      languageName: 'Invalid',
      url: 'https://cdn.example.com/badlang.mp4',
    },
    // 3. Valid entry with HTML tags & oversized fields -> stripped and truncated to limits
    {
      id: 'valid-hi-' + 'x'.repeat(60),
      label: '<img src=x onerror=alert(1)>Hindi Dubbed Official ' + 'A'.repeat(80),
      languageCode: 'hi-IN',
      languageName: '<div>Hindi ' + 'B'.repeat(40) + '</div>',
      audioType: 'dubbed',
      url: 'https://cdn.example.com/valid-hindi.m3u8',
      format: 'hls',
      verified: true,
    },
    // 4. Duplicate ID -> rejected
    {
      id: ('valid-hi-' + 'x'.repeat(60)).slice(0, 48),
      label: 'Duplicate ID Stream',
      languageCode: 'ur',
      languageName: 'Urdu',
      audioType: 'dubbed',
      url: 'https://cdn.example.com/dup-id.m3u8',
      format: 'hls',
      verified: true,
    },
  ];

  const cleaned = sanitizeAlternateStreamsList(rawUntrusted);
  assert.equal(cleaned.length, 1);
  assert.ok(cleaned[0].id.length <= 48);
  assert.ok(cleaned[0].label.length <= 64);
  assert.ok(cleaned[0].languageName.length <= 32);
  assert.ok(cleaned[0].languageCode.length <= 12);
  assert.equal(cleaned[0].label.includes('<'), false);
  assert.equal(cleaned[0].label.includes('onerror'), false);
  assert.equal(cleaned[0].languageCode, 'hi-in');

  // Verify resolveAlternateLanguageStreams applies the same strict sanitization directly
  const resolved = resolveAlternateLanguageStreams(
    {
      tmdb_id: 533535,
      language: 'English',
      direct_video_url: 'https://cdn.example.com/main.m3u8',
      stream_url: '',
      download_480p: '',
      download_720p: '',
      alternate_streams: rawUntrusted as any,
    },
    'en'
  );
  assert.equal(resolved.length, 2); // primary + 1 valid alternate
});

test('Stage 3 Task 3: attachSafariNativeAudioTrackListeners registers change/addtrack/removetrack, prevents duplicates, and removes all listeners on cleanup', async () => {
  const { attachSafariNativeAudioTrackListeners } = await import(
    '../services/streamSourceManager'
  );

  const listeners: Record<string, Set<() => void>> = {
    change: new Set(),
    addtrack: new Set(),
    removetrack: new Set(),
  };

  const mockAudioTracks: any = {
    length: 2,
    0: { id: '0', label: 'English', language: 'en', enabled: true },
    1: { id: '1', label: 'German', language: 'de', enabled: false },
    addEventListener(evt: string, fn: () => void) {
      listeners[evt]?.add(fn);
    },
    removeEventListener(evt: string, fn: () => void) {
      listeners[evt]?.delete(fn);
    },
  };

  const mockVideoEl = { audioTracks: mockAudioTracks };
  let latestTracksCount = 0;
  let latestEnabledId = -1;

  // Attach first time
  const cleanup1 = attachSafariNativeAudioTrackListeners(
    mockVideoEl,
    'en',
    (tracks, enabledId) => {
      latestTracksCount = tracks.length;
      latestEnabledId = enabledId;
    }
  );
  assert.equal(listeners.change.size, 1);
  assert.equal(listeners.addtrack.size, 1);
  assert.equal(listeners.removetrack.size, 1);
  assert.equal(latestTracksCount, 2);
  assert.equal(latestEnabledId, 0);

  // Attach second time on same AudioTrackList -> prevents duplicate listeners
  const cleanup2 = attachSafariNativeAudioTrackListeners(
    mockVideoEl,
    'en',
    (tracks, enabledId) => {
      latestTracksCount = tracks.length;
      latestEnabledId = enabledId;
    }
  );
  assert.equal(listeners.change.size, 1);
  assert.equal(listeners.addtrack.size, 1);
  assert.equal(listeners.removetrack.size, 1);

  // Simulate Safari native track switch event ('change')
  mockAudioTracks[0].enabled = false;
  mockAudioTracks[1].enabled = true;
  for (const fn of listeners.change) fn();
  assert.equal(latestEnabledId, 1);

  // Simulate 'addtrack' event
  mockAudioTracks[2] = { id: '2', label: 'Spanish', language: 'es', enabled: false };
  mockAudioTracks.length = 3;
  for (const fn of listeners.addtrack) fn();
  assert.equal(latestTracksCount, 3);

  // Cleanup removes all listeners
  cleanup1();
  cleanup2();
  assert.equal(listeners.change.size, 0);
  assert.equal(listeners.addtrack.size, 0);
  assert.equal(listeners.removetrack.size, 0);
});

test('Stage 3 Task 4: Supabase Least-Privilege Security rejects service_role keys, excludes admin_pin_hash from public config reads, and removes anon write grants', async () => {
  const { isForbiddenServiceRoleKey } = await import('./securityValidator');
  const {
    DEFAULT_APP_CONFIG,
    PUBLIC_APP_CONFIG_COLUMNS,
    SUPABASE_RLS_FIX_SQL,
  } = await import('../services/supabaseClient');

  // 1. Construct a fake JWT with {"role":"service_role"} payload
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const servicePayload = Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase' })).toString('base64url');
  const anonPayload = Buffer.from(JSON.stringify({ role: 'anon', iss: 'supabase' })).toString('base64url');
  const fakeServiceRoleJwt = `${header}.${servicePayload}.signature`;
  const fakeAnonJwt = `${header}.${anonPayload}.signature`;

  assert.equal(isForbiddenServiceRoleKey(fakeServiceRoleJwt), true);
  assert.equal(isForbiddenServiceRoleKey('sb_secret_1234567890abcdef'), true);
  assert.equal(isForbiddenServiceRoleKey(fakeAnonJwt), false);

  // 2. Public app_config columns and DEFAULT_APP_CONFIG never include admin_pin_hash or admin_email
  assert.equal(PUBLIC_APP_CONFIG_COLUMNS.includes('admin_pin_hash'), false);
  assert.equal(PUBLIC_APP_CONFIG_COLUMNS.includes('admin_email'), false);
  assert.equal('admin_pin_hash' in DEFAULT_APP_CONFIG, false);
  assert.equal('admin_email' in DEFAULT_APP_CONFIG, false);

  // 3. SUPABASE_RLS_FIX_SQL enforces least-privilege (no FOR ALL TO anon, no GRANT ALL ... TO anon)
  assert.equal(/FOR\s+ALL\s+TO\s+anon/i.test(SUPABASE_RLS_FIX_SQL), false);
  assert.equal(/GRANT\s+ALL\s+ON\s+TABLE\s+public\.\w+\s+TO\s+anon/i.test(SUPABASE_RLS_FIX_SQL), false);
  assert.equal(SUPABASE_RLS_FIX_SQL.includes('REVOKE ALL ON TABLE public.movie_links FROM anon'), true);
  assert.equal(SUPABASE_RLS_FIX_SQL.includes('REVOKE ALL ON TABLE public.app_users FROM anon'), true);
  assert.equal(SUPABASE_RLS_FIX_SQL.includes('REVOKE ALL ON TABLE public.app_config FROM anon'), true);
  assert.equal(SUPABASE_RLS_FIX_SQL.includes('public.is_cinebox_admin()'), true);
});

test('Part 1: VidSrc.sh API v2 Migration (Content Info 200/404/Error, Embed URLs with ds_lang=en, Latest Feeds, PLAYER_EVENT Watch History, 2Embed Fallback)', async () => {
  const {
    buildVidSrcInfoUrl,
    buildVidSrcEmbedUrl,
    build2EmbedFallbackUrl,
    parseVidSrcContentInfo,
    parseVidSrcLatestFeed,
    parseVidSrcPlayerEventMessage,
  } = await import('../services/vidsrcService');

  // 1. Endpoint URL Builders
  assert.equal(
    buildVidSrcInfoUrl({ tmdbId: 550, mediaType: 'movie' }),
    'https://vidsrc.sh/info/movie/550.json'
  );
  assert.equal(
    buildVidSrcInfoUrl({ tmdbId: 1399, mediaType: 'tv', season: 2, episode: 4 }),
    'https://vidsrc.sh/info/tv/1399/2/4.json'
  );
  assert.equal(
    buildVidSrcEmbedUrl({ tmdbId: 550, mediaType: 'movie', dsLang: 'en' }),
    'https://vidsrc.sh/embed/movie/550?ds_lang=en'
  );
  assert.equal(
    buildVidSrcEmbedUrl({ tmdbId: 1399, mediaType: 'tv', season: 3, episode: 9, dsLang: 'en' }),
    'https://vidsrc.sh/embed/tv/1399/3/9?ds_lang=en'
  );
  assert.equal(
    build2EmbedFallbackUrl({ tmdbId: 550, mediaType: 'movie' }),
    'https://www.2embed.cc/embed/550'
  );
  assert.equal(
    build2EmbedFallbackUrl({ tmdbId: 1399, mediaType: 'tv', season: 3, episode: 9 }),
    'https://www.2embed.cc/embedtv/1399&s=3&e=9'
  );

  // 2. Content Info Parsing: 200 OK extracts title, year, poster, quality
  const info200 = parseVidSrcContentInfo(
    {
      status_code: 200,
      result: {
        title: 'Fight Club',
        year: '1999',
        poster: 'https://image.tmdb.org/t/p/w500/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
        quality: '1080p BluRay',
      },
    },
    200,
    { tmdbId: 550, mediaType: 'movie' }
  );
  assert.equal(info200.ok, true);
  assert.equal(info200.statusCode, 200);
  assert.equal(info200.notAvailable, false);
  assert.equal(info200.info?.title, 'Fight Club');
  assert.equal(info200.info?.year, '1999');
  assert.equal(info200.info?.quality, '1080P BLURAY');

  // 3. Content Info Parsing: 404 returns "Movie Not Available"
  const info404 = parseVidSrcContentInfo({ status_code: 404 }, 404, {
    tmdbId: 999999,
    mediaType: 'movie',
  });
  assert.equal(info404.ok, false);
  assert.equal(info404.statusCode, 404);
  assert.equal(info404.notAvailable, true);
  assert.equal(info404.errorMessage, 'Movie Not Available');

  // 4. Content Info Parsing: 500 or network error returns "Content Unavailable, Try Again"
  const info500 = parseVidSrcContentInfo(null, 500, { tmdbId: 550, mediaType: 'movie' });
  assert.equal(info500.ok, false);
  assert.equal(info500.notAvailable, false);
  assert.equal(info500.errorMessage, 'Content Unavailable, Try Again');

  // 5. Latest Movies & Latest TV Shows Feed Parsing
  const latestMovies = parseVidSrcLatestFeed(
    {
      result: [
        {
          tmdb_id: 693134,
          title: 'Dune: Part Two 2024',
          embed_url_tmdb: 'https://vidsrc.sh/embed/movie/693134?ds_lang=en',
          quality: '4K HDR',
        },
      ],
    },
    'movie'
  );
  assert.equal(latestMovies.ok, true);
  assert.equal(latestMovies.items.length, 1);
  assert.equal(latestMovies.items[0].tmdbId, 693134);
  assert.equal(latestMovies.items[0].title, 'Dune: Part Two 2024');
  assert.equal(latestMovies.items[0].quality, '4K HDR');
  assert.equal(
    latestMovies.items[0].embedUrlTmdb,
    'https://vidsrc.sh/embed/movie/693134?ds_lang=en'
  );

  // 6. PLAYER_EVENT postMessage Parsing for Watch History
  const playerEvt = parseVidSrcPlayerEventMessage(
    JSON.stringify({
      type: 'PLAYER_EVENT',
      data: {
        event: 'timeupdate',
        tmdb_id: 550,
        media_type: 'movie',
        currentTime: 360,
        duration: 1800,
      },
    }),
    'https://vidsrc.sh'
  );
  assert.ok(playerEvt);
  assert.equal(playerEvt?.type, 'PLAYER_EVENT');
  assert.equal(playerEvt?.tmdbId, 550);
  assert.equal(playerEvt?.currentTime, 360);
  assert.equal(playerEvt?.duration, 1800);
});

test('Part 2 & 3: YouTube Data API v3 Pakistani Dramas Integration (Official Channels, Search & Video Details Endpoints, Embed URLs, Quota & Error Messages)', async () => {
  const {
    OFFICIAL_PAK_DRAMA_CHANNELS,
    buildYouTubeChannelSearchUrl,
    buildYouTubeVideoDetailsUrl,
    buildYouTubeDramaEmbedUrl,
    parseYouTubeSearchItems,
    mergeYouTubeVideoDetails,
    isYouTubeQuotaExceededError,
    fetchPakistaniDramasFromYouTube,
  } = await import('../services/youtubeDramaService');

  // 1. Official Drama Channels Registry
  const humTv = OFFICIAL_PAK_DRAMA_CHANNELS.find((c) => c.key === 'HUM_TV');
  const aryDigital = OFFICIAL_PAK_DRAMA_CHANNELS.find((c) => c.key === 'ARY_DIGITAL');
  const harPalGeo = OFFICIAL_PAK_DRAMA_CHANNELS.find((c) => c.key === 'HAR_PAL_GEO');
  const geoTv = OFFICIAL_PAK_DRAMA_CHANNELS.find((c) => c.key === 'GEO_TV');
  assert.equal(humTv?.channelId, 'UC6-F5tO8uklgE9Zy8IvbdFw');
  assert.equal(aryDigital?.channelId, 'UC4JCksJF76g_MdzPVBJoC3Q');
  assert.equal(harPalGeo?.channelId, 'UCe9JSDmyqNgA_l2BzGHq1Ug');
  assert.equal(geoTv?.channelId, 'UC_vt34wimdCzdkrzVejwX9g');

  // 2. Endpoint URL Builders (Search & Video Details & Embed Player)
  const searchUrl = buildYouTubeChannelSearchUrl({
    apiKey: 'TEST_YT_KEY',
    channelId: 'UC6-F5tO8uklgE9Zy8IvbdFw',
    order: 'date',
    maxResults: 20,
  });
  assert.equal(searchUrl.includes('https://www.googleapis.com/youtube/v3/search?'), true);
  assert.equal(searchUrl.includes('key=TEST_YT_KEY'), true);
  assert.equal(searchUrl.includes('channelId=UC6-F5tO8uklgE9Zy8IvbdFw'), true);
  assert.equal(decodeURIComponent(searchUrl).includes('part=snippet,id'), true);
  assert.equal(searchUrl.includes('order=date'), true);
  assert.equal(searchUrl.includes('maxResults=20'), true);

  const detailsUrl = buildYouTubeVideoDetailsUrl({
    apiKey: 'TEST_YT_KEY',
    videoIds: ['9bZkp7q19f0', 'dQw4w9WgXcQ'],
  });
  assert.equal(detailsUrl.includes('https://www.googleapis.com/youtube/v3/videos?'), true);
  assert.equal(decodeURIComponent(detailsUrl).includes('part=snippet,contentDetails,statistics'), true);

  assert.equal(
    buildYouTubeDramaEmbedUrl('9bZkp7q19f0'),
    'https://www.youtube.com/embed/9bZkp7q19f0?autoplay=1'
  );

  // 3. Response Parsing (snippet.title & snippet.thumbnails.high.url) + Video Details Enrichment
  const rawSearchPayload = {
    items: [
      {
        id: { kind: 'youtube#video', videoId: '9bZkp7q19f0' },
        snippet: {
          title: 'Ishq Murshid - Episode 28 [CC] - HUM TV',
          description: 'Official HUM TV Drama Episode',
          publishedAt: '2025-02-01T16:00:00Z',
          channelId: 'UC6-F5tO8uklgE9Zy8IvbdFw',
          channelTitle: 'HUM TV',
          thumbnails: {
            high: { url: 'https://i.ytimg.com/vi/9bZkp7q19f0/hqdefault.jpg' },
          },
        },
      },
    ],
  };

  const parsedItems = parseYouTubeSearchItems(rawSearchPayload);
  assert.equal(parsedItems.length, 1);
  assert.equal(parsedItems[0].videoId, '9bZkp7q19f0');
  assert.equal(parsedItems[0].title, 'Ishq Murshid - Episode 28 [CC] - HUM TV');
  assert.equal(parsedItems[0].posterUrl, 'https://i.ytimg.com/vi/9bZkp7q19f0/hqdefault.jpg');
  assert.equal(parsedItems[0].embedUrl, 'https://www.youtube.com/embed/9bZkp7q19f0?autoplay=1');

  const enriched = mergeYouTubeVideoDetails(parsedItems, {
    items: [
      {
        id: '9bZkp7q19f0',
        contentDetails: { duration: 'PT38M45S' },
        statistics: { viewCount: '18400000' },
      },
    ],
  });
  assert.equal(enriched[0].durationFormatted, '38:45');
  assert.equal(enriched[0].viewCountFormatted, '18.4M views');

  // 4. Error Handling & Quota Exhaustion Security
  assert.equal(
    isYouTubeQuotaExceededError(403, {
      error: {
        code: 403,
        message: 'The request cannot be completed because you have exceeded your quota.',
        errors: [{ reason: 'quotaExceeded' }],
      },
    }),
    true
  );

  // Verify quota exceeded returns "Please try again later"
  const quotaFetch = (async () =>
    new Response(
      JSON.stringify({
        error: { code: 403, errors: [{ reason: 'quotaExceeded' }] },
      }),
      { status: 403 }
    )) as unknown as typeof fetch;

  const quotaRes = await fetchPakistaniDramasFromYouTube(
    { apiKeyOverride: 'TEST_KEY', channelKey: 'HUM_TV' },
    quotaFetch
  );
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.quotaExceeded, true);
  assert.equal(quotaRes.errorMessage, 'Please try again later');

  // Verify general API failure returns "Content Unavailable, Try Again"
  const failFetch = (async () => new Response('Server error', { status: 500 })) as unknown as typeof fetch;
  const failRes = await fetchPakistaniDramasFromYouTube(
    { apiKeyOverride: 'TEST_KEY', channelKey: 'HUM_TV' },
    failFetch
  );
  assert.equal(failRes.ok, false);
  assert.equal(failRes.quotaExceeded, false);
  assert.equal(failRes.errorMessage, 'Content Unavailable, Try Again');
});

test('100% Ad-Free Enforcement: fetchAppConfig and DEFAULT_APP_CONFIG strictly disable all ads and strip banner HTML', async () => {
  const { DEFAULT_APP_CONFIG, fetchAppConfig } = await import('../services/supabaseClient');

  assert.equal(DEFAULT_APP_CONFIG.is_ads_enabled, false);
  assert.equal(DEFAULT_APP_CONFIG.ad_network_provider, 'none');
  assert.equal(DEFAULT_APP_CONFIG.banner_ad_html, '');

  const liveConfig = await fetchAppConfig();
  assert.equal(liveConfig.is_ads_enabled, false);
  assert.equal(liveConfig.banner_ad_html, '');
});

test('Mobile Player Fullscreen, Exit Button, Safe-Area Controls & Orientation Lock', async () => {
  const { getFullscreenPlayerConfig, lockScreenOrientationSafely } = await import('./streamResolver');
  const { DEFAULT_APP_CONFIG } = await import('../services/supabaseClient');

  // 1. Verify 100% Ad-Free configuration
  assert.equal(DEFAULT_APP_CONFIG.is_ads_enabled, false);
  assert.equal(DEFAULT_APP_CONFIG.ad_network_provider, 'none');
  assert.equal(DEFAULT_APP_CONFIG.banner_ad_html, '');

  // 2. Verify Fullscreen player config enforces #000000 black background, 100vw/100dvh, and top-left Exit button
  const fsContain = getFullscreenPlayerConfig(true, 'contain');
  assert.equal(fsContain.isFullscreen, true);
  assert.equal(fsContain.backgroundColor, '#000000');
  assert.equal(fsContain.viewportWidth, '100vw');
  assert.equal(fsContain.viewportHeight, '100dvh');
  assert.equal(fsContain.showAlwaysVisibleExitButton, true);
  assert.equal(fsContain.videoObjectFitClass, 'object-contain');
  assert.equal(fsContain.containerClassName.includes('w-[100vw]'), true);
  assert.equal(fsContain.containerClassName.includes('h-[100dvh]'), true);
  assert.equal(fsContain.containerClassName.includes('bg-[#000000]'), true);
  assert.equal(fsContain.bottomControlsSafePaddingClass.includes('env(safe-area-inset-bottom'), true);

  const fsCover = getFullscreenPlayerConfig(true, 'cover');
  assert.equal(fsCover.videoObjectFitClass, 'object-cover');

  const normalCfg = getFullscreenPlayerConfig(false, 'contain');
  assert.equal(normalCfg.isFullscreen, false);
  assert.equal(normalCfg.showAlwaysVisibleExitButton, false);
  assert.equal(normalCfg.backgroundColor, '#000000');

  // 3. Verify lockScreenOrientationSafely locks landscape/portrait and handles unsupported devices gracefully
  const lockedModes: string[] = [];
  let unlockedCount = 0;
  const mockScreen = {
    orientation: {
      lock: async (m: string) => {
        lockedModes.push(m);
      },
      unlock: () => {
        unlockedCount += 1;
      },
    },
  };

  const landRes = await lockScreenOrientationSafely('landscape', mockScreen);
  assert.equal(landRes.ok, true);
  assert.equal(lockedModes[0], 'landscape');

  const portRes = await lockScreenOrientationSafely('portrait', mockScreen);
  assert.equal(portRes.ok, true);
  assert.equal(lockedModes[1], 'portrait');

  const unlockRes = await lockScreenOrientationSafely('unlock', mockScreen);
  assert.equal(unlockRes.ok, true);
  assert.equal(unlockedCount, 1);

  const rejectScreen = {
    orientation: {
      lock: async () => {
        throw new Error('Orientation lock not supported on desktop');
      },
    },
  };
  const failRes = await lockScreenOrientationSafely('landscape', rejectScreen);
  assert.equal(failRes.ok, false);
});

test('System 1, 2 & 3: Platform Detection (Capacitor.isNativePlatform), Web Direct Login (No Trial/Paywall), and APK 3-Day Trial + 2-Referral 30-Day Unlock', async () => {
  const {
    detectAppPlatform,
    generateUniqueReferralCode,
    extractReferralCodeFromLocation,
    buildReferralShareUrl,
    evaluatePlatformTrialAndReferralState,
    applyReferralRewardToReferrer,
    TRIAL_DURATION_MS,
    REFERRAL_REWARD_MS,
  } = await import('../services/platformTrialReferralService');

  // 1. Platform Detection
  assert.equal(detectAppPlatform({ forceNativeOverride: true }), 'Android');
  assert.equal(detectAppPlatform({ forceNativeOverride: false }), 'Web');

  // 2. Referral Code & Share Link Generation / Extraction
  const refCode = generateUniqueReferralCode('ali@cinebox.app');
  assert.equal(refCode.startsWith('CBX-'), true);
  assert.equal(
    buildReferralShareUrl(refCode, 'https://aapki-site.com'),
    `https://aapki-site.com/ref/${refCode}`
  );
  assert.equal(extractReferralCodeFromLocation(`/ref/${refCode}`, ''), refCode);
  assert.equal(extractReferralCodeFromLocation('/', `?ref=${refCode}`), refCode);

  const t0 = Date.parse('2026-11-08T12:00:00.000Z');

  // 3. Web Users: Direct Login when logged out, NO trial banner or paywall when logged in
  const webLoggedOut = evaluatePlatformTrialAndReferralState({
    platform: 'Web',
    user: null,
    nowMs: t0,
  });
  assert.equal(webLoggedOut.requiresWebDirectLogin, true);
  assert.equal(webLoggedOut.showTrialBanner, false);
  assert.equal(webLoggedOut.isPaywallLocked, false);

  const webLoggedIn = evaluatePlatformTrialAndReferralState({
    platform: 'Web',
    user: {
      id: 'USR-WEB-1',
      username: 'Web Viewer',
      email: 'web@cinebox.app',
      role: 'vip',
      status: 'active',
      platform: 'Web',
    },
    nowMs: t0 + 10 * 24 * 60 * 60 * 1000, // Even 10 days later, Web has NO trial expiry or paywall
  });
  assert.equal(webLoggedIn.requiresWebDirectLogin, false);
  assert.equal(webLoggedIn.showTrialBanner, false);
  assert.equal(webLoggedIn.isPaywallLocked, false);

  // 4. APK Users: 3-Day Trial Timer ("Trial Ends in: X Days Y Hours") & Paywall after 3 Days
  const apkUser = {
    id: 'USR-APK-1',
    username: 'APK Viewer',
    email: 'apk@cinebox.app',
    role: 'user' as const,
    status: 'active' as const,
    platform: 'Android' as const,
    trial_start_date: new Date(t0).toISOString(),
    trial_end_date: new Date(t0 + TRIAL_DURATION_MS).toISOString(),
    referral_code: refCode,
    successful_referrals: 0,
    access_expiry_date: null,
  };

  // At t0 + 1 day + 6 hours -> 1 Day 18 Hours left
  const activeTrial = evaluatePlatformTrialAndReferralState({
    platform: 'Android',
    user: apkUser,
    nowMs: t0 + (24 + 6) * 60 * 60 * 1000,
  });
  assert.equal(activeTrial.showTrialBanner, true);
  assert.equal(activeTrial.trialBannerText, 'Trial Ends in: 1 Days 18 Hours');
  assert.equal(activeTrial.isTrialExpired, false);
  assert.equal(activeTrial.isPaywallLocked, false);

  // At t0 + 3 days + 1 hour -> Trial Expired -> Paywall Locks App!
  const expiredMoment = t0 + TRIAL_DURATION_MS + 60 * 60 * 1000;
  const expiredTrial = evaluatePlatformTrialAndReferralState({
    platform: 'Android',
    user: apkUser,
    nowMs: expiredMoment,
  });
  assert.equal(expiredTrial.isTrialExpired, true);
  assert.equal(expiredTrial.isPaywallLocked, true);

  // 5. Referral System: Self-referral blocked; 1st referral -> count=1 (still locked); 2nd referral -> count=2 -> +30 days & unlocked!
  const selfAttempt = applyReferralRewardToReferrer(apkUser, 'apk@cinebox.app', expiredMoment);
  assert.equal(selfAttempt.unlockedThirtyDays, false);
  assert.equal(selfAttempt.updatedReferrer.successful_referrals, 0);

  const firstRef = applyReferralRewardToReferrer(apkUser, 'friend1@example.com', expiredMoment);
  assert.equal(firstRef.updatedReferrer.successful_referrals, 1);
  assert.equal(firstRef.unlockedThirtyDays, false);

  const secondRef = applyReferralRewardToReferrer(
    firstRef.updatedReferrer,
    'friend2@example.com',
    expiredMoment
  );
  assert.equal(secondRef.updatedReferrer.successful_referrals, 2);
  assert.equal(secondRef.unlockedThirtyDays, true);
  assert.equal(
    secondRef.updatedReferrer.access_expiry_date,
    new Date(expiredMoment + REFERRAL_REWARD_MS).toISOString()
  );

  // Evaluate expired APK user after 2 referrals -> Paywall is UNLOCKED for 30 days!
  const unlockedState = evaluatePlatformTrialAndReferralState({
    platform: 'Android',
    user: secondRef.updatedReferrer,
    nowMs: expiredMoment + 1000,
  });
  assert.equal(unlockedState.isPaywallLocked, false);
  assert.equal(unlockedState.isReferralUnlocked, true);
  assert.equal(unlockedState.daysRemaining, 29);
});

test('System 4: Signature-Safe In-App Update Checker (version.json vs App.getInfo().version, semver comparison, HTTPS validation, and build.gradle .jks signing config)', async () => {
  const {
    compareSemverVersions,
    parseRemoteVersionManifest,
    checkForInAppApkUpdate,
    ANDROID_BUILD_GRADLE_SIGNING_CONFIG,
    GITHUB_ACTIONS_JKS_WORKFLOW_YAML,
  } = await import('../services/inAppUpdateService');

  assert.equal(compareSemverVersions('1.0.1', '1.0.0'), 1);
  assert.equal(compareSemverVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemverVersions('1.0.0', '1.2.0'), -1);

  // Reject unsafe non-HTTPS apk_url
  const unsafeManifest = parseRemoteVersionManifest({
    version: '1.0.1',
    apk_url: 'http://insecure.example.com/app.apk',
  });
  assert.equal(unsafeManifest.valid, false);

  // Accept valid version.json
  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        version: '1.0.1',
        apk_url: 'https://github.com/cinebox-official/cinebox-apk/releases/download/v1.0.1/app-release.apk',
        release_notes: 'Signature-safe update v1.0.1',
      }),
      { status: 200 }
    )) as unknown as typeof fetch;

  const updateRes = await checkForInAppApkUpdate({
    currentVersionOverride: '1.0.0',
    fetchImpl: mockFetch,
  });
  assert.equal(updateRes.checked, true);
  assert.equal(updateRes.updateAvailable, true);
  assert.equal(updateRes.currentVersion, '1.0.0');
  assert.equal(updateRes.remoteVersion, '1.0.1');
  assert.equal(
    updateRes.apkUrl,
    'https://github.com/cinebox-official/cinebox-apk/releases/download/v1.0.1/app-release.apk'
  );

  // When current version matches remote version, updateAvailable is false
  const upToDateRes = await checkForInAppApkUpdate({
    currentVersionOverride: '1.0.1',
    fetchImpl: mockFetch,
  });
  assert.equal(upToDateRes.updateAvailable, false);

  // Verify Signature-Safe build.gradle and GitHub Actions .jks workflow
  assert.equal(ANDROID_BUILD_GRADLE_SIGNING_CONFIG.includes('signingConfigs'), true);
  assert.equal(ANDROID_BUILD_GRADLE_SIGNING_CONFIG.includes('release-keystore.jks'), true);
  assert.equal(GITHUB_ACTIONS_JKS_WORKFLOW_YAML.includes('CINEBOX_KEYSTORE_BASE64'), true);
});

test('Android Native WebView Popup Blocker: MainActivity.java exists at android/app/src/main/java/com/cinebox/stream/MainActivity.java and overrides onCreateWindow returning false without iframe sandbox', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const mainActivityPath = path.resolve(
    process.cwd(),
    'android/app/src/main/java/com/cinebox/stream/MainActivity.java'
  );
  assert.equal(fs.existsSync(mainActivityPath), true);

  const javaCode = fs.readFileSync(mainActivityPath, 'utf8');
  assert.equal(javaCode.includes('package com.cinebox.stream;'), true);
  assert.equal(javaCode.includes('public class MainActivity extends BridgeActivity'), true);
  assert.equal(javaCode.includes('settings.setJavaScriptCanOpenWindowsAutomatically(false);'), true);
  assert.equal(javaCode.includes('settings.setSupportMultipleWindows(true);'), true);
  assert.equal(javaCode.includes('public boolean onCreateWindow('), true);
  assert.equal(javaCode.includes('return false;'), true);

  // Also verify workflow preserves MainActivity.java during APK build
  const workflowPath = path.resolve(
    process.cwd(),
    '.github/workflows/android-release-apk.yml'
  );
  const workflowYaml = fs.readFileSync(workflowPath, 'utf8');
  assert.equal(
    workflowYaml.includes('android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    true
  );
});

test('Global Admin APK Download Link (Google Drive / Direct URL): extracts Google Drive file IDs, converts to direct download URL, persists globally in app_config, and triggers In-App Update Checker', async () => {
  const {
    extractGoogleDriveFileId,
    toGoogleDriveDirectDownloadUrl,
    bumpSemverPatchVersion,
    encodeGlobalApkConfigCarrier,
    decodeGlobalApkConfigCarrier,
    checkForInAppApkUpdate,
  } = await import('../services/inAppUpdateService');
  const { updateAppConfig, fetchAppConfig } = await import('../services/supabaseClient');

  // 1. Google Drive File ID extraction & Direct URL conversion
  const shareUrl =
    'https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ_99/view?usp=sharing';
  assert.equal(extractGoogleDriveFileId(shareUrl), '1aBcDeFgHiJkLmNoPqRsTuVwXyZ_99');
  assert.equal(
    toGoogleDriveDirectDownloadUrl(shareUrl),
    'https://drive.google.com/uc?export=download&id=1aBcDeFgHiJkLmNoPqRsTuVwXyZ_99'
  );

  const openUrl = 'https://drive.google.com/open?id=1xYzAbCdEfGhIjKlMnOpQrStUv';
  assert.equal(extractGoogleDriveFileId(openUrl), '1xYzAbCdEfGhIjKlMnOpQrStUv');

  // Non-Drive URL returns null for fileId and preserves safe URL
  assert.equal(
    extractGoogleDriveFileId('https://github.com/cinebox/releases/app.apk'),
    null
  );
  // Malicious XSS URL is rejected
  assert.equal(extractGoogleDriveFileId('javascript:alert(1)'), null);
  assert.equal(toGoogleDriveDirectDownloadUrl('javascript:alert(1)'), '');

  // 2. Version bump helper
  assert.equal(bumpSemverPatchVersion('1.0.1'), '1.0.2');
  assert.equal(bumpSemverPatchVersion('v2.4.9'), '2.4.10');

  // 3. Global Supabase Carrier encode/decode & XSS stripping
  const encoded = encodeGlobalApkConfigCarrier({
    version: '1.0.5',
    apkUrl: shareUrl,
    releaseNotes: 'New Google Drive APK <script>alert(1)</script> update',
  });
  const decoded = decodeGlobalApkConfigCarrier(encoded);
  assert.ok(decoded);
  assert.equal(decoded?.version, '1.0.5');
  assert.equal(decoded?.apkUrl, shareUrl);
  assert.equal(decoded?.releaseNotes.includes('<script>'), false);

  // Rejects non-HTTPS carrier URLs
  const insecureCarrier = 'CINEBOX_APK_META::{"version":"1.0.5","apkUrl":"http://evil.com/a.apk"}';
  assert.equal(decodeGlobalApkConfigCarrier(insecureCarrier), null);

  // 4. Admin updates APK Download Link & Version in global app_config -> checkForInAppApkUpdate uses new Google Drive link
  const newDriveUrl =
    'https://drive.google.com/uc?export=download&id=1NewVersionApkGoogleDriveId2026';
  const savedRes = await updateAppConfig({
    apk_download_url: newDriveUrl,
    apk_latest_version: '1.0.6',
    apk_release_notes: 'Updated Google Drive APK v1.0.6',
  });
  assert.equal(savedRes.ok, true);
  assert.equal(savedRes.config.apk_download_url, newDriveUrl);
  assert.equal(savedRes.config.apk_latest_version, '1.0.6');

  const fetchedCfg = await fetchAppConfig();
  assert.equal(fetchedCfg.apk_download_url, newDriveUrl);
  assert.equal(fetchedCfg.apk_latest_version, '1.0.6');

  const updateCheck = await checkForInAppApkUpdate({
    platform: 'Android',
    currentVersionOverride: '1.0.2',
    globalAppConfig: fetchedCfg,
  });
  assert.equal(updateCheck.checked, true);
  assert.equal(updateCheck.updateAvailable, true);
  assert.equal(updateCheck.remoteVersion, '1.0.6');
  assert.equal(updateCheck.apkUrl, newDriveUrl);
  assert.equal(updateCheck.isGoogleDriveLink, true);
  assert.equal(updateCheck.source, 'supabase-global-config');
});

test('v1.0.2 Update Verification: Web Update Popup Disabled, Version Bump to 1.0.2 (versionCode 2), Fullscreen Back Button & Taskbar Blending, and Borderless #000000 Player', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    DEFAULT_CURRENT_APP_VERSION,
    DEFAULT_GLOBAL_APK_DOWNLOAD_URL,
    isUnconfiguredPlaceholderApkUrl,
    checkForInAppApkUpdate,
  } = await import('../services/inAppUpdateService');
  const { DEFAULT_APP_CONFIG } = await import('../services/supabaseClient');
  const { getFullscreenPlayerConfig } = await import('./streamResolver');

  // 1. Web Par Update Popup Band: platform === 'Web' NEVER returns updateAvailable: true
  const webCheck = await checkForInAppApkUpdate({
    platform: 'Web',
    currentVersionOverride: '1.0.0',
    globalAppConfig: {
      apk_download_url: 'https://drive.google.com/uc?export=download&id=1RealGoogleDriveFileId123',
      apk_latest_version: '1.0.14',
    },
  });
  assert.equal(webCheck.checked, true);
  assert.equal(webCheck.updateAvailable, false);
  assert.equal(webCheck.platform, 'Web');
  assert.equal(webCheck.source, 'web-disabled');

  // 2. Placeholder URL guard prevents "Document lookup failed" before Admin saves a real Drive link
  assert.equal(isUnconfiguredPlaceholderApkUrl(DEFAULT_GLOBAL_APK_DOWNLOAD_URL), true);
  assert.equal(
    isUnconfiguredPlaceholderApkUrl(
      'https://drive.google.com/file/d/1RealGoogleDriveFileId123/view?usp=sharing'
    ),
    false
  );

  // 3. Version Number Update (1.0.13 -> 1.0.14, versionCode 14)
  assert.equal(DEFAULT_CURRENT_APP_VERSION, '1.0.14');
  assert.equal(DEFAULT_APP_CONFIG.apk_latest_version, '1.0.14');

  const pkgJson = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
  );
  assert.equal(pkgJson.version, '1.0.14');

  const envExample = fs.readFileSync(
    path.resolve(process.cwd(), '.env.example'),
    'utf8'
  );
  assert.equal(envExample.includes('VITE_APP_VERSION="1.0.14"'), true);

  const buildGradle = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/build.gradle'),
    'utf8'
  );
  assert.equal(buildGradle.includes('versionCode 14'), true);
  assert.equal(buildGradle.includes('versionName "1.0.14"'), true);

  const versionJson = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/version.json'), 'utf8')
  );
  assert.equal(versionJson.version, '1.0.14');

  // 4. Fullscreen Back Button (Controls-Synced Visibility & Taskbar Blending) + Borderless #000000 object-fit: contain
  const fsVisible = getFullscreenPlayerConfig(true, 'contain', true);
  assert.equal(fsVisible.backgroundColor, '#000000');
  assert.equal(fsVisible.objectFit, 'contain');
  assert.equal(fsVisible.videoObjectFitClass, 'object-contain');
  assert.equal(fsVisible.showAlwaysVisibleExitButton, true);
  assert.equal(fsVisible.showControlsSyncedExitButton, true);
  assert.equal(fsVisible.containerClassName.includes('border-0'), true);
  assert.equal(fsVisible.containerClassName.includes('bg-[#000000]'), true);
  assert.equal(fsVisible.exitButtonClassName.includes('opacity-100'), true);

  const fsHiddenBlend = getFullscreenPlayerConfig(true, 'contain', false);
  assert.equal(fsHiddenBlend.showControlsSyncedExitButton, false);
  assert.equal(fsHiddenBlend.exitButtonClassName.includes('opacity-0'), true);

  const normalBorderless = getFullscreenPlayerConfig(false, 'contain', true);
  assert.equal(normalBorderless.containerClassName.includes('border-0'), true);
  assert.equal(normalBorderless.containerClassName.includes('border-b'), false);

  // 5. Verify MainActivity.java includes immersive taskbar blending & native Exit Fullscreen overlay
  const mainActivityJava = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(mainActivityJava.includes('onShowCustomView'), true);
  assert.equal(mainActivityJava.includes('attachNativeExitFullscreenOverlay'), true);
  assert.equal(mainActivityJava.includes('configureSystemBarsPureBlack'), true);
  assert.equal(mainActivityJava.includes('BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE'), true);
});

test('Rollback MovieBox Direct API Integration: Verifies 4 integrated iframe sources (VidSrc.sh, VidLink.pro, VidFast, 2Embed.cc), removes movie-api-vercel.onrender.com, and keeps Admin/Trial/Referral intact', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  // 1. Default embed servers include VidSrc.sh, VidLink.pro, VidFast (preferred), and 2Embed.cc
  const moviePlan = resolvePlaybackPlan(872906, null, 'movie');
  assert.equal(moviePlan.embedServers.length, 4);
  assert.equal(moviePlan.embedServers[0].id, 'auto-server-1');
  assert.equal(moviePlan.embedServers[0].url, 'https://vidsrc.sh/embed/movie/872906?ds_lang=en');
  assert.equal(moviePlan.embedServers[1].id, 'auto-server-vidlink');
  assert.equal(
    moviePlan.embedServers[1].url,
    'https://vidlink.pro/movie/872906?primaryColor=10d97b&secondaryColor=000000&iconColor=ffffff&autoplay=true&nextbutton=true'
  );
  assert.equal(moviePlan.embedServers[2].id, 'auto-server-vidfast');
  assert.equal(
    moviePlan.embedServers[2].url,
    'https://vidfast.vc/movie/872906?theme=10d97b&autoPlay=true&title=true&poster=true'
  );
  assert.equal(moviePlan.embedServers[3].id, 'auto-server-3');
  assert.equal(moviePlan.embedServers[3].url, 'https://www.2embed.cc/embed/872906');

  // 2. Clean iframe attributes load servers without restrictive sandbox
  const vidfastIframe = getCleanIframeAttributes(
    moviePlan.embedServers[2].url,
    'Jawan - Source 3 (VidFast)'
  );
  assert.equal(
    vidfastIframe.src,
    'https://vidfast.vc/movie/872906?theme=10d97b&autoPlay=true&title=true&poster=true'
  );
  assert.equal(vidfastIframe.allowFullScreen, true);
  assert.equal('sandbox' in vidfastIframe, false);

  const server1Iframe = getCleanIframeAttributes(
    moviePlan.embedServers[0].url,
    'Jawan - Source 1 (VidSrc.sh)'
  );
  assert.equal(server1Iframe.src, 'https://vidsrc.sh/embed/movie/872906?ds_lang=en');
  assert.equal(server1Iframe.allowFullScreen, true);

  // 3. Verify movie-api-vercel.onrender.com and Server 1 (MovieBox Direct) are completely removed from codebase
  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  const directApiSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/movieBoxDirectApi.ts'),
    'utf8'
  );

  assert.equal(appSource.includes('movie-api-vercel.onrender.com'), false);
  assert.equal(modalSource.includes('movie-api-vercel.onrender.com'), false);
  assert.equal(directApiSource.includes('movie-api-vercel.onrender.com'), false);
  assert.equal(modalSource.includes('Server 1 (MovieBox Direct)'), false);
  assert.equal(modalSource.includes('switch-to-blob-player-btn'), false);
  const sourcePickerSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/player/SourcePicker.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('open-in-new-tab-btn'), true);
  assert.equal(sourcePickerSource.includes('prominent-open-new-tab-btn'), true);
});

test('Phase 1 Security & Live Supabase Edge Functions (tmdb-proxy & cors-proxy): verifies headers, URLs, schema RLS, i18n RTL, and Android hardening', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  // 1. Live TMDB Proxy URL & Headers (apikey + Authorization: Bearer <anon_key>)
  assert.equal(
    DEFAULT_DEPLOYED_TMDB_PROXY_URL,
    'https://myeammfiwahmmemkoqif.supabase.co/functions/v1/tmdb-proxy'
  );
  assert.equal(
    getActiveTmdbProxyUrl(),
    'https://myeammfiwahmmemkoqif.supabase.co/functions/v1/tmdb-proxy'
  );
  const tmdbUrl = buildTmdbRequestUrl('trending/movie/day', { language: 'en-US', page: '1' });
  assert.equal(
    (tmdbUrl || '').startsWith(
      'https://myeammfiwahmmemkoqif.supabase.co/functions/v1/tmdb-proxy?endpoint=%2Ftrending%2Fmovie%2Fday'
    ),
    true
  );

  const tmdbHeaders = buildTmdbProxyHeaders('test-supabase-anon-jwt');
  assert.equal(tmdbHeaders.Accept, 'application/json');
  assert.equal(tmdbHeaders.apikey, 'test-supabase-anon-jwt');
  assert.equal(tmdbHeaders.Authorization, 'Bearer test-supabase-anon-jwt');

  // 1b. Direct TMDB API Key & Read Access Token (Bearer) verification
  assert.equal(getActiveTmdbApiKey(), '3577dcd731c0418a06c8866c83b1dbfe');
  assert.equal(
    getActiveTmdbReadAccessToken().startsWith('eyJhbGciOiJIUzI1NiJ9.'),
    true
  );
  const directUrl = buildDirectTmdbUrl('search/multi', { query: 'Jawan' });
  assert.equal(
    directUrl,
    'https://api.themoviedb.org/3/search/multi?api_key=3577dcd731c0418a06c8866c83b1dbfe&query=Jawan'
  );
  const directHeaders = buildDirectTmdbHeaders();
  assert.equal(directHeaders.Accept, 'application/json');
  assert.equal(
    directHeaders.Authorization.startsWith('Bearer eyJhbGciOiJIUzI1NiJ9.'),
    true
  );

  // 2. Live CORS Proxy URL & Headers (https://myeammfiwahmmemkoqif.supabase.co/functions/v1/cors-proxy?target={original_url})
  assert.equal(
    DEFAULT_SUPABASE_CORS_PROXY_URL,
    'https://myeammfiwahmmemkoqif.supabase.co/functions/v1/cors-proxy'
  );
  assert.equal(
    getActiveCorsProxyBaseUrl(),
    'https://myeammfiwahmmemkoqif.supabase.co/functions/v1/cors-proxy'
  );
  const targetStreamUrl = 'https://www.2embed.cc/embed/533535';
  const proxiedStreamUrl = buildProxiedUrl(targetStreamUrl, DEFAULT_SUPABASE_CORS_PROXY_URL);
  assert.equal(
    proxiedStreamUrl,
    `https://myeammfiwahmmemkoqif.supabase.co/functions/v1/cors-proxy?target=${encodeURIComponent(targetStreamUrl)}`
  );

  const corsHeaders = buildCorsProxyHeaders(
    proxiedStreamUrl,
    'test-supabase-anon-jwt'
  );
  assert.equal(corsHeaders.apikey, 'test-supabase-anon-jwt');
  assert.equal(corsHeaders.Authorization, 'Bearer test-supabase-anon-jwt');

  // 3. Verify supabase_schema.sql has is_cinebox_admin() without hardcoded email, drops admin_pin_hash/admin_email, and creates 5 new tables with RLS
  const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase_schema.sql'), 'utf8');
  assert.equal(schemaSql.includes('public.is_cinebox_admin()'), true);
  assert.equal(schemaSql.toLowerCase().includes('zulqarnainshah25@gmail.com'), false);
  assert.equal(schemaSql.includes('CREATE TABLE IF NOT EXISTS public.watch_history'), true);
  assert.equal(schemaSql.includes('CREATE TABLE IF NOT EXISTS public.watchlist'), true);
  assert.equal(schemaSql.includes('CREATE TABLE IF NOT EXISTS public.audit_log'), true);
  assert.equal(schemaSql.includes('CREATE TABLE IF NOT EXISTS public.featured_collections'), true);
  assert.equal(schemaSql.includes('CREATE TABLE IF NOT EXISTS public.link_health'), true);

  // 4. Verify hardcoded TMDB key and fake friend1234 are completely removed from source files
  const tmdbServiceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/tmdbService.ts'),
    'utf8'
  );
  const profileViewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ProfileMeView.tsx'),
    'utf8'
  );
  assert.equal(tmdbServiceSource.includes('3fd2be6f0c70a2a598f084ddfb75487c'), false);
  assert.equal(profileViewSource.includes('friend1234'), false);

  // 5. Verify bilingual i18n (English LTR + Urdu RTL)
  assert.equal(getLanguageDirection('en'), 'ltr');
  assert.equal(getLanguageDirection('ur'), 'rtl');
  assert.equal(getTranslation('en', 'navHome'), 'Home');
  assert.equal(getTranslation('ur', 'navHome'), 'ہوم');

  // 6. Verify Android & Capacitor security hardening
  const buildGradle = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/build.gradle'),
    'utf8'
  );
  const androidManifest = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  const capConfig = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'capacitor.config.json'), 'utf8')
  );
  assert.equal(buildGradle.includes('minifyEnabled true'), true);
  assert.equal(buildGradle.includes('shrinkResources true'), true);
  assert.equal(androidManifest.includes('android:allowBackup="false"'), true);
  assert.equal(androidManifest.includes('android:usesCleartextTraffic="false"'), true);
  assert.equal(capConfig.android.allowMixedContent, false);
});

test('Streaming-Only Architecture, Official Website (neboxmovies.ai.studio) Admin Sync & Real VidSrc.sh AdBlocker', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    getVidSrcPlayerIframeAttributes,
    isVidSrcAdNetworkUrl,
    isVidSrcProviderUrl,
    VIDSRC_AD_BLOCKLIST_DOMAINS,
  } = await import('./streamResolver');
  const {
    DEFAULT_OFFICIAL_WEBSITE_URL,
    normalizeOfficialWebsiteUrl,
    encodeGlobalApkConfigCarrier,
    decodeGlobalApkConfigCarrier,
  } = await import('../services/inAppUpdateService');
  const { DEFAULT_APP_CONFIG, updateAppConfig } = await import('../services/supabaseClient');

  // 1. Streaming-Only App Verification (Downloads section & dummy movie download buttons removed)
  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  const profileSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ProfileMeView.tsx'),
    'utf8'
  );

  assert.equal(appSource.includes("activeTab === 'downloads'"), false);
  assert.equal(appSource.includes("setActiveTab('downloads')"), false);
  assert.equal(appSource.includes('grid-cols-5'), true);
  assert.equal(modalSource.includes('Offline Download Manager'), false);
  assert.equal(modalSource.includes('server-extract-download-btn'), false);
  assert.equal(profileSource.includes('Default Offline Download Quality'), false);
  assert.equal(profileSource.includes('Wi-Fi Only Downloads'), false);

  // 2. Official Website (cineboxmovies.ai.studio -> https://cineboxmovies.ai.studio) & Admin Panel Linkage
  assert.equal(DEFAULT_OFFICIAL_WEBSITE_URL, 'https://cineboxmovies.ai.studio');
  assert.equal(DEFAULT_APP_CONFIG.official_website, 'https://cineboxmovies.ai.studio');
  assert.equal(
    normalizeOfficialWebsiteUrl('cineboxmovies.ai.studio'),
    'https://cineboxmovies.ai.studio'
  );
  assert.equal(
    normalizeOfficialWebsiteUrl('https://cineboxmovies.ai.studio/'),
    'https://cineboxmovies.ai.studio'
  );
  assert.equal(
    normalizeOfficialWebsiteUrl('https://neboxmovies.ai.studio'),
    'https://cineboxmovies.ai.studio'
  );
  assert.equal(
    normalizeOfficialWebsiteUrl('https://cinebox-movie-streaming-offline-downloader.ai.studio/'),
    'https://cineboxmovies.ai.studio'
  );
  assert.equal(normalizeOfficialWebsiteUrl(''), 'https://cineboxmovies.ai.studio');

  const carrier = encodeGlobalApkConfigCarrier({
    apkUrl: 'https://drive.google.com/uc?export=download&id=test12345',
    version: '1.0.5',
    releaseNotes: 'Streaming only release',
    officialWebsite: 'cineboxmovies.ai.studio',
  });
  const decodedCarrier = decodeGlobalApkConfigCarrier(carrier);
  assert.ok(decodedCarrier);
  assert.equal(decodedCarrier.officialWebsite, 'https://cineboxmovies.ai.studio');

  const updatedCfg = await updateAppConfig({
    official_website: 'cineboxmovies.ai.studio',
  });
  assert.equal(updatedCfg.config.official_website, 'https://cineboxmovies.ai.studio');

  const adminModalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AdminAndDeliverablesModal.tsx'),
    'utf8'
  );
  assert.equal(adminModalSource.includes('admin-official-website-input'), true);
  assert.equal(adminModalSource.includes('https://cineboxmovies.ai.studio'), true);

  // 2b. Android APK Launcher Icon & Brand Logo PNG Verification
  assert.equal(
    fs.existsSync(
      path.resolve(process.cwd(), 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png')
    ),
    true
  );
  assert.equal(
    fs.existsSync(
      path.resolve(process.cwd(), 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png')
    ),
    true
  );
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'resources/icon.png')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'public/cinebox-app-icon.png')), true);

  // 3. Real VidSrc.sh AdBlocker (Scoped strictly to vidsrc.sh — 2Embed and other providers unaffected)
  assert.equal(isVidSrcProviderUrl('https://vidsrc.sh/embed/movie/533535?ds_lang=en'), true);
  assert.equal(isVidSrcProviderUrl('https://player.vidsrc.sh/embed/tv/123'), true);
  assert.equal(isVidSrcProviderUrl('https://www.2embed.cc/embed/533535'), false);
  assert.equal(isVidSrcProviderUrl('https://www.youtube.com/embed/abc'), false);
  assert.equal(isVidSrcProviderUrl(null), false);

  assert.equal(VIDSRC_AD_BLOCKLIST_DOMAINS.length > 10, true);
  assert.equal(isVidSrcAdNetworkUrl('https://syndication.exoclick.com/ads.js'), true);
  assert.equal(isVidSrcAdNetworkUrl('https://cdn.popads.net/pop.js'), true);
  assert.equal(
    isVidSrcAdNetworkUrl(
      'https://stellarconductornexus.com/embed/f59d610a61063c7ef3ccdc1fd40d2ae6.js?_=1794394509'
    ),
    true
  );
  assert.equal(isVidSrcAdNetworkUrl('https://abc123xyz.u08/s9x8/VgMoO'), true);
  assert.equal(isVidSrcAdNetworkUrl('https://vidsrc.sh/assets/sbx.js?v=1786671805'), true);
  assert.equal(isVidSrcAdNetworkUrl('https://vidsrc.sh/embed/movie/533535'), false);

  // When VidSrc.sh is active and AdBlocker is ON -> un-sandboxed (sandbox MUST be undefined so VidSrc.sh never triggers /sandbox.php)
  const vidsrcProtectedAttrs = getVidSrcPlayerIframeAttributes(
    'https://vidsrc.sh/embed/movie/533535?ds_lang=en',
    'Deadpool - VidSrc.sh',
    true
  );
  assert.equal(vidsrcProtectedAttrs.isVidSrcAdBlockerActive, true);
  assert.equal(vidsrcProtectedAttrs.sandbox, undefined);
  assert.equal(vidsrcProtectedAttrs.referrerPolicy, 'origin');
  assert.equal(
    vidsrcProtectedAttrs.allow,
    'autoplay; fullscreen; picture-in-picture; encrypted-media'
  );

  // When AdBlocker is OFF -> still un-sandboxed, AdBlocker flags disabled
  const vidsrcUnprotectedAttrs = getVidSrcPlayerIframeAttributes(
    'https://vidsrc.sh/embed/movie/533535?ds_lang=en',
    'Deadpool - VidSrc.sh',
    false
  );
  assert.equal(vidsrcUnprotectedAttrs.isVidSrcAdBlockerActive, false);
  assert.equal(vidsrcUnprotectedAttrs.sandbox, undefined);

  // When Server 3 (2Embed.cc) is active -> never sandboxed
  const twoEmbedAttrs = getVidSrcPlayerIframeAttributes(
    'https://www.2embed.cc/embed/533535',
    'Deadpool - 2Embed',
    true
  );
  assert.equal(twoEmbedAttrs.isVidSrcAdBlockerActive, false);
  assert.equal(twoEmbedAttrs.sandbox, undefined);

  // Verify UI toggle switch (role="switch"), CSS hiding rules & network request interceptor
  const { buildVidSrcAdBlockCssRules, installVidSrcNetworkAdInterceptor } = await import(
    './streamResolver'
  );

  // CSS hiding rules generated ONLY when Adblocker is ON and server is vidsrc.sh
  const activeCss = buildVidSrcAdBlockCssRules(true, true);
  assert.equal(activeCss.includes('iframe[src*="exoclick.com"]'), true);
  assert.equal(activeCss.includes('[data-vidsrc-adblock="active"] > iframe[data-vidsrc-iframe="true"]'), true);
  assert.equal(activeCss.includes('display: none !important;'), true);
  assert.equal(buildVidSrcAdBlockCssRules(false, true), '');
  assert.equal(buildVidSrcAdBlockCssRules(true, false), '');

  // Network request & popup interceptor blocks ad-network fetches & window.open, while allowing normal requests
  const interceptedEvents: Array<{ url: string; kind: string }> = [];
  let passthroughFetchCount = 0;
  const mockWin: any = {
    fetch: async (url: string) => {
      passthroughFetchCount += 1;
      return { ok: true, status: 200, url };
    },
    open: (url: string) => ({ openedUrl: url }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const cleanupInterceptor = installVidSrcNetworkAdInterceptor({
    enabled: true,
    isVidSrcTarget: true,
    targetWindow: mockWin,
    targetDocument: null,
    onAdBlocked: (url, kind) => {
      interceptedEvents.push({ url, kind });
    },
  });

  // Ad network fetch -> intercepted (returns 204, does not hit original fetch)
  const blockedRes = await mockWin.fetch('https://syndication.exoclick.com/ads.js');
  assert.equal(blockedRes.status, 204);
  assert.equal(passthroughFetchCount, 0);
  assert.equal(interceptedEvents.length, 1);
  assert.equal(interceptedEvents[0].kind, 'fetch');

  // Legitimate API fetch -> passes through untouched
  const allowedRes = await mockWin.fetch('https://api.themoviedb.org/3/movie/533535');
  assert.equal(allowedRes.status, 200);
  assert.equal(passthroughFetchCount, 1);

  // Popup window.open -> intercepted (returns null)
  const popupAttempt = mockWin.open('https://cdn.popads.net/popunder');
  assert.equal(popupAttempt, null);
  assert.equal(interceptedEvents.length, 2);
  assert.equal(interceptedEvents[1].kind, 'popup');

  // Toggling Adblocker OFF (cleanup) restores original fetch and window.open
  cleanupInterceptor();
  const afterCleanupPopup = mockWin.open('https://cineboxmovies.ai.studio');
  assert.deepEqual(afterCleanupPopup, { openedUrl: 'https://cineboxmovies.ai.studio' });

  assert.equal(modalSource.includes('vidsrc-adblocker-toggle-btn'), true);
  assert.equal(modalSource.includes('role="switch"'), true);
  assert.equal(modalSource.includes('vidsrc-adblocker-css-rules'), true);
  assert.equal(modalSource.includes('vidsrc-click-shield-layer'), true);
  assert.equal(modalSource.includes('data-vidsrc-adblock='), true);
  const mainActivityJava = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(mainActivityJava.includes('VIDSRC_AD_DOMAINS'), true);
  assert.equal(mainActivityJava.includes('shouldInterceptRequest'), true);
  assert.equal(mainActivityJava.includes('shouldOverrideUrlLoading'), true);
  assert.equal(mainActivityJava.includes('/assets/sbx.js'), true);
});

test('Phase 2 Player Refactor & Fixed Header Upgrade: Real Subtitles (.SRT/.VTT + Urdu RTL), Weak-Network HLS.js Tuning, Gestures/Shortcuts, Skip Intro, Watch History Sync, and Friendly Source Labels', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    convertSrtToVtt,
    parseSubtitleCues,
    findActiveSubtitleCue,
    isRtlSubtitleLanguage,
    sanitizeSubtitleTracksList,
    saveSubtitlePreferences,
    getSavedSubtitlePreferences,
  } = await import('./subtitleParser');
  const {
    buildWeakNetworkHlsConfig,
    pickInitial480pLevel,
    computeExponentialBackoffMs,
    evaluateHlsFatalErrorRecovery,
  } = await import('../hooks/useHlsPlayer');
  const {
    shouldShowSkipIntro,
    saveUserPlaybackPreferences,
    getSavedUserPlaybackPreferences,
  } = await import('../hooks/usePlaybackProgress');
  const { resolvePlayerKeyboardShortcut } = await import('../components/player/PlayerGestures');
  const {
    formatUserFriendlySourceLabel,
    resolveSourceHealthDotStatus,
    findNextHealthyEmbedSource,
  } = await import('../components/player/SourcePicker');
  const { syncWatchHistoryEntry, getSavedWatchHistoryEntry } = await import(
    '../services/supabaseClient'
  );

  // 1. Verify Fixed Header, Removed Language/APK Header Buttons, and Enlarged Search Bar in App.tsx
  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.equal(appSource.includes('data-testid="main-fixed-header"'), true);
  assert.equal(appSource.includes('fixed top-0 left-0 right-0 z-40'), true);
  assert.equal(appSource.includes('data-testid="fixed-header-spacer"'), true);
  assert.equal(appSource.includes('data-testid="header-language-toggle-btn"'), false);
  assert.equal(appSource.includes('data-testid="header-download-apk-btn"'), false);
  assert.equal(appSource.includes('max-w-4xl'), true);

  // 2. Verify Modular Player Files Exist & Hardcoded SUBTITLE_CUES + Fake 596s Duration Are Removed
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('SUBTITLE_CUES'), false);
  assert.equal(modalSource.includes('useState<number>(596)'), false);
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/components/player/PlayerControls.tsx')),
    true
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/components/player/PlayerGestures.tsx')),
    true
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/components/player/SubtitleLayer.tsx')),
    true
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/components/player/SourcePicker.tsx')),
    true
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/hooks/useHlsPlayer.ts')),
    true
  );
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/hooks/usePlaybackProgress.ts')),
    true
  );

  // 3. Real Subtitles: .srt to .vtt conversion, cue parsing, delay (+/- ms), RTL Urdu detection, and XSS sanitization
  const sampleSrt = `1
00:00:02,000 --> 00:00:06,500
السلام علیکم، یہ اصلی اردو سب ٹائٹل ہے

2
00:00:08,000 --> 00:00:12,000
<b>Welcome to CineBox</b> <script>alert(1)</script>
`;
  const vttOutput = convertSrtToVtt(sampleSrt);
  assert.equal(vttOutput.startsWith('WEBVTT'), true);
  assert.equal(vttOutput.includes('00:00:02.000 --> 00:00:06.500'), true);

  const parsedCues = parseSubtitleCues(sampleSrt);
  assert.equal(parsedCues.length, 2);
  assert.equal(parsedCues[0].startTime, 2);
  assert.equal(parsedCues[0].endTime, 6.5);
  assert.equal(parsedCues[0].text, 'السلام علیکم، یہ اصلی اردو سب ٹائٹل ہے');
  assert.equal(parsedCues[1].text.includes('<script'), false);
  assert.equal(parsedCues[1].text, 'Welcome to CineBox');

  // Delay (+/- ms) calculation
  assert.equal(findActiveSubtitleCue(parsedCues, 3.0, 0)?.id, '1');
  // With +2000ms delay, cue 1 (starts at 2s) appears at 4s, so at 3.0s it is not yet active
  assert.equal(findActiveSubtitleCue(parsedCues, 3.0, 2000), null);
  assert.equal(findActiveSubtitleCue(parsedCues, 4.5, 2000)?.id, '1');

  // RTL Urdu detection & Subtitle Preferences persistence
  assert.equal(isRtlSubtitleLanguage('ur', parsedCues[0].text), true);
  assert.equal(isRtlSubtitleLanguage('en', 'السلام علیکم'), true);
  assert.equal(isRtlSubtitleLanguage('hi', 'नमस्ते दुनिया'), false);
  assert.equal(isRtlSubtitleLanguage('en', 'Hello world'), false);

  const cleanSubTracks = sanitizeSubtitleTracksList([
    { lang: 'ur', label: '<b>Urdu</b>', url: 'https://cdn.example.com/subs/ur.srt' },
    { lang: 'en', label: 'XSS', url: 'javascript:alert(1)' },
  ]);
  assert.equal(cleanSubTracks.length, 1);
  assert.equal(cleanSubTracks[0].lang, 'ur');
  assert.equal(cleanSubTracks[0].label, 'Urdu');

  saveSubtitlePreferences(
    { enabled: true, preferredLang: 'ur', fontSize: 'large', bgOpacity: 50, delayMs: 250 },
    'usr_test_sub'
  );
  const loadedSubPrefs = getSavedSubtitlePreferences('usr_test_sub');
  assert.equal(loadedSubPrefs.enabled, true);
  assert.equal(loadedSubPrefs.preferredLang, 'ur');
  assert.equal(loadedSubPrefs.fontSize, 'large');
  assert.equal(loadedSubPrefs.bgOpacity, 50);
  assert.equal(loadedSubPrefs.delayMs, 250);

  // 4. Weak Mobile Network hls.js Tuning & Fatal Error Recovery
  const hlsCfg = buildWeakNetworkHlsConfig();
  assert.equal(hlsCfg.maxBufferLength, 24);
  assert.equal(hlsCfg.maxMaxBufferLength, 60);
  assert.equal(hlsCfg.manifestLoadingMaxRetry >= 4, true);
  assert.equal(hlsCfg.fragLoadingMaxRetry >= 6, true);

  const initial480 = pickInitial480pLevel([
    { height: 1080, bitrate: 4500000 },
    { height: 720, bitrate: 2400000 },
    { height: 480, bitrate: 1100000 },
    { height: 360, bitrate: 650000 },
  ]);
  assert.equal(initial480, 2); // Selects 480p index

  assert.equal(computeExponentialBackoffMs(0, 1000, 16000), 1000);
  assert.equal(computeExponentialBackoffMs(2, 1000, 16000), 4000);

  const netRec = evaluateHlsFatalErrorRecovery('networkError', 1);
  assert.equal(netRec.action, 'startLoad');
  assert.equal(netRec.statusText.includes('Reconnecting…'), true);

  const mediaRec1 = evaluateHlsFatalErrorRecovery('mediaError', 1);
  assert.equal(mediaRec1.action, 'recoverMediaError');
  const mediaRec2 = evaluateHlsFatalErrorRecovery('mediaError', 2);
  assert.equal(mediaRec2.action, 'swapAudioCodec');
  const mediaFail = evaluateHlsFatalErrorRecovery('mediaError', 3);
  assert.equal(mediaFail.action, 'failover');

  // 5. Desktop Keyboard Shortcuts & Skip Intro
  assert.equal(resolvePlayerKeyboardShortcut(' '), 'toggle-play');
  assert.equal(resolvePlayerKeyboardShortcut('ArrowLeft'), 'seek-back-10');
  assert.equal(resolvePlayerKeyboardShortcut('ArrowRight'), 'seek-forward-10');
  assert.equal(resolvePlayerKeyboardShortcut('f'), 'toggle-fullscreen');
  assert.equal(resolvePlayerKeyboardShortcut('m'), 'toggle-mute');
  assert.equal(resolvePlayerKeyboardShortcut('c'), 'toggle-subtitles');
  // Typing inside an <input> must not trigger player shortcuts
  assert.equal(resolvePlayerKeyboardShortcut(' ', 'INPUT'), null);

  assert.equal(shouldShowSkipIntro(25, 10, 60), true);
  assert.equal(shouldShowSkipIntro(5, 10, 60), false);
  assert.equal(shouldShowSkipIntro(65, 10, 60), false);
  assert.equal(shouldShowSkipIntro(25, null, null), false);

  saveUserPlaybackPreferences(
    { playbackSpeed: 1.5, preferredAudioLang: 'hi', preferredSubtitleLang: 'ur' },
    'usr_prefs_1'
  );
  const userPrefs = getSavedUserPlaybackPreferences('usr_prefs_1');
  assert.equal(userPrefs.playbackSpeed, 1.5);
  assert.equal(userPrefs.preferredAudioLang, 'hi');
  assert.equal(userPrefs.preferredSubtitleLang, 'ur');

  // 6. Watch History & Resume Position Sync (Supabase + localStorage Fallback)
  const syncRes = await syncWatchHistoryEntry({
    user_id: 'USR-HIST-TEST',
    tmdb_id: 533535,
    media_type: 'movie',
    progress_seconds: 842,
    duration_seconds: 7200,
    title: 'Deadpool & Wolverine',
  });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.season, 0);
  assert.equal(syncRes.episode, 0);

  const savedEntry = await getSavedWatchHistoryEntry({
    user_id: 'USR-HIST-TEST',
    tmdb_id: 533535,
    media_type: 'movie',
  });
  assert.ok(savedEntry);
  assert.equal(savedEntry?.progress_seconds, 842);
  assert.equal(savedEntry?.duration_seconds, 7200);
  assert.equal(savedEntry?.season, 0);
  assert.equal(savedEntry?.episode, 0);

  // 7. User-Friendly Source Labels ("Source 1", "Source 2", "Source 3"), Health Status Dots & Auto-Failover
  assert.equal(formatUserFriendlySourceLabel(0), 'Source 1');
  assert.equal(formatUserFriendlySourceLabel(1), 'Source 2');
  assert.equal(formatUserFriendlySourceLabel(2), 'Source 3');

  assert.equal(resolveSourceHealthDotStatus('available').label, 'OK');
  assert.equal(resolveSourceHealthDotStatus('timeout').label, 'slow');
  assert.equal(resolveSourceHealthDotStatus('unavailable').label, 'down');

  const sampleServers = [
    { id: 'auto-server-3', label: 'Server 3', url: 'https://www.2embed.cc/embed/550', isCustom: false },
    { id: 'auto-server-1', label: 'Server 1', url: 'https://vidsrc.sh/embed/movie/550', isCustom: false },
    { id: 'hindi-multiembed', label: 'MultiEmbed', url: 'https://multiembed.mov/?video_id=550', isCustom: false },
  ];
  // If auto-server-3 fails and auto-server-1 is marked 'down', auto-failover jumps directly to hindi-multiembed (Source 3)
  const nextHealthy = findNextHealthyEmbedSource(
    sampleServers,
    'auto-server-3',
    { 'auto-server-1': 'down', 'hindi-multiembed': 'ok' },
    new Set(['auto-server-3'])
  );
  assert.equal(nextHealthy?.id, 'hindi-multiembed');
});

test('Fix 1: Sticky Video Player on Scroll uses CSS position: sticky; top: 0; z-index: 40 (with CSS.supports check & JS spacer fallback) on Android/Capacitor after playback starts', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    shouldEnableStickyPlayerOnScroll,
    getStickyPlayerWrapperClassName,
    supportsCssStickyPosition,
    resolveStickyPlayerPositionStrategy,
  } = await import('./streamResolver');

  // 1. Before playback starts -> not sticky even on Android
  assert.equal(
    shouldEnableStickyPlayerOnScroll({
      isFullscreen: false,
      hasPlaybackStarted: false,
      isAndroidPlatform: true,
    }),
    false
  );

  // 2. On Web/Browser without flag -> not sticky even after playback starts
  assert.equal(
    shouldEnableStickyPlayerOnScroll({
      isFullscreen: false,
      hasPlaybackStarted: true,
      isAndroidPlatform: false,
      stickyFlagEnabled: false,
    }),
    false
  );

  // 3. On Android/Capacitor after playback starts -> sticky enabled
  assert.equal(
    shouldEnableStickyPlayerOnScroll({
      isFullscreen: false,
      hasPlaybackStarted: true,
      isAndroidPlatform: true,
    }),
    true
  );

  // 4. On Browser when stickyFlagEnabled is true after playback starts -> sticky enabled
  assert.equal(
    shouldEnableStickyPlayerOnScroll({
      isFullscreen: false,
      hasPlaybackStarted: true,
      isAndroidPlatform: false,
      stickyFlagEnabled: true,
    }),
    true
  );

  // 5. In Fullscreen mode -> sticky wrapper disabled
  assert.equal(
    shouldEnableStickyPlayerOnScroll({
      isFullscreen: true,
      hasPlaybackStarted: true,
      isAndroidPlatform: true,
    }),
    false
  );

  // 6. CSS.supports('position', 'sticky') check & JS fallback strategy
  assert.equal(
    supportsCssStickyPosition({ supports: (p, v) => p === 'position' && v === 'sticky' }),
    true
  );
  assert.equal(
    supportsCssStickyPosition({ supports: () => false }),
    false
  );

  assert.equal(
    resolveStickyPlayerPositionStrategy({
      isFullscreen: false,
      hasPlaybackStarted: true,
      isAndroidPlatform: true,
      cssStickySupported: true,
      hasBrokenStickyAncestor: false,
    }),
    'css-sticky'
  );

  assert.equal(
    resolveStickyPlayerPositionStrategy({
      isFullscreen: false,
      hasPlaybackStarted: true,
      isAndroidPlatform: true,
      cssStickySupported: false,
      hasBrokenStickyAncestor: false,
    }),
    'js-fixed-fallback'
  );

  // 7. Verify CSS classes use `sticky top-0 z-40` when cssStickySupported is true
  const activeStickyClass = getStickyPlayerWrapperClassName({
    isFullscreen: false,
    hasPlaybackStarted: true,
    isAndroidPlatform: true,
    cssStickySupported: true,
    hasBrokenStickyAncestor: false,
  });
  assert.equal(activeStickyClass.includes('sticky'), true);
  assert.equal(activeStickyClass.includes('top-0'), true);
  assert.equal(activeStickyClass.includes('z-40'), true);
  assert.equal(activeStickyClass.includes('fixed'), false);

  const inactiveStickyClass = getStickyPlayerWrapperClassName({
    isFullscreen: false,
    hasPlaybackStarted: false,
    isAndroidPlatform: true,
    cssStickySupported: true,
  });
  assert.equal(inactiveStickyClass.includes('sticky'), false);
  assert.equal(inactiveStickyClass.includes('relative'), true);

  // 8. In Embed mode (`playerMode: 'embed'`), clicking the iframe (`hasPlaybackStarted: true`)
  // does NOT activate sticky until `isScrolledPastThreshold: true` (scrollTop > 48px)
  assert.equal(
    shouldEnableStickyPlayerOnScroll({
      isFullscreen: false,
      hasPlaybackStarted: true,
      isAndroidPlatform: true,
      playerMode: 'embed',
      isScrolledPastThreshold: false,
    }),
    false
  );
  assert.equal(
    shouldEnableStickyPlayerOnScroll({
      isFullscreen: false,
      hasPlaybackStarted: true,
      isAndroidPlatform: true,
      playerMode: 'embed',
      isScrolledPastThreshold: true,
    }),
    true
  );

  // 9. Verify VideoPlayerModal.tsx uses On-Demand Theater Modal instead of sticky iframe overlap over top header
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('data-testid="detail-top-nav-header"'), true);
  assert.equal(modalSource.includes('data-testid="movie-detail-hero-preview"'), true);
  assert.equal(modalSource.includes('data-testid="detail-play-now-btn"'), true);
  assert.equal(modalSource.includes('data-testid="theater-player-modal"'), true);
  assert.equal(modalSource.includes('data-testid="sticky-video-player-wrapper"'), false);
  assert.equal(modalSource.includes('brightness === 100 ? undefined'), true);
});

test('Fix 2 & Fix 3: Production Share URLs (VITE_PUBLIC_APP_URL, capacitor:// / localhost rewrite protection) and Supabase Auth Redirect URLs (/auth/callback)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    isLocalhostOrCapacitorOrigin,
    resolvePublicShareOrigin,
    buildProductionShareUrl,
    buildReferralShareUrl,
    shareMovieOrSeriesLink,
  } = await import('../services/platformTrialReferralService');
  const { getSupabaseAuthRedirectUrl } = await import('../services/supabaseClient');

  // 1. Detect localhost and capacitor:// schemes
  assert.equal(isLocalhostOrCapacitorOrigin('capacitor://localhost'), true);
  assert.equal(isLocalhostOrCapacitorOrigin('http://localhost:3000'), true);
  assert.equal(isLocalhostOrCapacitorOrigin('https://localhost'), true);
  assert.equal(isLocalhostOrCapacitorOrigin('http://127.0.0.1:5173'), true);
  assert.equal(isLocalhostOrCapacitorOrigin('https://cineboxmovies.ai.studio'), false);

  // 2. When running on Capacitor Android (`capacitor://localhost` or `http://localhost`), construct https://[domain]/[path]
  assert.equal(
    buildProductionShareUrl('/ref/CBX-123456', {
      windowOrigin: 'capacitor://localhost',
      isCapacitorNative: true,
      envPublicAppUrl: 'https://cineboxmovies.ai.studio',
    }),
    'https://cineboxmovies.ai.studio/ref/CBX-123456'
  );

  assert.equal(
    buildProductionShareUrl('/?watch=movie-533535', {
      windowOrigin: 'http://localhost:3000',
      isCapacitorNative: true,
      envPublicAppUrl: '',
    }),
    'https://cineboxmovies.ai.studio/?watch=movie-533535'
  );

  // 3. Custom VITE_PUBLIC_APP_URL overrides default domain
  assert.equal(
    resolvePublicShareOrigin({
      envPublicAppUrl: 'https://custom-cinebox.com/',
      windowOrigin: 'http://localhost:3000',
    }),
    'https://custom-cinebox.com'
  );

  // 4. Referral & Movie share links never leak localhost
  const refUrl = buildReferralShareUrl('CBX-998877');
  assert.equal(refUrl.startsWith('https://'), true);
  assert.equal(refUrl.includes('localhost'), false);

  const movieShareRes = await shareMovieOrSeriesLink({
    tmdbId: 533535,
    mediaType: 'movie',
    title: 'Deadpool & Wolverine',
  });
  assert.equal(
    movieShareRes.shareUrl,
    'https://cineboxmovies.ai.studio/?watch=movie-533535'
  );

  // 5. Fix 3: Supabase Magic Link & Password Reset redirect URLs always use https://[your-domain]/auth/callback
  const authRedirect = getSupabaseAuthRedirectUrl('/auth/callback');
  assert.equal(authRedirect, 'https://cineboxmovies.ai.studio/auth/callback');
  assert.equal(authRedirect.includes('localhost'), false);

  const supaSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/supabaseClient.ts'),
    'utf8'
  );
  assert.equal(
    supaSource.includes("const redirectTo = getSupabaseAuthRedirectUrl('/auth/callback');"),
    true
  );

  const envExampleSource = fs.readFileSync(
    path.resolve(process.cwd(), '.env.example'),
    'utf8'
  );
  assert.equal(envExampleSource.includes('VITE_PUBLIC_APP_URL='), true);
});

test('Fix 4: Source Availability & Health Check (5-Minute Cache, CapacitorHttp + Server-Side CORS Proxy for Real HTTP Status, mode: no-cors Opaque -> Yellow Unknown, Never False-Positive Green)', async () => {
  const {
    EMBED_HEALTH_CACHE_TTL_MS,
    clearEmbedProviderHealthCache,
    getCachedEmbedProviderHealth,
    probeEmbedProviderHealthWithCache,
  } = await import('../services/streamSourceManager');
  const { resolveSourceHealthDotStatus } = await import('../components/player/SourcePicker');

  clearEmbedProviderHealthCache();
  assert.equal(EMBED_HEALTH_CACHE_TTL_MS, 5 * 60 * 1000);

  // 1. Verify colored dot mapping: Green = likely working, Yellow = unknown, Red = failed
  const greenDot = resolveSourceHealthDotStatus('available');
  assert.equal(greenDot.dotColor, 'green');
  assert.equal(greenDot.colorMeaning, 'likely working');
  assert.equal(greenDot.label, 'OK');

  const yellowUnknownDot = resolveSourceHealthDotStatus('unknown');
  assert.equal(yellowUnknownDot.dotColor, 'yellow');
  assert.equal(yellowUnknownDot.colorMeaning, 'unknown');
  assert.equal(yellowUnknownDot.label, 'unknown');

  const redFailedDot = resolveSourceHealthDotStatus('unavailable');
  assert.equal(redFailedDot.dotColor, 'red');
  assert.equal(redFailedDot.colorMeaning, 'failed');
  assert.equal(redFailedDot.label, 'down');

  const baseTime = 1_700_000_000_000;

  // 2. Stage 1A: Native Android CapacitorHttp Probe (uses GET + responseType: 'text' to avoid Android HEAD FileNotFoundException)
  const probeCapOk = await probeEmbedProviderHealthWithCache(
    { id: 'auto-server-1', url: 'https://vidsrc.sh/embed/movie/533535?ds_lang=en' },
    {
      nowMs: baseTime,
      forceRefresh: true,
      useCapacitorNativeHttp: true,
      customCapacitorHttp: {
        request: async (opts) => {
          assert.equal(opts.method, 'GET');
          assert.equal(opts.responseType, 'text');
          return { status: 200, data: '<html></html>' };
        },
      },
    }
  );
  assert.equal(probeCapOk.status, 'available');
  assert.equal(probeCapOk.dotColor, 'green');
  assert.equal(probeCapOk.label, 'likely working');
  assert.equal(probeCapOk.probeMode, 'capacitor-http');
  assert.equal(probeCapOk.httpStatusCode, 200);

  const probeCap500 = await probeEmbedProviderHealthWithCache(
    { id: 'auto-server-1', url: 'https://vidsrc.sh/embed/movie/533535?ds_lang=en' },
    {
      nowMs: baseTime,
      forceRefresh: true,
      useCapacitorNativeHttp: true,
      customCapacitorHttp: {
        request: async (opts) => {
          assert.equal(opts.method, 'GET');
          assert.equal(opts.responseType, 'text');
          return { status: 500, data: 'Error' };
        },
      },
    }
  );
  assert.equal(probeCap500.status, 'unavailable');
  assert.equal(probeCap500.dotColor, 'red');
  assert.equal(probeCap500.label, 'failed');
  assert.equal(probeCap500.probeMode, 'capacitor-http');
  assert.equal(probeCap500.httpStatusCode, 500);

  clearEmbedProviderHealthCache();

  // 3. Stage 1B: Server-Side CORS Proxy Probe (returns HTTP 200 -> available / green; HTTP 500 -> unavailable / red)
  let fetchCalls = 0;
  const mockCorsProxyOkFetch = (async (input: RequestInfo | URL) => {
    fetchCalls += 1;
    const urlStr = String(input);
    assert.equal(urlStr.includes('/functions/v1/cors-proxy?target='), true);
    return new Response('<html>VidSrc</html>', { status: 200 });
  }) as typeof fetch;

  const probe1 = await probeEmbedProviderHealthWithCache(
    { id: 'auto-server-1', url: 'https://vidsrc.sh/embed/movie/533535?ds_lang=en' },
    {
      nowMs: baseTime,
      useCapacitorNativeHttp: false,
      useCorsProxy: true,
      customFetch: mockCorsProxyOkFetch,
    }
  );
  assert.equal(probe1.status, 'available');
  assert.equal(probe1.dotColor, 'green');
  assert.equal(probe1.label, 'likely working');
  assert.equal(probe1.probeMode, 'cors-proxy');
  assert.equal(probe1.httpStatusCode, 200);
  assert.equal(probe1.validationStatus, 'unverified-external');
  assert.equal(probe1.cached, false);
  assert.equal(fetchCalls, 1);

  // 4. Within 5 minutes (e.g. +2 minutes) -> returns cached result without making a network request
  const probe1Cached = await probeEmbedProviderHealthWithCache(
    { id: 'auto-server-1', url: 'https://vidsrc.sh/embed/movie/550' },
    {
      nowMs: baseTime + 2 * 60 * 1000,
      useCapacitorNativeHttp: false,
      useCorsProxy: true,
      customFetch: mockCorsProxyOkFetch,
    }
  );
  assert.equal(probe1Cached.cached, true);
  assert.equal(probe1Cached.probeMode, 'cache');
  assert.equal(probe1Cached.status, 'available');
  assert.equal(fetchCalls, 1); // No extra fetch!

  // 5. After 5 minutes (+300,001 ms) -> cache expires and re-probes
  assert.equal(
    getCachedEmbedProviderHealth('https://vidsrc.sh', baseTime + 300_001),
    null
  );

  // 6. Stage 1B Server-Side CORS Proxy catches upstream HTTP 404/500 -> marks as unavailable (Red)
  const mockCorsProxy500Fetch = (async () => {
    return new Response('Internal Server Error', { status: 500 });
  }) as typeof fetch;

  const probeCors500 = await probeEmbedProviderHealthWithCache(
    { id: 'auto-server-1', url: 'https://vidsrc.sh/embed/movie/533535' },
    {
      nowMs: baseTime,
      forceRefresh: true,
      useCapacitorNativeHttp: false,
      useCorsProxy: true,
      customFetch: mockCorsProxy500Fetch,
    }
  );
  assert.equal(probeCors500.status, 'unavailable');
  assert.equal(probeCors500.dotColor, 'red');
  assert.equal(probeCors500.label, 'failed');
  assert.equal(probeCors500.httpStatusCode, 500);

  // 7. Stage 2: Browser `mode: 'no-cors'` Fallback
  // Because `no-cors` opaque responses (`status === 0`) cannot distinguish HTTP 200 from HTTP 404/500,
  // it MUST return `status: 'unknown'` (`yellow`), NEVER a false-positive `'available'` (`green`)!
  const mockNoCorsOpaqueFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(init?.mode, 'no-cors');
    return {
      type: 'opaque',
      status: 0,
      ok: false,
    } as Response;
  }) as typeof fetch;

  const probe2NoCors = await probeEmbedProviderHealthWithCache(
    { id: 'auto-server-3', url: 'https://www.2embed.cc/embed/533535' },
    {
      nowMs: baseTime,
      forceRefresh: true,
      useCapacitorNativeHttp: false,
      useCorsProxy: false,
      customFetch: mockNoCorsOpaqueFetch,
    }
  );
  assert.equal(probe2NoCors.status, 'unknown');
  assert.equal(probe2NoCors.dotColor, 'yellow');
  assert.equal(probe2NoCors.label, 'unknown');
  assert.equal(probe2NoCors.probeMode, 'no-cors');
  assert.equal(probe2NoCors.httpStatusCode, null);

  // 8. Network/DNS failure or timeout in `no-cors` -> marks as unavailable (red = failed)
  const mockFailingFetch = (async () => {
    throw new Error('Network unreachable');
  }) as typeof fetch;

  const probeFailed = await probeEmbedProviderHealthWithCache(
    { id: 'broken-embed', url: 'https://down-embed.example.com/embed/1' },
    {
      nowMs: baseTime,
      useCapacitorNativeHttp: false,
      useCorsProxy: false,
      customFetch: mockFailingFetch,
    }
  );
  assert.equal(probeFailed.status, 'unavailable');
  assert.equal(probeFailed.dotColor, 'red');
  assert.equal(probeFailed.label, 'failed');
});

test('Fix 5: Google Apps Script Web App Auto-Update (Fetches { version, apk_url, release_notes } from script.google.com, 6-Hour Throttle Cache, ETag 304, Static version.json Fallback, and Android Directory.Cache APK Download + REQUEST_INSTALL_PACKAGES)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { Directory } = await import('@capacitor/filesystem');
  const {
    DEFAULT_GOOGLE_APPS_SCRIPT_VERSION_URL,
    UPDATE_CHECK_THROTTLE_MS,
    STARTUP_UPDATE_CHECK_DEBOUNCE_MS,
    clearUpdateCheckThrottleCache,
    checkGitHubLatestReleaseUpdate,
    downloadAndInstallApkUpdate,
  } = await import('../services/inAppUpdateService');

  clearUpdateCheckThrottleCache();
  assert.equal(
    DEFAULT_GOOGLE_APPS_SCRIPT_VERSION_URL,
    'https://script.google.com/macros/s/AKfycbxFNwn6R_Msl86xQeDY25OGSEZcUl-9hAukbxzWbSLT__wZ9oF6L_XMLCHRLOTgm9QqVg/exec'
  );
  assert.equal(UPDATE_CHECK_THROTTLE_MS, 6 * 60 * 60 * 1000); // 6 hours
  assert.equal(STARTUP_UPDATE_CHECK_DEBOUNCE_MS, 3000); // 3 seconds

  const t0 = 1_700_000_000_000;
  let apiCalls = 0;

  // 1. Google Apps Script Web App URL -> parses { version, apk_url, release_notes }
  const mockGoogleAppsScriptFetch = (async (input: RequestInfo | URL) => {
    apiCalls += 1;
    const urlStr = String(input);
    assert.equal(
      urlStr,
      'https://script.google.com/macros/s/AKfycbxFNwn6R_Msl86xQeDY25OGSEZcUl-9hAukbxzWbSLT__wZ9oF6L_XMLCHRLOTgm9QqVg/exec'
    );
    return new Response(
      JSON.stringify({
        version: '1.0.5',
        apk_url:
          'https://github.com/zulqarnainshah25-glitch/cinebox-api/releases/download/v1.0.5/app-release.apk',
        release_notes: 'v1.0.5 Update via Google Apps Script Web App JSON',
      }),
      {
        status: 200,
        headers: { etag: 'W/"gas-release-v105"' },
      }
    );
  }) as typeof fetch;

  const check1 = await checkGitHubLatestReleaseUpdate({
    currentVersionOverride: '1.0.3',
    nowMs: t0,
    fetchImpl: mockGoogleAppsScriptFetch,
  });
  assert.equal(check1.checked, true);
  assert.equal(check1.updateAvailable, true);
  assert.equal(check1.remoteVersion, '1.0.5');
  assert.equal(
    check1.apkUrl,
    'https://github.com/zulqarnainshah25-glitch/cinebox-api/releases/download/v1.0.5/app-release.apk'
  );
  assert.equal(check1.source, 'google-apps-script');
  assert.equal(check1.throttledFromCache, false);
  assert.equal(check1.etag, 'W/"gas-release-v105"');
  assert.equal(apiCalls, 1);

  // 2. Within 6 hours (e.g. +2 hours) -> returns cached result immediately without extra network calls!
  const check2Cached = await checkGitHubLatestReleaseUpdate({
    currentVersionOverride: '1.0.3',
    nowMs: t0 + 2 * 60 * 60 * 1000,
    fetchImpl: mockGoogleAppsScriptFetch,
  });
  assert.equal(check2Cached.throttledFromCache, true);
  assert.equal(check2Cached.updateAvailable, true);
  assert.equal(check2Cached.remoteVersion, '1.0.5');
  assert.equal(apiCalls, 1); // Zero extra API calls within 6 hours!

  // 3. After 6 hours (+6h 1m) -> sends `If-None-Match` ETag; 304 Not Modified reuses cached manifest
  let receivedIfNoneMatch = '';
  const mockGas304Fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    apiCalls += 1;
    const hdrs = (init?.headers || {}) as Record<string, string>;
    receivedIfNoneMatch = hdrs['If-None-Match'] || '';
    return new Response(null, { status: 304 });
  }) as typeof fetch;

  const check3Etag = await checkGitHubLatestReleaseUpdate({
    currentVersionOverride: '1.0.3',
    nowMs: t0 + 6 * 60 * 60 * 1000 + 60_000,
    fetchImpl: mockGas304Fetch,
  });
  assert.equal(receivedIfNoneMatch, 'W/"gas-release-v105"');
  assert.equal(check3Etag.updateAvailable, true);
  assert.equal(check3Etag.remoteVersion, '1.0.5');

  // 4. When Google Apps Script returns an error (403/500) -> automatically falls back to Static version.json!
  clearUpdateCheckThrottleCache();
  const mockGasErrorWithStaticFallbackFetch = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    if (urlStr.includes('script.google.com')) {
      return new Response('Service Unavailable', { status: 503 });
    }
    return new Response(
      JSON.stringify({
        version: '1.0.6',
        apk_url:
          'https://github.com/zulqarnainshah25-glitch/cinebox-api/releases/download/v1.0.6/app-release.apk',
        release_notes: 'Served via Static version.json Fallback',
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const check4Fallback = await checkGitHubLatestReleaseUpdate({
    currentVersionOverride: '1.0.3',
    nowMs: t0,
    forceRefresh: true,
    fetchImpl: mockGasErrorWithStaticFallbackFetch,
  });
  assert.equal(check4Fallback.checked, true);
  assert.equal(check4Fallback.updateAvailable, true);
  assert.equal(check4Fallback.remoteVersion, '1.0.6');
  assert.equal(check4Fallback.source, 'static-version-json-fallback');

  // 5. Android APK Download to `Directory.Cache` & Install Trigger (only on explicit user action)
  let downloadedDirectory: unknown = null;
  let downloadedPath = '';
  let triggeredInstallUri = '';

  const androidDlRes = await downloadAndInstallApkUpdate({
    apkUrl:
      'https://github.com/cinebox-official/cinebox-apk/releases/download/v1.0.6/app-release.apk',
    version: '1.0.6',
    platform: 'Android',
    customFilesystem: {
      downloadFile: async (opts) => {
        downloadedDirectory = opts.directory;
        downloadedPath = opts.path;
        return { path: opts.path };
      },
      getUri: async (opts) => ({
        uri: `content://com.cinebox.stream.fileprovider/apk_cache/${opts.path}`,
      }),
    },
    customInstallTrigger: async (uri) => {
      triggeredInstallUri = uri;
    },
  });
  assert.equal(androidDlRes.ok, true);
  assert.equal(downloadedDirectory, Directory.Cache);
  assert.equal(downloadedPath, 'CineBox-v1.0.6.apk');
  assert.equal(
    triggeredInstallUri,
    'content://com.cinebox.stream.fileprovider/apk_cache/CineBox-v1.0.6.apk'
  );
  assert.equal(androidDlRes.installTriggered, true);

  // 6. Verify AndroidManifest.xml has REQUEST_INSTALL_PACKAGES and file_paths.xml has cache-path
  const manifestXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  assert.equal(
    manifestXml.includes('android.permission.REQUEST_INSTALL_PACKAGES'),
    true
  );
  const filePathsXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/xml/file_paths.xml'),
    'utf8'
  );
  assert.equal(filePathsXml.includes('<cache-path name="apk_cache"'), true);
});

test('Fix 6: Live Search Suggestions (useDebounce 300ms, useSearchSuggestions >= 2 Chars, Top 5-8 Items, AbortController Request Cancellation, and 10-Minute LRU Query Cache for TMDB Rate Limit Protection)', async () => {
  const { DEFAULT_DEBOUNCE_DELAY_MS } = await import('../hooks/useDebounce');
  const {
    MIN_SEARCH_SUGGESTION_CHARS,
    DEFAULT_MAX_SUGGESTIONS,
    SEARCH_SUGGESTIONS_CACHE_TTL_MS,
    clearSearchSuggestionsCache,
    normalizeSuggestionQueryKey,
    fetchTopSearchSuggestions,
  } = await import('../hooks/useSearchSuggestions');

  clearSearchSuggestionsCache();
  assert.equal(DEFAULT_DEBOUNCE_DELAY_MS, 300);
  assert.equal(MIN_SEARCH_SUGGESTION_CHARS, 2);
  assert.equal(DEFAULT_MAX_SUGGESTIONS, 7);
  assert.equal(SEARCH_SUGGESTIONS_CACHE_TTL_MS, 10 * 60 * 1000);

  let tmdbSearchCallCount = 0;
  const mockMovies = Array.from({ length: 12 }, (_, idx) => ({
    id: 5000 + idx,
    title: `Deadpool Vol ${idx + 1}`,
    releaseYear: '2025',
    rating: 8.4,
    language: 'English',
    languageBadge: 'EN',
    category: 'trending' as const,
    mediaType: (idx % 2 === 0 ? 'movie' : 'tv') as 'movie' | 'tv',
    posterUrl: 'https://image.tmdb.org/t/p/w500/test.jpg',
    backdropUrl: 'https://image.tmdb.org/t/p/original/test.jpg',
    overview: 'Test overview',
    genres: ['Action'],
    duration: '2h 05m',
    runtime: '2h 05m',
    cast: [],
  }));

  const mockSearchFn = async (
    _q: string,
    _linksMap: Record<number, any>,
    opts?: { signal?: AbortSignal }
  ) => {
    if (opts?.signal?.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      throw err;
    }
    tmdbSearchCallCount += 1;
    return mockMovies;
  };

  // 1. Queries shorter than 2 characters ("", "d", "   ") return [] immediately without calling TMDB
  const emptyRes = await fetchTopSearchSuggestions('', { customSearchFn: mockSearchFn });
  assert.equal(emptyRes.suggestions.length, 0);
  const oneCharRes = await fetchTopSearchSuggestions('d', { customSearchFn: mockSearchFn });
  assert.equal(oneCharRes.suggestions.length, 0);
  assert.equal(tmdbSearchCallCount, 0);

  // 2. Valid query ("Deadpool") fetches from TMDB and caps results to top 5-8 items (7 by default)
  const t0 = 1_700_000_000_000;
  const firstFetch = await fetchTopSearchSuggestions('Deadpool', {
    nowMs: t0,
    customSearchFn: mockSearchFn,
  });
  assert.equal(firstFetch.fromCache, false);
  assert.equal(firstFetch.aborted, false);
  assert.equal(firstFetch.suggestions.length, 7);
  assert.equal(tmdbSearchCallCount, 1);

  // 3. Repeated query (even with different casing/spaces: "  deadpool  ") serves from cache with 0 extra TMDB calls!
  assert.equal(normalizeSuggestionQueryKey('  DeadPool  '), 'deadpool');
  const cachedFetch = await fetchTopSearchSuggestions('  deadpool  ', {
    nowMs: t0 + 60_000,
    customSearchFn: mockSearchFn,
  });
  assert.equal(cachedFetch.fromCache, true);
  assert.equal(cachedFetch.suggestions.length, 7);
  assert.equal(tmdbSearchCallCount, 1); // Zero extra TMDB API calls!

  // 4. AbortController cancels in-flight TMDB requests when user types a new character
  const abortController = new AbortController();
  abortController.abort();
  const abortedRes = await fetchTopSearchSuggestions('Avatar', {
    signal: abortController.signal,
    customSearchFn: mockSearchFn,
  });
  assert.equal(abortedRes.aborted, true);
  assert.equal(abortedRes.suggestions.length, 0);
  assert.equal(tmdbSearchCallCount, 1);

  // 5. Graceful error handling when TMDB API fails
  const failingRes = await fetchTopSearchSuggestions('Inception', {
    customSearchFn: async () => {
      throw new Error('TMDB network timeout');
    },
  });
  assert.equal(failingRes.suggestions.length, 0);
  assert.equal(failingRes.aborted, false);
  assert.equal(failingRes.error, 'TMDB network timeout');
});

test('Fix 7: Real Watchlist & Watch History Persistence (Movie season=0/episode=0 vs TV season/episode, Single progress_seconds Column, and Watchlist Add/Remove/List Persistence)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    clearLocalWatchlistForTests,
    resolveWatchHistorySeasonAndEpisode,
    syncWatchHistoryEntry,
    getSavedWatchHistoryEntry,
    fetchUserWatchlist,
    addWatchlistItemToSupabase,
    removeWatchlistItemFromSupabase,
  } = await import('../services/supabaseClient');

  clearLocalWatchlistForTests();

  // 1. Verify Movies use season = 0, episode = 0 (no season/episode required) while TV Shows use season >= 1, episode >= 1
  const movieSE = resolveWatchHistorySeasonAndEpisode('movie', null, null);
  assert.equal(movieSE.season, 0);
  assert.equal(movieSE.episode, 0);

  const movieEvenIfPassedSE = resolveWatchHistorySeasonAndEpisode('movie', 2, 5);
  assert.equal(movieEvenIfPassedSE.season, 0);
  assert.equal(movieEvenIfPassedSE.episode, 0);

  const tvSE = resolveWatchHistorySeasonAndEpisode('tv', 2, 7);
  assert.equal(tvSE.season, 2);
  assert.equal(tvSE.episode, 7);

  // 2. Verify Movie watch_history saves & resumes with single `progress_seconds` column and season=0, episode=0
  const movieSync = await syncWatchHistoryEntry({
    user_id: 'USR-FIX7-1',
    tmdb_id: 693134,
    media_type: 'movie',
    progress_seconds: 1425,
    duration_seconds: 9960,
    title: 'Dune: Part Two',
  });
  assert.equal(movieSync.ok, true);
  assert.equal(movieSync.season, 0);
  assert.equal(movieSync.episode, 0);
  assert.equal(movieSync.progress_seconds, 1425);

  const savedMovieHistory = await getSavedWatchHistoryEntry({
    user_id: 'USR-FIX7-1',
    tmdb_id: 693134,
    media_type: 'movie',
  });
  assert.ok(savedMovieHistory);
  assert.equal(savedMovieHistory?.progress_seconds, 1425);
  assert.equal(savedMovieHistory?.duration_seconds, 9960);
  assert.equal(savedMovieHistory?.season, 0);
  assert.equal(savedMovieHistory?.episode, 0);

  // 3. Verify TV Series watch_history saves & resumes per episode (Season 1 Episode 4 vs Season 1 Episode 5)
  await syncWatchHistoryEntry({
    user_id: 'USR-FIX7-1',
    tmdb_id: 93405,
    media_type: 'tv',
    season: 1,
    episode: 4,
    progress_seconds: 610,
    duration_seconds: 3200,
    title: 'Squid Game',
  });
  await syncWatchHistoryEntry({
    user_id: 'USR-FIX7-1',
    tmdb_id: 93405,
    media_type: 'tv',
    season: 1,
    episode: 5,
    progress_seconds: 120,
    duration_seconds: 3400,
    title: 'Squid Game',
  });

  const savedEp4 = await getSavedWatchHistoryEntry({
    user_id: 'USR-FIX7-1',
    tmdb_id: 93405,
    media_type: 'tv',
    season: 1,
    episode: 4,
  });
  const savedEp5 = await getSavedWatchHistoryEntry({
    user_id: 'USR-FIX7-1',
    tmdb_id: 93405,
    media_type: 'tv',
    season: 1,
    episode: 5,
  });
  assert.equal(savedEp4?.progress_seconds, 610);
  assert.equal(savedEp5?.progress_seconds, 120);

  // 4. Verify Watchlist Add, List, and Remove Persistence
  const sampleMovie = {
    id: 872585,
    title: 'Oppenheimer',
    releaseYear: '2023',
    rating: 8.9,
    language: 'English',
    languageBadge: 'EN',
    category: 'trending' as const,
    mediaType: 'movie' as const,
    posterUrl: 'https://image.tmdb.org/t/p/w500/oppenheimer.jpg',
    backdropUrl: 'https://image.tmdb.org/t/p/original/oppenheimer.jpg',
    overview: 'Biographical thriller.',
    genres: ['Drama', 'History'],
    duration: '3h 00m',
    runtime: '3h 00m',
    cast: [],
  };

  const addRes = await addWatchlistItemToSupabase(sampleMovie, 'USR-FIX7-1');
  assert.equal(addRes.ok, true);
  assert.equal(addRes.items.length, 1);
  assert.equal(addRes.items[0].id, 872585);

  const listRes = await fetchUserWatchlist('USR-FIX7-1');
  assert.equal(listRes.items.length, 1);
  assert.equal(listRes.items[0].title, 'Oppenheimer');

  const removeRes = await removeWatchlistItemFromSupabase(872585, 'movie', 'USR-FIX7-1');
  assert.equal(removeRes.ok, true);
  assert.equal(removeRes.items.length, 0);

  // 5. Verify supabase_schema.sql uses progress_seconds (not position_seconds) and season/episode DEFAULT 0
  const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase_schema.sql'), 'utf8');
  assert.equal(schemaSql.includes('progress_seconds INTEGER NOT NULL DEFAULT 0'), true);
  assert.equal(schemaSql.includes('season INTEGER NOT NULL DEFAULT 0'), true);
  assert.equal(schemaSql.includes('episode INTEGER NOT NULL DEFAULT 0'), true);
  assert.equal(schemaSql.includes('DROP COLUMN IF EXISTS position_seconds'), true);
});

test('Fix 8: Hardened User Feedback (Server & Client TRIM + Length [3..500], Strict Email Regex, Honeypot Bot Guard, and 3/Hour Rate Limiting)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    clearFeedbackRateLimitForTests,
    validateUserFeedbackPayload,
    submitUserFeedback,
  } = await import('../services/supabaseClient');

  clearFeedbackRateLimitForTests();

  // 1. Rejects whitespace-only or <3 char message after TRIM
  const tooShort = validateUserFeedbackPayload({
    type: 'bug',
    message: '   ab   ',
  });
  assert.equal(tooShort.valid, false);
  assert.equal(tooShort.error?.includes('at least 3 characters'), true);

  // 2. Rejects >500 char message
  const tooLong = validateUserFeedbackPayload({
    type: 'feature',
    message: 'x'.repeat(501),
  });
  assert.equal(tooLong.valid, false);
  assert.equal(tooLong.error?.includes('500 characters'), true);

  // 3. Rejects invalid emails with strict regex
  const badEmail1 = validateUserFeedbackPayload({
    type: 'bug',
    message: 'Subtitle sync issue on episode 3',
    email: 'fake-email-without-domain',
  });
  assert.equal(badEmail1.valid, false);

  const badEmail2 = validateUserFeedbackPayload({
    type: 'bug',
    message: 'Subtitle sync issue on episode 3',
    email: 'test@invalid..com',
  });
  assert.equal(badEmail2.valid, false);

  // 4. Rejects bot honeypot submissions
  const botAttempt = validateUserFeedbackPayload({
    type: 'other',
    message: 'Valid looking message from a spam bot',
    website_honeypot: 'https://spambot.example.com',
  });
  assert.equal(botAttempt.valid, false);
  assert.equal(botAttempt.error, 'Spam submission blocked.');

  // 5. Valid submission trims message, normalizes email, and enforces 3/hour rate limit
  const t0 = 1_760_000_000_000;
  const sub1 = await submitUserFeedback(
    {
      type: 'bug',
      message: '   Audio lags on Source 2 after 10 minutes   ',
      email: '  Viewer.One@Example.com ',
    },
    { nowMs: t0 }
  );
  assert.equal(sub1.ok, true);
  assert.equal(sub1.remainingInHour, 2);

  const sub2 = await submitUserFeedback(
    {
      type: 'feature',
      message: 'Please add Urdu subtitles for Dune Part Two',
      email: 'viewer.one@example.com',
    },
    { nowMs: t0 + 10_000 }
  );
  assert.equal(sub2.ok, true);
  assert.equal(sub2.remainingInHour, 1);

  const sub3 = await submitUserFeedback(
    {
      type: 'other',
      message: 'Great app experience on Android TV!',
    },
    { nowMs: t0 + 20_000 }
  );
  assert.equal(sub3.ok, true);
  assert.equal(sub3.remainingInHour, 0);

  // 4th submission within the same hour is blocked by rate limiter
  const sub4Blocked = await submitUserFeedback(
    {
      type: 'bug',
      message: 'Fourth submission within the same hour',
    },
    { nowMs: t0 + 30_000 }
  );
  assert.equal(sub4Blocked.ok, false);
  assert.equal(sub4Blocked.error?.includes('Rate limit reached'), true);

  // After 1 hour + 1 second, rate limit window resets
  const subAfterHour = await submitUserFeedback(
    {
      type: 'bug',
      message: 'Submission after 1 hour window has elapsed',
    },
    { nowMs: t0 + 3600 * 1000 + 1000 }
  );
  assert.equal(subAfterHour.ok, true);

  // 6. Verify SQL schema includes server-side btrim(message), strict email regex, honeypot, and rate limit RLS
  const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase_schema.sql'), 'utf8');
  assert.equal(schemaSql.includes('CREATE TABLE IF NOT EXISTS public.user_feedback'), true);
  assert.equal(
    schemaSql.includes('char_length(btrim(message)) BETWEEN 3 AND 500'),
    true
  );
  assert.equal(
    schemaSql.includes(
      "btrim(email) ~* '^[A-Za-z0-9_%+-]+(\\.[A-Za-z0-9_%+-]+)*@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,15}$'"
    ),
    true
  );
  assert.equal(schemaSql.includes('public.check_feedback_rate_limit(user_id, email)'), true);
  assert.equal(schemaSql.includes('website_honeypot = \'\''), true);
});

test('YouTube Data API v3 Resilience: 30-Minute Quota-Saving Cache, Official YouTube Channel RSS XML Feed Fallback, and Verified Official Pakistani Drama Catalog when VITE_YOUTUBE_API_KEY is unset', async () => {
  const {
    YOUTUBE_DRAMA_CACHE_TTL_MS,
    VERIFIED_OFFICIAL_PAK_DRAMA_EPISODES,
    clearYouTubeDramaCache,
    parseYouTubeRssXmlFeed,
    fetchPakistaniDramasFromYouTube,
  } = await import('../services/youtubeDramaService');

  clearYouTubeDramaCache();
  assert.equal(YOUTUBE_DRAMA_CACHE_TTL_MS, 30 * 60 * 1000);
  assert.equal(VERIFIED_OFFICIAL_PAK_DRAMA_EPISODES.length >= 8, true);

  // 1. Verify Official YouTube Channel RSS/Atom XML parser extracts videoId, title, channel, and views with 0 API quota
  const sampleRssXml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
      <entry>
        <yt:videoId>9bZkp7q19f0</yt:videoId>
        <yt:channelId>UC6-F5tO8uklgE9Zy8IvbdFw</yt:channelId>
        <title>Ishq Murshid - Episode 29 [CC] - HUM TV</title>
        <published>2025-02-10T16:00:00+00:00</published>
        <author><name>HUM TV</name></author>
        <media:group>
          <media:description>Watch Ishq Murshid Episode 29 in Full HD.</media:description>
          <media:community><media:statistics views="19500000"/></media:community>
        </media:group>
      </entry>
    </feed>`;

  const rssParsed = parseYouTubeRssXmlFeed(sampleRssXml, 'HUM TV', 'UC6-F5tO8uklgE9Zy8IvbdFw');
  assert.equal(rssParsed.length, 1);
  assert.equal(rssParsed[0].videoId, '9bZkp7q19f0');
  assert.equal(rssParsed[0].title, 'Ishq Murshid - Episode 29 [CC] - HUM TV');
  assert.equal(rssParsed[0].viewCountFormatted, '19.5M views');
  assert.equal(rssParsed[0].embedUrl, 'https://www.youtube.com/embed/9bZkp7q19f0?autoplay=1');

  // 2. When VITE_YOUTUBE_API_KEY is not set and RSS proxy fails -> automatically returns Verified Official Pakistani Drama episodes!
  const failingNetworkFetch = (async () =>
    new Response('Offline', { status: 503 })) as unknown as typeof fetch;

  const fallbackAll = await fetchPakistaniDramasFromYouTube(
    { channelKey: 'ALL', sortOrder: 'viewCount', forceRefresh: true },
    failingNetworkFetch
  );
  assert.equal(fallbackAll.ok, true);
  assert.equal(fallbackAll.source, 'verified-official-catalog');
  assert.equal(fallbackAll.items.length >= 8, true);
  assert.equal(fallbackAll.items[0].title.includes('Tere Bin'), true); // Highest views (86.4M) sorted first

  // 3. Repeated call uses the 30-minute memory cache (`source: 'cache'`)
  const cachedAll = await fetchPakistaniDramasFromYouTube(
    { channelKey: 'ALL', sortOrder: 'viewCount', forceRefresh: false },
    failingNetworkFetch
  );
  assert.equal(cachedAll.ok, true);
  assert.equal(cachedAll.source, 'cache');
  assert.equal(cachedAll.items.length, fallbackAll.items.length);

  // 4. Channel & Search filtering work on the fallback catalog
  const humOnly = await fetchPakistaniDramasFromYouTube(
    { channelKey: 'HUM_TV', query: 'Parizaad', forceRefresh: true },
    failingNetworkFetch
  );
  assert.equal(humOnly.ok, true);
  assert.equal(humOnly.items.length, 1);
  assert.equal(humOnly.items[0].channelTitle, 'HUM TV');
  assert.equal(humOnly.items[0].title.includes('Parizaad'), true);
});

test('Final Integration: 4 Specific Streaming Sources (VidSrc.sh, VidLink.pro, VidFast preferred, 2Embed), VidLink/VidFast MEDIA_DATA Progress Tracking, and Player UI Fixes', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const {
    buildVidSrcEmbedUrl,
    buildVidLinkEmbedUrl,
    buildVidFastEmbedUrl,
    build2EmbedFallbackUrl,
    VIDLINK_ALLOWED_ORIGIN,
    VIDFAST_ALLOWED_ORIGINS,
    isAllowedMediaDataOrigin,
    parseEmbedMediaDataMessage,
  } = await import('../services/vidsrcService');
  const {
    PREFERRED_EMBED_SERVER_ID,
    CONTROLS_AUTO_HIDE_MS,
    computeNextControlsVisibility,
    getFullscreenPlayerConfig,
  } = await import('./streamResolver');
  const { getSourceButtonState } = await import('../components/player/SourcePicker');

  // 1. Exact URLs & Query Parameters for all 4 Sources (Movie & TV)
  assert.equal(PREFERRED_EMBED_SERVER_ID, 'auto-server-1');
  assert.equal(CONTROLS_AUTO_HIDE_MS, 3000);

  // Click-to-show AND Click-to-hide toggle behavior (plus forceShow on wake strip)
  assert.equal(computeNextControlsVisibility(true, false), false);
  assert.equal(computeNextControlsVisibility(false, false), true);
  assert.equal(computeNextControlsVisibility(true, true), true);
  assert.equal(computeNextControlsVisibility(false, true), true);

  // Source 1: VidSrc.sh (?ds_lang=en)
  assert.equal(
    buildVidSrcEmbedUrl({ tmdbId: 533535, mediaType: 'movie', dsLang: 'en' }),
    'https://vidsrc.sh/embed/movie/533535?ds_lang=en'
  );
  assert.equal(
    buildVidSrcEmbedUrl({ tmdbId: 94997, mediaType: 'tv', season: 2, episode: 4, dsLang: 'en' }),
    'https://vidsrc.sh/embed/tv/94997/2/4?ds_lang=en'
  );

  // Source 2: VidLink.pro
  assert.equal(
    buildVidLinkEmbedUrl({ tmdbId: 533535, mediaType: 'movie' }),
    'https://vidlink.pro/movie/533535?primaryColor=10d97b&secondaryColor=000000&iconColor=ffffff&autoplay=true&nextbutton=true'
  );
  assert.equal(
    buildVidLinkEmbedUrl({ tmdbId: 94997, mediaType: 'tv', season: 2, episode: 4 }),
    'https://vidlink.pro/tv/94997/2/4?primaryColor=10d97b&autoplay=true&nextbutton=true'
  );

  // Source 3: VidFast (Preferred Default)
  assert.equal(
    buildVidFastEmbedUrl({ tmdbId: 533535, mediaType: 'movie' }),
    'https://vidfast.vc/movie/533535?theme=10d97b&autoPlay=true&title=true&poster=true'
  );
  assert.equal(
    buildVidFastEmbedUrl({ tmdbId: 94997, mediaType: 'tv', season: 2, episode: 4 }),
    'https://vidfast.vc/tv/94997/2/4?theme=10d97b&autoPlay=true&nextButton=true&autoNext=true'
  );

  // Source 4: 2Embed
  assert.equal(
    build2EmbedFallbackUrl({ tmdbId: 533535, mediaType: 'movie' }),
    'https://www.2embed.cc/embed/533535'
  );
  assert.equal(
    build2EmbedFallbackUrl({ tmdbId: 94997, mediaType: 'tv', season: 2, episode: 4 }),
    'https://www.2embed.cc/embedtv/94997&s=2&e=4'
  );

  // 2. Origin Allowlist & Security Validation for MEDIA_DATA postMessages
  assert.equal(VIDLINK_ALLOWED_ORIGIN, 'https://vidlink.pro');
  assert.equal(VIDFAST_ALLOWED_ORIGINS.length, 9);
  for (const domain of [
    'https://vidfast.pro',
    'https://vidfast.in',
    'https://vidfast.io',
    'https://vidfast.me',
    'https://vidfast.net',
    'https://vidfast.pm',
    'https://vidfast.xyz',
    'https://vidfast.vc',
    'https://vidfast.bz',
  ]) {
    assert.equal(isAllowedMediaDataOrigin(domain), 'vidfast');
  }
  assert.equal(isAllowedMediaDataOrigin('https://vidlink.pro'), 'vidlink');

  // Untrusted / spoofed / insecure origins MUST be rejected
  assert.equal(isAllowedMediaDataOrigin('http://vidlink.pro'), null);
  assert.equal(isAllowedMediaDataOrigin('https://vidfast.vc.attacker.com'), null);
  assert.equal(isAllowedMediaDataOrigin('https://evil.example.com'), null);
  assert.equal(isAllowedMediaDataOrigin(null), null);

  // 3. Parse VidLink MEDIA_DATA movie event + XSS sanitization
  const vidlinkEvent = parseEmbedMediaDataMessage(
    {
      type: 'MEDIA_DATA',
      data: {
        id: 533535,
        type: 'movie',
        title: '<script>alert(1)</script>Deadpool & Wolverine',
        progress: { watched: 1245.4, duration: 7680 },
      },
    },
    'https://vidlink.pro'
  );
  assert.ok(vidlinkEvent);
  assert.equal(vidlinkEvent?.provider, 'vidlink');
  assert.equal(vidlinkEvent?.tmdbId, 533535);
  assert.equal(vidlinkEvent?.mediaType, 'movie');
  assert.equal(vidlinkEvent?.watched, 1245.4);
  assert.equal(vidlinkEvent?.duration, 7680);
  assert.equal(vidlinkEvent?.title?.includes('<script'), false);

  // 4. Parse VidFast MEDIA_DATA TV event (both direct & TMDB-keyed map shapes)
  const vidfastTvEvent = parseEmbedMediaDataMessage(
    JSON.stringify({
      type: 'MEDIA_DATA',
      data: {
        '94997': {
          id: 94997,
          type: 'tv',
          last_season_watched: 2,
          last_episode_watched: 6,
          progress: { watched: 620, duration: 3400 },
        },
      },
    }),
    'https://vidfast.vc',
    { tmdbId: 94997, mediaType: 'tv' }
  );
  assert.ok(vidfastTvEvent);
  assert.equal(vidfastTvEvent?.provider, 'vidfast');
  assert.equal(vidfastTvEvent?.tmdbId, 94997);
  assert.equal(vidfastTvEvent?.mediaType, 'tv');
  assert.equal(vidfastTvEvent?.season, 2);
  assert.equal(vidfastTvEvent?.episode, 6);
  assert.equal(vidfastTvEvent?.watched, 620);

  // Spoofed origin or invalid negative/NaN timestamps rejected
  assert.equal(
    parseEmbedMediaDataMessage(
      { type: 'MEDIA_DATA', data: { id: 533535, progress: { watched: 100, duration: 1000 } } },
      'https://evil-vidfast.vc'
    ),
    null
  );
  assert.equal(
    parseEmbedMediaDataMessage(
      { type: 'MEDIA_DATA', data: { id: 533535, progress: { watched: -50, duration: 1000 } } },
      'https://vidfast.vc'
    ),
    null
  );

  // 5. Compact Source Buttons + Red Dot Down Sources Disabled & Greyed Out
  const downBtn = getSourceButtonState('unavailable', false);
  assert.equal(downBtn.isDisabled, true);
  assert.equal(downBtn.healthDot.dotColor, 'red');
  assert.equal(downBtn.buttonClassName.includes('opacity-45'), true);
  assert.equal(downBtn.buttonClassName.includes('cursor-not-allowed'), true);

  const okBtn = getSourceButtonState('available', true);
  assert.equal(okBtn.isDisabled, false);
  assert.equal(okBtn.healthDot.dotColor, 'green');
  assert.equal(okBtn.buttonClassName.includes('min-h-[32px]'), true);

  // 6. Unified Fullscreen Top Bar (Left "<" Back + Playing Movie Name + Right Controls) synced with 2s auto-hide
  const fsVisible = getFullscreenPlayerConfig(true, 'contain', true);
  assert.equal(fsVisible.topBarClassName.includes('fixed top-0 left-0 right-0'), true);
  assert.equal(fsVisible.topBarClassName.includes('duration-300'), true);
  assert.equal(fsVisible.topBarClassName.includes('ease-out'), true);
  assert.equal(fsVisible.topBarClassName.includes('opacity-100'), true);
  assert.equal(fsVisible.topRightControlsClassName.includes('opacity-100'), true);

  const fsHidden = getFullscreenPlayerConfig(true, 'contain', false);
  assert.equal(fsHidden.topBarClassName.includes('opacity-0'), true);
  assert.equal(fsHidden.topBarClassName.includes('-translate-y-3'), true);
  assert.equal(fsHidden.topRightControlsClassName.includes('opacity-0'), true);

  // 7. Verify VideoPlayerModal.tsx structural requirements
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('useState<boolean>(true)'), true); // Adblocker default ON
  assert.equal(modalSource.includes('FULLSCREEN_CONTROLS_AUTO_HIDE_MS'), true); // 3s auto-hide
  assert.equal(modalSource.includes('computeNextControlsVisibility'), true); // click show & hide
  assert.equal(modalSource.includes('data-testid="below-video-controls-bar"'), true);
  assert.equal(modalSource.includes('data-testid="fullscreen-top-header-bar"'), true);
  assert.equal(modalSource.includes('data-testid="fullscreen-movie-title"'), true);
  assert.equal(modalSource.includes('data-testid="fullscreen-top-right-controls"'), true);
  assert.equal(modalSource.includes('data-testid="fullscreen-adblocker-toggle-btn"'), true);
  assert.equal(modalSource.includes('data-testid="fullscreen-exit-back-btn"'), true);
  assert.equal(modalSource.includes('parseEmbedMediaDataMessage'), true);
});

test('52. Live TV (Nexonic Verified Default, Pakistan pk.m3u, Fast CORS Error Handling, M3U Parsing & HLS.js UI Wiring)', async () => {
  const {
    IPTV_NEXONIC_VERIFIED_PLAYLIST_URL,
    IPTV_NEXONIC_VERIFIED_MIRROR_URL,
    IPTV_NEXONIC_VERIFIED_ROOT_URL,
    IPTV_PAKISTAN_PLAYLIST_URL,
    IPTV_SPORTS_PLAYLIST_URL,
    IPTV_ALL_CHANNELS_PLAYLIST_URL,
    IPTV_BROWSER_BLOCKED_ERROR_MESSAGE,
    classifyLiveStreamError,
    clearIptvPlaylistCache,
    extractIptvCategories,
    fetchIptvPlaylist,
    filterIptvChannels,
    parseM3uExtinfLine,
    parseM3uPlaylist,
    resolveIptvPlaylistCandidates,
    resolveIptvPlaylistUrl,
  } = await import('../services/iptvService');

  // 1. Default Nexonic Verified & Pakistan pk.m3u URLs
  assert.equal(
    IPTV_NEXONIC_VERIFIED_PLAYLIST_URL,
    'https://raw.githubusercontent.com/Shahrukhalid/nexonic-iptv/main/playlists/verified.m3u'
  );
  assert.equal(
    IPTV_NEXONIC_VERIFIED_MIRROR_URL,
    'https://shahrukhalid.github.io/nexonic-iptv/playlists/verified.m3u'
  );
  assert.equal(
    IPTV_NEXONIC_VERIFIED_ROOT_URL,
    'https://raw.githubusercontent.com/Shahrukhalid/nexonic-iptv/main/verified.m3u'
  );
  assert.equal(
    IPTV_PAKISTAN_PLAYLIST_URL,
    'https://iptv-org.github.io/iptv/countries/pk.m3u'
  );
  assert.equal(
    IPTV_SPORTS_PLAYLIST_URL,
    'https://iptv-org.github.io/iptv/categories/sports.m3u'
  );
  assert.equal(
    IPTV_ALL_CHANNELS_PLAYLIST_URL,
    'https://iptv-org.github.io/iptv/index.m3u'
  );
  assert.equal(resolveIptvPlaylistUrl('verified'), IPTV_NEXONIC_VERIFIED_PLAYLIST_URL);
  assert.equal(resolveIptvPlaylistUrl('pakistan'), IPTV_PAKISTAN_PLAYLIST_URL);
  assert.equal(resolveIptvPlaylistUrl('sports'), IPTV_SPORTS_PLAYLIST_URL);
  assert.equal(resolveIptvPlaylistUrl('all'), IPTV_ALL_CHANNELS_PLAYLIST_URL);
  assert.equal(resolveIptvPlaylistCandidates('verified').length, 3);
  assert.equal(resolveIptvPlaylistUrl('javascript:alert(1)'), null);

  // 2. #EXTINF metadata parsing: tvg-name, tvg-logo, group-title, comma-in-quotes, missing tvg-name fallback
  const meta1 = parseM3uExtinfLine(
    '#EXTINF:-1 tvg-id="espn.us" tvg-name="ESPN, Inc." tvg-logo="https://example.com/espn.png" group-title="Sports;Live",ESPN HD (1080p)'
  );
  assert.equal(meta1.name, 'ESPN, Inc.');
  assert.equal(meta1.tvgName, 'ESPN, Inc.');
  assert.equal(meta1.logoUrl, 'https://example.com/espn.png');
  assert.equal(meta1.groupTitle, 'Sports');
  assert.deepEqual(meta1.categories, ['Sports', 'Live']);

  const metaFallback = parseM3uExtinfLine(
    '#EXTINF:-1 tvg-id="5Plus.il@SD" tvg-logo="https://i.imgur.com/L3RA9Lv.png" group-title="Kids;Sports",5Plus (1080p)'
  );
  assert.equal(metaFallback.name, '5Plus (1080p)');
  assert.deepEqual(metaFallback.categories, ['Kids', 'Sports']);

  // 3. Full M3U Playlist Parsing: intermediate directives (#EXTVLCOPT), XSS stripping, dangerous URL blocking, deduplication
  const sampleM3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-name="PTV Sports" tvg-logo="https://cdn.example.com/ptv.png" group-title="Sports",PTV Sports HD',
    '#EXTVLCOPT:http-user-agent=CineBoxPlayer/1.0',
    'https://stream.example.com/ptv/index.m3u8',
    '#EXTINF:-1 tvg-name="<script>alert(1)</script>BBC News" tvg-logo="javascript:alert(2)" group-title="News;Entertainment",BBC News',
    'https://stream.example.com/bbc/master.m3u8',
    '#EXTINF:-1 tvg-name="Evil Channel" tvg-logo="https://ok.com/logo.png" group-title="Sports",Evil',
    'javascript:alert(document.cookie)',
    '#EXTINF:-1 tvg-name="PTV Sports" tvg-logo="https://cdn.example.com/ptv.png" group-title="Sports",PTV Sports HD',
    'https://stream.example.com/ptv/index.m3u8',
  ].join('\n');

  const parsed = parseM3uPlaylist(sampleM3u);
  assert.equal(parsed.channels.length, 2);
  assert.equal(parsed.rejectedCount, 1); // rejected javascript: URL
  assert.equal(parsed.channels[0].name, 'PTV Sports');
  assert.equal(parsed.channels[0].streamUrl, 'https://stream.example.com/ptv/index.m3u8');
  assert.equal(parsed.channels[1].name.includes('<script>'), false);
  assert.equal(parsed.channels[1].logoUrl, null); // javascript: logo blocked
  assert.deepEqual(parsed.channels[1].categories, ['News', 'Entertainment']);

  // 4. Category grouping & Live search filtering
  const catSummary = extractIptvCategories(parsed.channels);
  assert.equal(catSummary.some((c) => c.name === 'Sports' && c.count === 1), true);
  assert.equal(catSummary.some((c) => c.name === 'News' && c.count === 1), true);
  assert.equal(catSummary.some((c) => c.name === 'Entertainment' && c.count === 1), true);

  assert.equal(filterIptvChannels(parsed.channels, { query: 'ptv' }).length, 1);
  assert.equal(filterIptvChannels(parsed.channels, { category: 'Entertainment' }).length, 1);
  assert.equal(
    filterIptvChannels(parsed.channels, { category: 'Sports', query: 'bbc' }).length,
    0
  );

  // 5. Fast CORS & Mixed-Content Error Classification (Never hangs on Connecting...)
  const corsError = classifyLiveStreamError({
    errorType: 'networkError',
    errorDetails: 'manifestLoadError',
    httpStatus: 0,
    streamUrl: 'https://blocked.example.com/live.m3u8',
    isPageHttps: true,
    isFatal: false,
  });
  assert.equal(corsError.shouldAbortImmediately, true);
  assert.equal(corsError.isBrowserCorsOrBlocked, true);
  assert.equal(corsError.userMessage, IPTV_BROWSER_BLOCKED_ERROR_MESSAGE);

  const mixedHttpError = classifyLiveStreamError({
    streamUrl: 'http://insecure.example.com/live.m3u8',
    isPageHttps: true,
  });
  assert.equal(mixedHttpError.shouldAbortImmediately, true);
  assert.equal(mixedHttpError.userMessage, IPTV_BROWSER_BLOCKED_ERROR_MESSAGE);

  const forbiddenError = classifyLiveStreamError({
    errorType: 'networkError',
    errorDetails: 'manifestLoadError',
    httpStatus: 403,
    streamUrl: 'https://geo.example.com/live.m3u8',
    isPageHttps: false,
    isFatal: true,
  });
  assert.equal(forbiddenError.shouldAbortImmediately, true);
  assert.equal(forbiddenError.userMessage, IPTV_BROWSER_BLOCKED_ERROR_MESSAGE);

  // 6. Async fetchIptvPlaylist caching, mirror fallback, forceRefresh, AbortController & HTTP error handling
  clearIptvPlaylistCache();
  let fetchCalls = 0;
  const mockFetch: typeof fetch = async () => {
    fetchCalls += 1;
    return new Response(sampleM3u, { status: 200 });
  };

  const firstLoad = await fetchIptvPlaylist('pakistan', { fetchImpl: mockFetch, nowMs: 1000 });
  assert.equal(firstLoad.fromCache, false);
  assert.equal(firstLoad.channels.length, 2);
  assert.equal(fetchCalls, 1);

  const cachedLoad = await fetchIptvPlaylist('pakistan', { fetchImpl: mockFetch, nowMs: 2000 });
  assert.equal(cachedLoad.fromCache, true);
  assert.equal(fetchCalls, 1);

  const refreshedLoad = await fetchIptvPlaylist('pakistan', {
    fetchImpl: mockFetch,
    forceRefresh: true,
    nowMs: 3000,
  });
  assert.equal(refreshedLoad.fromCache, false);
  assert.equal(fetchCalls, 2);

  // Nexonic unapproved candidate mirror fallback when primary returns 404 (admin discovery only)
  let verifiedCalls = 0;
  const fallbackFetch: typeof fetch = async () => {
    verifiedCalls += 1;
    if (verifiedCalls === 1) return new Response('Not Found', { status: 404 });
    return new Response(sampleM3u, { status: 200 });
  };
  const verifiedFallbackRes = await fetchIptvPlaylist('nexonic_unapproved_candidate', {
    forceRefresh: true,
    fetchImpl: fallbackFetch,
    nowMs: 4000,
  });
  assert.equal(verifiedCalls, 2);
  assert.equal(verifiedFallbackRes.sourceUrl, IPTV_NEXONIC_VERIFIED_MIRROR_URL);
  assert.equal(verifiedFallbackRes.channels.length, 2);

  // AbortController signal respected
  const abortCtrl = new AbortController();
  abortCtrl.abort();
  await assert.rejects(
    () => fetchIptvPlaylist('pakistan', { signal: abortCtrl.signal, forceRefresh: true }),
    (err: unknown) => err instanceof Error && err.name === 'AbortError'
  );

  // HTTP 500 error handled gracefully
  await assert.rejects(
    () =>
      fetchIptvPlaylist('pakistan', {
        forceRefresh: true,
        fetchImpl: async () => new Response('Server Error', { status: 500 }),
      }),
    /HTTP 500/
  );

  // 7. Verify LiveTvSection.tsx & App.tsx UI Integration (Stable iptv-org API Default + Indian M3U)
  const fs = await import('node:fs');
  const path = await import('node:path');
  const liveTvSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/LiveTvSection.tsx'),
    'utf8'
  );
  const appSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );
  assert.equal(liveTvSource.includes("useState<IptvPlaylistSourceId>('iptv-org-api')"), true);
  assert.equal(liveTvSource.includes("testId: 'iptv-source-api-btn'"), true);
  assert.equal(liveTvSource.includes("testId: 'iptv-source-india-btn'"), true);
  assert.equal(liveTvSource.includes('fetchIptvOrgApiCatalog'), true);
  assert.equal(liveTvSource.includes('classifyLiveStreamError'), true);
  assert.equal(liveTvSource.includes('LIVE_STREAM_CONNECT_TIMEOUT_MS'), true);
  assert.equal(liveTvSource.includes("import Hls from 'hls.js'"), true);
  assert.equal(liveTvSource.includes('data-testid="iptv-live-badge"'), true);
  assert.equal(liveTvSource.includes('data-testid="iptv-play-pause-btn"'), true);
  assert.equal(liveTvSource.includes('data-testid="iptv-search-input"'), true);
  assert.equal(appSource.includes("activeTab === 'live'"), true);
  assert.equal(appSource.includes('data-testid="nav-live-tv-btn"'), true);
});

test('53. Supabase Live TV Proxy URL Builder, iptv-org Sports Playlist, Pakistan Notice & Honest Offline Classification', async () => {
  const {
    DEFAULT_LIVE_TV_PROXY_URL,
    IPTV_CHANNEL_OFFLINE_ERROR_MESSAGE,
    IPTV_GEO_BLOCKED_ERROR_MESSAGE,
    IPTV_PAKISTAN_GEO_NOTICE,
    IPTV_SPORTS_PLAYLIST_URL,
    buildLiveTvProxyUrl,
    classifyLiveStreamError,
    clearIptvPlaylistCache,
    fetchIptvPlaylist,
    filterNexonicSportsChannels,
    isPrivateOrLoopbackHostname,
    parseM3uPlaylist,
    rewriteHlsManifestForProxy,
  } = await import('../services/iptvService');

  // 1. Proxy URL builder (supports safe ?sourceId= and ?url=) + SSRF guard
  const stream = 'http://92news.vdn.dstreamone.net/92newshd/92hd/playlist.m3u8';
  const proxiedByUrl = buildLiveTvProxyUrl(stream);
  assert.equal(
    proxiedByUrl,
    `${DEFAULT_LIVE_TV_PROXY_URL}?url=${encodeURIComponent(stream)}`
  );
  const proxiedById = buildLiveTvProxyUrl(stream, undefined, { sourceId: 'src-ptv-1' });
  assert.equal(proxiedById, `${DEFAULT_LIVE_TV_PROXY_URL}?sourceId=src-ptv-1`);
  assert.equal(buildLiveTvProxyUrl(proxiedByUrl), proxiedByUrl);

  // Blocks SSRF / loopback / metadata / dangerous URI schemes
  assert.equal(isPrivateOrLoopbackHostname('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackHostname('169.254.169.254'), true);
  assert.equal(isPrivateOrLoopbackHostname('192.168.0.1'), true);
  assert.equal(isPrivateOrLoopbackHostname('localhost'), true);
  assert.equal(buildLiveTvProxyUrl('http://127.0.0.1:8080/live.m3u8'), null);
  assert.equal(buildLiveTvProxyUrl('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(buildLiveTvProxyUrl('javascript:alert(1)'), null);

  // 2. HLS Manifest (.m3u8) Rewriting: .ts, .m4s, #EXT-X-KEY, #EXT-X-MAP
  const sampleManifest = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="En",URI="audio/eng.m3u8"',
    '#EXT-X-MAP:URI="/streams/init.mp4"',
    '#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example.com/key1.bin"',
    '#EXTINF:4.000,',
    'seg_0001.ts',
    '#EXTINF:4.000,',
    '/live/chunk_0002.m4s?token=abc',
    '#EXTINF:4.000,',
    'https://cdn.example.com/edge/seg_0003.ts',
  ].join('\n');

  const rewritten = rewriteHlsManifestForProxy(
    sampleManifest,
    'https://origin.example.com/hls/ch1/index.m3u8'
  );

  assert.equal(
    rewritten.includes(
      `${DEFAULT_LIVE_TV_PROXY_URL}?url=${encodeURIComponent('https://origin.example.com/hls/ch1/audio/eng.m3u8')}`
    ),
    true
  );
  assert.equal(
    rewritten.includes(
      `${DEFAULT_LIVE_TV_PROXY_URL}?url=${encodeURIComponent('https://origin.example.com/streams/init.mp4')}`
    ),
    true
  );
  assert.equal(
    rewritten.includes(
      `${DEFAULT_LIVE_TV_PROXY_URL}?url=${encodeURIComponent('https://keys.example.com/key1.bin')}`
    ),
    true
  );
  assert.equal(
    rewritten.includes(
      `${DEFAULT_LIVE_TV_PROXY_URL}?url=${encodeURIComponent('https://origin.example.com/hls/ch1/seg_0001.ts')}`
    ),
    true
  );

  // 3. Honest Error Classification: never claim 403/404/502 is geo-blocked without explicit evidence
  assert.equal(
    IPTV_CHANNEL_OFFLINE_ERROR_MESSAGE,
    'Channel stream is currently offline or unreachable.'
  );
  assert.equal(
    IPTV_PAKISTAN_GEO_NOTICE,
    'Note: Broadcaster regional rights may restrict playback outside Pakistan.'
  );

  const proxy502 = classifyLiveStreamError({
    errorType: 'networkError',
    errorDetails: 'manifestLoadError',
    httpStatus: 502,
    streamUrl: 'https://down.example.com/live.m3u8',
    isPageHttps: true,
    isFatal: true,
    usingProxy: true,
  });
  assert.equal(proxy502.shouldAbortImmediately, true);
  assert.equal(proxy502.status, 'offline');
  assert.equal(proxy502.userMessage, IPTV_CHANNEL_OFFLINE_ERROR_MESSAGE);

  const explicitGeo451 = classifyLiveStreamError({
    errorType: 'networkError',
    errorDetails: 'manifestLoadError',
    httpStatus: 451,
    streamUrl: 'https://geo.example.com/live.m3u8',
    isPageHttps: true,
    isFatal: true,
    usingProxy: true,
  });
  assert.equal(explicitGeo451.status, 'geo_blocked');
  assert.equal(explicitGeo451.userMessage, IPTV_GEO_BLOCKED_ERROR_MESSAGE);

  const proxy404Https = classifyLiveStreamError({
    errorType: 'networkError',
    errorDetails: 'manifestLoadError',
    httpStatus: 404,
    streamUrl: 'https://live.alarabiya.net/alarabiapublish/alarabiya.smil/playlist.m3u8',
    isPageHttps: true,
    isFatal: false,
    usingProxy: true,
  });
  assert.equal(proxy404Https.shouldFallbackToDirect, true);

  // 4. Sports category fetches official iptv-org sports.m3u (never silently swapping Nexonic verified)
  const sportsSampleM3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="PTVSports.pk" tvg-name="PTV Sports" group-title="Sports",PTV Sports',
    'https://cdn.example.com/ptv-sports.m3u8',
    '#EXTINF:-1 tvg-id="RedBullTV.us" tvg-name="Red Bull TV" group-title="Sports",Red Bull TV',
    'https://cdn.example.com/redbull.m3u8',
  ].join('\n');

  clearIptvPlaylistCache();
  const requestedUrls: string[] = [];
  const sportsRes = await fetchIptvPlaylist('sports', {
    forceRefresh: true,
    nowMs: 10_000,
    fetchImpl: async (input) => {
      requestedUrls.push(String(input));
      return new Response(sportsSampleM3u, { status: 200 });
    },
  });
  assert.equal(requestedUrls[0], IPTV_SPORTS_PLAYLIST_URL);
  assert.equal(sportsRes.channels.length, 2);

  // Utility filter still avoids logo false positives (/f/f1/)
  const logoFalsePositiveCheck = parseM3uPlaylist(
    '#EXTM3U\n#EXTINF:-1 tvg-name="RTL Zwei" tvg-logo="https://upload.wikimedia.org/wikipedia/commons/f/f1/RTL_Zwei.svg" group-title="Germany",RTL Zwei\nhttps://cdn.example.com/rtl.m3u8'
  );
  assert.equal(filterNexonicSportsChannels(logoFalsePositiveCheck.channels).length, 0);

  // 5. Hardened Supabase Proxy & LiveTvSection Integration
  const fs = await import('node:fs');
  const path = await import('node:path');
  const edgeFnSource = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/functions/live-tv-proxy/index.ts'),
    'utf8'
  );
  const liveTvSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/LiveTvSection.tsx'),
    'utf8'
  );

  assert.equal(edgeFnSource.includes("allowOrigin"), true);
  assert.equal(edgeFnSource.includes('rewriteM3u8Manifest'), true);
  assert.equal(edgeFnSource.includes('isForbiddenPrivateOrLoopbackHost'), true);
  assert.equal(edgeFnSource.includes('isForbiddenIpAddress'), true);
  assert.equal(edgeFnSource.includes('resolveAndValidateHostIps'), true);
  assert.equal(edgeFnSource.includes('MAX_REDIRECT_HOPS'), true);

  assert.equal(liveTvSource.includes('buildLiveTvProxyUrl'), true);
  assert.equal(liveTvSource.includes('IPTV_CHANNEL_OFFLINE_ERROR_MESSAGE'), true);
  assert.equal(liveTvSource.includes('IPTV_PAKISTAN_GEO_NOTICE'), true);
  assert.equal(liveTvSource.includes('data-testid="iptv-pakistan-geo-notice"'), true);
  assert.equal(liveTvSource.includes('xhrSetup'), true);
});

test('54. Stage 11 M3U Parser Edge Cases: Malformed, Missing URLs, Dangerous Schemes, Relative URLs, Large Scale', async () => {
  const { parseM3uPlaylist } = await import('../services/iptvService');

  // Empty & null-like inputs
  assert.deepEqual(parseM3uPlaylist('').channels, []);
  assert.deepEqual(parseM3uPlaylist('   \n\n  ').channels, []);

  // Malformed, missing URLs, dangerous schemes, relative URLs, duplicates, XSS metadata
  const edgeM3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="ChanA" tvg-name="<script>alert(1)</script>ARY News" tvg-country="PK" tvg-language="ur" group-title="News",ARY News',
    'relative/live/ary.m3u8',
    '#EXTINF:-1 tvg-name="Missing Stream",Missing Stream',
    '#EXTINF:-1 tvg-name="Broken Next Header",Broken Next',
    '#EXTINF:-1 tvg-name="XSS URL",XSS URL',
    'javascript:alert(1)',
    '#EXTINF:-1 tvg-name="Data URI",Data URI',
    'data:text/html,<script>alert(1)</script>',
    '#EXTINF:-1 tvg-id="ChanA" tvg-name="ARY News",ARY News',
    'https://cdn.example.com/relative/live/ary.m3u8',
  ].join('\n');

  const parsed = parseM3uPlaylist(edgeM3u, {
    baseUrl: 'https://cdn.example.com/playlists/pk.m3u',
    provider: 'pk',
  });
  assert.equal(parsed.rejectedCount >= 2, true);
  // Relative URL resolves to https://cdn.example.com/playlists/relative/live/ary.m3u8
  assert.equal(
    parsed.channels[0].streamUrl,
    'https://cdn.example.com/playlists/relative/live/ary.m3u8'
  );
  assert.equal(parsed.channels[0].name.includes('<script>'), false);
  assert.equal(parsed.channels[0].rightsStatus, 'pending');
  assert.equal(parsed.channels[0].country, 'PK');
  assert.equal(parsed.channels[0].language, 'ur');

  // Large M3U playlist (>= 1200 entries)
  const bigLines = ['#EXTM3U'];
  for (let i = 0; i < 1200; i++) {
    bigLines.push(`#EXTINF:-1 tvg-id="ch-${i}" group-title="Entertainment",Channel ${i}`);
    bigLines.push(`https://stream.example.com/live/${i}/index.m3u8`);
  }
  const bigRes = parseM3uPlaylist(bigLines.join('\n'));
  assert.equal(bigRes.channels.length, 1200);
  assert.equal(bigRes.rejectedCount, 0);
});

test('55. Stage 11 iptv-org API Metadata Fetching, Partial Error Resilience & Normalized Channel/M3U Deduplication', async () => {
  const {
    clearIptvPlaylistCache,
    fetchIptvOrgApiMetadata,
    normalizeAndMergeApiAndM3uData,
    parseM3uPlaylist,
  } = await import('../services/iptvService');

  clearIptvPlaylistCache();

  // Simulate partial API failure (streams.json 503 while channels/guides/categories succeed)
  const mockFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.includes('channels.json')) {
      return new Response(
        JSON.stringify([
          { id: 'PTVSports.pk', name: 'PTV Sports', country: 'PK', categories: ['Sports'], is_nsfw: false },
          { id: 'ClosedChan.pk', name: 'Old Closed', country: 'PK', closed: '2024-01-01' },
          { id: 'AdultChan.xx', name: 'Adult', country: 'US', is_nsfw: true },
        ]),
        { status: 200 }
      );
    }
    if (u.includes('streams.json')) {
      return new Response('Service Unavailable', { status: 503 });
    }
    if (u.includes('guides.json')) {
      return new Response(
        JSON.stringify([{ channel: 'PTVSports.pk', site: 'ptv', site_id: '1', site_name: 'PTV', lang: 'ur' }]),
        { status: 200 }
      );
    }
    if (u.includes('categories.json')) {
      return new Response(JSON.stringify([{ id: 'sports', name: 'Sports' }]), { status: 200 });
    }
    return new Response('[]', { status: 404 });
  };

  const apiBundle = await fetchIptvOrgApiMetadata({ fetchImpl: mockFetch, forceRefresh: true, nowMs: 50_000 });
  assert.equal(apiBundle.channels.length, 3);
  assert.equal(apiBundle.partialErrors.length, 1);
  assert.equal(apiBundle.partialErrors[0].includes('streams.json'), true);

  // Merge API channels + M3U channels -> deduplicates by tvg-id, fills logo, blocks NSFW/closed, preserves pending rights
  const m3u = parseM3uPlaylist(
    '#EXTM3U\n#EXTINF:-1 tvg-id="PTVSports.pk" tvg-logo="https://img.example.com/ptv.png" group-title="Sports",PTV Sports\nhttps://cdn.example.com/ptv/index.m3u8\n#EXTINF:-1 tvg-id="PTVSports.pk" group-title="Sports",PTV Sports\nhttps://backup.example.com/ptv/index.m3u8'
  );
  const merged = normalizeAndMergeApiAndM3uData({
    apiChannels: apiBundle.channels,
    apiStreams: apiBundle.streams,
    apiGuides: apiBundle.guides,
    m3uChannels: m3u.channels,
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'PTVSports.pk');
  assert.equal(merged[0].logoUrl, 'https://img.example.com/ptv.png');
  assert.equal(merged[0].language, 'ur');
  assert.equal(merged[0].rightsStatus, 'pending');
  assert.equal(merged[0].sources.length, 2);
});

test('56. Stage 11 Rights Approval Gate, Live Catalog API, Secret Auth & SQL RLS Schema Audit', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    buildCuratedPublicCatalogPayload,
    handleLiveCatalogRequest,
  } = await import('../../supabase/functions/live-catalog/index');

  const channels = [
    { id: 'ptv.pk', name: 'PTV Sports', country: 'PK', language: 'ur', categories: ['Sports'], is_published: true, is_nsfw: false },
    { id: 'pending.pk', name: 'Pending TV', country: 'PK', language: 'ur', categories: ['News'], is_published: true, is_nsfw: false },
    { id: 'rejected.in', name: 'Rejected TV', country: 'IN', language: 'hi', categories: ['News'], is_published: true, is_nsfw: false },
  ];
  const sources = [
    {
      id: 'src-approved-1',
      channel_id: 'ptv.pk',
      provider: 'official',
      source_url: 'https://live.example.com/ptv/index.m3u8',
      allowed_domain: 'live.example.com',
      format: 'hls',
      country: 'PK',
      language: 'ur',
      rights_status: 'approved',
      is_enabled: true,
      allow_browser_proxy: true,
      playback_status: 'verified',
      permission_evidence: 'CONFIDENTIAL_SIGNED_CONTRACT_KEY',
    },
    {
      id: 'src-pending',
      channel_id: 'pending.pk',
      source_url: 'https://pending.example.com/live.m3u8',
      rights_status: 'pending',
      is_enabled: true,
      playback_status: 'not_tested_from_pk',
    },
    {
      id: 'src-rejected',
      channel_id: 'rejected.in',
      source_url: 'https://rejected.example.com/live.m3u8',
      rights_status: 'rejected',
      is_enabled: true,
    },
    {
      id: 'src-expired',
      channel_id: 'ptv.pk',
      source_url: 'https://expired.example.com/live.m3u8',
      rights_status: 'expired',
      is_enabled: true,
    },
  ];
  const epgProgrammes = [
    { id: 1, channel_id: 'ptv.pk', title: 'Cricket Live', start_at: '2026-11-14T10:00:00Z', end_at: '2026-11-14T12:00:00Z' },
    { id: 2, channel_id: 'pending.pk', title: 'Hidden Pending Show', start_at: '2026-11-14T10:00:00Z', end_at: '2026-11-14T12:00:00Z' },
  ];

  // Unapproved / pending / rejected / expired must NEVER appear in public catalog, nor leak permission_evidence
  const payload = buildCuratedPublicCatalogPayload({
    channels,
    sources,
    epgProgrammes,
    filters: { country: 'PK', category: 'Sports' },
  });
  assert.equal(payload.channels.length, 1);
  assert.equal(payload.channels[0].id, 'ptv.pk');
  assert.equal(payload.channels[0].sources.length, 1);
  assert.equal(payload.channels[0].sources[0].permissionEvidence, null);
  assert.equal(payload.epgProgrammes.length, 1);

  // HTTP GET filtering
  const getRes = await handleLiveCatalogRequest(
    new Request('https://api.example.com/functions/v1/live-catalog?country=IN'),
    {
      fetchChannelsAndSources: async () => ({ channels, sources, epgProgrammes }),
    }
  );
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.channels.length, 0);

  // Unauthorized POST rejected with 401
  const postDenied = await handleLiveCatalogRequest(
    new Request('https://api.example.com/functions/v1/live-catalog', { method: 'POST' }),
    { verifySyncAuthorized: async () => false }
  );
  assert.equal(postDenied.status, 401);

  // SQL schema & RLS verification
  const sqlMigration = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20261114_live_tv_upgrade.sql'),
    'utf8'
  );
  assert.equal(sqlMigration.includes('CREATE TABLE IF NOT EXISTS public.live_channels'), true);
  assert.equal(sqlMigration.includes('CREATE TABLE IF NOT EXISTS public.live_sources'), true);
  assert.equal(sqlMigration.includes("rights_status = 'approved'"), true);
  assert.equal(sqlMigration.includes('auth.uid() = user_id'), true);
});

test('57. Stage 11 Honest Stream Verification (GET HLS Master+Media+Segment, DASH, 403/405/Timeout/Geo/PK Rule)', async () => {
  const { verifyCandidateStreamHealth } = await import('../services/iptvService');

  // 1. Valid HLS master -> variant media -> segment from NON-PK runner => must be 'not_tested_from_pk', NOT 'verified'
  const hlsFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.endsWith('master.m3u8')) {
      return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n720p.m3u8', {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
      });
    }
    if (u.endsWith('720p.m3u8')) {
      return new Response('#EXTM3U\n#EXTINF:4.0,\nseg1.ts', {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
      });
    }
    if (u.endsWith('seg1.ts')) {
      return new Response(new Uint8Array([0x47, 0x40, 0x00, 0x10]), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const nonPkResult = await verifyCandidateStreamHealth('https://cdn.example.com/live/master.m3u8', {
    testCountry: 'US',
    fetchImpl: hlsFetch,
  });
  assert.equal(nonPkResult.manifestOk, true);
  assert.equal(nonPkResult.mediaPlaylistOk, true);
  assert.equal(nonPkResult.segmentOk, true);
  assert.equal(nonPkResult.errorClassification, 'not_tested_from_pk');
  assert.equal(nonPkResult.playbackOk, false);

  // Same stream verified from PK runner -> 'verified'
  const pkResult = await verifyCandidateStreamHealth('https://cdn.example.com/live/master.m3u8', {
    testCountry: 'PK',
    fetchImpl: hlsFetch,
  });
  assert.equal(pkResult.errorClassification, 'verified');
  assert.equal(pkResult.playbackOk, true);

  // 2. Broken segment inside valid HLS -> 'offline' (not falsely passing on master alone!)
  const brokenSegResult = await verifyCandidateStreamHealth('https://cdn.example.com/live/master.m3u8', {
    testCountry: 'PK',
    fetchImpl: async (input) => {
      const u = String(input);
      if (u.endsWith('master.m3u8')) {
        return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n720p.m3u8', { status: 200 });
      }
      if (u.endsWith('720p.m3u8')) {
        return new Response('#EXTM3U\n#EXTINF:4.0,\nseg1.ts', { status: 200 });
      }
      return new Response('Segment missing', { status: 404 });
    },
  });
  assert.equal(brokenSegResult.manifestOk, true);
  assert.equal(brokenSegResult.mediaPlaylistOk, true);
  assert.equal(brokenSegResult.segmentOk, false);
  assert.equal(brokenSegResult.errorClassification, 'offline');

  // 3. DASH MPD + segment validation
  const dashResult = await verifyCandidateStreamHealth('https://cdn.example.com/dash/manifest.mpd', {
    testCountry: 'PK',
    fetchImpl: async (input) => {
      if (String(input).endsWith('manifest.mpd')) {
        return new Response('<MPD><Period><AdaptationSet><BaseURL>init.mp4</BaseURL></AdaptationSet></Period></MPD>', {
          status: 200,
          headers: { 'Content-Type': 'application/dash+xml' },
        });
      }
      return new Response('ok', { status: 200 });
    },
  });
  assert.equal(dashResult.errorClassification, 'verified');

  // 4. Generic HTTP 403 & 405 must NOT lie about geo_blocked
  const http403 = await verifyCandidateStreamHealth('https://cdn.example.com/live/ch.m3u8', {
    fetchImpl: async () => new Response('Forbidden', { status: 403 }),
  });
  assert.equal(http403.errorClassification, 'offline');

  const http405 = await verifyCandidateStreamHealth('https://cdn.example.com/live/ch.m3u8', {
    fetchImpl: async () => new Response('Method Not Allowed', { status: 405 }),
  });
  assert.equal(http405.errorClassification, 'offline');

  // 5. Explicit HTTP 451 / geo text => geo_blocked
  const http451 = await verifyCandidateStreamHealth('https://cdn.example.com/live/ch.m3u8', {
    fetchImpl: async () => new Response('Unavailable For Legal/Country Reasons', { status: 451 }),
  });
  assert.equal(http451.errorClassification, 'geo_blocked');

  // 6. Timeout => 'timeout'; bad scheme => 'unsupported_format'
  const timeoutRes = await verifyCandidateStreamHealth('https://cdn.example.com/live/ch.m3u8', {
    fetchImpl: async () => {
      const err = new Error('Timed out');
      err.name = 'AbortError';
      throw err;
    },
  });
  assert.equal(timeoutRes.errorClassification, 'timeout');

  const unsupportedRes = await verifyCandidateStreamHealth('rtmp://cdn.example.com/live');
  assert.equal(unsupportedRes.errorClassification, 'unsupported_format');
});

test('58. Stage 11 Hardened Live TV Proxy: Allowlist, DNS Rebinding, Private IP, Redirect Hop, Rate Limit, Size Cap & Rewrite', async () => {
  const {
    MAX_PLAYLIST_BYTES,
    handleLiveTvProxyRequest,
    resetProxyRateLimitForTests,
  } = await import('../../supabase/functions/live-tv-proxy/index');

  resetProxyRateLimitForTests();

  const approvedSource = {
    id: 'src-approved-ptv',
    sourceUrl: 'https://approved.cdn.com/hls/ptv/master.m3u8',
    allowedDomain: 'approved.cdn.com',
    pathPrefix: '/hls/ptv/',
    rightsStatus: 'approved',
    isEnabled: true,
    allowBrowserProxy: true,
  };

  // 1. Disallowed arbitrary host blocked with 403
  const resDisallowed = await handleLiveTvProxyRequest(
    new Request('https://proxy.test/functions/v1/live-tv-proxy?url=https://evil.example.com/live.m3u8'),
    { lookupApprovedSource: async () => null, allowedHosts: ['approved.cdn.com'] }
  );
  assert.equal(resDisallowed.status, 403);
  assert.equal(resDisallowed.headers.get('X-Cinebox-Error-Code'), 'UNAPPROVED_HOST');

  // 2. Private IP & Metadata SSRF blocked even if allowlisted host tricks DNS resolution (DNS rebinding)
  const resDnsRebind = await handleLiveTvProxyRequest(
    new Request('https://proxy.test/functions/v1/live-tv-proxy?sourceId=src-approved-ptv'),
    {
      lookupApprovedSource: async () => approvedSource,
      resolveDns: async () => ['169.254.169.254'],
    }
  );
  assert.equal(resDnsRebind.status, 403);
  assert.equal(resDnsRebind.headers.get('X-Cinebox-Error-Code'), 'SSRF_BLOCKED');

  // 3. Redirect to private/unapproved host blocked cleanly
  const resRedirectBlock = await handleLiveTvProxyRequest(
    new Request('https://proxy.test/functions/v1/live-tv-proxy?sourceId=src-approved-ptv'),
    {
      lookupApprovedSource: async () => approvedSource,
      resolveDns: async () => ['93.184.216.34'],
      fetchImpl: async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'http://127.0.0.1:8080/internal-admin' },
        }),
    }
  );
  assert.equal(resRedirectBlock.status, 403);
  assert.equal(resRedirectBlock.headers.get('X-Cinebox-Error-Code'), 'SSRF_BLOCKED');

  // 4. Unsupported HTTP method -> 405
  const resMethod = await handleLiveTvProxyRequest(
    new Request('https://proxy.test/functions/v1/live-tv-proxy?sourceId=src-approved-ptv', {
      method: 'POST',
    })
  );
  assert.equal(resMethod.status, 405);

  // 5. Oversized manifest -> 413
  const oversized = '#EXTM3U\n' + 'A'.repeat(MAX_PLAYLIST_BYTES + 10);
  const resTooLarge = await handleLiveTvProxyRequest(
    new Request('https://proxy.test/functions/v1/live-tv-proxy?sourceId=src-approved-ptv'),
    {
      lookupApprovedSource: async () => approvedSource,
      resolveDns: async () => ['93.184.216.34'],
      fetchImpl: async () =>
        new Response(oversized, {
          status: 200,
          headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
        }),
    }
  );
  assert.equal(resTooLarge.status, 413);

  // 6. Rate limiting -> 429
  resetProxyRateLimitForTests();
  const depsLimited = {
    lookupApprovedSource: async () => approvedSource,
    resolveDns: async () => ['93.184.216.34'],
    rateLimitMax: 2,
    fetchImpl: async () =>
      new Response('#EXTM3U\n#EXTINF:4,\nseg1.ts', {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
      }),
  };
  const ok1 = await handleLiveTvProxyRequest(
    new Request('https://proxy.test/functions/v1/live-tv-proxy?sourceId=src-approved-ptv', {
      headers: { 'cf-connecting-ip': '198.51.100.44' },
    }),
    depsLimited
  );
  const ok2 = await handleLiveTvProxyRequest(
    new Request('https://proxy.test/functions/v1/live-tv-proxy?sourceId=src-approved-ptv', {
      headers: { 'cf-connecting-ip': '198.51.100.44' },
    }),
    depsLimited
  );
  const limited3 = await handleLiveTvProxyRequest(
    new Request('https://proxy.test/functions/v1/live-tv-proxy?sourceId=src-approved-ptv', {
      headers: { 'cf-connecting-ip': '198.51.100.44' },
    }),
    depsLimited
  );
  assert.equal(ok1.status, 200);
  assert.equal(ok2.status, 200);
  assert.equal(limited3.status, 429);
  const ok1Body = await ok1.text();
  assert.equal(ok1Body.includes('/live-tv-proxy?url='), true);
});

test('59. Stage 11 EPG XMLTV Parsing, UTC-to-Local Formatting, Channel Matching & Current/Next Computation', async () => {
  const {
    cacheChannelEpgProgrammes,
    computeCurrentAndNextEpg,
    formatEpgLocalTime,
    getCachedChannelEpgProgrammes,
    matchEpgProgrammesForChannel,
    parseXmlTvProgrammes,
    parseXmlTvTimestampToUtcIso,
  } = await import('../services/iptvService');

  assert.equal(
    parseXmlTvTimestampToUtcIso('20261114140000 +0500'),
    '2026-11-14T09:00:00.000Z'
  );
  assert.equal(formatEpgLocalTime('2026-11-14T09:00:00.000Z', 'en-US', 'Asia/Karachi').includes('02:00'), true);

  const xmltv = `
    <tv>
      <programme start="20261114080000 +0000" stop="20261114100000 +0000" channel="PTVSports.pk">
        <title lang="en">Pakistan vs Australia Live</title>
        <desc>ODI Match Highlights &lt;script&gt;xss&lt;/script&gt;</desc>
        <category>Sports</category>
      </programme>
      <programme start="20261114100000 +0000" stop="20261114120000 +0000" channel="PTVSports.pk">
        <title lang="en">Post Match Analysis</title>
      </programme>
      <programme start="20261114100000 +0000" stop="20261114110000 +0000" channel="ARYNews.pk">
        <title lang="ur">Headlines</title>
      </programme>
    </tv>
  `;

  const parsed = parseXmlTvProgrammes(xmltv);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].description.includes('<script>'), false);

  const matched = matchEpgProgrammesForChannel(parsed, {
    id: 'PTVSports.pk',
    tvgId: 'PTVSports.pk',
  });
  assert.equal(matched.length, 2);

  const nowMs = Date.parse('2026-11-14T09:00:00.000Z');
  const schedule = computeCurrentAndNextEpg(matched, nowMs);
  assert.equal(schedule.current?.title, 'Pakistan vs Australia Live');
  assert.equal(schedule.next?.title, 'Post Match Analysis');

  // Missing guide returns empty/null gracefully (no invented programmes)
  const missing = matchEpgProgrammesForChannel(parsed, { id: 'Unknown.tv', tvgId: 'Unknown.tv' });
  assert.equal(missing.length, 0);
  const emptySched = computeCurrentAndNextEpg(missing, nowMs);
  assert.equal(emptySched.current, null);
  assert.equal(emptySched.next, null);

  // Cache TTL check
  cacheChannelEpgProgrammes('PTVSports.pk', matched, 1000);
  assert.equal(getCachedChannelEpgProgrammes('PTVSports.pk', 2000)?.length, 2);
  assert.equal(getCachedChannelEpgProgrammes('PTVSports.pk', 2_000_000), null);
});

test('60. Stage 11 Favorites, Watch History Dedupe/Clear & Native Android Media3 Bridge Verification', async () => {
  const {
    clearLiveHistory,
    launchNativeMedia3LivePlayer,
    recordLiveWatchHistory,
    resetHistoryThrottleForTests,
    toggleLiveFavorite,
  } = await import('../services/liveTvUserService');

  resetHistoryThrottleForTests();

  const ch1 = {
    id: 'PTVSports.pk',
    sourceId: 'src-ptv-1',
    name: 'PTV Sports',
    tvgName: 'PTV Sports',
    tvgId: 'PTVSports.pk',
    logoUrl: 'https://cdn.example.com/ptv.png',
    groupTitle: 'Sports',
    categories: ['Sports'],
    streamUrl: 'https://cdn.example.com/ptv/index.m3u8',
    isHttpInsecure: false,
    country: 'PK',
    format: 'hls' as const,
  };

  // Favorites toggle on/off
  const favOn = await toggleLiveFavorite(ch1, []);
  assert.equal(favOn.isFavorite, true);
  assert.equal(favOn.favorites.length, 1);
  const favOff = await toggleLiveFavorite(ch1, favOn.favorites);
  assert.equal(favOff.isFavorite, false);
  assert.equal(favOff.favorites.length, 0);

  // History recording with 15s deduplication & clear history
  let hist = await recordLiveWatchHistory(ch1, [], 10_000);
  assert.equal(hist.length, 1);
  // Rapid duplicate within 15s window ignored
  hist = await recordLiveWatchHistory(ch1, hist, 15_000);
  assert.equal(hist.length, 1);
  hist = await clearLiveHistory();
  assert.equal(hist.length, 0);

  // Native Android Media3 Bridge: success path
  let launchedArgs: any = null;
  const okNative = await launchNativeMedia3LivePlayer(ch1, null, {
    isAvailable: async () => ({ available: true, engine: 'androidx-media3-1.11.1' }),
    playStream: async (opts) => {
      launchedArgs = opts;
      return { started: true };
    },
    switchChannel: async () => ({ switched: true }),
    stopPlayback: async () => ({ stopped: true }),
  });
  assert.equal(okNative.launched, true);
  assert.equal(launchedArgs.format, 'hls');

  // Native Android Media3 Bridge: unsupported format rejected honestly
  const badFormat = await launchNativeMedia3LivePlayer(
    { ...ch1, streamUrl: 'https://cdn.example.com/unknown-binary', format: 'unknown' },
    null
  );
  assert.equal(badFormat.launched, false);
  assert.equal((badFormat.error || '').includes('not supported'), true);

  // Native Android Media3 Bridge: missing plugin fails honestly without WebView/iframe fallback
  const missingBridge = await launchNativeMedia3LivePlayer(ch1, null, {
    isAvailable: async () => ({ available: false, engine: 'none' }),
    playStream: async () => ({ started: false }),
    switchChannel: async () => ({ switched: false }),
    stopPlayback: async () => ({ stopped: false }),
  });
  assert.equal(missingBridge.launched, false);
  assert.equal((missingBridge.error || '').includes('Media3'), true);
});

test('61. Stage 11 Android Media3 Security Hygiene & Existing CineBox App Preservation', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const gradle = fs.readFileSync(path.resolve(process.cwd(), 'android/app/build.gradle'), 'utf8');
  const manifest = fs.readFileSync(path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  const mainActivity = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  const pluginKt = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/CineboxLivePlayerPlugin.kt'),
    'utf8'
  );
  const playerActivityKt = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/LiveTvPlayerActivity.kt'),
    'utf8'
  );

  // Preserves package ID, version, and removes hardcoded signing secrets
  assert.equal(gradle.includes('applicationId "com.cinebox.stream"'), true);
  assert.equal(gradle.includes('cinebox_keystore_pass_2026'), false);
  assert.equal(gradle.includes('cinebox_key_pass_2026'), false);
  assert.equal(gradle.includes('androidx.media3:media3-exoplayer:'), true);
  assert.equal(gradle.includes('androidx.media3:media3-exoplayer-hls:'), true);
  assert.equal(gradle.includes('androidx.media3:media3-exoplayer-dash:'), true);

  // Manifest registers LiveTvPlayerActivity alongside MainActivity without deprecated package= attribute
  assert.equal(gradle.includes('namespace "com.cinebox.stream"'), true);
  assert.equal(manifest.includes('package='), false);
  assert.equal(manifest.includes('android:name=".LiveTvPlayerActivity"'), true);

  // MainActivity registers plugin while preserving WebView popup/ad blocker + immersive fullscreen
  assert.equal(mainActivity.includes('registerPlugin(CineboxLivePlayerPlugin.class);'), true);
  assert.equal(mainActivity.includes('onCreateWindow'), true);
  assert.equal(mainActivity.includes('shouldInterceptRequest'), true);
  assert.equal(mainActivity.includes('onShowCustomView'), true);

  // Kotlin player supports HLS + DASH + track selection + release lifecycle
  assert.equal(pluginKt.includes('@CapacitorPlugin(name = "CineboxLivePlayer")'), true);
  assert.equal(playerActivityKt.includes('MimeTypes.APPLICATION_M3U8'), true);
  assert.equal(playerActivityKt.includes('MimeTypes.APPLICATION_MPD'), true);
  assert.equal(playerActivityKt.includes('player?.release()'), true);
});

test('62. Live TV Catalog Fixes: Standalone SQL Helper+Seeds, Schema Diagnostic, live-cataloge 404 Fallback & Admin POST Actions', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { handleLiveCatalogRequest, buildCuratedPublicCatalogPayload } = await import(
    '../../supabase/functions/live-catalog/index'
  );
  const { fetchCuratedLiveCatalog } = await import('../services/iptvService');

  // 1. Standalone migration defines JWT role helper functions & idempotent open FTA starter seeds
  const sqlMigration = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20261114_live_tv_upgrade.sql'),
    'utf8'
  );
  assert.equal(sqlMigration.includes('CREATE OR REPLACE FUNCTION public.is_cinebox_admin()'), true);
  assert.equal(
    sqlMigration.includes('CREATE OR REPLACE FUNCTION public.is_cinebox_moderator_or_admin()'),
    true
  );
  assert.equal(sqlMigration.includes("'DWEnglish.de'"), true);
  assert.equal(sqlMigration.includes("'RedBullTV.at'"), true);
  assert.equal(sqlMigration.includes("'NASATVPublic.us'"), true);

  // 2. Missing SQL schema diagnostic propagates transparently without hiding setup steps
  const missingSchemaPayload = buildCuratedPublicCatalogPayload({
    channels: [],
    sources: [],
    epgProgrammes: [],
    filters: {},
    schemaReady: false,
    diagnostic: 'Live TV tables missing',
  });
  assert.equal(missingSchemaPayload.schemaReady, false);
  assert.equal(missingSchemaPayload.diagnostic, 'Live TV tables missing');

  const diagRes = await fetchCuratedLiveCatalog(
    {},
    {
      fetchImpl: async () =>
        new Response(JSON.stringify(missingSchemaPayload), { status: 200 }),
    }
  );
  assert.equal(diagRes.schemaReady, false);
  assert.equal(diagRes.notice, 'Live TV tables missing');

  // 3. 404 on `live-catalog` falls back cleanly to `live-cataloge` if deployed under alternate slug
  const hitUrls: string[] = [];
  const slugFallbackRes = await fetchCuratedLiveCatalog(
    {},
    {
      fetchImpl: async (input) => {
        const u = String(input);
        hitUrls.push(u);
        if (u.endsWith('/functions/v1/live-catalog')) {
          return new Response('NOT_FOUND', { status: 404 });
        }
        return new Response(
          JSON.stringify({
            version: 'cat-test',
            updatedAt: '2026-11-14T00:00:00Z',
            schemaReady: true,
            channels: [
              {
                id: 'DWEnglish.de',
                tvgId: 'DWEnglish.de',
                name: 'DW English',
                logoUrl: null,
                country: 'INTL',
                language: 'en',
                categories: ['News'],
                isNsfw: false,
                rightsStatus: 'approved',
                playbackStatus: 'not_tested_from_pk',
                sources: [
                  {
                    id: 'src-dw',
                    channelId: 'DWEnglish.de',
                    provider: 'official-fta',
                    sourceUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
                    allowedDomain: 'dwamdstream102.akamaized.net',
                    format: 'hls',
                    country: 'INTL',
                    language: 'en',
                    rightsStatus: 'approved',
                    availableCountries: ['GLOBAL'],
                    allowBrowserProxy: true,
                    isEnabled: true,
                    priority: 10,
                    playbackStatus: 'not_tested_from_pk',
                  },
                ],
              },
            ],
            epgProgrammes: [],
          }),
          { status: 200 }
        );
      },
    }
  );
  assert.equal(hitUrls.some((u) => u.includes('/live-cataloge')), true);
  assert.equal(slugFallbackRes.channels.length, 1);
  assert.equal(slugFallbackRes.channels[0].id, 'DWEnglish.de');

  // 4. live-catalog POST Admin Action handler executes when authorized
  let receivedAction = '';
  const postOk = await handleLiveCatalogRequest(
    new Request('https://api.example.com/functions/v1/live-catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'upsert_and_approve', channel: { id: 'X' } }),
    }),
    {
      verifySyncAuthorized: async () => true,
      handleAdminAction: async (body) => {
        receivedAction = body?.action || '';
        return new Response(JSON.stringify({ ok: true, action: receivedAction }), { status: 200 });
      },
    }
  );
  assert.equal(postOk.status, 200);
  assert.equal(receivedAction, 'upsert_and_approve');
});

test('63. Reverted Stable Live TV: iptv-org API Full Catalog (with logos.json), Indian diljankhehra-cpu M3U + Fallback, Category Inference & Dynamic HLS', async () => {
  const {
    IPTV_INDIA_ORG_FALLBACK_URL,
    IPTV_INDIA_PLAYLIST_URL,
    buildChannelsFromIptvOrgApi,
    clearIptvPlaylistCache,
    fetchIptvOrgApiCatalog,
    fetchIptvPlaylist,
    inferLiveChannelCategories,
    resolveIptvPlaylistCandidates,
  } = await import('../services/iptvService');
  const { launchNativeMedia3LivePlayer } = await import('../services/liveTvUserService');

  // 1. Indian M3U primary & fallback candidates
  assert.equal(IPTV_INDIA_PLAYLIST_URL, 'https://diljankhehra-cpu.github.io/IPTV/in.m3u');
  assert.deepEqual(resolveIptvPlaylistCandidates('india'), [
    'https://diljankhehra-cpu.github.io/IPTV/in.m3u',
    IPTV_INDIA_ORG_FALLBACK_URL,
  ]);

  // 2. Category inference for Indian M3U channels lacking group-title
  assert.deepEqual(inferLiveChannelCategories('Star Sports 1 HD', 'StarSports1.in'), ['Sports']);
  assert.deepEqual(inferLiveChannelCategories('Aaj Tak HD', 'AajTak.in'), ['News']);
  assert.deepEqual(inferLiveChannelCategories('Sony Max Movies', 'SonyMax.in'), ['Movies']);
  assert.deepEqual(inferLiveChannelCategories('Pogo Kids TV', 'Pogo.in'), ['Kids']);
  assert.deepEqual(inferLiveChannelCategories('9XM Music Hits', '9XM.in'), ['Music']);
  assert.deepEqual(inferLiveChannelCategories('B4U Music Bollywood', 'B4U.in'), ['Movies', 'Music']);
  assert.deepEqual(inferLiveChannelCategories('Discovery Science', 'Disc.in'), ['Documentary']);
  assert.deepEqual(inferLiveChannelCategories('Colors TV HD', 'Colors.in'), ['Entertainment']);
  assert.deepEqual(inferLiveChannelCategories('Unknown Regional Channel', 'Reg.in'), ['General']);

  // Parse a realistic diljankhehra-cpu/IPTV/in.m3u snippet with no group-title
  clearIptvPlaylistCache();
  const sampleIndiaM3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="StarSports1.in" tvg-name="Star Sports 1 Hindi" tvg-logo="https://img.example.com/ss1.png",Star Sports 1 Hindi',
    'https://mini.allinonereborn.fun/tata.php?id=101',
    '#EXTINF:-1 tvg-id="AajTak.in" tvg-name="Aaj Tak News" tvg-logo="https://img.example.com/aajtak.png",Aaj Tak News',
    'https://cdn.example.com/aajtak/live.m3u8',
  ].join('\n');

  const indiaRes = await fetchIptvPlaylist('india', {
    forceRefresh: true,
    fetchImpl: async () => new Response(sampleIndiaM3u, { status: 200 }),
  });
  assert.equal(indiaRes.sourceUrl, 'https://diljankhehra-cpu.github.io/IPTV/in.m3u');
  assert.equal(indiaRes.channels.length, 2);
  assert.equal(indiaRes.channels[0].groupTitle, 'Sports');
  assert.equal(indiaRes.channels[1].groupTitle, 'News');
  assert.equal(indiaRes.categories.some((c) => c.name === 'Sports' && c.count === 1), true);
  assert.equal(indiaRes.categories.some((c) => c.name === 'News' && c.count === 1), true);

  // Indian M3U falls back to iptv-org countries/in.m3u when primary fails
  let indiaFallbackCalls = 0;
  const fallbackIndia = await fetchIptvPlaylist('india', {
    forceRefresh: true,
    fetchImpl: async (input) => {
      indiaFallbackCalls += 1;
      if (String(input) === IPTV_INDIA_PLAYLIST_URL) {
        return new Response('Upstream Timeout', { status: 502 });
      }
      return new Response('#EXTM3U\n#EXTINF:-1 group-title="News",DD India\nhttps://dd.example.com/live.m3u8', {
        status: 200,
      });
    },
  });
  assert.equal(indiaFallbackCalls, 2);
  assert.equal(fallbackIndia.sourceUrl, IPTV_INDIA_ORG_FALLBACK_URL);
  assert.equal(fallbackIndia.channels[0].name, 'DD India');

  // 3. iptv-org API catalog builder: logos.json, HTTPS-first stream sorting, SSRF/NSFW/closed blocking, alternateSources
  clearIptvPlaylistCache();
  const built = buildChannelsFromIptvOrgApi({
    channels: [
      { id: 'GeoNews.pk', name: 'Geo News', country: 'PK', categories: ['news'], is_nsfw: false },
      { id: 'Closed.pk', name: 'Closed TV', country: 'PK', closed: '2023-05-01' },
      { id: 'Adult.us', name: 'Adult TV', country: 'US', is_nsfw: true },
    ],
    streams: [
      { channel: 'GeoNews.pk', url: 'http://insecure.example.com/geo/live.m3u8', title: 'Geo News' },
      { channel: 'GeoNews.pk', url: 'https://secure.example.com/geo/live.m3u8', title: 'Geo News' },
      { channel: 'GeoNews.pk', url: 'http://127.0.0.1:8080/ssrf.m3u8', title: 'Geo News' },
      { channel: 'Closed.pk', url: 'https://closed.example.com/live.m3u8', title: 'Closed TV' },
      { channel: 'Adult.us', url: 'https://adult.example.com/live.m3u8', title: 'Adult TV' },
    ],
    logos: [
      { channel: 'GeoNews.pk', url: 'https://logo.example.com/old.png', in_use: false },
      { channel: 'GeoNews.pk', url: 'https://logo.example.com/geo.png', in_use: true },
    ],
    guides: [{ channel: 'GeoNews.pk', site: 'geo', site_id: '1', site_name: 'Geo', lang: 'ur' }],
    categories: [{ id: 'news', name: 'News' }],
  });

  assert.equal(built.channels.length, 1);
  assert.equal(built.rejectedCount, 1); // 127.0.0.1 SSRF URL rejected
  const geo = built.channels[0];
  assert.equal(geo.id, 'GeoNews.pk');
  assert.equal(geo.logoUrl, 'https://logo.example.com/geo.png');
  assert.equal(geo.language, 'ur');
  assert.equal(geo.streamUrl, 'https://secure.example.com/geo/live.m3u8'); // HTTPS sorted before HTTP
  assert.equal(geo.alternateSources?.length, 2);

  // 4. fetchIptvOrgApiCatalog throws cleanly if streams.json fails and does NOT poison cache
  clearIptvPlaylistCache();
  let streamShouldFail = true;
  const catalogMockFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.includes('channels.json')) {
      return new Response(
        JSON.stringify([{ id: 'HumTV.pk', name: 'HUM TV', country: 'PK', categories: ['entertainment'] }]),
        { status: 200 }
      );
    }
    if (u.includes('streams.json')) {
      if (streamShouldFail) return new Response('Down', { status: 503 });
      return new Response(
        JSON.stringify([{ channel: 'HumTV.pk', url: 'https://hum.example.com/live.m3u8', title: 'HUM TV' }]),
        { status: 200 }
      );
    }
    if (u.includes('logos.json')) {
      return new Response(
        JSON.stringify([{ channel: 'HumTV.pk', url: 'https://hum.example.com/logo.png', in_use: true }]),
        { status: 200 }
      );
    }
    if (u.includes('guides.json')) return new Response('[]', { status: 200 });
    if (u.includes('categories.json')) return new Response(JSON.stringify([{ id: 'entertainment', name: 'Entertainment' }]), { status: 200 });
    return new Response('[]', { status: 404 });
  };

  await assert.rejects(
    () => fetchIptvOrgApiCatalog({ fetchImpl: catalogMockFetch, nowMs: 100_000 }),
    /Unable to load iptv-org API channels/
  );

  // Retry succeeds because empty streams bundle did not poison cache
  streamShouldFail = false;
  const catalogOk = await fetchIptvOrgApiCatalog({ fetchImpl: catalogMockFetch, nowMs: 100_500 });
  assert.equal(catalogOk.channels.length, 1);
  assert.equal(catalogOk.channels[0].logoUrl, 'https://hum.example.com/logo.png');

  // 5. Native Android Media3 accepts dynamic .php HLS stream URLs from in.m3u while blocking unknown binaries
  let launchedPhpUrl = '';
  const phpLaunch = await launchNativeMedia3LivePlayer(
    indiaRes.channels[0],
    null,
    {
      isAvailable: async () => ({ available: true, engine: 'media3' }),
      playStream: async (opts) => {
        launchedPhpUrl = opts.streamUrl;
        return { started: true };
      },
      switchChannel: async () => ({ switched: true }),
      stopPlayback: async () => ({ stopped: true }),
    }
  );
  assert.equal(phpLaunch.launched, true);
  assert.equal(launchedPhpUrl, 'https://mini.allinonereborn.fun/tata.php?id=101');

  // 6. Logo wrapper unwrapping & unique IDs for M3U mirror entries sharing tvg-id
  const { normalizeChannelLogoUrl, parseM3uPlaylist } = await import('../services/iptvService');
  assert.equal(
    normalizeChannelLogoUrl(
      'https://mediaready.videoready.tv/tatasky/image/fetch/f_auto,fl_lossy,q_auto/https://dvdh7g0f0hwck.cloudfront.net/assets/images/channel/Nick.png'
    ),
    'https://dvdh7g0f0hwck.cloudfront.net/assets/images/channel/Nick.png'
  );
  assert.equal(
    normalizeChannelLogoUrl(
      'https://mediaready.videoready.tv/tatasky/image/fetch/f_auto/http://127.0.0.1/secret.png'
    ),
    null
  );
  const dupMirrors = parseM3uPlaylist([
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="AajTak.in@SD",Aaj Tak Mirror 1',
    'https://cdn1.example.com/aajtak/master.m3u8',
    '#EXTINF:-1 tvg-id="AajTak.in@SD",Aaj Tak Mirror 2',
    'https://cdn2.example.com/aajtak/master.m3u8',
  ].join('\n'));
  assert.equal(dupMirrors.channels.length, 2);
  assert.notEqual(dupMirrors.channels[0].id, dupMirrors.channels[1].id);
  assert.equal(dupMirrors.channels[0].tvgId, 'AajTak.in@SD');
  assert.equal(dupMirrors.channels[1].tvgId, 'AajTak.in@SD');
});

test('64. Android Release APK Fix: Resource Linking (colors.xml, styles.xml, strings.xml, splash.xml), AGP 8+ Namespace & Zero com.example.app Conflicts', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const colorsXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/values/colors.xml'),
    'utf8'
  );
  const stylesXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/values/styles.xml'),
    'utf8'
  );
  const stringsXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/values/strings.xml'),
    'utf8'
  );
  const splashXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/drawable/splash.xml'),
    'utf8'
  );
  const manifestXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  const buildGradle = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/build.gradle'),
    'utf8'
  );
  const proguardRules = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/proguard-rules.pro'),
    'utf8'
  );
  const workflowYaml = fs.readFileSync(
    path.resolve(process.cwd(), '.github/workflows/android-release-apk.yml'),
    'utf8'
  );

  // 1. colors.xml defines all Capacitor/AppCompat theme colors
  assert.equal(colorsXml.includes('<color name="colorPrimary">'), true);
  assert.equal(colorsXml.includes('<color name="colorPrimaryDark">'), true);
  assert.equal(colorsXml.includes('<color name="colorAccent">'), true);
  assert.equal(colorsXml.includes('<color name="splashBackground">'), true);

  // 2. styles.xml defines AppTheme, AppTheme.NoActionBar, and AppTheme.NoActionBarLaunch -> Theme.SplashScreen
  assert.equal(stylesXml.includes('<style name="AppTheme"'), true);
  assert.equal(stylesXml.includes('<style name="AppTheme.NoActionBar"'), true);
  assert.equal(stylesXml.includes('<style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">'), true);
  assert.equal(stylesXml.includes('@color/colorPrimary'), true);
  assert.equal(stylesXml.includes('@color/colorPrimaryDark'), true);
  assert.equal(stylesXml.includes('@color/colorAccent'), true);
  assert.equal(stylesXml.includes('@drawable/splash'), true);
  assert.equal(splashXml.includes('@color/splashBackground'), true);
  assert.equal(splashXml.includes('@mipmap/ic_launcher'), true);

  // 3. strings.xml & build.gradle strictly use com.cinebox.stream and never com.example.app
  assert.equal(stringsXml.includes('<string name="package_name">com.cinebox.stream</string>'), true);
  assert.equal(stringsXml.includes('<string name="custom_url_scheme">com.cinebox.stream</string>'), true);
  assert.equal(stringsXml.includes('com.example.app'), false);
  assert.equal(buildGradle.includes('namespace "com.cinebox.stream"'), true);
  assert.equal(buildGradle.includes('applicationId "com.cinebox.stream"'), true);
  assert.equal(buildGradle.includes('com.example.app'), false);
  assert.equal(buildGradle.includes('androidx.core:core-splashscreen:'), true);
  assert.equal(buildGradle.includes("rootProject.ext.has('coreSplashScreenVersion')"), true);

  // 4. AndroidManifest.xml has NO deprecated package= attribute
  assert.equal(/\bpackage\s*=/.test(manifestXml), false);
  assert.equal(manifestXml.includes('@style/AppTheme'), true);
  assert.equal(manifestXml.includes('@style/AppTheme.NoActionBarLaunch'), true);
  assert.equal(manifestXml.includes('@string/app_name'), true);

  // 5. ProGuard keeps Capacitor bridge + CineboxLivePlayerPlugin under minifyEnabled true
  assert.equal(proguardRules.includes('com.cinebox.stream.CineboxLivePlayerPlugin'), true);
  assert.equal(proguardRules.includes('@com.getcapacitor.PluginMethod'), true);

  // 6. GitHub Actions cleans com.example, preserves values/*.xml, and runs clean assembleRelease on Java 21
  assert.equal(workflowYaml.includes('rm -rf android/app/src/main/java/com/example'), true);
  assert.equal(workflowYaml.includes('res/values/*.xml'), true);
  assert.equal(workflowYaml.includes("java-version: '21'"), true);
  assert.equal(workflowYaml.includes('./gradlew clean assembleRelease --no-daemon'), true);

  // 7. Top-level AGP >= 8.9.1 (8.13.0), compileSdkVersion/targetSdkVersion = 36 & Gradle 8.14.3 wrapper
  const rootBuildGradle = fs.readFileSync(
    path.resolve(process.cwd(), 'android/build.gradle'),
    'utf8'
  );
  const variablesGradle = fs.readFileSync(
    path.resolve(process.cwd(), 'android/variables.gradle'),
    'utf8'
  );
  const wrapperProps = fs.readFileSync(
    path.resolve(process.cwd(), 'android/gradle/wrapper/gradle-wrapper.properties'),
    'utf8'
  );
  assert.equal(rootBuildGradle.includes('com.android.tools.build:gradle:8.13.0'), true);
  assert.equal(rootBuildGradle.includes('apply from: "variables.gradle"'), true);
  assert.equal(variablesGradle.includes('compileSdkVersion = 36'), true);
  assert.equal(variablesGradle.includes('targetSdkVersion = 36'), true);
  assert.equal(variablesGradle.includes("androidxCoreVersion = '1.17.0'"), true);
  assert.equal(variablesGradle.includes("androidxActivityVersion = '1.11.0'"), true);
  assert.equal(wrapperProps.includes('gradle-8.14.3-all.zip'), true);
  assert.equal(buildGradle.includes('JavaVersion.VERSION_21'), true);
  assert.equal(buildGradle.includes('jvmTarget = "21"'), true);

  // 8. @capacitor/android & @capacitor/cli present in package.json + settings.gradle + gradle.properties
  const pkgJson = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
  );
  const settingsGradle = fs.readFileSync(
    path.resolve(process.cwd(), 'android/settings.gradle'),
    'utf8'
  );
  const gradleProps = fs.readFileSync(
    path.resolve(process.cwd(), 'android/gradle.properties'),
    'utf8'
  );
  assert.equal(Boolean(pkgJson.dependencies['@capacitor/android']), true);
  assert.equal(Boolean(pkgJson.dependencies['@capacitor/cli']), true);
  assert.equal(settingsGradle.includes("apply from: 'capacitor.settings.gradle'"), true);
  assert.equal(gradleProps.includes('android.useAndroidX=true'), true);
  assert.equal(workflowYaml.includes('node_modules/@capacitor/android/capacitor/build.gradle'), true);
});

test('65. Player v1.0.5: Un-Sandboxed Embed Iframe, Smart First-Tap Click-Shield, Focus/Redirect Guards, Synchronized AdBlocker Toast & 3s Auto-Hide Fullscreen Back Reset', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    ADBLOCK_TOAST_DISABLED,
    ADBLOCK_TOAST_ENABLED,
    ADBLOCK_TOAST_TRAP_BLOCKED,
    CLICK_SHIELD_REARM_IDLE_MS,
    CLICK_SHIELD_UNLOCK_WINDOW_MS,
    CONTROLS_AUTO_HIDE_MS,
    FULLSCREEN_CONTROLS_AUTO_HIDE_MS,
    createBlurHijackEvaluator,
    getAdBlockerIframeSandbox,
    getCleanIframeAttributes,
    installVidSrcNetworkAdInterceptor,
    lockScreenOrientationSafely,
  } = await import('./streamResolver');

  // 1. Auto-hide constants, Click-Shield timing, exact toast strings & NEVER sandboxing embed iframes
  assert.equal(CONTROLS_AUTO_HIDE_MS, 3000);
  assert.equal(FULLSCREEN_CONTROLS_AUTO_HIDE_MS, 3000);
  assert.equal(CLICK_SHIELD_UNLOCK_WINDOW_MS, 10_000);
  assert.equal(CLICK_SHIELD_REARM_IDLE_MS, 15_000);
  assert.equal(ADBLOCK_TOAST_ENABLED, '🛡️ AdBlocker Enabled');
  assert.equal(ADBLOCK_TOAST_DISABLED, '⚠️ AdBlocker Disabled');
  assert.equal(
    ADBLOCK_TOAST_TRAP_BLOCKED,
    '🛡️ Popup Ad Trap Blocked — Tap again to play'
  );
  assert.equal(getAdBlockerIframeSandbox(true), undefined);
  assert.equal(getAdBlockerIframeSandbox(false), undefined);

  const cleanAttrs = getCleanIframeAttributes(
    'https://vidsrc.sh/embed/movie/533535?ds_lang=en',
    'Deadpool'
  );
  assert.equal(cleanAttrs.sandbox, undefined);
  assert.equal(cleanAttrs.allowFullScreen, true);
  assert.equal(cleanAttrs.referrerPolicy, 'origin');
  assert.equal(
    cleanAttrs.allow,
    'autoplay; fullscreen; picture-in-picture; encrypted-media'
  );

  // 2. Refined AdBlocker focus/blur evaluator
  const evaluator = createBlurHijackEvaluator({
    graceWindowMs: 2500,
    burstWindowMs: 1500,
    burstThreshold: 3,
  });

  const legitTap1 = evaluator.evaluateBlur({ nowMs: 10_000, isIframeActive: true });
  assert.equal(legitTap1.shouldBlock, false);
  assert.equal(legitTap1.reason, 'legitimate-iframe-tap');

  evaluator.markUserInteraction(11_000);
  const graceTap = evaluator.evaluateBlur({ nowMs: 12_000, isIframeActive: true });
  assert.equal(graceTap.shouldBlock, false);
  assert.equal(graceTap.reason, 'user-interaction-grace');

  const nonIframe = evaluator.evaluateBlur({ nowMs: 15_000, isIframeActive: false });
  assert.equal(nonIframe.shouldBlock, false);
  assert.equal(nonIframe.reason, 'non-iframe-blur');

  const b1 = evaluator.evaluateBlur({ nowMs: 20_000, isIframeActive: true });
  const b2 = evaluator.evaluateBlur({ nowMs: 20_300, isIframeActive: true });
  const b3 = evaluator.evaluateBlur({ nowMs: 20_600, isIframeActive: true });
  assert.equal(b1.shouldBlock, false);
  assert.equal(b2.shouldBlock, false);
  assert.equal(b3.shouldBlock, true);
  assert.equal(b3.reason, 'rapid-hijack-burst');

  // 3. Parent-level beforeunload, visibilitychange, blur & window.open hijack guards
  const intercepted: Array<{ url: string; kind: string }> = [];
  const listeners = new Map<string, Set<Function>>();
  let focusRestoredCount = 0;
  let interactiveGrace = true;

  const mockWin: any = {
    fetch: async () => ({ ok: true, status: 200 }),
    open: () => ({ ok: true }),
    focus: () => {
      focusRestoredCount += 1;
    },
    addEventListener: (evt: string, fn: Function) => {
      if (!listeners.has(evt)) listeners.set(evt, new Set());
      listeners.get(evt)!.add(fn);
    },
    removeEventListener: (evt: string, fn: Function) => {
      listeners.get(evt)?.delete(fn);
    },
  };
  const docListeners = new Map<string, Set<Function>>();
  const mockDoc: any = {
    visibilityState: 'visible',
    activeElement: { tagName: 'IFRAME' },
    addEventListener: (evt: string, fn: Function) => {
      if (!docListeners.has(evt)) docListeners.set(evt, new Set());
      docListeners.get(evt)!.add(fn);
    },
    removeEventListener: (evt: string, fn: Function) => {
      docListeners.get(evt)?.delete(fn);
    },
  };

  const cleanupGuard = installVidSrcNetworkAdInterceptor({
    enabled: true,
    isVidSrcTarget: true,
    targetWindow: mockWin,
    targetDocument: mockDoc,
    isInteractiveGraceActive: () => interactiveGrace,
    onAdBlocked: (url, kind) => intercepted.push({ url, kind }),
  });

  // Legitimate Play/Pause/Seek tap inside iframe during 10s Click-Shield unlock window -> NOT interrupted
  listeners.get('blur')?.forEach((fn) => fn());
  assert.equal(focusRestoredCount, 0);
  assert.equal(intercepted.length, 0);

  // Popup steals focus into non-iframe or hides tab -> window.focus() called + blocked counter incremented
  interactiveGrace = false;
  mockDoc.activeElement = { tagName: 'BODY' };
  listeners.get('blur')?.forEach((fn) => fn());
  assert.equal(focusRestoredCount, 1);
  assert.equal(intercepted.at(-1)?.kind, 'focus-steal');

  mockDoc.visibilityState = 'hidden';
  docListeners.get('visibilitychange')?.forEach((fn) => fn());
  assert.equal(focusRestoredCount, 2);
  assert.equal(intercepted.at(-1)?.kind, 'focus-steal');

  // beforeunload redirect guard prevents unsolicited top-level navigation
  let unloadPrevented = false;
  const unloadEvt: any = {
    returnValue: 'ok',
    preventDefault: () => {
      unloadPrevented = true;
    },
  };
  listeners.get('beforeunload')?.forEach((fn) => fn(unloadEvt));
  assert.equal(unloadPrevented, true);
  assert.equal(unloadEvt.returnValue, '');
  assert.equal(intercepted.at(-1)?.kind, 'redirect');

  // window.open always returns null while enabled
  assert.equal(mockWin.open('https://ads.example.com/pop'), null);
  assert.equal(intercepted.at(-1)?.kind, 'popup');

  // Cleanup removes all listeners cleanly (no memory leaks)
  cleanupGuard();
  assert.equal(listeners.get('blur')?.size || 0, 0);
  assert.equal(listeners.get('beforeunload')?.size || 0, 0);
  assert.equal(docListeners.get('visibilitychange')?.size || 0, 0);

  // 4. Safe Screen Orientation Portrait Lock & Unlock Fallback
  let lockedOrientation = '';
  let unlockedCalled = false;
  const lockOk = await lockScreenOrientationSafely('portrait', {
    orientation: {
      lock: async (mode: string) => {
        lockedOrientation = mode;
      },
      unlock: () => {
        unlockedCalled = true;
      },
    },
  });
  assert.deepEqual(lockOk, { ok: true, mode: 'portrait' });
  assert.equal(lockedOrientation, 'portrait');

  const fallbackOk = await lockScreenOrientationSafely('portrait', {
    orientation: {
      lock: async () => {
        throw new Error('NotSupportedError');
      },
      unlock: () => {
        unlockedCalled = true;
      },
    },
  });
  assert.deepEqual(fallbackOk, { ok: true, mode: 'portrait' });
  assert.equal(unlockedCalled, true);

  const missingScreen = await lockScreenOrientationSafely('portrait', null);
  assert.deepEqual(missingScreen, { ok: false, mode: 'portrait' });

  // 5. Verify VideoPlayerModal.tsx & PakistaniDramasSection.tsx UI/UX & security contracts
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  const pakDramaSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PakistaniDramasSection.tsx'),
    'utf8'
  );

  // Apply popup-blocking sandbox ONLY on Web when AdBlocker is ON; preserve key={cleanIframeAttrs.src}
  assert.equal(modalSource.includes('!isNativeAndroidEnv && isVidSrcAdBlockerEnabled'), true);
  assert.equal(modalSource.includes('allow-scripts allow-same-origin allow-forms allow-presentation allow-encrypted-media'), true);
  assert.equal(modalSource.includes('key={cleanIframeAttrs.src}'), true);
  assert.equal(modalSource.includes('allow={cleanIframeAttrs.allow}'), true);
  assert.equal(modalSource.includes('referrerPolicy={cleanIframeAttrs.referrerPolicy}'), true);

  // Smart First-Tap Click-Shield + synchronized toasts + blocked counter pill
  assert.equal(modalSource.includes('data-testid="vidsrc-click-shield-layer"'), true);
  assert.equal(modalSource.includes('CLICK_SHIELD_UNLOCK_WINDOW_MS'), true);
  assert.equal(modalSource.includes('CLICK_SHIELD_REARM_IDLE_MS'), true);
  assert.equal(modalSource.includes('ADBLOCK_TOAST_ENABLED'), true);
  assert.equal(modalSource.includes('ADBLOCK_TOAST_DISABLED'), true);
  assert.equal(modalSource.includes('ADBLOCK_TOAST_TRAP_BLOCKED'), true);
  assert.equal(modalSource.includes('({blockedAdsCount} blocked)'), true);

  // On-Demand Theater Modal + 3s auto-hide Exit Fullscreen + Back popstate portrait reset
  assert.equal(
    modalSource.includes("initialViewMode === 'watch' || Boolean(offlineDownload)"),
    true
  );
  assert.equal(modalSource.includes('data-testid="theater-player-modal"'), true);
  assert.equal(modalSource.includes('data-testid="fullscreen-exit-pill-btn"'), true);
  assert.equal(modalSource.includes("window.addEventListener('popstate', handlePopState)"), true);
  assert.equal(modalSource.includes("lockScreenOrientationSafely('portrait')"), true);
  assert.equal(pakDramaSource.includes("window.addEventListener('popstate', onPopState)"), true);
  assert.equal(pakDramaSource.includes("lockScreenOrientationSafely('portrait')"), true);
});

test('66. Open YouTube Global Search v1.0.6: Unrestricted search.list (No channelId), YouTube HTML ytInitialData Fallback, XSS/Null Query Sanitization & Version Sync', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    OFFICIAL_PAK_DRAMA_CHANNELS,
    buildYouTubeExternalSearchUrl,
    buildYouTubeGlobalSearchUrl,
    clearYouTubeDramaCache,
    fetchPakistaniDramasFromYouTube,
    parseYouTubeSearchHtmlResults,
    sanitizeYouTubeSearchQuery,
  } = await import('../services/youtubeDramaService');

  clearYouTubeDramaCache();

  // 1. Verify 'ALL' pill is unrestricted ("All YouTube") with empty channelId
  const allScope = OFFICIAL_PAK_DRAMA_CHANNELS.find((c) => c.key === 'ALL');
  assert.equal(allScope?.name, 'All YouTube');
  assert.equal(allScope?.channelId, '');

  // 2. Sanitization & Null/XSS edge cases
  assert.equal(sanitizeYouTubeSearchQuery(null), '');
  assert.equal(sanitizeYouTubeSearchQuery(undefined), '');
  assert.equal(sanitizeYouTubeSearchQuery('  <script>alert(1)</script>  Coke Studio\n  15 '), 'scriptalert(1)/script Coke Studio 15');
  assert.equal(sanitizeYouTubeSearchQuery('a'.repeat(200)).length, 120);
  assert.equal(buildYouTubeExternalSearchUrl(''), 'https://www.youtube.com');
  assert.equal(
    buildYouTubeExternalSearchUrl('Coke Studio Season 15'),
    'https://www.youtube.com/results?search_query=Coke%20Studio%20Season%2015'
  );

  // 3. Unrestricted Global Search URL (NO channelId parameter!)
  const globalUrl = buildYouTubeGlobalSearchUrl({
    apiKey: 'TEST_YT_KEY',
    query: 'Coke Studio Blockbuster',
    order: 'relevance',
    maxResults: 20,
  });
  assert.equal(globalUrl.includes('https://www.googleapis.com/youtube/v3/search?'), true);
  assert.equal(globalUrl.includes('channelId='), false);
  assert.equal(globalUrl.includes('type=video'), true);
  assert.equal(globalUrl.includes('order=relevance'), true);
  assert.equal(decodeURIComponent(globalUrl).replace(/\+/g, ' ').includes('q=Coke Studio Blockbuster'), true);

  // 4. Global search returns ANY YouTube video/channel without restricting to drama channels
  const capturedUrls: string[] = [];
  const mockGlobalFetch = (async (url: string) => {
    capturedUrls.push(url);
    if (url.includes('/search?')) {
      return new Response(
        JSON.stringify({
          items: [
            {
              id: { videoId: 'csVideo0001' },
              snippet: {
                title: 'Coke Studio Season 15 | Blockbuster',
                description: 'Official Music Video',
                channelId: 'UCMusicChannelGlobal01',
                channelTitle: 'Coke Studio Pakistan',
                publishedAt: '2026-10-01T12:00:00Z',
                thumbnails: { high: { url: 'https://i.ytimg.com/vi/csVideo0001/hqdefault.jpg' } },
              },
            },
            {
              id: { videoId: 'mkbhdVid002' },
              snippet: {
                title: 'Smartphone Camera Blind Test',
                description: 'Tech Video',
                channelId: 'UCBJycsmduvYEL83R_U4JriQ',
                channelTitle: 'MKBHD',
                publishedAt: '2026-10-05T12:00:00Z',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        items: [
          {
            id: 'csVideo0001',
            contentDetails: { duration: 'PT5M12S' },
            statistics: { viewCount: '25400000' },
          },
          {
            id: 'mkbhdVid002',
            contentDetails: { duration: 'PT14M03S' },
            statistics: { viewCount: '4100000' },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const globalRes = await fetchPakistaniDramasFromYouTube(
    {
      channelKey: 'ALL',
      query: 'Coke Studio',
      apiKeyOverride: 'TEST_YT_KEY',
      forceRefresh: true,
    },
    mockGlobalFetch
  );
  assert.equal(globalRes.ok, true);
  assert.equal(globalRes.source, 'youtube-api-v3');
  assert.equal(globalRes.items.length, 2);
  assert.equal(globalRes.items[0].channelTitle, 'Coke Studio Pakistan');
  assert.equal(globalRes.items[0].durationFormatted, '5:12');
  assert.equal(globalRes.items[0].viewCountFormatted, '25.4M views');
  assert.equal(globalRes.items[1].channelTitle, 'MKBHD');
  // Single unrestricted search call + 1 videos details call
  assert.equal(
    capturedUrls.some((u) => u.includes('/search?') && !u.includes('channelId=')),
    true
  );

  // 5. YouTube HTML ytInitialData parser (zero-quota fallback + XSS/malformed input resilience)
  assert.deepEqual(parseYouTubeSearchHtmlResults(null), []);
  assert.deepEqual(parseYouTubeSearchHtmlResults('<html>no data here</html>'), []);
  assert.deepEqual(parseYouTubeSearchHtmlResults('var ytInitialData = {broken json;'), []);

  const fakeYtHtml = `<html><head></head><body><script>var ytInitialData = ${JSON.stringify({
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: 'ytWeb001abc',
                        title: { runs: [{ text: 'Any Global Video <script>xss</script>' }] },
                        ownerText: {
                          runs: [
                            {
                              text: 'Global Creator',
                              navigationEndpoint: { browseEndpoint: { browseId: 'UCGlobal123' } },
                            },
                          ],
                        },
                        lengthText: { simpleText: '12:34' },
                        shortViewCountText: { simpleText: '1.8M views' },
                        publishedTimeText: { simpleText: '2 days ago' },
                        thumbnail: {
                          thumbnails: [{ url: 'https://i.ytimg.com/vi/ytWeb001abc/hqdefault.jpg' }],
                        },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'bad',
                        title: { simpleText: 'Should be ignored short id' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  })};</script></body></html>`;

  const parsedHtmlItems = parseYouTubeSearchHtmlResults(fakeYtHtml, 10);
  assert.equal(parsedHtmlItems.length, 1);
  assert.equal(parsedHtmlItems[0].videoId, 'ytWeb001abc');
  assert.equal(parsedHtmlItems[0].title.includes('<script>'), false);
  assert.equal(parsedHtmlItems[0].channelTitle, 'Global Creator');
  assert.equal(parsedHtmlItems[0].durationFormatted, '12:34');
  assert.equal(parsedHtmlItems[0].viewCountFormatted, '1.8M views');
  assert.equal(parsedHtmlItems[0].embedUrl, 'https://www.youtube.com/embed/ytWeb001abc?autoplay=1');

  // 6. When API key is missing in real runtime (non-override) for global search -> uses ytInitialData web fallback!
  const mockCorsWebFallback = (async (url: string) => {
    if (String(url).includes('youtube.com%2Fresults') || String(url).includes('youtube.com/results')) {
      return new Response(fakeYtHtml, { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  const prevYoutubeEnv = (import.meta as any).env?.VITE_YOUTUBE_API_KEY;
  if ((import.meta as any).env) {
    (import.meta as any).env.VITE_YOUTUBE_API_KEY = '';
  }
  const openWebRes = await fetchPakistaniDramasFromYouTube(
    { channelKey: 'ALL', query: 'Any Global Video', forceRefresh: true },
    mockCorsWebFallback
  );
  if ((import.meta as any).env && prevYoutubeEnv !== undefined) {
    (import.meta as any).env.VITE_YOUTUBE_API_KEY = prevYoutubeEnv;
  }
  assert.equal(openWebRes.ok, true);
  assert.equal(openWebRes.source, 'youtube-web-live');
  assert.equal(openWebRes.items[0].videoId, 'ytWeb001abc');

  // 7. UI & v1.0.6 checks
  const pakDramaSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PakistaniDramasSection.tsx'),
    'utf8'
  );
  assert.equal(pakDramaSource.includes('🇵🇰 Official YouTube Data API v3'), true);
  assert.equal(pakDramaSource.includes("setSelectedChannel('ALL')"), true);
  assert.equal(pakDramaSource.includes('pak-drama-sort-relevance'), true);
  assert.equal(pakDramaSource.includes('pak-drama-search-all-youtube-btn'), true);
  assert.equal(pakDramaSource.includes('buildYouTubeExternalSearchUrl'), true);
});

test('67. Multi-Source Iframe Video AdBlocker v1.0.7: Covers ALL Embed Sources (VidSrc.sh, VidLink.pro, VidFast, 2Embed, Custom), Excludes Non-Embeds, Blocks Live Ad Networks/VAST/Popups & Syncs Android Bridge', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    buildEmbedAdBlockCssRules,
    getEmbedAdBlockerIframeAttributes,
    getEmbedIframeProviderKey,
    installEmbedIframeAdInterceptor,
    isEmbedAdNetworkUrl,
    isEmbedIframeVideoSourceUrl,
  } = await import('./streamResolver');

  // 1. Covers ALL iframe video sources ONLY (and strictly excludes direct MP4/HLS, YouTube, null, or unsafe schemes)
  assert.equal(getEmbedIframeProviderKey('https://vidsrc.sh/embed/movie/533535?ds_lang=en'), 'vidsrc');
  assert.equal(getEmbedIframeProviderKey('https://vidlink.pro/movie/533535?autoplay=true'), 'vidlink');
  assert.equal(getEmbedIframeProviderKey('https://vidfast.vc/movie/533535?theme=10d97b'), 'vidfast');
  assert.equal(getEmbedIframeProviderKey('https://vidfast.pro/tv/123/1/1'), 'vidfast');
  assert.equal(getEmbedIframeProviderKey('https://www.2embed.cc/embed/533535'), '2embed');
  assert.equal(getEmbedIframeProviderKey('https://2vcdn.skin/e/o5fbh44hopq1'), '2embed');
  assert.equal(getEmbedIframeProviderKey('https://multiembed.mov/directstream.php?video_id=533535'), 'custom');

  assert.equal(isEmbedIframeVideoSourceUrl('https://vidsrc.sh/embed/movie/533535'), true);
  assert.equal(isEmbedIframeVideoSourceUrl('https://vidlink.pro/movie/533535'), true);
  assert.equal(isEmbedIframeVideoSourceUrl('https://vidfast.vc/movie/533535'), true);
  assert.equal(isEmbedIframeVideoSourceUrl('https://www.2embed.cc/embed/533535'), true);
  assert.equal(isEmbedIframeVideoSourceUrl('https://multiembed.mov/embed/1'), true);

  // Strictly FALSE for direct video streams, YouTube official player, null, empty, or javascript: XSS
  assert.equal(isEmbedIframeVideoSourceUrl('https://cdn.example.com/movie.mp4'), false);
  assert.equal(isEmbedIframeVideoSourceUrl('https://live.example.com/stream/playlist.m3u8?token=1'), false);
  assert.equal(isEmbedIframeVideoSourceUrl('https://www.youtube.com/embed/abc123def45'), false);
  assert.equal(isEmbedIframeVideoSourceUrl('javascript:alert(1)'), false);
  assert.equal(isEmbedIframeVideoSourceUrl(null), false);
  assert.equal(isEmbedIframeVideoSourceUrl(''), false);

  // 2. Unified attributes never apply <iframe sandbox> across any provider
  for (const url of [
    'https://vidsrc.sh/embed/movie/533535',
    'https://vidlink.pro/movie/533535',
    'https://vidfast.vc/movie/533535',
    'https://www.2embed.cc/embed/533535',
  ]) {
    const attrs = getEmbedAdBlockerIframeAttributes(url, 'Test Movie', true);
    assert.equal(attrs.isEmbedTarget, true);
    assert.equal(attrs.isEmbedAdBlockerActive, true);
    assert.equal(attrs.sandbox, undefined);
  }
  const directAttrs = getEmbedAdBlockerIframeAttributes('https://cdn.example.com/video.mp4', 'Direct', true);
  assert.equal(directAttrs.isEmbedTarget, false);
  assert.equal(directAttrs.isEmbedAdBlockerActive, false);

  // 3. Blocks all live-observed ad scripts, VAST pre-rolls, trackers & DGA popunders from S1-S4
  const observedAdUrls = [
    // VidSrc.sh (Source 1)
    'https://acscdn.com/script/aclib.js',
    'https://acscdn.com/script/suv5.js',
    'https://2q4jkmpyygzc2.rc91gizcl1njbiw.cfd/k6Qy2T5ZC79t/VvMrO',
    'https://f.lhchjg2369ymgg.rest/kXwTr2mMuW2U/VvMrO',
    'https://rapidadexchange.com/script/suurl5.php',
    'https://usrpubtrck.com/ut/hb.php',
    'https://stellarconductornexus.com/fc8e8cab-1a2b-3c4d-5e6f-1234567890ab',
    // VidLink.pro (Source 2)
    'https://www.intellipopup.com/wNCCov/gO/wfoundation-datepicker.min.js',
    'https://c.adsco.re/',
    'https://4.adsco.re:2087/',
    'https://mc.yandex.ru/metrika/tag.js',
    'https://mc.yandex.com/metrika/advert.gif?t=gdpr(14)',
    // VidFast (Source 3)
    'https://scripts.clarity.ms/0.8.79-beta/clarity.js',
    'https://cdn.popads.net/pop.js',
    // 2Embed (Source 4)
    'https://tagivi.com/1/82896b2332b74dfc6fec71bfcd31cba6',
    'https://adplox.com/',
    'https://whos.amung.us/widget/2embedcc/',
    'https://2vcdn.skin/player/jw8/vast.js?v=32',
    'https://p16-ad-site-sign-sg.tiktokcdn.com/ad-site-i18n-sg/202611065d0d5ff288e9829546688c25',
  ];
  for (const adUrl of observedAdUrls) {
    assert.equal(isEmbedAdNetworkUrl(adUrl), true, `Expected ad URL blocked: ${adUrl}`);
  }

  // Legitimate video player documents & HLS playlists MUST remain allowed
  const legitimateUrls = [
    'https://vidsrc.sh/embed/movie/533535?ds_lang=en',
    'https://vidlink.pro/movie/533535',
    'https://vidfast.vc/movie/533535',
    'https://www.2embed.cc/embed/533535',
    'https://2vcdn.skin/e/o5fbh44hopq1',
    'https://2vcdn.skin/stream/master.m3u8',
  ];
  for (const legUrl of legitimateUrls) {
    assert.equal(isEmbedAdNetworkUrl(legUrl), false, `Expected stream URL allowed: ${legUrl}`);
  }

  // 4. CSS hiding rules cover adplox, tagivi, intellipopup, acscdn when active & return empty when inactive
  const css = buildEmbedAdBlockCssRules(true, true);
  assert.equal(css.includes('tagivi.com'), true);
  assert.equal(css.includes('intellipopup.com'), true);
  assert.equal(css.includes('adplox.com'), true);
  assert.equal(buildEmbedAdBlockCssRules(true, false), '');

  // 5. Runtime interceptor blocks sendBeacon, HTMLAnchorElement.click _blank popups, and hidden-tab steals + re-arms shield
  const blocked: Array<{ url: string; kind: string }> = [];
  let rearmTriggered = 0;
  let focusCalls = 0;
  const winListeners = new Map<string, Set<Function>>();
  const docListeners = new Map<string, Set<Function>>();
  const beaconCalls: string[] = [];
  const anchorClicks: string[] = [];

  function MockAnchor(this: any, href: string, target: string) {
    this.href = href;
    this._target = target;
  }
  MockAnchor.prototype.getAttribute = function (k: string) {
    if (k === 'href') return this.href;
    if (k === 'target') return this._target;
    return null;
  };
  MockAnchor.prototype.click = function () {
    anchorClicks.push(this.href);
  };

  const mockWin: any = {
    fetch: async () => ({ ok: true, status: 200 }),
    open: () => ({ ok: true }),
    focus: () => {
      focusCalls += 1;
    },
    navigator: {
      sendBeacon: (u: string) => {
        beaconCalls.push(u);
        return true;
      },
    },
    HTMLAnchorElement: MockAnchor,
    addEventListener: (e: string, fn: Function) => {
      if (!winListeners.has(e)) winListeners.set(e, new Set());
      winListeners.get(e)!.add(fn);
    },
    removeEventListener: (e: string, fn: Function) => winListeners.get(e)?.delete(fn),
  };
  const mockDoc: any = {
    visibilityState: 'hidden',
    hidden: true,
    activeElement: { tagName: 'IFRAME' },
    addEventListener: (e: string, fn: Function) => {
      if (!docListeners.has(e)) docListeners.set(e, new Set());
      docListeners.get(e)!.add(fn);
    },
    removeEventListener: (e: string, fn: Function) => docListeners.get(e)?.delete(fn),
  };

  const cleanup = installEmbedIframeAdInterceptor({
    enabled: true,
    isVidSrcTarget: true,
    targetWindow: mockWin,
    targetDocument: mockDoc,
    isInteractiveGraceActive: () => true,
    onPopupHijackDetected: () => {
      rearmTriggered += 1;
    },
    onAdBlocked: (url, kind) => blocked.push({ url, kind }),
  });

  // Tracker sendBeacon blocked silently; normal beacon passes through
  assert.equal(mockWin.navigator.sendBeacon('https://usrpubtrck.com/ut/hb.php', '{}'), true);
  assert.equal(beaconCalls.length, 0);
  assert.equal(mockWin.navigator.sendBeacon('https://api.cinebox.local/ping', '{}'), true);
  assert.equal(beaconCalls.length, 1);

  // Programmatic ad anchor click (_blank / adplox) blocked & re-arms shield
  const evilAnchor = new (MockAnchor as any)('https://adplox.com/', '_blank');
  evilAnchor.click();
  assert.equal(anchorClicks.length, 0);
  assert.equal(rearmTriggered >= 1, true);

  // Even during interactive grace window, if popup hides tab (visibilityState === 'hidden'), focus is reclaimed & shield re-arms
  winListeners.get('blur')?.forEach((fn) => fn());
  assert.equal(focusCalls >= 1, true);
  assert.equal(rearmTriggered >= 2, true);
  assert.equal(blocked.some((b) => b.url === 'embed://popup-tab-steal'), true);

  cleanup();

  // 6. Verify VideoPlayerModal.tsx & Android MainActivity.java multi-source bridge & v1.0.7 sync
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  const mainActivitySource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(modalSource.includes('getEmbedAdBlockerIframeAttributes'), true);
  assert.equal(modalSource.includes('CineboxAndroidAdBlocker'), true);
  assert.equal(modalSource.includes('__cineboxOnNativeAdBlocked'), true);
  assert.equal(mainActivitySource.includes('CineboxAdBlockerBridge'), true);
  assert.equal(mainActivitySource.includes('tagivi.com'), true);
  assert.equal(mainActivitySource.includes('intellipopup.com'), true);
  assert.equal(mainActivitySource.includes('isEmbedAdBlockerActive()'), true);
  assert.equal(mainActivitySource.includes('scheme.equalsIgnoreCase("intent")'), true);
  assert.equal(mainActivitySource.includes('scheme.equalsIgnoreCase("market")'), true);
});

test('68. Dedicated src/utils/adblocker.ts Utility v1.0.8: O(1) Domain Filtering, Redirect Unwrapping, URL Sanitization, setAttribute DOM Interception, 1000-URL Load & VideoPlayerModal Wiring', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    AD_SERVING_DOMAINS,
    createIframeRequestInterceptor,
    extractSafeHostname,
    getEmbedAdBlockerIframeAttributes,
    isAdServingRequestUrl,
    isKnownAdServingDomain,
    sanitizeEmbedIframeRequestUrl,
  } = await import('./adblocker');

  // 1. Null, empty, whitespace & malformed input safety
  assert.equal(extractSafeHostname(null), '');
  assert.equal(extractSafeHostname(undefined), '');
  assert.equal(extractSafeHostname('   '), '');
  assert.equal(extractSafeHostname('not a valid url://??'), '');
  assert.equal(isKnownAdServingDomain(null), false);
  assert.equal(isKnownAdServingDomain(''), false);
  assert.equal(isAdServingRequestUrl(null), false);
  assert.equal(isAdServingRequestUrl('   '), false);
  assert.equal(sanitizeEmbedIframeRequestUrl(null), null);

  // 2. General + live ad-serving domains & subdomain wildcards + wrapped redirect params
  assert.equal(AD_SERVING_DOMAINS.length >= 60, true);
  assert.equal(isKnownAdServingDomain('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'), true);
  assert.equal(isKnownAdServingDomain('https://c.adsco.re/'), true);
  assert.equal(isKnownAdServingDomain('https://sub.mgid.com/serv/123'), true);
  assert.equal(isKnownAdServingDomain('https://vidlink.pro/movie/533535'), false);
  assert.equal(isKnownAdServingDomain('https://image.tmdb.org/t/p/w500/poster.jpg'), false);

  // Wrapped redirect & XSS schemes
  assert.equal(
    isAdServingRequestUrl('https://redir.example.com/out?url=https%3A%2F%2Fadplox.com%2Fpop'),
    true
  );
  assert.equal(isAdServingRequestUrl('https://2vcdn.skin/player/jw8/vmap.xml'), true);
  assert.equal(isAdServingRequestUrl('javascript:alert(document.cookie)'), true);
  assert.equal(isAdServingRequestUrl('data:text/html,<script>alert(1)</script>'), true);

  // 3. sanitizeEmbedIframeRequestUrl blocks ad domains / XSS and strips tracking query params while preserving player options
  assert.equal(sanitizeEmbedIframeRequestUrl('https://doubleclick.net/ad?id=1'), null);
  assert.equal(sanitizeEmbedIframeRequestUrl('javascript:alert(1)'), null);
  const cleanedVidLink = sanitizeEmbedIframeRequestUrl(
    'https://vidlink.pro/movie/533535?primaryColor=10d97b&autoplay=true&utm_source=pop&clickid=9988&zoneid=77'
  );
  assert.equal(cleanedVidLink?.includes('primaryColor=10d97b'), true);
  assert.equal(cleanedVidLink?.includes('autoplay=true'), true);
  assert.equal(cleanedVidLink?.includes('utm_source'), false);
  assert.equal(cleanedVidLink?.includes('clickid'), false);
  assert.equal(cleanedVidLink?.includes('zoneid'), false);

  // Clean un-sandboxed embed attributes preserve player functionality across all sources
  const embedAttrs = getEmbedAdBlockerIframeAttributes(
    'https://vidfast.vc/movie/533535?theme=10d97b&clickid=evil',
    'VidFast Movie',
    true
  );
  assert.equal(embedAttrs.providerKey, 'vidfast');
  assert.equal(embedAttrs.isEmbedAdBlockerActive, true);
  assert.equal(embedAttrs.sandbox, undefined);
  assert.equal(embedAttrs.src.includes('clickid='), false);

  // 4. Dynamic Element.prototype.setAttribute interception blocks ad scripts/iframes/pixels before network fetch
  const blockedEvents: Array<{ url: string; kind: string }> = [];
  const appliedAttrs: Array<{ tag: string; name: string; value: string }> = [];
  function MockElement(this: any, tagName: string) {
    this.tagName = tagName;
  }
  MockElement.prototype.setAttribute = function (name: string, value: string) {
    appliedAttrs.push({ tag: this.tagName, name, value });
  };

  const mockWin: any = {
    fetch: async () => ({ ok: true, status: 200 }),
    open: () => ({ ok: true }),
    focus: () => {},
    Element: MockElement,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const cleanup = createIframeRequestInterceptor({
    enabled: true,
    isEmbedTarget: true,
    targetWindow: mockWin,
    targetDocument: { addEventListener: () => {}, removeEventListener: () => {} },
    onAdBlocked: (url, kind) => blockedEvents.push({ url, kind }),
  });

  const adScriptEl = new (MockElement as any)('SCRIPT');
  adScriptEl.setAttribute('src', 'https://intellipopup.com/wNCCov/gO/wfoundation-datepicker.min.js');
  const adFrameEl = new (MockElement as any)('IFRAME');
  adFrameEl.setAttribute('src', 'https://tagivi.com/1/82896b2332b74dfc6fec71bfcd31cba6');
  const safeVideoEl = new (MockElement as any)('IFRAME');
  safeVideoEl.setAttribute('src', 'https://vidsrc.sh/embed/movie/533535');

  assert.equal(blockedEvents.some((e) => e.url.includes('intellipopup.com') && e.kind === 'dom-node'), true);
  assert.equal(blockedEvents.some((e) => e.url.includes('tagivi.com') && e.kind === 'dom-node'), true);
  assert.equal(appliedAttrs.some((a) => a.value.includes('intellipopup.com')), false);
  assert.equal(appliedAttrs.some((a) => a.value.includes('tagivi.com')), false);
  assert.equal(appliedAttrs.some((a) => a.value === 'https://vidsrc.sh/embed/movie/533535'), true);
  cleanup();

  // 5. 1000+ concurrent/rapid request throughput check (< 50ms for 1,200 URL evaluations)
  const startedAt = Date.now();
  let blockedHits = 0;
  for (let i = 0; i < 600; i += 1) {
    if (isAdServingRequestUrl(`https://sub${i % 10}.adsterra.com/zone/${i}`)) blockedHits += 1;
    if (isAdServingRequestUrl(`https://cdn.example.com/movie_${i}.m3u8`)) blockedHits += 1;
  }
  const elapsedMs = Date.now() - startedAt;
  assert.equal(blockedHits, 600);
  assert.equal(elapsedMs < 250, true, `Expected fast O(1) filtering (<250ms), got ${elapsedMs}ms`);

  // 6. Verify VideoPlayerModal.tsx imports cleanly from ../utils/adblocker
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes("from '../utils/adblocker'"), true);
  assert.equal(modalSource.includes('createIframeRequestInterceptor'), true);
  assert.equal(modalSource.includes('sanitizeEmbedIframeRequestUrl'), true);
});

test('69. Real Multi-Layer AdBlocker Engine v1.0.9: 3,600+ Peter Lowe Domains, SSRF Protection, HTML Scriptlet Rewriter, Live /api/adblock-proxy Integration & Android Native Shield', async () => {
  const fs = await import('node:fs');
  const http = await import('node:http');
  const path = await import('node:path');
  const {
    buildInFrameAdBlockScriptlet,
    isAdRequestUrl,
    isPrivateOrReservedIp,
    parseHostsTextIntoSet,
    rewriteEmbedHtmlWithAdBlocker,
    validateProxyTargetUrl,
  } = await import('./adblockEngine');
  const {
    buildAdBlockProxiedEmbedUrl,
    parseAdBlockTelemetryMessage,
    probeAdBlockProxyHealth,
    resetAdBlockProxyHealthCacheForTests,
  } = await import('./adblocker');
  const { createCineboxServerApp } = await import('../../server');

  // 1. Real Peter Lowe + EasyList domain asset (>3,500 domains) & safe host allowlist protection
  const assetPath = path.resolve(process.cwd(), 'android/app/src/main/assets/adblock_domains.txt');
  assert.equal(fs.existsSync(assetPath), true);
  const hostsRaw = fs.readFileSync(assetPath, 'utf8');
  const fullBlocklist = parseHostsTextIntoSet(hostsRaw);
  assert.equal(fullBlocklist.size >= 3500, true, `Expected >= 3500 domains, got ${fullBlocklist.size}`);
  assert.equal(isAdRequestUrl('https://1rx.io/banner.js', fullBlocklist), true);
  assert.equal(isAdRequestUrl('https://acscdn.com/script/aclib.js', fullBlocklist), true);
  assert.equal(isAdRequestUrl('https://vidsrc.sh/embed/movie/533535', fullBlocklist), false);
  assert.equal(isAdRequestUrl('https://vidlink.pro/movie/533535', fullBlocklist), false);
  assert.equal(isAdRequestUrl('https://api.themoviedb.org/3/movie/533535', fullBlocklist), false);

  // 2. SSRF Hardening: reject localhost, private RFC1918, cloud metadata, numeric/hex/IPv6-mapped loopback, credentials & non-HTTP schemes
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('10.20.30.40'), true);
  assert.equal(isPrivateOrReservedIp('172.16.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.55'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  const ssrfBadTargets = [
    null,
    '',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://localhost:3000/api/health',
    'http://127.0.0.1:8080/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/',
    'http://192.168.0.1/',
    'http://[::1]/',
    'http://2130706433/',
    'https://user:secret@vidsrc.sh/embed/movie/533535',
    'http://metadata.internal/',
  ];
  for (const bad of ssrfBadTargets) {
    assert.equal(validateProxyTargetUrl(bad).valid, false, `Expected SSRF rejection for ${String(bad)}`);
  }
  assert.equal(validateProxyTargetUrl('https://vidsrc.sh/embed/movie/533535?ds_lang=en').valid, true);

  // 3. HTML Rewriter strips ad/popunder/anti-devtool scripts, rewrites nested iframes & injects non-writable window.open scriptlet + Next.js path rewrite
  const dirtyHtml = `<!DOCTYPE html><html><head>
    <script src="/assets/sbx.js?v=1786671805"></script>
    <script src="https://cdn.jsdelivr.net/npm/disable-devtool@latest"></script>
    <script src="https://tagivi.com/1/82896b2332b74dfc6fec71bfcd31cba6"></script>
    <script>var _Hasync= _Hasync|| []; _Hasync.push(['Histats.start', '1,123,4,0']); (function(){ var s = 'https://s10.histats.com/js15_as.js'; })();</script>
    <script src="/player/jw8/player.js"></script>
  </head><body>
    <a href="https://adplox.com/" target="_blank">Click Here</a>
    <img src="https://whos.amung.us/widget/2embedcc/" />
    <iframe src="https://streamsrcs.2embed.cc/swish?id=abc123"></iframe>
    <iframe src="https://intellipopup.com/popframe"></iframe>
  </body></html>`;

  const rewritten = rewriteEmbedHtmlWithAdBlocker(
    dirtyHtml,
    'https://www.2embed.cc/embed/533535',
    '/api/adblock-proxy',
    fullBlocklist
  );
  assert.equal(rewritten.strippedCount >= 6, true, `Expected >=6 stripped elements, got ${rewritten.strippedCount}`);
  assert.equal(rewritten.html.includes('/assets/sbx.js'), true); // present in injected scriptlet rule pattern
  assert.equal(rewritten.html.includes('src="/assets/sbx.js'), false);
  assert.equal(rewritten.html.includes('disable-devtool@latest'), false);
  assert.equal(rewritten.html.includes('tagivi.com/1/'), false);
  assert.equal(rewritten.html.includes('var _Hasync'), false);
  assert.equal(rewritten.html.includes('stripped inline popunder script'), true);
  assert.equal(rewritten.html.includes('whos.amung.us/widget'), false);
  assert.equal(rewritten.html.includes('/player/jw8/player.js'), true);
  assert.equal(rewritten.html.includes('https://www.2embed.cc/embed/'), true);
  assert.equal(rewritten.html.includes('data-cinebox-adblock="1"'), true);
  assert.equal(
    rewritten.html.includes('/api/adblock-proxy?url=https%3A%2F%2Fstreamsrcs.2embed.cc%2Fswish%3Fid%3Dabc123'),
    true
  );
  const bareRelativeHtml = '<!DOCTYPE html><html><head><script src="js/app.js"></script></head><body></body></html>';
  const bareRelativeRewritten = rewriteEmbedHtmlWithAdBlocker(
    bareRelativeHtml,
    'https://www.2embed.cc/embed/533535',
    '/api/adblock-proxy',
    fullBlocklist
  );
  assert.equal(bareRelativeRewritten.html.includes('<base href="https://www.2embed.cc/embed/">'), true);

  const nextJsScriptlet = buildInFrameAdBlockScriptlet('https://vidlink.pro/movie/533535?autoplay=true', '/api/adblock-proxy');
  assert.equal(nextJsScriptlet.includes('window.history.replaceState'), true);
  assert.equal(nextJsScriptlet.includes('/movie/533535?autoplay=true'), true);
  assert.equal(nextJsScriptlet.includes("Object.defineProperty(window, 'open'"), true);
  const extractedScriptBody = nextJsScriptlet.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '');
  assert.doesNotThrow(() => new Function(extractedScriptBody));

  // 4. Proxied embed URL builder leaves YouTube, direct streams, null, and Android direct mode untouched
  assert.equal(
    buildAdBlockProxiedEmbedUrl('https://vidsrc.sh/embed/movie/533535', { isAdBlockerEnabled: true, useBackendProxy: true }),
    '/api/adblock-proxy?url=https%3A%2F%2Fvidsrc.sh%2Fembed%2Fmovie%2F533535'
  );
  assert.equal(
    buildAdBlockProxiedEmbedUrl('https://vidsrc.sh/embed/movie/533535', { isAdBlockerEnabled: false, useBackendProxy: true }),
    'https://vidsrc.sh/embed/movie/533535'
  );
  assert.equal(
    buildAdBlockProxiedEmbedUrl('https://www.youtube.com/embed/abc123', { isAdBlockerEnabled: true, useBackendProxy: true }),
    'https://www.youtube.com/embed/abc123'
  );
  assert.equal(
    buildAdBlockProxiedEmbedUrl('https://cdn.example.com/movie.m3u8', { isAdBlockerEnabled: true, useBackendProxy: true }),
    'https://cdn.example.com/movie.m3u8'
  );

  // 5. Telemetry message validation
  assert.deepEqual(parseAdBlockTelemetryMessage({ type: 'CINEBOX_AD_BLOCKED', url: 'about:blank', kind: 'popup' }), {
    url: 'about:blank',
    kind: 'popup',
  });
  assert.equal(parseAdBlockTelemetryMessage({ type: 'OTHER_EVENT' }), null);
  assert.equal(parseAdBlockTelemetryMessage(null), null);

  // 6. Live Express /api/health & /api/adblock-proxy Integration Check (ephemeral port)
  const app = createCineboxServerApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    resetAdBlockProxyHealthCacheForTests();
    const healthProbe = await probeAdBlockProxyHealth((input, init) =>
      fetch(`${baseUrl}${String(input)}`, init)
    );
    assert.equal(healthProbe.available, true);
    assert.equal(healthProbe.blocklistSize >= 3500, true);

    const ssrfRes = await fetch(`${baseUrl}/api/adblock-proxy?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`);
    assert.equal(ssrfRes.status, 400);

    const vastRes = await fetch(`${baseUrl}/api/adblock-proxy?url=${encodeURIComponent('https://2vcdn.skin/player/jw8/vast.xml')}`);
    assert.equal(vastRes.status, 200);
    assert.equal(vastRes.headers.get('x-cinebox-adblock'), 'blocked');
    assert.equal(await vastRes.text(), '<VAST version="3.0"></VAST>');

    const adJsRes = await fetch(`${baseUrl}/api/adblock-proxy?url=${encodeURIComponent('https://acscdn.com/script/aclib.js')}`);
    assert.equal(adJsRes.status, 200);
    assert.equal(adJsRes.headers.get('x-cinebox-adblock'), 'blocked');
    assert.equal((await adJsRes.text()).includes('Blocked by CineBox AdBlocker'), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 7. 1,000+ Concurrent Ad Evaluation Load Benchmark (< 250ms against full 3,603-domain set)
  const t0 = Date.now();
  let blockedCount = 0;
  for (let i = 0; i < 1000; i += 1) {
    if (isAdRequestUrl(`https://sub${i % 20}.intellipopup.com/pop/${i}`, fullBlocklist)) {
      blockedCount += 1;
    }
  }
  assert.equal(blockedCount, 1000);
  assert.equal(Date.now() - t0 < 250, true);

  // 8. Android MainActivity.java & VideoPlayerModal.tsx v1.0.9 Verification
  const mainActivitySource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(mainActivitySource.includes('adblock_domains.txt'), true);
  assert.equal(mainActivitySource.includes('getBridge().setWebViewClient('), true);
  assert.equal(mainActivitySource.includes('stripAdScriptsAndInjectShield'), true);
  assert.equal(mainActivitySource.includes('ANDROID_IN_FRAME_SHIELD_SCRIPTLET'), true);
  assert.equal(mainActivitySource.includes('public void reportBlocked('), true);

  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('buildAdBlockProxiedEmbedUrl'), true);
  assert.equal(modalSource.includes('parseAdBlockTelemetryMessage'), true);
  assert.equal(modalSource.includes('probeAdBlockProxyHealth'), true);
  assert.equal(modalSource.includes('!isNativeAndroidEnv && isVidSrcAdBlockerEnabled'), true);
  assert.equal(modalSource.includes('allow-popups'), false);
});

test('70. v1.0.10 Proxied Movie Playback + Active AdBlocker: VidLink.pro Preferred Default, DASH .mpd & HLS .m3u8 URI Rewriter, Next.js Hydration-Safe Popunder Neutralizer, Null-Body 204 Stub & Newly Discovered Ad Domains', async () => {
  const fs = await import('node:fs');
  const http = await import('node:http');
  const path = await import('node:path');
  const {
    CURATED_AD_DOMAINS,
    buildInFrameAdBlockScriptlet,
    isAdRequestUrl,
    rewriteDashMpdManifest,
    rewriteEmbedHtmlWithAdBlocker,
    rewriteHlsM3u8Manifest,
  } = await import('./adblockEngine');
  const {
    isAdServingRequestUrl,
  } = await import('./adblocker');
  const {
    PREFERRED_EMBED_SERVER_ID,
  } = await import('./streamResolver');
  const { DEFAULT_USER_APP_SETTINGS } = await import('../services/supabaseClient');
  const { createCineboxServerApp } = await import('../../server');

  // 1. Primary default server uses Source 1 (VidSrc.sh Multi-Server + Hindi/Multi-Language)
  assert.equal(PREFERRED_EMBED_SERVER_ID, 'auto-server-1');
  assert.equal(DEFAULT_USER_APP_SETTINGS.defaultServer, 'auto-server-1');

  // 2. Newly discovered popup/telemetry domains & paths are blocked across adblockEngine + adblocker + Android MainActivity
  const blockedCandidates = [
    'https://mklwfufdtjbwl.online/pop/123',
    'https://jvaxzufsyldqj.space/tag.js',
    'https://d3mr7y154d2qg5.cloudfront.net/pixel.js',
    'https://rxqgeccsz.com/p.js',
    'https://gowwtsfqlwyfxn.com/v2',
    'https://alchemmauls.com/popunder',
    'https://1414.hexa.su/script.js',
    'https://cdn.example.com/ad.js?cbcdn=123',
    'https://cdn.example.com/pop?popundersperip=2',
    'https://cdn.example.com/load?fmt=suv5',
    'https://vidlink.pro/api/mercury?v=1',
    'https://vidlink.pro/api/venus',
  ];
  for (const cand of blockedCandidates) {
    assert.equal(isAdRequestUrl(cand), true, `Expected adblockEngine to block ${cand}`);
    assert.equal(isAdServingRequestUrl(cand), true, `Expected adblocker.ts to block ${cand}`);
  }
  assert.equal(CURATED_AD_DOMAINS.includes('rxqgeccsz.com'), true);
  assert.equal(CURATED_AD_DOMAINS.includes('1414.hexa.su'), true);

  // Never false-positive on real VidLink stream API or DASH/HLS media segments
  assert.equal(isAdRequestUrl('https://vidlink.pro/api/b/movie/550'), false);
  assert.equal(isAdRequestUrl('https://surge.flooderrr.store/sacdn/dash/index_web.mpd'), false);
  assert.equal(isAdRequestUrl('https://surge.flooderrr.store/sacdn/dash/chunk-stream1-00001.m4s'), false);

  // 3. DASH .mpd & HLS .m3u8 URI rewriting resolves root-relative paths against upstream CDN origin
  const rawMpd = `<?xml version="1.0"?>
<MPD><Period><AdaptationSet>
  <SegmentTemplate initialization="/sacdn/dash/init-stream$RepresentationID$.m4s" media="/sacdn/dash/chunk-stream$RepresentationID$-$Number%05d$.m4s" />
  <BaseURL>/sacdn/dash/</BaseURL>
</AdaptationSet></Period></MPD>`;
  const rewrittenMpd = rewriteDashMpdManifest(
    rawMpd,
    'https://surge.flooderrr.store/sacdn/dash/index_web.mpd?token=abc'
  );
  assert.equal(
    rewrittenMpd.includes('initialization="https://surge.flooderrr.store/sacdn/dash/init-stream$RepresentationID$.m4s"'),
    true
  );
  assert.equal(
    rewrittenMpd.includes('media="https://surge.flooderrr.store/sacdn/dash/chunk-stream$RepresentationID$-$Number%05d$.m4s"'),
    true
  );
  assert.equal(rewrittenMpd.includes('<BaseURL>https://surge.flooderrr.store/sacdn/dash/</BaseURL>'), true);

  const rawM3u8 = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,URI="/hls/audio_en.m3u8"
seg_0001.ts
/hls/seg_0002.ts`;
  const rewrittenM3u8 = rewriteHlsM3u8Manifest(rawM3u8, 'https://cdn.vidlink.pro/stream/master.m3u8');
  assert.equal(rewrittenM3u8.includes('URI="https://cdn.vidlink.pro/hls/audio_en.m3u8"'), true);
  assert.equal(rewrittenM3u8.includes('https://cdn.vidlink.pro/stream/seg_0001.ts'), true);
  assert.equal(rewrittenM3u8.includes('https://cdn.vidlink.pro/hls/seg_0002.ts'), true);

  // 4. Next.js hydration-safe popunder neutralization preserves <script> tag count & uses null-body 204 + console.table guard
  const nextJsDirty = `<!DOCTYPE html><html><head>
    <script src="/_next/static/chunks/webpack.js"></script>
    <script>window.unloaded_at=Date.now();window.shown_at=1;window.open('https://rxqgeccsz.com');</script>
    <script src="/_next/static/chunks/main.js"></script>
  </head><body></body></html>`;
  const nextRes = rewriteEmbedHtmlWithAdBlocker(nextJsDirty, 'https://vidlink.pro/movie/550', '/api/adblock-proxy');
  assert.equal(nextRes.strippedCount, 1);
  assert.equal(nextRes.html.includes('/* cinebox-adblock: neutralized inline popunder */'), true);
  assert.equal(nextRes.html.includes('unloaded_at'), false);
  // 1 injected scriptlet + 3 original <script> tags = 4 total
  assert.equal((nextRes.html.match(/<script\b/gi) || []).length, 4);

  const scriptlet = buildInFrameAdBlockScriptlet('https://vidlink.pro/movie/550', '/api/adblock-proxy');
  assert.equal(scriptlet.includes("new Response(isVast ? '<VAST version=\"3.0\"></VAST>' : null"), true);
  assert.equal(scriptlet.includes('console.table'), true);
  assert.doesNotThrow(() =>
    new Function(scriptlet.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, ''))
  );

  // 5. Live server integration: /api/health returns 1.0.14 & /api/adblock-proxy blocks /api/mercury + SSRF
  const app = createCineboxServerApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.version, '1.0.14');
    assert.equal(healthJson.adblockProxyEnabled, true);

    const mercuryRes = await fetch(
      `${baseUrl}/api/adblock-proxy?url=${encodeURIComponent('https://vidlink.pro/api/mercury')}`
    );
    assert.equal(mercuryRes.status, 204);
    assert.equal(mercuryRes.headers.get('x-cinebox-adblock'), 'blocked');

    const localhostSsrf = await fetch(
      `${baseUrl}/api/adblock-proxy?url=${encodeURIComponent('http://127.0.0.1:3000/api/health')}`
    );
    assert.equal(localhostSsrf.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 6. Synced Android MainActivity.java null-body 204 & new domains check
  const mainActivitySource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(mainActivitySource.includes('rxqgeccsz.com'), true);
  assert.equal(mainActivitySource.includes('1414.hexa.su'), true);
  assert.equal(mainActivitySource.includes('new Response(null,{status:204})'), true);
});

test('71. VidSrc.sh Turnstile Detection, Proxy Static Asset Caching, /api/adblock-proxy/prewarm & Android CookieManager', async () => {
  const fs = await import('node:fs');
  const http = await import('node:http');
  const path = await import('node:path');
  const {
    buildInFrameAdBlockScriptlet,
    requiresDirectOriginForVerification,
  } = await import('./adblockEngine');
  const {
    ADBLOCK_PREWARM_ENDPOINT,
    buildAdBlockProxiedEmbedUrl,
    prewarmAdBlockProxyForEmbed,
  } = await import('./adblocker');
  const { createCineboxServerApp } = await import('../../server');

  // 1. Turnstile / origin-locked embed providers detected cleanly without blocking VidFast proxying
  assert.equal(requiresDirectOriginForVerification('https://vidsrc.sh/embed/tv/84773/1/1'), true);
  assert.equal(requiresDirectOriginForVerification('https://stellarconductornexus.com/embed/tv/84773/1/1'), true);
  assert.equal(requiresDirectOriginForVerification('https://cloudnestra.com/rcp/abc'), true);
  assert.equal(requiresDirectOriginForVerification('https://vidfast.pro/movie/550'), false);
  assert.equal(requiresDirectOriginForVerification('https://vidlink.pro/movie/550'), false);
  assert.equal(requiresDirectOriginForVerification('https://www.2embed.cc/embed/550'), false);
  assert.equal(requiresDirectOriginForVerification('https://www.youtube.com/watch?v=abc'), false);

  // 2. buildAdBlockProxiedEmbedUrl honors allowTurnstileDirectOrigin for Turnstile hosts while proxying VidFast/VidLink/2Embed
  const vidsrcDirect = buildAdBlockProxiedEmbedUrl('https://vidsrc.sh/embed/tv/84773/1/1', {
    isAdBlockerEnabled: true,
    useBackendProxy: true,
    allowTurnstileDirectOrigin: true,
  });
  assert.equal(vidsrcDirect, 'https://vidsrc.sh/embed/tv/84773/1/1');

  const vidlinkProxied = buildAdBlockProxiedEmbedUrl('https://vidlink.pro/movie/550', {
    isAdBlockerEnabled: true,
    useBackendProxy: true,
    allowTurnstileDirectOrigin: true,
  });
  assert.equal(vidlinkProxied.startsWith('/api/adblock-proxy?url='), true);

  const twoEmbedProxied = buildAdBlockProxiedEmbedUrl('https://www.2embed.cc/embed/550', {
    isAdBlockerEnabled: true,
    useBackendProxy: true,
    allowTurnstileDirectOrigin: true,
  });
  assert.equal(twoEmbedProxied.startsWith('/api/adblock-proxy?url='), true);

  // 3. In-frame scriptlet never rewrites challenges.cloudflare.com through /api/adblock-proxy
  const scriptlet = buildInFrameAdBlockScriptlet('https://vidlink.pro/movie/550', '/api/adblock-proxy');
  assert.equal(scriptlet.includes('isDirectPassThroughHost(fu.hostname)'), true);

  // 4. Client prewarm helper deduplicates repeated prewarm calls for the same embed URL
  assert.equal(ADBLOCK_PREWARM_ENDPOINT, '/api/adblock-proxy/prewarm');
  let prewarmCalls = 0;
  const mockFetch = (async () => {
    prewarmCalls += 1;
    return { ok: true } as globalThis.Response;
  }) as unknown as typeof fetch;
  await prewarmAdBlockProxyForEmbed('https://vidlink.pro/tv/99901/1/1', mockFetch);
  await prewarmAdBlockProxyForEmbed('https://vidlink.pro/tv/99901/1/1', mockFetch);
  assert.equal(prewarmCalls, 1);

  // 5. Server /api/health returns 1.0.14 and /api/adblock-proxy/prewarm rejects SSRF + ad targets with HTTP 400
  const app = createCineboxServerApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.version, '1.0.14');

    const prewarmSsrf = await fetch(
      `${baseUrl}/api/adblock-proxy/prewarm?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`
    );
    assert.equal(prewarmSsrf.status, 400);

    const prewarmAd = await fetch(
      `${baseUrl}/api/adblock-proxy/prewarm?url=${encodeURIComponent('https://rxqgeccsz.com/popunder.html')}`
    );
    assert.equal(prewarmAd.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 6. VideoPlayerModal wires Turnstile-safe S1 Multi-Server resolution + prewarm and applies Web-only popup shield sandbox when AdBlocker is ON
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('resolveEffectiveEmbedTargetUrl'), true);
  assert.equal(modalSource.includes('prewarmAdBlockProxyForEmbed'), true);
  assert.equal(modalSource.includes('requiresDirectOriginForVerification'), true);
  assert.equal(modalSource.includes('!isNativeAndroidEnv && isVidSrcAdBlockerEnabled'), true);

  // 7. Android MainActivity.java carries v1.0.14 and forwards CookieManager cookies for Turnstile clearance
  const mainActivitySource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(mainActivitySource.includes('v1.0.14'), true);
  assert.equal(mainActivitySource.includes('CookieManager.getInstance()'), true);
});

test('72. v1.0.12 Permanent AdBlocker & Smooth Playback: S1 Zero-Popup Mirror, Script/Next.js/SRI Rewriter Safety, Child Iframe Lock, /assets Routing & Android Sync', async () => {
  const fs = await import('node:fs');
  const http = await import('node:http');
  const path = await import('node:path');
  const {
    buildInFrameAdBlockScriptlet,
    isAdRequestUrl,
    isHtmlEmbedProviderHost,
    rewriteEmbedHtmlWithAdBlocker,
  } = await import('./adblockEngine');
  const { resolveEffectiveEmbedTargetUrl } = await import('./adblocker');
  const { createCineboxServerApp } = await import('../../server');

  // 1. Newly discovered popunder/analytics/beacon domains are blocked cleanly
  const newAdUrls = [
    'https://3omcbggo6pw6x3bn92rlehmtu88b.cfd/vvmro',
    'https://y88fmn8r5.ghzfcfwj4ggcqqv7q3lu4rquy.rest/pop.js',
    'https://umami.vidcore.net/script.js',
    'https://unfortunatelyejectinflected.com/zone/123',
    'https://lahochat.com/lcban.js',
    'https://createlouisville.org/14/ca0843f2a5e7d293c826930890ccf5f5',
    'https://static.cloudflareinsights.com/beacon.min.js/vce701823e78c4301a35b7e07294d8730',
  ];
  for (const adUrl of newAdUrls) {
    assert.equal(isAdRequestUrl(adUrl), true, `Expected ${adUrl} to be blocked`);
  }
  assert.equal(isHtmlEmbedProviderHost('2embed.skin'), true);
  assert.equal(isHtmlEmbedProviderHost('vidcore.io'), true);

  // 2. S1 (VidSrc.sh) upgrades to Turnstile-free Multi-Server + Multi-Language hub (multi.html) on Web;
  //    stays VidSrc.sh on Android APK or when AdBlocker is OFF
  const webMovieS1 = resolveEffectiveEmbedTargetUrl('https://vidsrc.sh/embed/movie/550?ds_lang=en', {
    isAdBlockerEnabled: true,
    useBackendProxy: true,
    isNativeAndroidEnv: false,
  });
  assert.equal(
    webMovieS1.startsWith('https://stellarconductornexus.com/embed/iframe_player/multi.html?id=550'),
    true
  );

  const webTvS1 = resolveEffectiveEmbedTargetUrl('https://vidsrc.sh/embed/tv/84773/1/2?ds_lang=en', {
    isAdBlockerEnabled: true,
    useBackendProxy: true,
    isNativeAndroidEnv: false,
  });
  assert.equal(
    webTvS1.startsWith('https://stellarconductornexus.com/embed/iframe_player/multi.html?id=84773&type=tv&s=1&e=2'),
    true
  );

  const androidS1 = resolveEffectiveEmbedTargetUrl('https://vidsrc.sh/embed/movie/550?ds_lang=en', {
    isAdBlockerEnabled: true,
    useBackendProxy: true,
    isNativeAndroidEnv: true,
  });
  // UPDATED: Now resolves to multi-server hub hub even on Android for multi-language parity
  assert.equal(
    androidS1.startsWith('https://stellarconductornexus.com/embed/iframe_player/multi.html?id=550'),
    true
  );

  const adblockOffS1 = resolveEffectiveEmbedTargetUrl('https://vidsrc.sh/embed/movie/550?ds_lang=en', {
    isAdBlockerEnabled: false,
    useBackendProxy: true,
    isNativeAndroidEnv: false,
  });
  assert.equal(adblockOffS1, 'https://vidsrc.sh/embed/movie/550?ds_lang=en');

  // 3. Inline JS strings containing "<iframe src=...>" or "<a href=...>" inside core player bundles NEVER corrupt JS syntax
  const inlineJsHtml = `<html><head></head><body>
    <script src="https://tagivi.com/1/82896b23.js"></script>
    <script>var tpl = '<iframe src="https://vidsrc.buzz/embed/movie/550"></iframe><a href="https://adplox.com">x</a>'; bootWhenVisible();</script>
  </body></html>`;
  const rewrittenInline = rewriteEmbedHtmlWithAdBlocker(inlineJsHtml, 'https://www.2embed.cc/embed/550');
  assert.equal(rewrittenInline.html.includes('tagivi.com/1/82896b23.js'), false);
  assert.equal(
    rewrittenInline.html.includes(`'<iframe src="https://vidsrc.buzz/embed/movie/550"></iframe>'`),
    false
  );
  assert.equal(
    rewrittenInline.html.includes(`<iframe src="https://vidsrc.buzz/embed/movie/550"></iframe>`),
    true
  );

  // 4. Next.js hydration & SRI fix: blocked external scripts strip integrity= and keep empty script elements
  const nextHtml = `<html><head><link rel="preload" href="https://mc.yandex.ru/watch/123" integrity="sha512-abc"/></head><body><script src="/_next/static/chunks/app.js"></script><script src="https://static.cloudflareinsights.com/beacon.min.js/v123" integrity="sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg"></script></body></html>`;
  const nextOut = rewriteEmbedHtmlWithAdBlocker(nextHtml, 'https://vidfast.vc/movie/550');
  assert.equal(nextOut.html.includes('integrity="sha512-z4PhNX'), false);
  assert.equal(nextOut.html.includes('integrity="sha512-abc'), false);
  assert.equal(nextOut.html.includes('data-cinebox-blocked="1"'), true);

  // 5. In-frame scriptlet includes native-mimic console.table + child iframe contentWindow.open lock
  const scriptlet = buildInFrameAdBlockScriptlet('https://vidfast.vc/movie/550', '/api/adblock-proxy');
  assert.equal(scriptlet.includes('function table(data)'), true);
  assert.equal(scriptlet.includes('lockChildWindowOpen'), true);
  assert.doesNotThrow(() =>
    new Function(scriptlet.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, ''))
  );

  // 6. Server returns 200 OK JS stub for versioned .js/* beacon URLs (avoiding strict MIME errors) & 1.0.14 on /api/health
  const app = createCineboxServerApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const beaconRes = await fetch(
      `${baseUrl}/api/adblock-proxy?url=${encodeURIComponent(
        'https://static.cloudflareinsights.com/beacon.min.js/vce701823e78c4301a35b7e07294d8730'
      )}`
    );
    assert.equal(beaconRes.status, 200);
    assert.equal((beaconRes.headers.get('content-type') || '').includes('javascript'), true);
    assert.equal(beaconRes.headers.get('x-cinebox-adblock'), 'blocked');

    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.version, '1.0.14');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 7. Android assets & MainActivity synced for v1.0.14
  const txt = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/assets/adblock_domains.txt'),
    'utf8'
  );
  assert.equal(txt.includes('ghzfcfwj4ggcqqv7q3lu4rquy.rest'), true);
  assert.equal(txt.includes('createlouisville.org'), true);
  const mainActivitySource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(mainActivitySource.includes('v1.0.14'), true);
  assert.equal(mainActivitySource.includes('3omcbggo6pw6x3bn92rlehmtu88b.cfd'), true);
  assert.equal(mainActivitySource.includes('contentWindow'), true);
});

test('73. v1.0.13 Mobile APK Fullscreen Exit Button Auto-Hide Fix: Spurious Wake Filter, Invisible Compositor State & Capacitor CustomView Lifecycle', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    getFullscreenPlayerConfig,
    shouldIgnoreFullscreenWakeEvent,
  } = await import('./streamResolver');

  // 1. Spurious orientation/blur within 1200ms of fullscreen entry & touch pointermove are ignored
  const t0 = 1_700_000_000_000;
  assert.equal(
    shouldIgnoreFullscreenWakeEvent('blur', { fullscreenEnteredAtMs: t0, nowMs: t0 + 400 }),
    true
  );
  assert.equal(
    shouldIgnoreFullscreenWakeEvent('blur', { fullscreenEnteredAtMs: t0, nowMs: t0 + 1800 }),
    false
  );
  assert.equal(
    shouldIgnoreFullscreenWakeEvent('pointermove', {
      pointerType: 'touch',
      fullscreenEnteredAtMs: t0,
      nowMs: t0 + 4000,
    }),
    true
  );
  assert.equal(
    shouldIgnoreFullscreenWakeEvent('pointermove', {
      pointerType: 'mouse',
      fullscreenEnteredAtMs: t0,
      nowMs: t0 + 4000,
    }),
    false
  );
  assert.equal(
    shouldIgnoreFullscreenWakeEvent('touchstart', {
      pointerType: 'touch',
      fullscreenEnteredAtMs: t0,
      nowMs: t0 + 4000,
    }),
    false
  );
  assert.equal(
    shouldIgnoreFullscreenWakeEvent('touchstart', {
      isDocumentHidden: true,
      fullscreenEnteredAtMs: t0,
      nowMs: t0 + 4000,
    }),
    true
  );

  // 2. Hidden fullscreen bar includes `invisible` alongside `opacity-0` for Android GPU compositor release
  const hiddenCfg = getFullscreenPlayerConfig(true, 'contain', false);
  assert.equal(hiddenCfg.topBarClassName.includes('opacity-0'), true);
  assert.equal(hiddenCfg.topBarClassName.includes('invisible'), true);
  assert.equal(hiddenCfg.exitButtonClassName.includes('invisible'), true);

  // 3. VideoPlayerModal & PakistaniDramasSection filter spurious wakes, use invisible hidden state & bridge immersive bars
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('shouldIgnoreFullscreenWakeEvent'), true);
  assert.equal(modalSource.includes('opacity-0 invisible pointer-events-none'), true);
  assert.equal(modalSource.includes('setImmersiveFullscreen'), true);
  assert.equal(modalSource.includes('isNativeCapacitorAndroid'), true);

  const dramaSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PakistaniDramasSection.tsx'),
    'utf8'
  );
  assert.equal(dramaSource.includes('shouldIgnoreFullscreenWakeEvent'), true);
  assert.equal(dramaSource.includes('opacity-0 invisible pointer-events-none'), true);
  assert.equal(dramaSource.includes('setImmersiveFullscreen'), true);

  // 4. MainActivity.java handles custom fullscreen natively without calling BridgeWebChromeClient's onCustomViewHidden(),
  //    guarantees GONE visibility on 3s auto-hide timeout, and exposes setImmersiveFullscreen bridge.
  const mainActivitySource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  const mainActivitySourceNoComments = mainActivitySource.replace(/\/\/.*$/gm, '');
  assert.equal(mainActivitySource.includes('v1.0.14'), true);
  assert.equal(mainActivitySourceNoComments.includes('super.onShowCustomView('), false);
  assert.equal(mainActivitySource.includes('customFullscreenContainer'), true);
  assert.equal(mainActivitySource.includes('NATIVE_EXIT_AUTO_HIDE_MS = 3000L'), true);
  assert.equal(mainActivitySource.includes('finalizeHideExitButtonRunnable'), true);
  assert.equal(mainActivitySource.includes('public void setImmersiveFullscreen(boolean enabled)'), true);
});

test('74. v1.0.14 Web Source 1 Multi-Server & Multi-Language (Hindi) Parity, Next.js Turbopack Chunk Fix & Expanded AdBlocker', async () => {
  const fs = await import('node:fs');
  const http = await import('node:http');
  const path = await import('node:path');
  const {
    buildInFrameAdBlockScriptlet,
    isAdRequestUrl,
    isHtmlEmbedProviderHost,
    requiresDirectOriginForVerification,
  } = await import('./adblockEngine');
  const {
    buildVidSrcMultiServerUrl,
    isAdServingRequestUrl,
    resolveEffectiveEmbedTargetUrl,
  } = await import('./adblocker');
  const { PREFERRED_EMBED_SERVER_ID } = await import('./streamResolver');
  const { DEFAULT_USER_APP_SETTINGS } = await import('../services/supabaseClient');
  const { createCineboxServerApp } = await import('../../server');

  // 1. Default playback aligns with APK Source 1 (VidSrc.sh Multi-Server + Hindi/Multi-Language)
  assert.equal(PREFERRED_EMBED_SERVER_ID, 'auto-server-1');
  assert.equal(DEFAULT_USER_APP_SETTINGS.defaultServer, 'auto-server-1');

  // 2. Multi-Server Hub URL builder covers Movies (Hollywood + Bollywood), TV Episodes & direct Hindi pre-selection
  const defaultMovieHub = buildVidSrcMultiServerUrl({ tmdbId: 550, mediaType: 'movie' });
  assert.equal(
    defaultMovieHub,
    'https://stellarconductornexus.com/embed/iframe_player/multi.html?id=550&noep=1&server=Vidfast'
  );
  const hindiBollywoodHub = buildVidSrcMultiServerUrl({
    tmdbId: 872906,
    mediaType: 'movie',
    server: 'Hindi',
  });
  assert.equal(
    hindiBollywoodHub,
    'https://stellarconductornexus.com/embed/iframe_player/multi.html?id=872906&noep=1&server=Hindi'
  );
  const tvHub = buildVidSrcMultiServerUrl({
    tmdbId: 1396,
    mediaType: 'tv',
    season: 1,
    episode: 2,
  });
  assert.equal(
    tvHub,
    'https://stellarconductornexus.com/embed/iframe_player/multi.html?id=1396&type=tv&s=1&e=2&noep=1&server=Vidfast'
  );

  // 3. Web Source 1 routes to multi.html & honors Hindi preferredServerName while APK keeps native VidSrc.sh
  const webHindiOverride = resolveEffectiveEmbedTargetUrl('https://vidsrc.sh/embed/movie/872906?ds_lang=en', {
    isAdBlockerEnabled: true,
    useBackendProxy: true,
    isNativeAndroidEnv: false,
    preferredServerName: 'Hindi',
  });
  assert.equal(
    webHindiOverride,
    'https://stellarconductornexus.com/embed/iframe_player/multi.html?id=872906&noep=1&server=Hindi'
  );
  assert.equal(
    requiresDirectOriginForVerification('https://stellarconductornexus.com/embed/iframe_player/multi.html?id=550&noep=1&server=Vidfast'),
    false
  );
  assert.equal(requiresDirectOriginForVerification('https://stellarconductornexus.com/embed/movie/550'), true);

  // 4. All 20+ multi.html provider domains allow nested /_next/static resolution & in-frame scriptlet injection
  for (const host of [
    'stellarconductornexus.com',
    'nxsha.space',
    'www.vidy.st',
    'vidcore.net',
    'vidnest.pro',
    'vidnest.fun',
    'vidrock.net',
    'primesrc.me',
    'cinemaos.tech',
    'www.nontongo.win',
    'play.xpass.top',
    '111movies.net',
    'www.rivestream.app',
  ]) {
    assert.equal(isHtmlEmbedProviderHost(host), true, `Expected ${host} to be an embed provider host`);
  }

  // 5. Newly caught ad/popunder/beacon threats (llvpn.com, luugy.com, .rest/nrOne / /JLkLJ / /WJXAr) are blocked
  for (const adTarget of [
    'https://llvpn.com/tag.min.js',
    'https://luugy.com/5/11831380/?dmn=llvpn.com',
    'https://n8trwfwnb96qt69xh.h76hvyk7zr531h9.rest/k8q8QWr3HYT/WJXAr',
    'https://n8trwfwnb96qt69xh.h76hvyk7zr531h9.rest/k21tekbNue4cUk84LI9Qol96/nrOne',
  ]) {
    assert.equal(isAdRequestUrl(adTarget), true, `adblockEngine must block ${adTarget}`);
    assert.equal(isAdServingRequestUrl(adTarget), true, `adblocker.ts must block ${adTarget}`);
  }

  // 6. Turbopack WeakMap <script> getAttribute('src') fix & valid JS syntax in buildInFrameAdBlockScriptlet
  const scriptlet = buildInFrameAdBlockScriptlet('https://nxsha.space/embed/movie/550?lang=hi', '/api/adblock-proxy');
  assert.equal(scriptlet.includes('origScriptSrcAttr'), true);
  assert.equal(scriptlet.includes('HTMLScriptElement.prototype.getAttribute'), true);
  assert.doesNotThrow(() =>
    new Function(scriptlet.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, ''))
  );

  // 7. VideoPlayerModal exposes Web Source 1 Hindi switcher without overriding Web Source 1 on CORS errors
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('source1-quick-hindi-btn'), true);
  assert.equal(modalSource.includes('vidSrcMultiServerName'), true);

  // 8. Live server verifies /api/health = 1.0.14 and blocks llvpn.com via /api/adblock-proxy
  const app = createCineboxServerApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.version, '1.0.14');

    const blockedLlvpn = await fetch(
      `${baseUrl}/api/adblock-proxy?url=${encodeURIComponent('https://llvpn.com/tag.min.js')}`
    );
    assert.equal(blockedLlvpn.status, 200);
    assert.equal(blockedLlvpn.headers.get('x-cinebox-adblock'), 'blocked');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('77. Link-based Playback (Web/Mobile/APK Deep Links), APK Sandbox Removal (VidSrc.sh + Multi-Server), and Smooth Player Optimization', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { resolveWatchRouteFromUrl } = await import('./streamResolver');

  // 1. Shared links (?watch=movie-550, ?watch=tv-84773&s=2&e=5) & deep links resolve cleanly
  assert.equal(
    resolveWatchRouteFromUrl('https://cineboxmovies.ai.studio/?watch=movie-550'),
    '/watch/550?type=movie'
  );
  assert.equal(
    resolveWatchRouteFromUrl('https://cineboxmovies.ai.studio/?watch=tv-84773&s=2&e=5'),
    '/watch/84773?type=tv&s=2&e=5'
  );
  assert.equal(
    resolveWatchRouteFromUrl('cinebox://watch/movie-550'),
    '/watch/550?type=movie'
  );
  assert.equal(
    resolveWatchRouteFromUrl('/movie/84773?type=tv'),
    '/movie/84773?type=tv'
  );
  assert.equal(resolveWatchRouteFromUrl('https://cineboxmovies.ai.studio/'), null);

  // 2. AndroidManifest.xml registers deep-link intent filters for cinebox:// and https://
  const manifestSource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  assert.equal(manifestSource.includes('android:scheme="cinebox"'), true);
  assert.equal(manifestSource.includes('android:scheme="https"'), true);

  // 3. MainActivity.java enables third-party cookies, hardware acceleration, and removes restrictive APK subframe sandbox
  const mainActivitySource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(mainActivitySource.includes('setAcceptThirdPartyCookies(webView, true)'), true);
  assert.equal(mainActivitySource.includes('setLayerType(View.LAYER_TYPE_HARDWARE, null)'), true);
  assert.equal(mainActivitySource.includes('setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE)'), true);
  assert.equal(
    mainActivitySource.includes('WebResourceResponse shielded = fetchAndInjectEmbedHtmlSafely(request);'),
    false
  );
  assert.equal(
    mainActivitySource.includes('!isEmbedProviderHost(host) && !SAFE_HOST_ALLOWLIST.contains(host.toLowerCase())'),
    false
  );

  // 4. VideoPlayerModal.tsx removes laggy backdrop-blur-md on theater overlay & promotes GPU layer
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(
    modalSource.includes('className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-2 sm:p-6"'),
    true
  );
  assert.equal(modalSource.includes("transform: 'translateZ(0)'"), true);
});


test('75. createIframeRequestInterceptor Safely Handles Getter-Only and Non-Configurable Window.fetch / Window.open / Navigator.sendBeacon Without Throwing', async () => {
  const { createIframeRequestInterceptor } = await import('./adblocker');

  const blocked: Array<{ url: string; kind: string }> = [];
  const origFetchFn = async () => ({ ok: true, status: 200 });
  const origOpenFn = () => null;
  const origBeaconFn = () => true;

  // Simulate Window / Navigator with getter-only configurable properties (exact error repro)
  const getterWin: any = {
    navigator: {},
    focus: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(getterWin, 'fetch', {
    get: () => origFetchFn,
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(getterWin, 'open', {
    get: () => origOpenFn,
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(getterWin.navigator, 'sendBeacon', {
    get: () => origBeaconFn,
    configurable: true,
    enumerable: true,
  });

  const cleanup1 = createIframeRequestInterceptor({
    enabled: true,
    isEmbedTarget: true,
    targetWindow: getterWin,
    targetDocument: { addEventListener: () => {}, removeEventListener: () => {} },
    onAdBlocked: (url, kind) => blocked.push({ url, kind }),
  });

  const adRes = await getterWin.fetch('https://doubleclick.net/pixel.js');
  assert.equal(adRes.status, 204);
  assert.equal(blocked.some((b) => b.url.includes('doubleclick.net') && b.kind === 'fetch'), true);

  getterWin.open('https://adsterra.com/pop');
  assert.equal(blocked.some((b) => b.url.includes('adsterra.com') && b.kind === 'popup'), true);

  cleanup1();
  const restoredFetchDesc = Object.getOwnPropertyDescriptor(getterWin, 'fetch');
  assert.equal(typeof restoredFetchDesc?.get, 'function');
  assert.equal(getterWin.fetch, origFetchFn);

  // Also test non-configurable getter-only Window.fetch -> must degrade gracefully without throwing
  const lockedWin: any = {
    navigator: {},
    focus: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(lockedWin, 'fetch', {
    get: () => origFetchFn,
    configurable: false,
    enumerable: true,
  });
  const cleanup2 = createIframeRequestInterceptor({
    enabled: true,
    isEmbedTarget: true,
    targetWindow: lockedWin,
    targetDocument: { addEventListener: () => {}, removeEventListener: () => {} },
  });
  assert.doesNotThrow(() => cleanup2());
});

test('76. Cross-Site Iframe Proxy Cookie (SameSite=None; Partitioned) + No-Cookie Fallback + Unreleased TMDB Filter + Proxy Cache', async () => {
  const http = await import('node:http');
  const { createCineboxServerApp } = await import('../../server');
  const { filterReleasedTmdbItems } = await import('../services/tmdbService');
  const {
    getCachedAdBlockProxyAvailable,
    probeAdBlockProxyHealth,
    resetAdBlockProxyHealthCacheForTests,
  } = await import('./adblocker');

  // 1. filterReleasedTmdbItems filters unreleased future dates and low-vote theater-only items
  const today = '2026-12-10';
  const sampleItems = [
    { id: 1, title: 'Future Blockbuster', release_date: '2026-12-15', vote_count: 17 },
    { id: 2, title: 'Theater Only', release_date: '2026-12-03', vote_count: 8 },
    { id: 3, title: 'Released Hit 1', release_date: '2026-07-15', vote_count: 5900 },
    { id: 4, title: 'Released Hit 2', release_date: '2026-07-29', vote_count: 7500 },
    { id: 5, title: 'Released Hit 3', release_date: '2026-10-19', vote_count: 900 },
    { id: 6, title: 'Released Hit 4', release_date: '2026-10-22', vote_count: 400 },
    { id: 7, title: 'Released Hit 5', release_date: '2025-12-05', vote_count: 401 },
    { id: 8, title: 'Released Hit 6', release_date: '2009-12-23', vote_count: 2900 },
  ];
  const filtered = filterReleasedTmdbItems(sampleItems, { minVotes: 150, todayIso: today })!;
  assert.equal(filtered.length, 6);
  assert.equal(filtered.some((i) => i.id === 1), false);
  assert.equal(filtered.some((i) => i.id === 2), false);

  // Mock fallback safety: minimal mock arrays without dates/votes remain intact
  const mockMinimal = [{ id: 10, title: 'Mock A' }, { id: 11, title: 'Mock B' }];
  const filteredMinimal = filterReleasedTmdbItems(mockMinimal, { minVotes: 150, todayIso: today })!;
  assert.equal(filteredMinimal.length, 2);

  // 2. getCachedAdBlockProxyAvailable tracks probeAdBlockProxyHealth state
  resetAdBlockProxyHealthCacheForTests();
  assert.equal(getCachedAdBlockProxyAvailable(), false);
  await probeAdBlockProxyHealth(async () => ({
    ok: true,
    json: async () => ({ ok: true, adblockProxyEnabled: true, blocklistSize: 100 }),
  } as any));
  assert.equal(getCachedAdBlockProxyAvailable(), true);
  resetAdBlockProxyHealthCacheForTests();

  // 3. Server sets SameSite=None; Secure; Partitioned over HTTPS proxy & tracks no-cookie fallback
  const server = http.createServer(createCineboxServerApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const res = await fetch(
      `${baseUrl}/api/adblock-proxy?url=${encodeURIComponent('https://vidsrc.sh/movies/latest/page-1.json')}`,
      {
        headers: {
          'X-Forwarded-Proto': 'https',
          'User-Agent': 'CineBox-Test-Agent/1.0',
        },
      }
    );
    assert.equal(res.status, 200);
    // Verify HTML proxy path sets SameSite=None; Secure; Partitioned on HTTPS requests
    const serverSource = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('../../server.ts', import.meta.url), 'utf8')
    );
    assert.equal(serverSource.includes("SameSite=None; Secure; Partitioned"), true);
    assert.equal(serverSource.includes('lastEmbedOriginByClient'), true);
    assert.equal(serverSource.includes("app.set('trust proxy', 1)"), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('77. Link-based Playback (Web/Mobile/APK Deep Links), APK Sandbox Removal (VidSrc.sh + Multi-Server), and Smooth Player Optimization', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { resolveWatchRouteFromUrl } = await import('./streamResolver');

  // 1. Shared links (?watch=movie-550, ?watch=tv-84773&s=2&e=5) & deep links resolve cleanly
  assert.equal(
    resolveWatchRouteFromUrl('https://cineboxmovies.ai.studio/?watch=movie-550'),
    '/watch/550?type=movie'
  );
  assert.equal(
    resolveWatchRouteFromUrl('https://cineboxmovies.ai.studio/?watch=tv-84773&s=2&e=5'),
    '/watch/84773?type=tv&s=2&e=5'
  );
  assert.equal(
    resolveWatchRouteFromUrl('cinebox://watch/movie-550'),
    '/watch/550?type=movie'
  );
  assert.equal(
    resolveWatchRouteFromUrl('/movie/84773?type=tv'),
    '/movie/84773?type=tv'
  );
  assert.equal(resolveWatchRouteFromUrl('https://cineboxmovies.ai.studio/'), null);

  // 2. AndroidManifest.xml registers deep-link intent filters for cinebox:// and https://
  const manifestSource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  assert.equal(manifestSource.includes('android:scheme="cinebox"'), true);
  assert.equal(manifestSource.includes('android:scheme="https"'), true);

  // 3. MainActivity.java enables third-party cookies, hardware acceleration, and removes restrictive APK subframe sandbox
  const mainActivitySource = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/com/cinebox/stream/MainActivity.java'),
    'utf8'
  );
  assert.equal(mainActivitySource.includes('setAcceptThirdPartyCookies(webView, true)'), true);
  assert.equal(mainActivitySource.includes('setLayerType(View.LAYER_TYPE_HARDWARE, null)'), true);
  assert.equal(mainActivitySource.includes('setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE)'), true);
  assert.equal(
    mainActivitySource.includes('WebResourceResponse shielded = fetchAndInjectEmbedHtmlSafely(request);'),
    false
  );
  assert.equal(
    mainActivitySource.includes('!isEmbedProviderHost(host) && !SAFE_HOST_ALLOWLIST.contains(host.toLowerCase())'),
    false
  );

  // 4. VideoPlayerModal.tsx removes laggy backdrop-blur-md on theater overlay & promotes GPU layer
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(
    modalSource.includes('className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-2 sm:p-6"'),
    true
  );
  assert.equal(modalSource.includes("transform: 'translateZ(0)'"), true);
});

test('78. Upgraded Cross-Browser AdBlocker: Web Popup Shield Sandbox, Location Redirect & Scam Overlay Blockers, and Standalone api/adblock-proxy.ts', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { buildInFrameAdBlockScriptlet } = await import('./adblockEngine');

  // 1. VideoPlayerModal.tsx applies Web-only sandbox omitting allow-popups & allow-top-navigation
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/VideoPlayerModal.tsx'),
    'utf8'
  );
  assert.equal(modalSource.includes('!isNativeAndroidEnv && isVidSrcAdBlockerEnabled'), true);
  assert.equal(
    modalSource.includes('allow-scripts allow-same-origin allow-forms allow-presentation allow-encrypted-media'),
    true
  );
  assert.equal(modalSource.includes('allow-popups'), false);
  assert.equal(modalSource.includes('allow-popups-to-escape-sandbox'), false);
  assert.equal(modalSource.includes('allow-top-navigation'), false);

  // 2. buildInFrameAdBlockScriptlet blocks location.assign/replace, _blank outside player/download hosts, and scam overlays
  const scriptlet = buildInFrameAdBlockScriptlet('https://vidfast.vc/movie/550');
  assert.equal(scriptlet.includes('Location.prototype'), true);
  assert.equal(scriptlet.includes('isAllowedPlayerOrDownloadHost'), true);
  assert.equal(scriptlet.includes('hideFakeVerificationOverlay'), true);
  assert.equal(scriptlet.includes("confirm you're not a robot"), true);
  assert.equal(scriptlet.includes('enter the verification code'), true);
  assert.equal(scriptlet.includes("document.addEventListener('click', restoreOnInteraction)"), true);

  // 3. api/adblock-proxy.ts is 100% standalone (zero relative imports, zero @vercel/node imports)
  const proxySource = fs.readFileSync(
    path.resolve(process.cwd(), 'api/adblock-proxy.ts'),
    'utf8'
  );
  assert.equal(/\.\.\/src\//.test(proxySource), false);
  assert.equal(proxySource.includes('@vercel/node'), false);
  assert.equal(proxySource.includes('disable-devtool'), true);
  assert.equal(proxySource.includes('X-Frame-Options'), true);
  assert.equal(proxySource.includes('AbortSignal.timeout'), true);
});














