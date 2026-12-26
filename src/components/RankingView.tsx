import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragEndEvent,
  DragOverEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Game, TierRank, mediaUrl } from "../api/client";
import { useGamepad } from "../hooks/useGamepad";
import { findSpatialTarget } from "../utils/spatialNav";

const TIER_ORDER: TierRank[] = ["S", "A", "B", "C", "Unranked"];

interface RankingViewProps {
  games: Game[];
  keyboardActive: boolean;
  onMoveTier: (gameId: number, tier: TierRank) => void;
  onReorderTier: (tier: TierRank, orderedIds: number[]) => void;
  onOpenDetails: (game: Game) => void;
  onBoundaryUp?: () => void;
}

const TIER_CONFIG: Array<{
  tier: Exclude<TierRank, "Unranked">;
  labelClass: string;
  dropActiveClass: string;
}> = [
  {
    tier: "S",
    labelClass: "text-[#E5C17B] drop-shadow-[0_0_16px_rgba(229,193,123,0.35)]",
    dropActiveClass: "bg-[#E5C17B]/[0.06]",
  },
  {
    tier: "A",
    labelClass: "text-white drop-shadow-[0_0_14px_rgba(255,255,255,0.28)]",
    dropActiveClass: "bg-white/[0.06]",
  },
  {
    tier: "B",
    labelClass: "text-white/65",
    dropActiveClass: "bg-white/[0.05]",
  },
  {
    tier: "C",
    labelClass: "text-white/40",
    dropActiveClass: "bg-white/[0.04]",
  },
];

function sortTierGames(list: Game[]): Game[] {
  return [...list].sort((a, b) => {
    const ao = a.tier_order ?? 0;
    const bo = b.tier_order ?? 0;
    if (ao !== bo) return ao - bo;
    const at = a.last_played_at ? Date.parse(a.last_played_at) : 0;
    const bt = b.last_played_at ? Date.parse(b.last_played_at) : 0;
    if (bt !== at) return bt - at;
    return a.title.localeCompare(b.title);
  });
}

