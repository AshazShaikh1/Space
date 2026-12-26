import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { Category, Game, TierRank, api, formatDurationShort } from "./api/client";
import { AddGameModal } from "./components/AddGameModal";
import { AllGamesOverlay } from "./components/AllGamesOverlay";
import { BottomHints } from "./components/BottomHints";
import { GameCarousel, HomeSlot } from "./components/GameCarousel";
import { GameDetailPage } from "./components/GameDetailPage";
import { HeroBackdrop } from "./components/HeroBackdrop";
import { HeroActionFocus, HeroInfo } from "./components/HeroInfo";
import { RankingView } from "./components/RankingView";
import { SettingsModal } from "./components/SettingsModal";
import { StoreImportModal } from "./components/StoreImportModal";
import { ToastItem, ToastNotification } from "./components/ToastNotification";
import { TopHud, TopSection } from "./components/TopHud";
import { useGamepad, useGamepadInfo } from "./hooks/useGamepad";
import { useKeyboardNav } from "./hooks/useKeyboardNav";
import {
  exitDesktopApp,
  getRelaunchInfo,
  isTauriRuntime,
  minimizeForGameplay,
  restoreAfterGameplay,
  toggleFullscreen,
} from "./utils/desktop";

type FocusZone = "top" | "hero" | "carousel";

function initialSectionFromUrl(): "home" | "ranking" {
  if (typeof window !== "undefined" && window.location.pathname === "/ranking") {
    return "ranking";
  }
  return "home";
}

