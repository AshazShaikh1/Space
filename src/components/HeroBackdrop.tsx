import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Game, mediaUrl } from "../api/client";

interface HeroBackdropProps {
  game: Game | null;
  dimmed?: boolean;
}

/**
 * Full-viewport GPU-composited hero backdrop with 100ms settle debounce,
 * image pre-decoding, and seamless left/bottom obsidian blending.
 */
export function HeroBackdrop({ game, dimmed = false }: HeroBackdropProps) {
  const [settledGame, setSettledGame] = useState<Game | null>(game);
  const [displayState, setDisplayState] = useState<{ gameId: number | null; src: string | null }>({
    gameId: game?.id ?? null,
    src: null,
  });

  useEffect(() => {
    const id = window.setTimeout(() => setSettledGame(game), 100);
    return () => window.clearTimeout(id);
  }, [game]);

  const targetId = settledGame?.id ?? null;
  const targetSrc =
    mediaUrl(settledGame?.assets?.hero_url) ?? mediaUrl(settledGame?.assets?.cover_url);

  useEffect(() => {
    if (!targetSrc) {
      setDisplayState({ gameId: targetId, src: null });
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.src = targetSrc;
    const finish = () => {
      if (!cancelled) {
        setDisplayState({ gameId: targetId, src: targetSrc });
      }
    };
    if (typeof img.decode === "function") {
      img.decode().then(finish).catch(finish);
    } else {
      img.onload = finish;
      img.onerror = finish;
    }
    return () => {
      cancelled = true;
    };
  }, [targetId, targetSrc]);

  const bgKey =
    displayState.gameId !== null ? `${displayState.gameId}-${displayState.src ?? "fallback"}` : "empty";
  const readySrc = displayState.src;

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#07080B]">
      <AnimatePresence mode="sync">
        <motion.div
          key={bgKey}
          initial={{ opacity: 0, scale: 1.03 }}
          animate={{ opacity: dimmed ? 0.16 : 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0"
        >
          {readySrc ? (
            <img
              src={readySrc}
              alt=""
              className={`h-full w-full object-cover object-center transition-[filter,opacity] duration-300 ${
                game?.install_status === "archived"
                  ? "opacity-65 grayscale-[55%] brightness-[0.75]"
                  : "opacity-85"
              }`}
              decoding="async"
            />
          ) : (
            <div
              className="h-full w-full"
              style={{
                background:
                  "radial-gradient(ellipse 70% 50% at 68% 32%, rgba(255, 255, 255, 0.05), transparent 65%), linear-gradient(160deg, #0D0F14 0%, #07080B 100%)",
              }}
            />
          )}
        </motion.div>
      </AnimatePresence>

      {/* Seamless left-to-right feather + top/bottom obsidian fade so art has zero visible edges */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(90deg, #07080B 0%, rgba(7, 8, 11, 0.92) 18%, rgba(7, 8, 11, 0.55) 42%, rgba(7, 8, 11, 0.14) 72%, rgba(7, 8, 11, 0.38) 100%), linear-gradient(180deg, rgba(7, 8, 11, 0.55) 0%, rgba(7, 8, 11, 0.08) 24%, rgba(7, 8, 11, 0.65) 66%, #07080B 93%)",
        }}
      />
    </div>
  );
}
