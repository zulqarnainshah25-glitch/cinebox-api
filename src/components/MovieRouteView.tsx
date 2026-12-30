import React, { useEffect, useState } from 'react';
import { ChevronLeft, Loader2 } from 'lucide-react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AppConfigRecord,
  DownloadItem,
  DownloadQuality,
  MovieItem,
  MovieLinkRecord,
} from '../types/movie';
import { fetchMediaDetails } from '../services/tmdbService';
import { fetchMovieLinkByTmdbId, upsertMovieLink } from '../services/supabaseClient';
import { VideoPlayerModal } from './VideoPlayerModal';
import { Capacitor } from '@capacitor/core';

interface MovieRouteViewProps {
  mode: 'detail' | 'watch';
  knownMovies: MovieItem[];
  movieLinksMap: Record<number, MovieLinkRecord>;
  downloads: DownloadItem[];
  appConfig: AppConfigRecord;
  watchlist: MovieItem[];
  isAdminUnlocked: boolean;
  onToggleWatchlist: (movie: MovieItem) => void;
  onStartDownload: (
    movie: MovieItem,
    quality: DownloadQuality,
    url: string,
    sizeMB: number
  ) => void;
  onExportToDevice: (
    movie: MovieItem,
    quality: DownloadQuality,
    url: string,
    sizeMB: number
  ) => void | Promise<void>;
  onProgressUpdate: (movie: MovieItem, currentSeconds: number, durationSeconds: number) => void;
  onMovieLinkSaved: (record: MovieLinkRecord) => void;
  showToast: (msg: string) => void;
}