function sortByRecency(games: Game[]): Game[] {
  return [...games].sort((a, b) => {
    const aPlayed = a.last_played_at ? Date.parse(a.last_played_at) : 0;
    const bPlayed = b.last_played_at ? Date.parse(b.last_played_at) : 0;
    if (aPlayed !== bPlayed) return bPlayed - aPlayed;
    return Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}

export function App() {
  const [games, setGames] = useState<Game[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [viewSection, setViewSection] = useState<"home" | "ranking">(initialSectionFromUrl);
  const [allGamesOpen, setAllGamesOpen] = useState(false);
  const [allGamesInitialSearch, setAllGamesInitialSearch] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);

  const [focusZone, setFocusZone] = useState<FocusZone>("carousel");
  const [topFocusIdx, setTopFocusIdx] = useState(0);
  const [heroBtnIdx, setHeroBtnIdx] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [detailGameId, setDetailGameId] = useState<number | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [storeImportOpen, setStoreImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [runningIds, setRunningIds] = useState<Set<number>>(new Set());
  const [launchingId, setLaunchingId] = useState<number | null>(null);
  const [stoppingId, setStoppingId] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastItem | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const prevRunningRef = useRef<Set<number>>(new Set());
  const toastTimerRef = useRef<number | null>(null);
  const syncVersionRef = useRef<number | null>(null);

  const notify = useCallback((title: string, subtitle?: string, variant: "success" | "error" = "success") => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), title, subtitle, variant });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  const loadGames = useCallback(async () => {
    try {
      const list = await api.listGames();
      setGames(list);
    } catch (err) {
      notify("Backend unreachable", (err as Error).message, "error");
    }
  }, [notify]);

  const loadCategories = useCallback(async () => {
    try {
      const list = await api.listCategories();
      setCategories(list);
    } catch {
      // Ignore transient category fetch errors
    }
  }, []);

  useEffect(() => {
    void loadGames();
    void loadCategories();
  }, [loadGames, loadCategories]);

  const checkPendingSession = useCallback(() => {
    api
      .getPendingSession()
      .then((res) => {
        const ev = res.session;
        if (!ev) return;
        const duration = formatDurationShort(ev.duration_seconds);
        const backupNote = ev.backup_id
          ? "Save Backed Up"
          : ev.backup_error
          ? "Backup skipped"
          : "Session Saved";
        notify(ev.title, `Session Logged (+${duration}) • ${backupNote}`);
        void loadGames();
      })
      .catch(() => {
        // Ignore
      });
  }, [loadGames, notify]);

  const lastFocusRefreshRef = useRef(0);

  useEffect(() => {
    checkPendingSession();
    const onWindowFocus = () => {
      checkPendingSession();
      const now = Date.now();
      if (now - lastFocusRefreshRef.current > 8000) {
        lastFocusRefreshRef.current = now;
        void loadGames();
      }
    };
    window.addEventListener("focus", onWindowFocus);
    return () => window.removeEventListener("focus", onWindowFocus);
  }, [checkPendingSession, loadGames]);

  useEffect(() => {
    api
      .getRunningGames()
      .then((res) => {
        const active = new Set(res.running.map((r) => r.game_id));
        prevRunningRef.current = active;
        setRunningIds(active);
      })
      .catch(() => {
        // Ignore
      });
  }, []);

  useEffect(() => {
    let active = true;
    const checkSync = async () => {
      try {
        const st = await api.getSyncStatus();
        if (!active) return;
        if (syncVersionRef.current === null) {
          syncVersionRef.current = st.version;
          if (st.version > 0) void loadGames();
          return;
        }
        if (st.version !== syncVersionRef.current) {
          syncVersionRef.current = st.version;
          await loadGames();
          const latestStatus = st.recent_status_changes?.[0];
          const latestAdded = st.recent_added[0];
          if (latestStatus) notify("Library Updated", latestStatus);
          else if (latestAdded) notify("Added to Library", latestAdded);
        }
      } catch {
        // Ignore
      }
    };

    void checkSync();
    const timer = window.setInterval(() => void checkSync(), 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [loadGames, notify]);

  const changeTopSection = useCallback((next: TopSection) => {
    if (next === "all") {
      setViewSection("home");
      setAllGamesInitialSearch(false);
      setAllGamesOpen(true);
      if (typeof window !== "undefined" && window.location.pathname !== "/") {
        window.history.pushState({ section: "home" }, "", "/");
      }
      return;
    }

    setAllGamesOpen(false);
    setViewSection(next);
    setSelectedIndex(0);
    setFocusZone(next === "home" ? "carousel" : "top");
    if (typeof window !== "undefined") {
      const targetPath = next === "ranking" ? "/ranking" : "/";
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ section: next }, "", targetPath);
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setViewSection(window.location.pathname === "/ranking" ? "ranking" : "home");
      setAllGamesOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (runningIds.size === 0) return;

    const timer = window.setInterval(async () => {
      try {
        const res = await api.getRunningGames();
        const currentRunning = new Set(res.running.map((r) => r.game_id));
        const finishedIds = Array.from(prevRunningRef.current).filter((id) => !currentRunning.has(id));

        if (finishedIds.length > 0) {
          await restoreAfterGameplay();
          for (const id of finishedIds) {
            const st = await api.getGameStatus(id);
            const ev = st.last_completed_session;
            if (ev) {
              const duration = formatDurationShort(ev.duration_seconds);
              const backupNote = ev.backup_id
                ? "Save Backed Up"
                : ev.backup_error
                ? "Backup skipped"
                : "Session Saved";
              notify(ev.title, `Session Logged (+${duration}) • ${backupNote}`);
            }
          }
          await loadGames();
        }

        prevRunningRef.current = currentRunning;
        setRunningIds(currentRunning);
      } catch {
        // Ignore
      }
    }, 1200);

    return () => window.clearInterval(timer);
  }, [runningIds.size, loadGames, notify]);

  // Curated Home Slots:
  // Slot 1: Most Recent | Slot 2: 2nd Most Recent | Slots 3..5: up to 3 Favorites | Last: All Games Card
  const homeSlots = useMemo<HomeSlot[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const matches = games
        .filter((g) => g.title.toLowerCase().includes(q))
        .map<HomeSlot>((g) => ({ kind: "game", label: "Search Match", game: g }));
      return [...matches, { kind: "all-games", label: "All Games" }];
    }

    const byRecent = sortByRecency(games);
    const slots: HomeSlot[] = [];
    const usedIds = new Set<number>();

    if (byRecent[0]) {
      slots.push({ kind: "game", label: "Most Recent", game: byRecent[0] });
      usedIds.add(byRecent[0].id);
    }
    if (byRecent[1]) {
      slots.push({ kind: "game", label: "Recent", game: byRecent[1] });
      usedIds.add(byRecent[1].id);
    }

    const favs = byRecent.filter((g) => g.is_favorite && !usedIds.has(g.id)).slice(0, 3);
    for (const fav of favs) {
      slots.push({ kind: "game", label: "Favorite", game: fav });
      usedIds.add(fav.id);
    }

    slots.push({ kind: "all-games", label: "All Games" });
    return slots;
  }, [games, searchQuery]);

  useEffect(() => {
    if (selectedIndex >= homeSlots.length) {
      setSelectedIndex(Math.max(0, homeSlots.length - 1));
    }
  }, [homeSlots.length, selectedIndex]);

  const activeSlot = homeSlots[selectedIndex] ?? null;
  const selectedGame = activeSlot?.kind === "game" ? activeSlot.game ?? null : null;

  const heroActions = useMemo<HeroActionFocus[]>(() => {
    if (activeSlot?.kind === "all-games") return ["all-games"];
    if (!selectedGame) return [];
    return selectedGame.install_status === "installed" ? ["play", "details"] : ["details"];
  }, [activeSlot?.kind, selectedGame]);

  useEffect(() => {
    if (heroBtnIdx >= heroActions.length) {
      setHeroBtnIdx(Math.max(0, heroActions.length - 1));
    }
  }, [heroActions.length, heroBtnIdx]);

  const focusedHeroAction: HeroActionFocus =
    focusZone === "hero" ? heroActions[heroBtnIdx] ?? null : null;

  const modalOpen = detailGameId !== null || addModalOpen || storeImportOpen || settingsOpen;

  const handleLaunch = useCallback(
    async (gameId: number) => {
      setLaunchingId(gameId);
      try {
        const inTauri = isTauriRuntime();
        const relaunch = inTauri ? await getRelaunchInfo() : null;
        const res = await api.launchGame(gameId, {
          eco_teardown: inTauri,
          relaunch_exe: relaunch?.exe ?? null,
          relaunch_cwd: relaunch?.cwd ?? null,
        });

        if (res.teardown) {
          notify(`Launching ${res.title}`, "Freeing VRAM & RAM...");
          window.setTimeout(() => {
            void exitDesktopApp();
          }, 250);
          return;
        }

        if (res.pid === 0) {
          notify(`Launching ${res.title}`, "Opened via store launcher");
          return;
        }

        setRunningIds((prev) => {
          const next = new Set(prev);
          next.add(gameId);
          prevRunningRef.current = next;
          return next;
        });
        notify(`Launching ${res.title}`, `PID ${res.pid}`);
        window.setTimeout(() => {
          void minimizeForGameplay();
        }, 350);
      } catch (err) {
        notify("Launch failed", (err as Error).message, "error");
      } finally {
        setLaunchingId(null);
      }
    },
    [notify]
  );

  const handleStop = useCallback(
    async (gameId: number) => {
      setStoppingId(gameId);
      try {
        await api.stopGame(gameId);
        setRunningIds((prev) => {
          const next = new Set(prev);
          next.delete(gameId);
          prevRunningRef.current = next;
          return next;
        });
        const target = games.find((g) => g.id === gameId);
        notify(`Stopped ${target?.title ?? "Game"}`, "Session recorded");
        await loadGames();
      } catch (err) {
        const msg = (err as Error).message;
        if (msg.toLowerCase().includes("not currently running")) {
          setRunningIds((prev) => {
            const next = new Set(prev);
            next.delete(gameId);
            prevRunningRef.current = next;
            return next;
          });
          await loadGames();
        } else {
          notify("Stop failed", msg, "error");
        }
      } finally {
        setStoppingId(null);
      }
    },
    [games, loadGames, notify]
  );

  const handleToggleFavorite = useCallback(
    async (game: Game) => {
      const next = !game.is_favorite;
      setGames((prev) => prev.map((g) => (g.id === game.id ? { ...g, is_favorite: next } : g)));
      try {
        await api.updateGame(game.id, { is_favorite: next });
        notify(next ? "Added to Favorites" : "Removed from Favorites", game.title);
      } catch (err) {
        setGames((prev) =>
          prev.map((g) => (g.id === game.id ? { ...g, is_favorite: !next } : g))
        );
        notify("Failed to update favorite", (err as Error).message, "error");
      }
    },
    [notify]
  );

  const handleCreateCategory = useCallback(
    async (name: string): Promise<Category | null> => {
      try {
        const created = await api.createCategory(name);
        setCategories((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        notify("Category Created", created.name);
        return created;
      } catch (err) {
        notify("Could not create category", (err as Error).message, "error");
        return null;
      }
    },
    [notify]
  );

  const handleDeleteCategory = useCallback(
    async (id: number) => {
      try {
        await api.deleteCategory(id);
        setCategories((prev) => prev.filter((c) => c.id !== id));
        setGames((prev) =>
          prev.map((g) => ({
            ...g,
            categories: (g.categories ?? []).filter((c) => c.id !== id),
          }))
        );
        notify("Category Removed");
      } catch (err) {
        notify("Could not delete category", (err as Error).message, "error");
      }
    },
    [notify]
  );

  const handleUpdateGameCategories = useCallback(
    async (gameId: number, categoryIds: number[]) => {
      try {
        const updated = await api.updateGame(gameId, { category_ids: categoryIds });
        setGames((prev) => prev.map((g) => (g.id === gameId ? updated : g)));
      } catch (err) {
        notify("Failed to update categories", (err as Error).message, "error");
      }
    },
    [notify]
  );

  const handleReorderTier = useCallback(
    async (tier: TierRank, orderedIds: number[]) => {
      const prevGames = games;
      const orderIndex = new Map(orderedIds.map((id, idx) => [id, idx]));
      setGames((prev) =>
        prev.map((g) => {
          const nextIdx = orderIndex.get(g.id);
          if (nextIdx === undefined) return g;
          return { ...g, tier_rank: tier, tier_order: nextIdx };
        })
      );
      try {
        await api.reorderTier(tier, orderedIds);
      } catch (err) {
        setGames(prevGames);
        notify("Failed to save rank order", (err as Error).message, "error");
      }
    },
    [games, notify]
  );

  const handleMoveTier = useCallback(
    async (gameId: number, tier: TierRank) => {
      const targetIds = games
        .filter((g) => g.tier_rank === tier && g.id !== gameId)
        .sort((a, b) => (a.tier_order ?? 0) - (b.tier_order ?? 0))
        .map((g) => g.id);
      targetIds.push(gameId);
      await handleReorderTier(tier, targetIds);
    },
    [games, handleReorderTier]
  );

  const toggleSearch = useCallback(() => {
    if (searchOpen || searchQuery) {
      setSearchQuery("");
      setSearchOpen(false);
      searchInputRef.current?.blur();
      setFocusZone("carousel");
    } else {
      setFocusZone("top");
      setTopFocusIdx(3);
      setSearchOpen(true);
    }
  }, [searchOpen, searchQuery]);

  const moveCarousel = useCallback(
    (delta: number) => {
      if (homeSlots.length === 0) return;
      setSelectedIndex((prev) => (prev + delta + homeSlots.length) % homeSlots.length);
    },
    [homeSlots.length]
  );

  // Full spatial keyboard control for Home + Ranking (AllGamesOverlay handles its own keys when open)
  useKeyboardNav({
    enabled: !modalOpen && !allGamesOpen,
    onAddGame: () => setAddModalOpen(true),
    onSearch: toggleSearch,
    onToggleFullscreen: () => void toggleFullscreen(),
    onTab: () => {
      if (viewSection === "home") {
        setAllGamesInitialSearch(false);
        setAllGamesOpen(true);
      } else {
        changeTopSection("home");
      }
    },
    onFavorite: () => {
      if (viewSection === "home" && selectedGame) {
        void handleToggleFavorite(selectedGame);
      }
    },
    onDetails: () => {
      if (viewSection === "home" && selectedGame) {
        setDetailGameId(selectedGame.id);
      }
    },
    onPlay: () => {
      if (viewSection === "home" && selectedGame && selectedGame.install_status === "installed") {
        if (runningIds.has(selectedGame.id)) void handleStop(selectedGame.id);
        else void handleLaunch(selectedGame.id);
      }
    },
    onLeft:
      focusZone === "top"
        ? () => setTopFocusIdx((i) => (i - 1 + 4) % 4)
        : viewSection === "home"
        ? () => {
            if (focusZone === "carousel") moveCarousel(-1);
            else if (focusZone === "hero" && heroActions.length > 0) {
              setHeroBtnIdx((i) => (i - 1 + heroActions.length) % heroActions.length);
            }
          }
        : undefined,
    onRight:
      focusZone === "top"
        ? () => setTopFocusIdx((i) => (i + 1) % 4)
        : viewSection === "home"
        ? () => {
            if (focusZone === "carousel") moveCarousel(1);
            else if (focusZone === "hero" && heroActions.length > 0) {
              setHeroBtnIdx((i) => (i + 1) % heroActions.length);
            }
          }
        : undefined,
    onUp:
      viewSection === "home"
        ? () => {
            if (focusZone === "carousel") {
              if (heroActions.length > 0) {
                setHeroBtnIdx(0);
                setFocusZone("hero");
              } else {
                setFocusZone("top");
              }
            } else if (focusZone === "hero") {
              setFocusZone("top");
            }
          }
        : undefined,
    onDown:
      focusZone === "top"
        ? () => {
            if (viewSection === "ranking") {
              setFocusZone("carousel");
            } else if (heroActions.length > 0) {
              setHeroBtnIdx(0);
              setFocusZone("hero");
            } else {
              setFocusZone("carousel");
            }
          }
        : viewSection === "home"
        ? () => {
            if (focusZone === "hero") {
              setFocusZone("carousel");
            }
          }
        : undefined,
    onEnter:
      focusZone === "top"
        ? () => {
            if (topFocusIdx === 0) changeTopSection("home");
            else if (topFocusIdx === 1) changeTopSection("all");
            else if (topFocusIdx === 2) changeTopSection("ranking");
            else if (topFocusIdx === 3) toggleSearch();
          }
        : viewSection === "home"
        ? () => {
            if (focusZone === "hero") {
              if (focusedHeroAction === "all-games") {
                setAllGamesInitialSearch(false);
                setAllGamesOpen(true);
              } else if (focusedHeroAction === "play" && selectedGame) {
                if (runningIds.has(selectedGame.id)) void handleStop(selectedGame.id);
                else void handleLaunch(selectedGame.id);
              } else if (focusedHeroAction === "details" && selectedGame) {
                setDetailGameId(selectedGame.id);
              }
              return;
            }
            // focusZone === "carousel"
            if (activeSlot?.kind === "all-games") {
              setAllGamesInitialSearch(false);
              setAllGamesOpen(true);
            } else if (selectedGame) {
              if (selectedGame.install_status === "installed") {
                if (runningIds.has(selectedGame.id)) void handleStop(selectedGame.id);
                else void handleLaunch(selectedGame.id);
              } else {
                setDetailGameId(selectedGame.id);
              }
            }
          }
        : undefined,
    onEscape: () => {
      if (searchOpen || searchQuery) {
        setSearchQuery("");
        setSearchOpen(false);
        searchInputRef.current?.blur();
        return;
      }
      if (viewSection === "ranking") {
        changeTopSection("home");
        return;
      }
      if (focusZone !== "carousel") {
        setFocusZone("carousel");
      }
    },
  });

  const { connected: gamepadConnected, family: gamepadFamily } = useGamepadInfo();

  // Full controller navigation for Home + Top Nav (Ranking/AllGames/Details/Modals own their own pad layer)
  useGamepad({
    enabled: !modalOpen && !allGamesOpen && (viewSection === "home" || focusZone === "top"),
    onLeft:
      focusZone === "top"
        ? () => setTopFocusIdx((i) => (i - 1 + 4) % 4)
        : () => {
            if (focusZone === "carousel") moveCarousel(-1);
            else if (focusZone === "hero" && heroActions.length > 0) {
              setHeroBtnIdx((i) => (i - 1 + heroActions.length) % heroActions.length);
            }
          },
    onRight:
      focusZone === "top"
        ? () => setTopFocusIdx((i) => (i + 1) % 4)
        : () => {
            if (focusZone === "carousel") moveCarousel(1);
            else if (focusZone === "hero" && heroActions.length > 0) {
              setHeroBtnIdx((i) => (i + 1) % heroActions.length);
            }
          },
    onUp:
      viewSection === "home"
        ? () => {
            if (focusZone === "carousel") {
              if (heroActions.length > 0) {
                setHeroBtnIdx(0);
                setFocusZone("hero");
              } else {
                setFocusZone("top");
              }
            } else if (focusZone === "hero") {
              setFocusZone("top");
            }
          }
        : undefined,
    onDown:
      focusZone === "top"
        ? () => {
            if (viewSection === "ranking") {
              setFocusZone("carousel");
            } else if (heroActions.length > 0) {
              setHeroBtnIdx(0);
              setFocusZone("hero");
            } else {
              setFocusZone("carousel");
            }
          }
        : () => {
            if (focusZone === "hero") setFocusZone("carousel");
          },
    onConfirm: () => {
      if (focusZone === "top") {
        if (topFocusIdx === 0) changeTopSection("home");
        else if (topFocusIdx === 1) changeTopSection("all");
        else if (topFocusIdx === 2) changeTopSection("ranking");
        else if (topFocusIdx === 3) toggleSearch();
        return;
      }
      if (viewSection !== "home") return;
      if (focusZone === "hero") {
        if (focusedHeroAction === "all-games") {
          setAllGamesInitialSearch(false);
          setAllGamesOpen(true);
        } else if (focusedHeroAction === "play" && selectedGame) {
          if (runningIds.has(selectedGame.id)) void handleStop(selectedGame.id);
          else void handleLaunch(selectedGame.id);
        } else if (focusedHeroAction === "details" && selectedGame) {
          setDetailGameId(selectedGame.id);
        }
        return;
      }
      if (activeSlot?.kind === "all-games") {
        setAllGamesInitialSearch(false);
        setAllGamesOpen(true);
      } else if (selectedGame) {
        if (selectedGame.install_status === "installed") {
          if (runningIds.has(selectedGame.id)) void handleStop(selectedGame.id);
          else void handleLaunch(selectedGame.id);
        } else {
          setDetailGameId(selectedGame.id);
        }
      }
    },
    onDetails: () => {
      if (selectedGame) setDetailGameId(selectedGame.id);
    },
    onFavorite: () => {
      if (viewSection === "home" && selectedGame) void handleToggleFavorite(selectedGame);
    },
    onPrevFilter: () => {
      const order: TopSection[] = ["home", "all", "ranking"];
      const idx = order.indexOf(viewSection === "ranking" ? "ranking" : "home");
      changeTopSection(order[(idx - 1 + order.length) % order.length]);
    },
    onNextFilter: () => {
      const order: TopSection[] = ["home", "all", "ranking"];
      const idx = order.indexOf(viewSection === "ranking" ? "ranking" : "home");
      changeTopSection(order[(idx + 1) % order.length]);
    },
    onStart: () => {
      setAddModalOpen(true);
    },
    onSelect: () => {
      toggleSearch();
    },
    onBack: () => {
      if (searchOpen || searchQuery) {
        setSearchQuery("");
        setSearchOpen(false);
        searchInputRef.current?.blur();
        return;
      }
      if (viewSection === "ranking") changeTopSection("home");
      else if (focusZone !== "carousel") setFocusZone("carousel");
    },
  });

  const activeTopSection: TopSection = allGamesOpen ? "all" : viewSection;

  return (
    <MotionConfig reducedMotion="user">
      <main className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#07080B] text-white">
        <HeroBackdrop game={selectedGame} dimmed={viewSection !== "home" || allGamesOpen} />

        <TopHud
          activeSection={activeTopSection}
          focusedIndex={focusZone === "top" && !allGamesOpen ? topFocusIdx : null}
          onSectionChange={changeTopSection}
          searchQuery={searchQuery}
          onSearchChange={(q) => {
            setSearchQuery(q);
            setSelectedIndex(0);
          }}
          searchOpen={searchOpen}
          onSearchOpenChange={setSearchOpen}
          searchInputRef={searchInputRef}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <AnimatePresence mode="wait">
          {viewSection === "ranking" ? (
            <motion.div
              key="ranking-view"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <RankingView
                games={
                  searchQuery.trim()
                    ? games.filter((g) =>
                        g.title.toLowerCase().includes(searchQuery.trim().toLowerCase())
                      )
                    : games
                }
                keyboardActive={
                  !modalOpen &&
                  !allGamesOpen &&
                  viewSection === "ranking" &&
                  focusZone !== "top"
                }
                onMoveTier={(id, tier) => void handleMoveTier(id, tier)}
                onReorderTier={(tier, orderedIds) => void handleReorderTier(tier, orderedIds)}
                onOpenDetails={(g) => setDetailGameId(g.id)}
                onBoundaryUp={() => {
                  setTopFocusIdx(2);
                  setFocusZone("top");
                }}
              />
            </motion.div>
          ) : (
            <motion.div
              key="home-view"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <HeroInfo
                game={selectedGame}
                slotLabel={activeSlot?.kind === "game" ? activeSlot.label : null}
                allGamesSelected={activeSlot?.kind === "all-games"}
                totalGamesCount={games.length}
                isRunning={selectedGame ? runningIds.has(selectedGame.id) : false}
                launching={selectedGame ? launchingId === selectedGame.id : false}
                stopping={selectedGame ? stoppingId === selectedGame.id : false}
                focusedAction={focusedHeroAction}
                onPlay={() => selectedGame && void handleLaunch(selectedGame.id)}
                onStop={() => selectedGame && void handleStop(selectedGame.id)}
                onOpenDetails={() => selectedGame && setDetailGameId(selectedGame.id)}
                onOpenAllGames={() => {
                  setAllGamesInitialSearch(false);
                  setAllGamesOpen(true);
                }}
              />
              <GameCarousel
                slots={homeSlots}
                allGames={games}
                totalGamesCount={games.length}
                selectedIndex={selectedIndex}
                carouselFocused={focusZone === "carousel"}
                onSelectIndex={(idx) => {
                  setSelectedIndex(idx);
                  setFocusZone("carousel");
                }}
                onActivateSlot={(slot) => {
                  if (slot.kind === "all-games") {
                    setAllGamesInitialSearch(false);
                    setAllGamesOpen(true);
                  } else if (slot.game) {
                    setDetailGameId(slot.game.id);
                  }
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <BottomHints
          mode={detailGameId !== null ? "details" : viewSection}
          gamepadConnected={gamepadConnected}
          gamepadFamily={gamepadFamily}
        />

        <ToastNotification toast={toast} />

        <AllGamesOverlay
          open={allGamesOpen}
          games={games}
          categories={categories}
          runningIds={runningIds}
          initialSearchOpen={allGamesInitialSearch}
          blockedByModal={modalOpen}
          onClose={() => setAllGamesOpen(false)}
          onOpenDetails={(g) => setDetailGameId(g.id)}
          onPlayGame={(g) => void handleLaunch(g.id)}
          onStopGame={(g) => void handleStop(g.id)}
          onToggleFavorite={(g) => void handleToggleFavorite(g)}
          onCreateCategory={handleCreateCategory}
          onDeleteCategory={handleDeleteCategory}
          onUpdateGameCategories={handleUpdateGameCategories}
          onOpenStoreImport={() => setStoreImportOpen(true)}
        />

        <GameDetailPage
          gameId={detailGameId}
          categories={categories}
          isRunning={detailGameId !== null ? runningIds.has(detailGameId) : false}
          launching={detailGameId !== null ? launchingId === detailGameId : false}
          stopping={detailGameId !== null ? stoppingId === detailGameId : false}
          onClose={() => setDetailGameId(null)}
          onUpdated={() => void loadGames()}
          onDeleted={() => void loadGames()}
          onLaunch={(id) => void handleLaunch(id)}
          onStop={(id) => void handleStop(id)}
          onNotify={notify}
        />

        <AddGameModal
          open={addModalOpen}
          onClose={() => setAddModalOpen(false)}
          onCreated={() => void loadGames()}
          onNotify={notify}
        />

        <StoreImportModal
          open={storeImportOpen}
          onClose={() => setStoreImportOpen(false)}
          onImported={() => {
            void loadGames();
            void loadCategories();
          }}
          onNotify={notify}
        />

        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => void loadGames()}
          onNotify={notify}
        />
      </main>
    </MotionConfig>
  );
}

export default App;
