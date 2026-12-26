import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Search, X } from "lucide-react";

export type TopSection = "home" | "all" | "ranking";

const SECTIONS: Array<{ id: TopSection; label: string }> = [
  { id: "home", label: "Home" },
  { id: "all", label: "All Games" },
  { id: "ranking", label: "Ranking" },
];

interface TopHudProps {
  activeSection: TopSection;
  focusedIndex: number | null;
  onSectionChange: (section: TopSection) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
}

export function TopHud({
  activeSection,
  focusedIndex,
  onSectionChange,
  searchQuery,
  onSearchChange,
  searchOpen,
  onSearchOpenChange,
  searchInputRef,
}: TopHudProps) {
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = searchInputRef ?? localInputRef;

  useEffect(() => {
    if (!searchOpen) return;
    inputRef.current?.focus();
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
    const id = window.setTimeout(() => inputRef.current?.focus(), 50);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(id);
    };
  }, [searchOpen, inputRef]);

  const showInput = searchOpen || searchQuery.length > 0;
  const searchFocused = focusedIndex === SECTIONS.length;

  return (
    <header className="relative z-20 flex items-center px-8 pt-6 md:px-14 md:pt-7">
      <nav aria-label="Library navigation" className="flex items-center gap-7">
        {SECTIONS.map((item, idx) => {
          const active = activeSection === item.id;
          const isKeyFocused = focusedIndex === idx;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSectionChange(item.id)}
              className={`relative cursor-pointer py-1 text-[13px] uppercase tracking-[0.16em] transition-all duration-150 focus:outline-none ${
                isKeyFocused
                  ? "font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.75)]"
                  : active
                  ? "font-normal text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.35)]"
                  : "font-light text-white/45 hover:text-white/85"
              }`}
            >
              <span>{item.label}</span>
              {active && (
                <motion.span
                  layoutId="top-nav-underline"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="absolute inset-x-0 -bottom-0.5 h-[1.5px] bg-white/95 shadow-[0_0_8px_rgba(255,255,255,0.65)]"
                />
              )}
            </button>
          );
        })}

        {showInput ? (
          <motion.div
            key="search-input"
            initial={{ width: 96, opacity: 0.5 }}
            animate={{ width: 210, opacity: 1 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="flex items-center gap-2 border-b border-white/45 pb-0.5"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-white/85" />
            <input
              ref={inputRef}
              autoFocus
              data-space-search="true"
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search games..."
              aria-label="Search library"
              className="w-full min-w-0 bg-transparent text-[13px] font-light tracking-wide text-white placeholder-white/40 focus:outline-none"
            />
            <button
              type="button"
              aria-label="Close search"
              onClick={() => {
                onSearchChange("");
                onSearchOpenChange(false);
              }}
              className="cursor-pointer text-white/50 transition-colors hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        ) : (
          <button
            key="search-trigger"
            type="button"
            onClick={() => onSearchOpenChange(true)}
            title="Search (/)"
            className={`flex cursor-pointer items-center gap-1.5 py-1 text-[13px] uppercase tracking-[0.16em] transition-all focus:outline-none ${
              searchFocused
                ? "font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.75)]"
                : "font-light text-white/45 hover:text-white/85"
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            <span>Search</span>
          </button>
        )}
      </nav>
    </header>
  );
}
