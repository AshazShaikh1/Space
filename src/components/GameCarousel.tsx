import { useCallback, useEffect, useRef } from "react";
import useEmblaCarousel from "embla-carousel-react";
import { motion } from "framer-motion";
import { LayoutGrid, Star } from "lucide-react";
import { Game, mediaUrl } from "../api/client";

export interface HomeSlot {
  kind: "game" | "all-games";
  label: string;
  game?: Game;
}

interface GameCarouselProps {
  slots: HomeSlot[];
  allGames: Game[];
  totalGamesCount: number;
  selectedIndex: number;
  carouselFocused: boolean;
  onSelectIndex: (index: number) => void;
  onActivateSlot: (slot: HomeSlot) => void;
}

export function GameCarousel({
  slots,
  allGames,
  totalGamesCount,
  selectedIndex,
  carouselFocused,
  onSelectIndex,
  onActivateSlot,
}: GameCarouselProps) {
  const [emblaRef, emblaApi] = useEmblaCarousel({
    align: "start",
    containScroll: "trimSnaps",
    dragFree: false,
    duration: 22,
    skipSnaps: false,
  });

  const wheelLockRef = useRef(0);
  const selectedRef = useRef(selectedIndex);
  selectedRef.current = selectedIndex;

  useEffect(() => {
    if (!emblaApi) return;
    emblaApi.reInit();
    emblaApi.scrollTo(selectedRef.current, true);
  }, [emblaApi, slots.length]);

  useEffect(() => {
    if (!emblaApi) return;
    if (emblaApi.selectedScrollSnap() !== selectedIndex) {
      emblaApi.scrollTo(selectedIndex);
    }
  }, [emblaApi, selectedIndex]);

  useEffect(() => {
    if (!emblaApi) return;
    const handleSelect = () => {
      const snap = emblaApi.selectedScrollSnap();
      if (snap !== selectedRef.current) {
        onSelectIndex(snap);
      }
    };
    emblaApi.on("select", handleSelect);
    return () => {
      emblaApi.off("select", handleSelect);
    };
  }, [emblaApi, onSelectIndex]);

  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      if (slots.length <= 1) return;
      const now = performance.now();
      if (now - wheelLockRef.current < 90) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 8) return;
      wheelLockRef.current = now;
      const dir = delta > 0 ? 1 : -1;
      onSelectIndex((selectedRef.current + dir + slots.length) % slots.length);
    },
    [slots.length, onSelectIndex]
  );

  // Up to 4 cover URLs for Design 1 (Mosaic Poster)
  const mosaicCovers = allGames
    .map((g) => mediaUrl(g.assets?.cover_url))
    .filter((u): u is string => Boolean(u))
    .slice(0, 4);

  return (
    <section
      aria-label="Recent and favorite games"
      onWheel={handleWheel}
      className="relative z-15 w-full pb-2 pt-1"
    >
      <div ref={emblaRef} className="overflow-hidden px-8 py-5 md:px-14">
        <div role="listbox" aria-label="Home Library" className="flex items-end gap-4">
          {slots.map((slot, idx) => {
            const isSelected = idx === selectedIndex;

            if (slot.kind === "all-games") {
              /*
              === ORIGINAL ALL GAMES CARD (kept commented out per request) ===
              <motion.button
                key="all-games-card"
                type="button"
                role="option"
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => onActivateSlot(slot)}
                animate={{
                  scale: isSelected ? 1.07 : 0.98,
                  y: isSelected ? -8 : 0,
                }}
                transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.7 }}
                className={`group relative flex h-[216px] w-[144px] shrink-0 cursor-pointer flex-col justify-between overflow-hidden rounded-lg border bg-white/[0.03] p-4 text-left transition-colors focus:outline-none md:h-[252px] md:w-[168px] ${
                  isSelected
                    ? carouselFocused
                      ? "border-white/90 bg-white/[0.08] ring-[1.5px] ring-white/95 shadow-[0_14px_38px_rgba(255,255,255,0.14)]"
                      : "border-white/50 bg-white/[0.06]"
                    : "border-white/12 hover:border-white/35 hover:bg-white/[0.05]"
                }`}
              >
                <LayoutGrid className="h-5 w-5 text-white/60 transition-colors group-hover:text-white" />
                <div>
                  <p className="text-sm font-normal tracking-wide text-white">All Games</p>
                  <p className="mt-1 text-[10px] font-light uppercase tracking-[0.14em] text-white/45">
                    {totalGamesCount} {totalGamesCount === 1 ? "Title" : "Titles"}
                  </p>
                </div>
              </motion.button>
              */
              return (
                <motion.button
                  key="all-games-mosaic"
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => {
                    if (isSelected) {
                      onActivateSlot(slot);
                    } else {
                      onSelectIndex(idx);
                    }
                  }}
                  onDoubleClick={() => onActivateSlot(slot)}
                  animate={{
                    scale: isSelected ? 1.07 : 0.98,
                    y: isSelected ? -8 : 0,
                  }}
                  transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.7 }}
                  className={`group relative h-[216px] w-[144px] shrink-0 cursor-pointer overflow-hidden rounded-lg text-left focus:outline-none md:h-[252px] md:w-[168px] ${
                    isSelected
                      ? carouselFocused
                        ? "ring-[1.5px] ring-white/95 shadow-[0_14px_38px_rgba(255,255,255,0.16)]"
                        : "ring-1 ring-white/55"
                      : "ring-1 ring-white/15 hover:ring-white/40"
                  }`}
                >
                  <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-[#07080B]">
                    {[0, 1, 2, 3].map((i) =>
                      mosaicCovers[i] ? (
                        <img
                          key={i}
                          src={mosaicCovers[i]}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover opacity-55 transition-opacity group-hover:opacity-75"
                        />
                      ) : (
                        <div key={i} className="h-full w-full bg-white/[0.04]" />
                      )
                    )}
                  </div>
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        "linear-gradient(180deg, rgba(7,8,11,0.22) 0%, rgba(7,8,11,0.55) 55%, rgba(7,8,11,0.95) 100%)",
                    }}
                  />
                  <div className="absolute inset-x-0 bottom-0 p-3.5">
                    <div className="mb-1 flex items-center gap-1.5 text-white/75">
                      <LayoutGrid className="h-4 w-4" />
                    </div>
                    <p className="text-base font-normal tracking-wide text-white">All Games</p>
                    <p className="mt-0.5 text-[11px] font-light uppercase tracking-[0.14em] text-white/55">
                      {totalGamesCount} {totalGamesCount === 1 ? "Title" : "Titles"}
                    </p>
                  </div>
                </motion.button>
              );
            }

            const game = slot.game!;
            const coverSrc = mediaUrl(game.assets?.cover_url);
            const isInstalled = game.install_status === "installed";

            return (
              <motion.button
                key={`${slot.label}-${game.id}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => {
                  if (isSelected) {
                    onActivateSlot(slot);
                  } else {
                    onSelectIndex(idx);
                  }
                }}
                onDoubleClick={() => onActivateSlot(slot)}
                animate={{
                  scale: isSelected ? 1.07 : 0.98,
                  y: isSelected ? -8 : 0,
                }}
                transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.7 }}
                className={`group relative h-[216px] w-[144px] shrink-0 cursor-pointer overflow-hidden rounded-lg text-left focus:outline-none md:h-[252px] md:w-[168px] ${
                  isSelected
                    ? carouselFocused
                      ? "ring-[1.5px] ring-white/95 shadow-[0_14px_38px_rgba(255,255,255,0.16)]"
                      : "ring-1 ring-white/55"
                    : "ring-1 ring-white/10 hover:ring-white/30"
                }`}
              >
                {coverSrc ? (
                  <img
                    src={coverSrc}
                    alt={game.title}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className={`h-full w-full select-none object-cover transition-[filter,opacity] duration-200 ${
                      !isInstalled ? "grayscale brightness-[0.35] contrast-[0.95]" : ""
                    }`}
                  />
                ) : (
                  <div
                    className={`flex h-full w-full flex-col justify-end bg-gradient-to-br from-zinc-800 via-zinc-900 to-[#07080B] p-3.5 ${
                      !isInstalled ? "opacity-45 grayscale" : ""
                    }`}
                  >
                    <p className="line-clamp-3 text-base font-light leading-snug text-white">
                      {game.title}
                    </p>
                  </div>
                )}

                {!isInstalled && (
                  <>
                    <div className="pointer-events-none absolute inset-0 bg-black/35" />
                    <span className="pointer-events-none absolute left-2 top-2 rounded border border-white/15 bg-black/85 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-white/60">
                      Uninstalled
                    </span>
                  </>
                )}

                <div
                  className={`pointer-events-none absolute inset-0 bg-[#07080B] transition-opacity duration-200 ${
                    isSelected ? "opacity-0" : "opacity-35 group-hover:opacity-15"
                  }`}
                />

                {game.is_favorite && (
                  <Star className="pointer-events-none absolute right-2 top-2 h-3.5 w-3.5 fill-white/85 text-white/85 drop-shadow" />
                )}

                {isSelected && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent p-3 pt-8">
                    <p className="truncate text-[13px] font-normal tracking-wide text-white">
                      {game.title}
                    </p>
                  </div>
                )}
              </motion.button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