export const MovieRouteView: React.FC<MovieRouteViewProps> = ({
  mode,
  knownMovies,
  movieLinksMap,
  downloads,
  appConfig,
  watchlist,
  isAdminUnlocked,
  onToggleWatchlist,
  onStartDownload,
  onExportToDevice,
  onProgressUpdate,
  onMovieLinkSaved,
  showToast,
}) => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const numericId = Number(id);
  const queryType = searchParams.get('type') === 'tv' ? 'tv' : searchParams.get('type') === 'movie' ? 'movie' : null;
  const querySeason = Math.max(1, Math.floor(Number(searchParams.get('s') || searchParams.get('season') || 1) || 1));
  const queryEpisode = Math.max(1, Math.floor(Number(searchParams.get('e') || searchParams.get('episode') || 1) || 1));
  const stateMovie = (location.state as { movie?: MovieItem } | null)?.movie;

  const [movie, setMovie] = useState<MovieItem | null>(() => {
    if (stateMovie && stateMovie.id === numericId) return stateMovie;
    return knownMovies.find((m) => m.id === numericId) || null;
  });
  const [movieLink, setMovieLink] = useState<MovieLinkRecord | null>(
    () => (Number.isFinite(numericId) ? movieLinksMap[numericId] || null : null)
  );
  const [isLoading, setIsLoading] = useState<boolean>(!movie);
  const [notFound, setNotFound] = useState<boolean>(false);

  useEffect(() => {
    if (!Number.isFinite(numericId) || numericId <= 0) {
      setNotFound(true);
      setIsLoading(false);
      return;
    }

    let active = true;

    // Resolve movie from state or catalog, then enrich with full TMDb details
    const cached =
      (stateMovie && stateMovie.id === numericId ? stateMovie : null) ||
      knownMovies.find((m) => m.id === numericId) ||
      null;

    if (cached) {
      setMovie(cached);
      setIsLoading(false);
      setNotFound(false);
      fetchMediaDetails(cached)
        .then((enriched) => {
          if (active) setMovie(enriched);
        })
        .catch(() => {});
    } else {
      setIsLoading(true);
      setNotFound(false);
      const stub: MovieItem = {
        id: numericId,
        title: `Title #${numericId}`,
        releaseYear: '2025',
        rating: 0,
        language: 'English',
        genres: [],
        category: 'Trending',
        mediaType: queryType || 'movie',
        posterUrl: '',
        backdropUrl: '',
        overview: '',
        runtime: '',
        cast: [],
      };

      fetchMediaDetails(stub)
        .then(async (firstTry) => {
          if (!active) return;
          if (firstTry.title && firstTry.title !== stub.title) {
            setMovie(firstTry);
            setIsLoading(false);
            return;
          }
          if (!queryType) {
            const tvTry = await fetchMediaDetails({ ...stub, mediaType: 'tv' });
            if (!active) return;
            if (tvTry.title && tvTry.title !== stub.title) {
              setMovie(tvTry);
              setIsLoading(false);
              return;
            }
          }
          setMovie(firstTry);
          setIsLoading(false);
        })
        .catch(() => {
          if (active) {
            setNotFound(true);
            setIsLoading(false);
          }
        });
    }

    // Fetch custom movie link record if not already in map
    const existingLink = movieLinksMap[numericId];
    if (existingLink) {
      setMovieLink(existingLink);
    } else {
      fetchMovieLinkByTmdbId(numericId)
        .then((link) => {
          if (active) setMovieLink(link);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [numericId, queryType]);

  const handleGoBack = () => {
    // On Web, return to the movie streaming Home at /app; inside native APK go to '/'.
    navigate(Capacitor.isNativePlatform() ? '/' : '/app');
  };

  const handleBackFromWatch = () => {
    if (!movie) {
      handleGoBack();
      return;
    }
    navigate(`/movie/${movie.id}?type=${movie.mediaType}`, {
      state: { movie },
      replace: true,
    });
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#0b0d12] text-slate-100 flex flex-col items-center justify-center p-6 gap-4">
        <Loader2 className="w-10 h-10 text-[#10d97b] animate-spin" />
        <p className="text-sm font-semibold text-slate-300">Loading movie details...</p>
        <button
          type="button"
          onClick={handleGoBack}
          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white flex items-center gap-1.5"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Go Back</span>
        </button>
      </div>
    );
  }

  if (notFound || !movie) {
    return (
      <div className="min-h-screen bg-[#0b0d12] text-slate-100 flex flex-col items-center justify-center p-6 gap-4 text-center">
        <h1 className="text-lg font-extrabold text-white">Movie or Show Not Found</h1>
        <p className="text-xs text-slate-400 max-w-sm">
          We could not load details for ID {id}. Please return to the catalog and try again.
        </p>
        <button
          type="button"
          onClick={() => navigate(Capacitor.isNativePlatform() ? '/' : '/app', { replace: true })}
          className="px-4 py-2.5 rounded-xl bg-[#10d97b] text-slate-950 font-extrabold text-xs"
        >
          Back to Home
        </button>
      </div>
    );
  }

  const existingOffline =
    downloads.find((d) => d.tmdbId === movie.id && d.status === 'completed') || null;

  return (
    <VideoPlayerModal
      movie={movie}
      movieLink={movieLink}
      appConfig={appConfig}
      offlineDownload={existingOffline}
      isInWatchlist={watchlist.some((w) => w.id === movie.id)}
      initialViewMode={mode}
      initialSeason={querySeason}
      initialEpisode={queryEpisode}
      onNavigateToWatch={() =>
        navigate(`/watch/${movie.id}?type=${movie.mediaType}`, {
          state: { movie },
        })
      }
      onBackFromWatch={handleBackFromWatch}
      onClose={handleGoBack}
      onToggleWatchlist={onToggleWatchlist}
      onStartDownload={onStartDownload}
      onExportToDevice={onExportToDevice}
      onProgressUpdate={onProgressUpdate}
      isAdminUnlocked={isAdminUnlocked}
      onSaveCustomMovieLink={async (input) => {
        const res = await upsertMovieLink(input);
        if (res.ok && res.record) {
          setMovieLink(res.record);
          onMovieLinkSaved(res.record);
          showToast(`Saved custom link for ${movie.title}!`);
        }
        return {
          ok: res.ok,
          error: res.error || undefined,
          record: res.record || undefined,
        };
      }}
    />
  );
};
