import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Check,
  CloudDownload,
  ListPlus,
  Play,
  Plus,
  Search,
  Square,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { Category, Game, mediaUrl } from "../api/client";
import { useGamepad, useGamepadInfo } from "../hooks/useGamepad";

export type AllGamesFilter =
  | "all"
  | "installed"
  | "uninstalled"
  | "pc"
  | "rom"
  | `cat:${number}`;

interface AllGamesOverlayProps {
  open: boolean;
  games: Game[];
  categories: Category[];
  runningIds: Set<number>;
  initialSearchOpen?: boolean;
  blockedByModal?: boolean;
  onClose: () => void;
  onOpenDetails: (game: Game) => void;
  onPlayGame: (game: Game) => void;
  onStopGame: (game: Game) => void;
  onToggleFavorite: (game: Game) => void;
  onCreateCategory: (name: string) => Promise<Category | null>;
  onDeleteCategory: (id: number) => Promise<void>;
  onUpdateGameCategories: (gameId: number, categoryIds: number[]) => Promise<void>;
  onOpenStoreImport?: () => void;
}

const BUILTIN_FILTERS: Array<{ id: AllGamesFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "installed", label: "Installed" },
  { id: "uninstalled", label: "Uninstalled" },
  { id: "pc", label: "PC" },
  { id: "rom", label: "ROM / Emulated" },
];