function RankingPosterCard({
  game,
  isFocused = false,
  dropIndicator = false,
  onFocus,
  onOpenDetails,
  onButtonRef,
  isOverlay = false,
}: {
  game: Game;
  isFocused?: boolean;
  dropIndicator?: boolean;
  onFocus?: () => void;
  onOpenDetails?: (game: Game) => void;
  onButtonRef?: (el: HTMLButtonElement | null) => void;
  isOverlay?: boolean;
}) {
  const coverSrc = mediaUrl(game.assets?.cover_url);
  const isInstalled = game.install_status === "installed";

  if (isOverlay) {
    return (
      <div className="h-[138px] w-[92px] scale-105 overflow-hidden rounded-lg bg-[#0B0D12] shadow-[0_24px_48px_rgba(0,0,0,0.85)] ring-[1.5px] ring-white">
        {coverSrc ? (
          <img
            src={coverSrc}
            alt={game.title}
            className={`h-full w-full object-cover ${!isInstalled ? "grayscale-[65%] brightness-[0.62]" : ""}`}
            draggable={false}
          />
        ) : (
          <div className="flex h-full items-end bg-gradient-to-br from-zinc-800 to-[#07080B] p-2.5">
            <span className="line-clamp-3 text-xs font-light text-white">{game.title}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <DraggableGamePoster
      game={game}
      isFocused={isFocused}
      dropIndicator={dropIndicator}
      onFocus={onFocus}
      onOpenDetails={onOpenDetails}
      onButtonRef={onButtonRef}
    />
  );
}

const DraggableGamePoster = memo(function DraggableGamePoster({
  game,
  isFocused,
  dropIndicator,
  onFocus,
  onOpenDetails,
  onButtonRef,
}: {
  game: Game;
  isFocused: boolean;
  dropIndicator: boolean;
  onFocus?: () => void;
  onOpenDetails?: (game: Game) => void;
  onButtonRef?: (el: HTMLButtonElement | null) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    transform,
    isDragging,
  } = useDraggable({
    id: `game-${game.id}`,
    data: { game, kind: "game" },
  });

  const { setNodeRef: setDropRef } = useDroppable({
    id: `slot-${game.id}`,
    data: { game, kind: "slot" },
  });

  const coverSrc = mediaUrl(game.assets?.cover_url);
  const isInstalled = game.install_status === "installed";
  const style = transform
    ? {
        transform: CSS.Translate.toString(transform),
      }
    : undefined;

  return (
    <div className="relative shrink-0">
      {dropIndicator && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -left-2 top-1 bottom-1 z-20 w-[3px] rounded-full bg-white shadow-[0_0_10px_rgba(255,255,255,0.85)]"
        />
      )}
      <button
        ref={(el) => {
          setDragRef(el);
          setDropRef(el);
          onButtonRef?.(el);
        }}
        type="button"
        style={{
          ...style,
          contentVisibility: "auto",
          containIntrinsicSize: "88px 132px",
        }}
        {...listeners}
        {...attributes}
        onClick={() => {
          onFocus?.();
          if (!isDragging) onOpenDetails?.(game);
        }}
        title={isInstalled ? game.title : `${game.title} (Uninstalled)`}
        className={`group relative h-[132px] w-[88px] shrink-0 cursor-grab overflow-hidden rounded-lg bg-[#0B0D12] text-left transition-shadow active:cursor-grabbing ${
          isDragging
            ? "opacity-25 ring-1 ring-white/20"
            : isFocused
            ? "ring-[1.5px] ring-white shadow-[0_12px_30px_rgba(255,255,255,0.18)]"
            : !isInstalled
            ? "ring-1 ring-white/[0.06] hover:ring-white/30"
            : "ring-1 ring-white/12 hover:ring-white/75"
        }`}
      >
        {coverSrc ? (
          <img
            src={coverSrc}
            alt={game.title}
            loading="lazy"
            decoding="async"
            draggable={false}
            className={`h-full w-full select-none object-cover transition-[filter,opacity] duration-150 ${
              !isInstalled ? "grayscale-[65%] brightness-[0.62]" : ""
            }`}
          />
        ) : (
          <div
            className={`flex h-full w-full items-end bg-gradient-to-br from-zinc-800 via-zinc-900 to-[#07080B] p-2.5 ${
              !isInstalled ? "opacity-65 grayscale-[55%]" : ""
            }`}
          >
            <span className="line-clamp-3 text-xs font-light leading-tight text-white">
              {game.title}
            </span>
          </div>
        )}
        {!isInstalled && <div className="pointer-events-none absolute inset-0 bg-black/15" />}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent px-2 pb-1.5 pt-5 opacity-0 transition-opacity group-hover:opacity-100">
          <p className={`truncate text-xs font-light ${!isInstalled ? "text-white/75" : "text-white"}`}>
            {game.title}
          </p>
        </div>
      </button>
    </div>
  );
});

function TierDropZone({
  id,
  activeClass,
  children,
  className = "",
}: {
  id: TierRank;
  activeClass: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, data: { kind: "tier", tier: id } });

  return (
    <div
      ref={setNodeRef}
      className={`transition-colors duration-150 ${isOver ? activeClass : ""} ${className}`}
    >
      {children}
    </div>
  );
}

export function RankingView({
  games,
  keyboardActive,
  onMoveTier,
  onReorderTier,
  onOpenDetails,
  onBoundaryUp,
}: RankingViewProps) {
  const [activeGame, setActiveGame] = useState<Game | null>(null);
  const [overGameId, setOverGameId] = useState<number | null>(null);
  const [focusedGameId, setFocusedGameId] = useState<number | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const cardRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const gamesByTier = useMemo(() => {
    const map = new Map<TierRank, Game[]>();
    for (const tier of TIER_ORDER) {
      map.set(tier, sortTierGames(games.filter((g) => g.tier_rank === tier)));
    }
    return map;
  }, [games]);

  const orderedGames = useMemo(() => {
    return TIER_ORDER.flatMap((tier) => gamesByTier.get(tier) ?? []);
  }, [gamesByTier]);

  useEffect(() => {
    if (orderedGames.length === 0) {
      setFocusedGameId(null);
      return;
    }
    if (focusedGameId === null || !orderedGames.some((g) => g.id === focusedGameId)) {
      setFocusedGameId(orderedGames[0].id);
    }
  }, [orderedGames, focusedGameId]);

  useEffect(() => {
    if (!keyboardActive || focusedGameId === null) return;
    cardRefs.current.get(focusedGameId)?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "nearest",
    });
  }, [keyboardActive, focusedGameId]);

  const moveFocusedWithinTier = (delta: -1 | 1) => {
    const current = orderedGames.find((g) => g.id === focusedGameId);
    if (!current) return;
    const tierList = gamesByTier.get(current.tier_rank as TierRank) ?? [];
    const idx = tierList.findIndex((g) => g.id === current.id);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= tierList.length) return;
    const nextOrder = tierList.map((g) => g.id);
    [nextOrder[idx], nextOrder[nextIdx]] = [nextOrder[nextIdx], nextOrder[idx]];
    onReorderTier(current.tier_rank as TierRank, nextOrder);
  };

  useEffect(() => {
    if (!keyboardActive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.composedPath()[0];
      if (target instanceof HTMLElement && target.matches(":read-write, input, textarea, select")) {
        return;
      }

      if (orderedGames.length === 0) {
        if (e.key === "ArrowUp") {
          e.preventDefault();
          onBoundaryUp?.();
        }
        return;
      }

      const idx = orderedGames.findIndex((g) => g.id === focusedGameId);
      const current = idx >= 0 ? orderedGames[idx] : orderedGames[0];
      const candidates = orderedGames.map((g) => ({
        key: g.id,
        el: cardRefs.current.get(g.id) ?? null,
      }));
      const currentEl = cardRefs.current.get(current.id) ?? null;

      if ((e.shiftKey && e.key === "ArrowLeft") || e.key === "[") {
        e.preventDefault();
        moveFocusedWithinTier(-1);
        return;
      }
      if ((e.shiftKey && e.key === "ArrowRight") || e.key === "]") {
        e.preventDefault();
        moveFocusedWithinTier(1);
        return;
      }

      if (e.key === "ArrowRight") {
        e.preventDefault();
        const spatial = findSpatialTarget(currentEl, candidates, "right");
        if (spatial !== null) {
          setFocusedGameId(spatial);
        } else {
          setFocusedGameId(orderedGames[(Math.max(0, idx) + 1) % orderedGames.length].id);
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const spatial = findSpatialTarget(currentEl, candidates, "left");
        if (spatial !== null) {
          setFocusedGameId(spatial);
        } else {
          setFocusedGameId(
            orderedGames[(Math.max(0, idx) - 1 + orderedGames.length) % orderedGames.length].id
          );
        }
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const spatial = findSpatialTarget(currentEl, candidates, "down");
        if (spatial !== null) {
          setFocusedGameId(spatial);
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const spatial = findSpatialTarget(currentEl, candidates, "up");
        if (spatial !== null) {
          setFocusedGameId(spatial);
        } else {
          onBoundaryUp?.();
        }
      } else if (e.key === "Enter" && current) {
        e.preventDefault();
        onOpenDetails(current);
      } else if (current) {
        const keyMap: Record<string, TierRank> = {
          s: "S",
          S: "S",
          "1": "S",
          a: "A",
          A: "A",
          "2": "A",
          b: "B",
          B: "B",
          "3": "B",
          c: "C",
          C: "C",
          "4": "C",
          u: "Unranked",
          U: "Unranked",
          "0": "Unranked",
        };
        const tier = keyMap[e.key];
        if (tier && current.tier_rank !== tier) {
          e.preventDefault();
          onMoveTier(current.id, tier);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keyboardActive, orderedGames, gamesByTier, focusedGameId, onMoveTier, onReorderTier, onOpenDetails, onBoundaryUp]);

  const moveFocusedSpatial = (direction: "left" | "right" | "up" | "down") => {
    if (orderedGames.length === 0) {
      if (direction === "up") onBoundaryUp?.();
      return;
    }
    const idx = orderedGames.findIndex((g) => g.id === focusedGameId);
    const current = idx >= 0 ? orderedGames[idx] : orderedGames[0];
    const candidates = orderedGames.map((g) => ({
      key: g.id,
      el: cardRefs.current.get(g.id) ?? null,
    }));
    const currentEl = cardRefs.current.get(current.id) ?? null;
    const spatial = findSpatialTarget(currentEl, candidates, direction);
    if (spatial !== null) {
      setFocusedGameId(spatial);
      return;
    }
    if (direction === "right") {
      setFocusedGameId(orderedGames[(Math.max(0, idx) + 1) % orderedGames.length].id);
    } else if (direction === "left") {
      setFocusedGameId(
        orderedGames[(Math.max(0, idx) - 1 + orderedGames.length) % orderedGames.length].id
      );
    } else if (direction === "up") {
      onBoundaryUp?.();
    }
  };

  const shiftFocusedTier = (delta: -1 | 1) => {
    const current = orderedGames.find((g) => g.id === focusedGameId) ?? orderedGames[0];
    if (!current) return;
    const curTierIdx = TIER_ORDER.indexOf(current.tier_rank as TierRank);
    const nextIdx = Math.max(0, Math.min(TIER_ORDER.length - 1, curTierIdx + delta));
    const nextTier = TIER_ORDER[nextIdx];
    if (nextTier !== current.tier_rank) {
      onMoveTier(current.id, nextTier);
    }
  };

  useGamepad({
    enabled: keyboardActive,
    onLeft: () => moveFocusedSpatial("left"),
    onRight: () => moveFocusedSpatial("right"),
    onUp: () => moveFocusedSpatial("up"),
    onDown: () => moveFocusedSpatial("down"),
    onConfirm: () => {
      const current = orderedGames.find((g) => g.id === focusedGameId);
      if (current) onOpenDetails(current);
    },
    onDetails: () => {
      const current = orderedGames.find((g) => g.id === focusedGameId);
      if (current) onOpenDetails(current);
    },
    onPrevFilter: () => moveFocusedWithinTier(-1),
    onNextFilter: () => moveFocusedWithinTier(1),
    onPrevTrigger: () => shiftFocusedTier(-1),
    onNextTrigger: () => shiftFocusedTier(1),
    onScrollY: (delta) => {
      sectionRef.current?.scrollBy({ top: delta });
    },
  });

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    const game = event.active.data.current?.game as Game | undefined;
    setActiveGame(game ?? null);
    setOverGameId(null);
  };

  const handleDragOver = (event: DragOverEvent) => {
    const overData = event.over?.data.current as { kind?: string; game?: Game } | undefined;
    if (overData?.kind === "slot" && overData.game) {
      const draggedId = (event.active.data.current?.game as Game | undefined)?.id;
      setOverGameId(overData.game.id === draggedId ? null : overData.game.id);
    } else {
      setOverGameId(null);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveGame(null);
    setOverGameId(null);
    const { active, over } = event;
    if (!over) return;

    const dragged = active.data.current?.game as Game | undefined;
    if (!dragged) return;

    const overData = over.data.current as { kind?: string; game?: Game; tier?: TierRank } | undefined;

    if (overData?.kind === "slot" && overData.game) {
      const targetGame = overData.game;
      if (targetGame.id === dragged.id) return;

      const targetTier = targetGame.tier_rank as TierRank;
      const baseList = (gamesByTier.get(targetTier) ?? []).filter((g) => g.id !== dragged.id);
      const insertIdx = baseList.findIndex((g) => g.id === targetGame.id);
      if (insertIdx < 0) return;
      baseList.splice(insertIdx, 0, dragged);
      onReorderTier(
        targetTier,
        baseList.map((g) => g.id)
      );
      return;
    }

    const targetTier = (overData?.tier ?? over.id) as TierRank;
    if (dragged.tier_rank === targetTier) return;
    onMoveTier(dragged.id, targetTier);
  };

  const unrankedGames = gamesByTier.get("Unranked") ?? [];

  return (
    <section
      ref={sectionRef}
      aria-label="Tier ranking board"
      className="custom-scroll relative z-10 flex-1 overflow-y-auto px-8 pb-6 pt-5 md:px-14"
    >
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={() => {
          setActiveGame(null);
          setOverGameId(null);
        }}
      >
        <div className="flex flex-col">
          {TIER_CONFIG.map(({ tier, labelClass, dropActiveClass }) => {
            const tierGames = gamesByTier.get(tier) ?? [];
            return (
              <TierDropZone
                key={tier}
                id={tier}
                activeClass={dropActiveClass}
                className="flex min-h-[148px] items-stretch border-b border-white/[0.07]"
              >
                <div className="flex w-16 shrink-0 items-center justify-start pr-4">
                  <span className={`text-2xl font-light tracking-widest ${labelClass}`}>
                    {tier}
                  </span>
                </div>

                <div className="flex flex-1 flex-wrap items-center gap-3 py-3">
                  {tierGames.length > 0 ? (
                    tierGames.map((game) => (
                      <RankingPosterCard
                        key={game.id}
                        game={game}
                        isFocused={keyboardActive && focusedGameId === game.id}
                        dropIndicator={overGameId === game.id}
                        onFocus={() => setFocusedGameId(game.id)}
                        onOpenDetails={onOpenDetails}
                        onButtonRef={(el) => {
                          if (el) cardRefs.current.set(game.id, el);
                          else cardRefs.current.delete(game.id);
                        }}
                      />
                    ))
                  ) : (
                    <span className="text-[13px] font-light tracking-wide text-white/25">
                      Drop games into {tier}
                    </span>
                  )}
                </div>
              </TierDropZone>
            );
          })}

          <div className="pt-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-light uppercase tracking-[0.16em] text-white/45">
                Unranked ({unrankedGames.length})
              </span>
              <span className="text-xs font-light text-white/35">
                Drag to rank or reorder · Shift + ← → to nudge · S / A / B / C / U
              </span>
            </div>

            <TierDropZone
              id="Unranked"
              activeClass="bg-white/[0.04]"
              className={`flex flex-wrap items-center gap-3 rounded-lg transition-all ${
                unrankedGames.length > 0 ? "min-h-[144px] py-2" : "min-h-[48px] py-2"
              }`}
            >
              {unrankedGames.length > 0 ? (
                unrankedGames.map((game) => (
                  <RankingPosterCard
                    key={game.id}
                    game={game}
                    isFocused={keyboardActive && focusedGameId === game.id}
                    dropIndicator={overGameId === game.id}
                    onFocus={() => setFocusedGameId(game.id)}
                    onOpenDetails={onOpenDetails}
                    onButtonRef={(el) => {
                      if (el) cardRefs.current.set(game.id, el);
                      else cardRefs.current.delete(game.id);
                    }}
                  />
                ))
              ) : (
                <p className="text-[13px] font-light text-white/30">
                  {games.length === 0
                    ? "No games added yet — press Ctrl + Space to add a game."
                    : "All games are ranked — drop here to unrank."}
                </p>
              )}
            </TierDropZone>
          </div>
        </div>

        <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}>
          {activeGame ? <RankingPosterCard game={activeGame} isOverlay /> : null}
        </DragOverlay>
      </DndContext>
    </section>
  );
}
