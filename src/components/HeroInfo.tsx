import { AnimatePresence, motion } from "framer-motion";
import { LayoutGrid, Loader2, Play, Square, Star } from "lucide-react";
import { Game, mediaUrl } from "../api/client";

export type HeroActionFocus = "play" | "details" | "all-games" | null;

interface HeroInfoProps {
  game: Game | null;
  slotLabel?: string | null;
  allGamesSelected?: boolean;
  totalGamesCount?: number;
  isRunning: boolean;
  launching: boolean;
  stopping: boolean;
  focusedAction: HeroActionFocus;
  onPlay: () => void;
  onStop: () => void;
  onOpenDetails: () => void;
  onOpenAllGames: () => void;
}

export function HeroInfo({
  game,
  slotLabel,
  allGamesSelected = false,
  totalGamesCount = 0,
  isRunning,
  launching,
  stopping,
  focusedAction,
  onPlay,
  onStop,
  onOpenDetails,
  onOpenAllGames,
}: HeroInfoProps) {
  if (allGamesSelected) {
    return (
      <section className="relative z-10 flex flex-1 flex-col justify-end px-8 pb-4 md:px-14 md:pb-6">
        <motion.div
          key="all-games-hero"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="max-w-xl"
        >
          <h1 className="mb-2 text-4xl font-light tracking-tight text-white md:text-6xl">
            All Games
          </h1>
          <p className="mb-5 text-[13px] font-light uppercase tracking-[0.16em] text-white/60">
            {totalGamesCount} {totalGamesCount === 1 ? "Title" : "Titles"} in Library
          </p>
          <button
            type="button"
            onClick={onOpenAllGames}
            className={`flex cursor-pointer items-center gap-2.5 rounded-full bg-white px-8 py-3 text-sm font-medium uppercase tracking-[0.14em] text-[#07080B] transition-all hover:bg-white/95 active:scale-[0.97] focus:outline-none ${
              focusedAction === "all-games"
                ? "scale-[1.03] shadow-[0_0_40px_rgba(255,255,255,0.55)]"
                : "shadow-[0_0_26px_rgba(255,255,255,0.28)]"
            }`}
          >
            <LayoutGrid className="h-4 w-4" />
            <span>Open Library</span>
          </button>
        </motion.div>
      </section>
    );
  }

  if (!game) {
    return (
      <section className="relative z-10 flex flex-1 flex-col justify-end px-8 pb-8 md:px-14">
        <div className="max-w-md">
          <h1 className="text-4xl font-light tracking-tight text-white">Your Space is empty</h1>
          <p className="mt-2.5 text-sm font-light tracking-wide text-white/55">
            Press{" "}
            <kbd className="font-mono-tech text-white/85">Ctrl + Space</kbd>{" "}
            to add a game, or browse{" "}
            <button
              type="button"
              onClick={onOpenAllGames}
              className="cursor-pointer underline decoration-white/30 underline-offset-4 hover:text-white"
            >
              All Games
            </button>
            .
          </p>
        </div>
      </section>
    );
  }

  const logoSrc = mediaUrl(game.assets?.logo_url);
  const isInstalled = game.install_status === "installed";

  return (
    <section className="relative z-10 flex flex-1 flex-col justify-end px-8 pb-4 md:px-14 md:pb-6">
      <AnimatePresence mode="wait">
        <motion.div
          key={game.id}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="max-w-xl"
        >
          {logoSrc ? (
            <img
              src={logoSrc}
              alt={game.title}
              className={`mb-4 max-h-32 max-w-[360px] object-contain object-left drop-shadow-[0_10px_28px_rgba(0,0,0,0.85)] transition-[filter,opacity] duration-200 md:max-h-36 md:max-w-[420px] ${
                !isInstalled ? "opacity-80 grayscale-[40%]" : ""
              }`}
            />
          ) : (
            <h1
              className={`mb-3.5 text-4xl font-light tracking-tight drop-shadow-[0_4px_24px_rgba(0,0,0,0.9)] md:text-6xl ${
                !isInstalled ? "text-white/75" : "text-white"
              }`}
            >
              {game.title}
            </h1>
          )}

          {/* Minimal plain-text status */}
          <p className="mb-5 flex items-center gap-2.5 text-[13px] font-light uppercase tracking-[0.16em] text-white/60">
            <span>{isInstalled ? "Installed" : "Not Installed"}</span>
            {slotLabel && (
              <>
                <span className="text-white/25">·</span>
                <span className="text-white/50">{slotLabel}</span>
              </>
            )}
            {game.is_favorite && (
              <Star className="h-3.5 w-3.5 fill-white/80 text-white/80" aria-label="Favorite" />
            )}
          </p>

          {/* Actions: Play/Stop & Details — keyboard focus highlights text/glow without outline */}
          <div className="flex items-center gap-3.5">
            {isInstalled && (
              isRunning ? (
                <button
                  type="button"
                  disabled={stopping}
                  onClick={onStop}
                  className={`flex cursor-pointer items-center gap-2 rounded-full border border-rose-400/50 bg-rose-500/15 px-8 py-3 text-sm uppercase tracking-[0.14em] transition-all hover:bg-rose-500/25 active:scale-[0.97] disabled:opacity-50 focus:outline-none ${
                    focusedAction === "play"
                      ? "scale-[1.03] font-normal text-white shadow-[0_0_30px_rgba(251,113,133,0.45)]"
                      : "font-light text-rose-100/90 shadow-[0_0_20px_rgba(251,113,133,0.2)]"
                  }`}
                >
                  {stopping ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Stopping</span>
                    </>
                  ) : (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span>Stop</span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={launching}
                  onClick={onPlay}
                  className={`flex cursor-pointer items-center gap-2 rounded-full bg-white px-8 py-3 text-sm font-medium uppercase tracking-[0.14em] text-[#07080B] transition-all hover:bg-white/95 active:scale-[0.97] disabled:opacity-60 focus:outline-none ${
                    focusedAction === "play"
                      ? "scale-[1.04] shadow-[0_0_42px_rgba(255,255,255,0.58)]"
                      : "shadow-[0_0_26px_rgba(255,255,255,0.26)]"
                  }`}
                >
                  {launching ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Launching</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      <span>Play</span>
                    </>
                  )}
                </button>
              )
            )}

            <button
              type="button"
              onClick={onOpenDetails}
              className={`cursor-pointer rounded-full border px-7 py-3 text-sm uppercase tracking-[0.14em] transition-all active:scale-[0.98] focus:outline-none ${
                focusedAction === "details"
                  ? "border-white/75 bg-white/12 font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.6)]"
                  : "border-white/20 bg-transparent font-light text-white/65 hover:border-white/45 hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              Details
            </button>
          </div>
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