export function AllGamesOverlay({
  open,
  games,
  categories,
  runningIds,
  initialSearchOpen = false,
  blockedByModal = false,
  onClose,
  onOpenDetails,
  onPlayGame,
  onStopGame,
  onToggleFavorite,
  onCreateCategory,
  onDeleteCategory,
  onUpdateGameCategories,
  onOpenStoreImport,
}: AllGamesOverlayProps) {
  const [activeFilter, setActiveFilter] = useState<AllGamesFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);

  const [focusZone, setFocusZone] = useState<"filters" | "grid">("grid");
  const [filterFocusIdx, setFilterFocusIdx] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [creatingCat, setCreatingCat] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [categoryMenuGameId, setCategoryMenuGameId] = useState<number | null>(null);
  const [catMenuIdx, setCatMenuIdx] = useState(0);
  const [managingCategoryId, setManagingCategoryId] = useState<number | null>(null);
  const [catGamesIdx, setCatGamesIdx] = useState(0);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const newCatInputRef = useRef<HTMLInputElement | null>(null);
  const { connected: gamepadConnected, family: gamepadFamily } = useGamepadInfo();

  useEffect(() => {
    if (open) {
      setFocusZone("grid");
      setSelectedIndex(0);
      setCategoryMenuGameId(null);
      setManagingCategoryId(null);
      setCreatingCat(false);
      if (initialSearchOpen) {
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 60);
      }
    } else {
      setSearchOpen(false);
      setSearchQuery("");
      setCategoryMenuGameId(null);
      setManagingCategoryId(null);
      setCreatingCat(false);
    }
  }, [open, initialSearchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    searchInputRef.current?.focus();
    const raf = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    const id = window.setTimeout(() => searchInputRef.current?.focus(), 60);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(id);
    };
  }, [searchOpen, open]);

  useEffect(() => {
    if (creatingCat) {
      const id = window.setTimeout(() => newCatInputRef.current?.focus(), 20);
      return () => window.clearTimeout(id);
    }
  }, [creatingCat]);

  const filterItems = useMemo(() => {
    const items: Array<{ id: AllGamesFilter | "add-cat"; label: string; categoryId?: number }> = [
      ...BUILTIN_FILTERS,
      ...categories.map((c) => ({
        id: `cat:${c.id}` as AllGamesFilter,
        label: c.name,
        categoryId: c.id,
      })),
      { id: "add-cat", label: "+ Category" },
    ];
    return items;
  }, [categories]);

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return games.filter((g) => {
      if (activeFilter === "installed" && g.install_status !== "installed") return false;
      if (activeFilter === "uninstalled" && g.install_status !== "archived") return false;
      if (activeFilter === "pc" && g.platform !== "PC") return false;
      if (activeFilter === "rom" && g.platform !== "GBA" && g.platform !== "Emulated") return false;
      if (activeFilter.startsWith("cat:")) {
        const cid = Number(activeFilter.slice(4));
        if (!g.categories?.some((c) => c.id === cid)) return false;
      }
      if (q && !g.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [games, activeFilter, searchQuery]);

  useEffect(() => {
    if (selectedIndex >= filteredGames.length) {
      setSelectedIndex(Math.max(0, filteredGames.length - 1));
    }
  }, [filteredGames.length, selectedIndex]);

  useEffect(() => {
    if (focusZone === "grid") {
      cellRefs.current[selectedIndex]?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [selectedIndex, focusZone]);

  const getColumnCount = useCallback((): number => {
    const el = gridRef.current;
    if (!el) return 5;
    const cols = window.getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length;
    return Math.max(1, cols);
  }, []);

  const toggleSearch = useCallback(() => {
    if (searchOpen) {
      setSearchQuery("");
      setSearchOpen(false);
      searchInputRef.current?.blur();
    } else {
      setSearchOpen(true);
    }
  }, [searchOpen]);

  const submitNewCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) {
      setCreatingCat(false);
      return;
    }
    const created = await onCreateCategory(trimmed);
    setNewCatName("");
    setCreatingCat(false);
    if (created) {
      setActiveFilter(`cat:${created.id}`);
      setSelectedIndex(0);
      setCatGamesIdx(0);
      setManagingCategoryId(created.id);
    }
  };

  const toggleGameInCategory = useCallback(
    (game: Game, catId: number) => {
      const currentIds = game.categories?.map((c) => c.id) ?? [];
      const inCat = currentIds.includes(catId);
      const nextIds = inCat
        ? currentIds.filter((id) => id !== catId)
        : [...currentIds, catId];
      void onUpdateGameCategories(game.id, nextIds);
    },
    [onUpdateGameCategories]
  );

  const categoryMenuGame = useMemo(
    () => games.find((g) => g.id === categoryMenuGameId) ?? null,
    [games, categoryMenuGameId]
  );

  const managingCategory = useMemo(
    () => categories.find((c) => c.id === managingCategoryId) ?? null,
    [categories, managingCategoryId]
  );

  const activeCustomCategory = useMemo(() => {
    if (!activeFilter.startsWith("cat:")) return null;
    const cid = Number(activeFilter.slice(4));
    return categories.find((c) => c.id === cid) ?? null;
  }, [activeFilter, categories]);

  // Keyboard navigation inside All Games Overlay
  useEffect(() => {
    if (!open || blockedByModal) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const target = event.composedPath()[0];
      const isSearchInput =
        target instanceof HTMLElement && target.dataset.spaceSearch === "true";

      if (isSearchInput) {
        if (event.key === "/") {
          event.preventDefault();
          toggleSearch();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setSearchQuery("");
          setSearchOpen(false);
          (target as HTMLElement).blur();
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          (target as HTMLElement).blur();
          setFocusZone("grid");
          return;
        }
        return;
      }

      if (creatingCat) {
        if (event.key === "Escape") {
          event.preventDefault();
          setCreatingCat(false);
          setNewCatName("");
        }
        return;
      }

      // Manage Games inside a Category popover keyboard navigation
      if (managingCategory) {
        if (event.key === "Escape") {
          event.preventDefault();
          setManagingCategoryId(null);
          return;
        }
        if (games.length > 0) {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setCatGamesIdx((i) => (i + 1) % games.length);
            return;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setCatGamesIdx((i) => (i - 1 + games.length) % games.length);
            return;
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            const g = games[catGamesIdx];
            if (g) toggleGameInCategory(g, managingCategory.id);
            return;
          }
        }
        return;
      }

      // Category assignment popover keyboard navigation
      if (categoryMenuGame) {
        if (event.key === "Escape" || event.key === "c" || event.key === "C") {
          event.preventDefault();
          setCategoryMenuGameId(null);
          return;
        }
        if (categories.length > 0) {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setCatMenuIdx((i) => (i + 1) % categories.length);
            return;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setCatMenuIdx((i) => (i - 1 + categories.length) % categories.length);
            return;
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            const cat = categories[catMenuIdx];
            if (!cat) return;
            const currentIds = categoryMenuGame.categories?.map((c) => c.id) ?? [];
            const nextIds = currentIds.includes(cat.id)
              ? currentIds.filter((id) => id !== cat.id)
              : [...currentIds, cat.id];
            void onUpdateGameCategories(categoryMenuGame.id, nextIds);
            return;
          }
        }
        return;
      }

      if (
        target instanceof HTMLElement &&
        target.matches(":read-write, select, textarea, input, [role='slider']")
      ) {
        return;
      }

      if (event.key === "/") {
        event.preventDefault();
        toggleSearch();
        return;
      }

      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        if (searchOpen || searchQuery) {
          setSearchQuery("");
          setSearchOpen(false);
          return;
        }
        onClose();
        return;
      }

      if (focusZone === "filters") {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          setFilterFocusIdx((i) => (i - 1 + filterItems.length) % filterItems.length);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          setFilterFocusIdx((i) => (i + 1) % filterItems.length);
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          if (filteredGames.length > 0) {
            setFocusZone("grid");
          }
        } else if (event.key === "Enter") {
          event.preventDefault();
          const item = filterItems[filterFocusIdx];
          if (!item) return;
          if (item.id === "add-cat") {
            setCreatingCat(true);
          } else {
            setActiveFilter(item.id);
            setSelectedIndex(0);
          }
        }
        return;
      }

      // Grid navigation
      const cols = getColumnCount();
      const count = filteredGames.length;
      const focusedGame = filteredGames[selectedIndex];

      switch (event.key) {
        case "ArrowLeft":
          event.preventDefault();
          if (count > 0) setSelectedIndex((i) => (i - 1 + count) % count);
          break;
        case "ArrowRight":
          event.preventDefault();
          if (count > 0) setSelectedIndex((i) => (i + 1) % count);
          break;
        case "ArrowDown":
          event.preventDefault();
          if (count > 0) {
            setSelectedIndex((i) => Math.min(count - 1, i + cols));
          }
          break;
        case "ArrowUp":
          event.preventDefault();
          if (selectedIndex < cols || count === 0) {
            setFocusZone("filters");
          } else {
            setSelectedIndex((i) => Math.max(0, i - cols));
          }
          break;
        case "Enter":
          event.preventDefault();
          if (focusedGame) onOpenDetails(focusedGame);
          break;
        case "p":
        case "P":
          event.preventDefault();
          if (focusedGame && focusedGame.install_status === "installed") {
            if (runningIds.has(focusedGame.id)) onStopGame(focusedGame);
            else onPlayGame(focusedGame);
          }
          break;
        case "f":
        case "F":
          event.preventDefault();
          if (focusedGame) onToggleFavorite(focusedGame);
          break;
        case "c":
        case "C":
          event.preventDefault();
          if (focusedGame) {
            setCatMenuIdx(0);
            setCategoryMenuGameId(focusedGame.id);
          }
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    open,
    blockedByModal,
    creatingCat,
    managingCategory,
    games,
    catGamesIdx,
    categoryMenuGame,
    categories,
    catMenuIdx,
    focusZone,
    filterFocusIdx,
    filterItems,
    filteredGames,
    selectedIndex,
    searchOpen,
    searchQuery,
    runningIds,
    getColumnCount,
    toggleSearch,
    toggleGameInCategory,
    onClose,
    onOpenDetails,
    onPlayGame,
    onStopGame,
    onToggleFavorite,
    onUpdateGameCategories,
  ]);

  // Full controller navigation across filters, grid, category popovers, and scrolling
  useGamepad({
    enabled: open && !blockedByModal && !creatingCat,
    onLeft: () => {
      if (managingCategory || categoryMenuGame) return;
      if (focusZone === "filters") {
        setFilterFocusIdx((i) => (i - 1 + filterItems.length) % filterItems.length);
      } else if (filteredGames.length > 0) {
        setSelectedIndex((i) => (i - 1 + filteredGames.length) % filteredGames.length);
      }
    },
    onRight: () => {
      if (managingCategory || categoryMenuGame) return;
      if (focusZone === "filters") {
        setFilterFocusIdx((i) => (i + 1) % filterItems.length);
      } else if (filteredGames.length > 0) {
        setSelectedIndex((i) => (i + 1) % filteredGames.length);
      }
    },
    onUp: () => {
      if (managingCategory && games.length > 0) {
        setCatGamesIdx((i) => (i - 1 + games.length) % games.length);
        return;
      }
      if (categoryMenuGame && categories.length > 0) {
        setCatMenuIdx((i) => (i - 1 + categories.length) % categories.length);
        return;
      }
      if (focusZone === "grid") {
        const cols = getColumnCount();
        if (selectedIndex < cols || filteredGames.length === 0) {
          setFocusZone("filters");
        } else {
          setSelectedIndex((i) => Math.max(0, i - cols));
        }
      }
    },
    onDown: () => {
      if (managingCategory && games.length > 0) {
        setCatGamesIdx((i) => (i + 1) % games.length);
        return;
      }
      if (categoryMenuGame && categories.length > 0) {
        setCatMenuIdx((i) => (i + 1) % categories.length);
        return;
      }
      if (focusZone === "filters") {
        if (filteredGames.length > 0) setFocusZone("grid");
      } else if (filteredGames.length > 0) {
        const cols = getColumnCount();
        setSelectedIndex((i) => Math.min(filteredGames.length - 1, i + cols));
      }
    },
    onConfirm: () => {
      if (managingCategory) {
        const g = games[catGamesIdx];
        if (g) toggleGameInCategory(g, managingCategory.id);
        return;
      }
      if (categoryMenuGame) {
        const cat = categories[catMenuIdx];
        if (cat) toggleGameInCategory(categoryMenuGame, cat.id);
        return;
      }
      if (focusZone === "filters") {
        const item = filterItems[filterFocusIdx];
        if (!item) return;
        if (item.id === "add-cat") setCreatingCat(true);
        else {
          setActiveFilter(item.id);
          setSelectedIndex(0);
          setFocusZone("grid");
        }
        return;
      }
      const focusedGame = filteredGames[selectedIndex];
      if (focusedGame) onOpenDetails(focusedGame);
    },
    onDetails: () => {
      if (managingCategory || categoryMenuGame) return;
      const focusedGame = filteredGames[selectedIndex];
      if (focusedGame && focusedGame.install_status === "installed") {
        if (runningIds.has(focusedGame.id)) onStopGame(focusedGame);
        else onPlayGame(focusedGame);
      }
    },
    onFavorite: () => {
      if (managingCategory || categoryMenuGame) return;
      const focusedGame = filteredGames[selectedIndex];
      if (focusedGame) onToggleFavorite(focusedGame);
    },
    onStart: () => {
      if (managingCategory || categoryMenuGame) return;
      const focusedGame = filteredGames[selectedIndex];
      if (focusedGame) {
        setCatMenuIdx(0);
        setCategoryMenuGameId(focusedGame.id);
      }
    },
    onSelect: () => {
      if (onOpenStoreImport && !managingCategory && !categoryMenuGame) {
        onOpenStoreImport();
      }
    },
    onPrevFilter: () => {
      if (managingCategory || categoryMenuGame) return;
      const selectable = filterItems.filter((f) => f.id !== "add-cat");
      const cur = selectable.findIndex((f) => f.id === activeFilter);
      const next = selectable[(cur - 1 + selectable.length) % selectable.length];
      if (next) {
        setActiveFilter(next.id as AllGamesFilter);
        setFilterFocusIdx(filterItems.findIndex((f) => f.id === next.id));
        setSelectedIndex(0);
      }
    },
    onNextFilter: () => {
      if (managingCategory || categoryMenuGame) return;
      const selectable = filterItems.filter((f) => f.id !== "add-cat");
      const cur = selectable.findIndex((f) => f.id === activeFilter);
      const next = selectable[(cur + 1) % selectable.length];
      if (next) {
        setActiveFilter(next.id as AllGamesFilter);
        setFilterFocusIdx(filterItems.findIndex((f) => f.id === next.id));
        setSelectedIndex(0);
      }
    },
    onBack: () => {
      if (managingCategory) {
        setManagingCategoryId(null);
        return;
      }
      if (categoryMenuGame) {
        setCategoryMenuGameId(null);
        return;
      }
      if (searchOpen || searchQuery) {
        setSearchQuery("");
        setSearchOpen(false);
        return;
      }
      onClose();
    },
    onScrollY: (delta) => {
      scrollContainerRef.current?.scrollBy({ top: delta });
    },
  });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="All Games Library"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-30 flex flex-col bg-[#07080B]/97"
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.99 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="flex min-h-0 flex-1 flex-col"
          >
            {/* Header + Inline Search */}
            <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] px-8 pb-4 pt-6 md:px-14">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="group flex cursor-pointer items-center gap-2 text-[13px] font-light uppercase tracking-[0.16em] text-white/60 transition-colors hover:text-white"
                >
                  <ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
                  <span>Home</span>
                </button>
                <span className="text-white/20">/</span>
                <h1 className="text-sm font-normal uppercase tracking-[0.18em] text-white">
                  All Games ({filteredGames.length})
                </h1>
              </div>

              {/* Category Games Action + Import Stores + Search Toggle */}
              <div className="flex items-center gap-4">
                {onOpenStoreImport && (
                  <button
                    type="button"
                    onClick={onOpenStoreImport}
                    className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-1 text-xs font-light uppercase tracking-[0.12em] text-white/80 transition-colors hover:border-white/55 hover:bg-white/10 hover:text-white"
                  >
                    <CloudDownload className="h-3.5 w-3.5" />
                    <span>Import Stores</span>
                  </button>
                )}
                {activeCustomCategory && (
                  <button
                    type="button"
                    onClick={() => {
                      setCatGamesIdx(0);
                      setManagingCategoryId(activeCustomCategory.id);
                    }}
                    className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/25 px-3.5 py-1 text-xs font-light uppercase tracking-[0.12em] text-white/85 transition-colors hover:border-white/60 hover:bg-white/10 hover:text-white"
                  >
                    <ListPlus className="h-3.5 w-3.5" />
                    <span>Add / Remove Games</span>
                  </button>
                )}
                {searchOpen || searchQuery ? (
                  <div className="flex w-56 items-center gap-2 border-b border-white/40 pb-1">
                    <Search className="h-3.5 w-3.5 shrink-0 text-white/75" />
                    <input
                      ref={searchInputRef}
                      autoFocus
                      data-space-search="true"
                      type="search"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setSelectedIndex(0);
                      }}
                      placeholder="Filter all games..."
                      aria-label="Filter all games"
                      className="w-full bg-transparent text-[13px] font-light text-white placeholder-white/35 focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label="Close search"
                      onClick={() => {
                        setSearchQuery("");
                        setSearchOpen(false);
                      }}
                      className="cursor-pointer text-white/45 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    className="flex cursor-pointer items-center gap-1.5 text-[13px] font-light uppercase tracking-[0.16em] text-white/55 transition-colors hover:text-white"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>Search</span>
                    <kbd className="font-mono-tech ml-1 text-xs text-white/35">/</kbd>
                  </button>
                )}
              </div>
            </header>

            {/* Filter Tabs + Custom Categories */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-white/[0.06] px-8 py-3 md:px-14">
              {filterItems.map((item, idx) => {
                const isSelectedFilter = activeFilter === item.id;
                const isKeyFocused = focusZone === "filters" && filterFocusIdx === idx;

                if (item.id === "add-cat") {
                  if (creatingCat) {
                    return (
                      <form
                        key="new-cat-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void submitNewCategory();
                        }}
                        className="flex items-center gap-1.5 border-b border-white/45 pb-0.5"
                      >
                        <input
                          ref={newCatInputRef}
                          type="text"
                          value={newCatName}
                          onChange={(e) => setNewCatName(e.target.value)}
                          placeholder="Category name..."
                          className="w-36 bg-transparent text-[13px] font-light text-white placeholder-white/35 focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label="Create category"
                          className="cursor-pointer text-white/75 hover:text-white"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label="Cancel category"
                          onClick={() => {
                            setCreatingCat(false);
                            setNewCatName("");
                          }}
                          className="cursor-pointer text-white/45 hover:text-white"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </form>
                    );
                  }
                  return (
                    <button
                      key="add-cat-btn"
                      type="button"
                      onClick={() => setCreatingCat(true)}
                      className={`flex cursor-pointer items-center gap-1 rounded-sm px-1 py-0.5 text-[13px] uppercase tracking-[0.14em] transition-all ${
                        isKeyFocused
                          ? "font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.75)]"
                          : "font-light text-white/50 hover:text-white"
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Category</span>
                    </button>
                  );
                }

                return (
                  <div key={item.id} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFilter(item.id as AllGamesFilter);
                        setSelectedIndex(0);
                        setFocusZone("grid");
                      }}
                      className={`relative cursor-pointer rounded-sm px-1 py-0.5 text-[13px] uppercase tracking-[0.14em] transition-all ${
                        isKeyFocused
                          ? "font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.75)]"
                          : isSelectedFilter
                          ? "font-normal text-white"
                          : "font-light text-white/45 hover:text-white/85"
                      }`}
                    >
                      {item.label}
                      {isSelectedFilter && (
                        <span className="absolute inset-x-0 -bottom-1 h-[1px] bg-white/90" />
                      )}
                    </button>

                    {item.categoryId !== undefined && (
                      <>
                        <button
                          type="button"
                          title={`Add / remove games in ${item.label}`}
                          onClick={() => {
                            setCatGamesIdx(0);
                            setManagingCategoryId(item.categoryId!);
                          }}
                          className="cursor-pointer text-white/25 opacity-0 transition-opacity group-hover:opacity-100 hover:text-white"
                        >
                          <ListPlus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={`Delete ${item.label}`}
                          onClick={() => {
                            if (activeFilter === item.id) setActiveFilter("all");
                            void onDeleteCategory(item.categoryId!);
                          }}
                          className="cursor-pointer text-white/25 opacity-0 transition-opacity group-hover:opacity-100 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Grid Body */}
            <div
              ref={scrollContainerRef}
              className="custom-scroll flex-1 overflow-y-auto px-8 py-6 md:px-14"
            >
              {filteredGames.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-sm font-light tracking-wide text-white/45">
                  <p>
                    {activeCustomCategory
                      ? `No games in "${activeCustomCategory.name}" yet.`
                      : "No games match this filter."}
                  </p>
                  {activeCustomCategory && (
                    <button
                      type="button"
                      onClick={() => {
                        setCatGamesIdx(0);
                        setManagingCategoryId(activeCustomCategory.id);
                      }}
                      className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/25 px-4 py-1.5 text-xs uppercase tracking-[0.14em] text-white/85 transition hover:border-white/60 hover:bg-white/10 hover:text-white"
                    >
                      <ListPlus className="h-3.5 w-3.5" />
                      <span>Add / Remove Games</span>
                    </button>
                  )}
                </div>
              ) : (
                <div
                  ref={gridRef}
                  role="grid"
                  aria-label="Filtered Game Library"
                  className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                >
                  {filteredGames.map((game, idx) => {
                    const isSelected = focusZone === "grid" && idx === selectedIndex;
                    const coverSrc = mediaUrl(game.assets?.cover_url);
                    const isInstalled = game.install_status === "installed";
                    const isRunning = runningIds.has(game.id);

                    return (
                      <div
                        key={game.id}
                        role="gridcell"
                        style={{
                          contentVisibility: "auto",
                          containIntrinsicSize: "180px 270px",
                        }}
                        className={`group relative overflow-hidden rounded-lg bg-[#0B0D12] transition-transform duration-150 ${
                          isSelected
                            ? "-translate-y-1 ring-[1.5px] ring-white shadow-[0_14px_36px_rgba(255,255,255,0.16)]"
                            : !isInstalled
                            ? "ring-1 ring-white/[0.06] hover:-translate-y-1 hover:ring-white/25"
                            : "ring-1 ring-white/10 hover:-translate-y-1 hover:ring-white/35"
                        }`}
                      >
                        <button
                          ref={(el) => {
                            cellRefs.current[idx] = el;
                          }}
                          type="button"
                          onClick={() => {
                            setSelectedIndex(idx);
                            setFocusZone("grid");
                            onOpenDetails(game);
                          }}
                          className="block aspect-[2/3] w-full cursor-pointer text-left focus:outline-none"
                        >
                          {coverSrc ? (
                            <img
                              src={coverSrc}
                              alt={game.title}
                              loading="lazy"
                              decoding="async"
                              className={`h-full w-full object-cover transition-[filter,opacity] duration-200 ${
                                !isInstalled
                                  ? "grayscale-[65%] brightness-[0.62] group-hover:grayscale-[35%] group-hover:brightness-[0.78]"
                                  : ""
                              }`}
                            />
                          ) : (
                            <div
                              className={`flex h-full w-full flex-col justify-end bg-gradient-to-br from-zinc-800 via-zinc-900 to-[#07080B] p-4 ${
                                !isInstalled ? "opacity-65 grayscale-[55%]" : ""
                              }`}
                            >
                              <p className="line-clamp-3 text-base font-light text-white">{game.title}</p>
                            </div>
                          )}

                          {!isInstalled && (
                            <div className="pointer-events-none absolute inset-0 bg-black/15" />
                          )}

                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent p-3 pt-8">
                            <p
                              className={`truncate text-sm font-light tracking-wide ${
                                !isInstalled ? "text-white/75" : "text-white"
                              }`}
                            >
                              {game.title}
                            </p>
                          </div>
                        </button>

                        {/* Quick Hover / Focus Actions */}
                        <div className="absolute right-2 top-2 flex items-center gap-1.5">
                          <button
                            type="button"
                            title="Assign Categories (C)"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCatMenuIdx(0);
                              setCategoryMenuGameId(
                                categoryMenuGameId === game.id ? null : game.id
                              );
                            }}
                            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-black/75 text-white/75 transition hover:text-white ${
                              (game.categories?.length ?? 0) > 0
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100"
                            }`}
                          >
                            <Tag className="h-3 w-3" />
                          </button>

                          <button
                            type="button"
                            title="Toggle Favorite (F)"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(game);
                            }}
                            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-black/75 transition ${
                              game.is_favorite
                                ? "text-white opacity-100"
                                : "text-white/60 opacity-0 group-hover:opacity-100 hover:text-white"
                            }`}
                          >
                            <Star className={`h-3 w-3 ${game.is_favorite ? "fill-white" : ""}`} />
                          </button>
                        </div>

                        {isInstalled ? (
                          isRunning ? (
                            <button
                              type="button"
                              aria-label={`Stop ${game.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onStopGame(game);
                              }}
                              className="absolute left-2.5 top-2.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-rose-400/60 bg-rose-500/85 text-white shadow-lg transition hover:bg-rose-500"
                            >
                              <Square className="h-3 w-3 fill-current" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Play ${game.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onPlayGame(game);
                              }}
                              className="absolute left-2.5 top-2.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white text-[#07080B] opacity-0 shadow-lg transition-opacity group-hover:opacity-100 hover:bg-white/90"
                            >
                              <Play className="h-3.5 w-3.5 fill-current" />
                            </button>
                          )
                        ) : (
                          <span className="pointer-events-none absolute left-2.5 top-2.5 rounded border border-white/15 bg-black/85 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-white/60">
                            Uninstalled
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bottom Keyboard / Controller Hints */}
            <footer className="flex items-center justify-between border-t border-white/[0.06] px-8 py-2.5 text-xs font-light tracking-wider text-white/40 md:px-14">
              {gamepadConnected ? (
                <>
                  <div className="flex items-center gap-4">
                    <span>
                      <kbd className="font-mono-tech text-white/55">D-Pad</kbd> Navigate
                    </span>
                    <span>
                      <kbd className="font-mono-tech text-white/55">
                        {gamepadFamily === "playstation" ? "×" : "A"}
                      </kbd>{" "}
                      Details
                    </span>
                    <span>
                      <kbd className="font-mono-tech text-white/55">
                        {gamepadFamily === "playstation" ? "□" : "X"}
                      </kbd>{" "}
                      Play/Stop
                    </span>
                    <span>
                      <kbd className="font-mono-tech text-white/55">
                        {gamepadFamily === "playstation" ? "△" : "Y"}
                      </kbd>{" "}
                      Favorite
                    </span>
                    <span>
                      <kbd className="font-mono-tech text-white/55">
                        {gamepadFamily === "playstation" ? "Options" : "Menu"}
                      </kbd>{" "}
                      Categories
                    </span>
                  </div>
                  <span>
                    <kbd className="font-mono-tech text-white/55">
                      {gamepadFamily === "playstation" ? "L1/R1" : "LB/RB"}
                    </kbd>{" "}
                    Filter ·{" "}
                    <kbd className="font-mono-tech text-white/55">
                      {gamepadFamily === "playstation" ? "○" : "B"}
                    </kbd>{" "}
                    Back
                  </span>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-4">
                    <span>
                      <kbd className="font-mono-tech text-white/55">← → ↑ ↓</kbd> Navigate
                    </span>
                    <span>
                      <kbd className="font-mono-tech text-white/55">Enter</kbd> Details
                    </span>
                    <span>
                      <kbd className="font-mono-tech text-white/55">P</kbd> Play/Stop
                    </span>
                    <span>
                      <kbd className="font-mono-tech text-white/55">F</kbd> Favorite
                    </span>
                    <span>
                      <kbd className="font-mono-tech text-white/55">C</kbd> Categories
                    </span>
                  </div>
                  <span>
                    <kbd className="font-mono-tech text-white/55">/</kbd> Search ·{" "}
                    <kbd className="font-mono-tech text-white/55">Esc</kbd> Back
                  </span>
                </>
              )}
            </footer>
          </motion.div>

          {/* Manage Games in Category Modal */}
          <AnimatePresence>
            {managingCategory && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setManagingCategoryId(null)}
                className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
              >
                <motion.div
                  initial={{ scale: 0.95, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.96, opacity: 0 }}
                  onClick={(e) => e.stopPropagation()}
                  className="flex max-h-[75vh] w-full max-w-md flex-col rounded-xl border border-white/15 bg-[#090B0F] p-5 shadow-2xl"
                >
                  <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-3">
                    <div className="min-w-0">
                      <p className="text-xs uppercase tracking-[0.14em] text-white/45">
                        Add / Remove Games
                      </p>
                      <p className="truncate text-base font-normal text-white">
                        {managingCategory.name}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setManagingCategoryId(null)}
                      aria-label="Close category games picker"
                      className="cursor-pointer text-white/45 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {games.length === 0 ? (
                    <p className="py-6 text-center text-sm font-light text-white/45">
                      No games in library yet.
                    </p>
                  ) : (
                    <div className="custom-scroll flex-1 space-y-1.5 overflow-y-auto pr-1">
                      {games.map((g, idx) => {
                        const included = g.categories?.some((c) => c.id === managingCategory.id);
                        const focused = idx === catGamesIdx;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => {
                              setCatGamesIdx(idx);
                              toggleGameInCategory(g, managingCategory.id);
                            }}
                            className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm transition ${
                              focused
                                ? "border-white/75 bg-white/12 font-normal text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.45)]"
                                : included
                                ? "border-white/45 bg-white/[0.08] text-white"
                                : "border-white/10 text-white/65 hover:border-white/30 hover:text-white"
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="truncate">{g.title}</p>
                              <p className="text-[11px] font-light uppercase tracking-wider text-white/40">
                                {g.platform}
                              </p>
                            </div>
                            <span
                              className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs ${
                                included
                                  ? "bg-white font-medium text-[#07080B]"
                                  : "border border-white/20 text-white/60"
                              }`}
                            >
                              {included ? (
                                <>
                                  <Check className="h-3 w-3" />
                                  Added
                                </>
                              ) : (
                                <>
                                  <Plus className="h-3 w-3" />
                                  Add
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
                    <span className="text-xs font-light text-white/40">
                      <kbd className="font-mono-tech text-white/60">↑ ↓</kbd> Navigate ·{" "}
                      <kbd className="font-mono-tech text-white/60">Enter</kbd> Toggle
                    </span>
                    <button
                      type="button"
                      onClick={() => setManagingCategoryId(null)}
                      className="cursor-pointer rounded-full bg-white px-5 py-1.5 text-xs font-medium uppercase tracking-[0.12em] text-[#07080B] transition hover:bg-white/95"
                    >
                      Done
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Assign Categories Popover */}
          <AnimatePresence>
            {categoryMenuGame && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setCategoryMenuGameId(null)}
                className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm"
              >
                <motion.div
                  initial={{ scale: 0.95, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.96, opacity: 0 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-xs rounded-xl border border-white/15 bg-[#090B0F] p-5 shadow-2xl"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <p className="text-xs uppercase tracking-[0.14em] text-white/45">
                        Categories
                      </p>
                      <p className="truncate text-base font-normal text-white">
                        {categoryMenuGame.title}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCategoryMenuGameId(null)}
                      className="cursor-pointer text-white/45 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {categories.length === 0 ? (
                    <p className="py-3 text-sm font-light text-white/45">
                      No custom categories yet. Click "+ Category" in the filter bar first.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {categories.map((cat, idx) => {
                        const assigned = categoryMenuGame.categories?.some((c) => c.id === cat.id);
                        const focused = idx === catMenuIdx;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => {
                              const currentIds =
                                categoryMenuGame.categories?.map((c) => c.id) ?? [];
                              const nextIds = assigned
                                ? currentIds.filter((id) => id !== cat.id)
                                : [...currentIds, cat.id];
                              void onUpdateGameCategories(categoryMenuGame.id, nextIds);
                            }}
                            className={`flex w-full cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-sm transition ${
                              focused
                                ? "border-white/70 bg-white/12 font-normal text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.55)]"
                                : assigned
                                ? "border-white/50 bg-white/10 text-white"
                                : "border-white/10 text-white/60 hover:border-white/30 hover:text-white"
                            }`}
                          >
                            <span>{cat.name}</span>
                            {assigned && <Check className="h-3.5 w-3.5" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
