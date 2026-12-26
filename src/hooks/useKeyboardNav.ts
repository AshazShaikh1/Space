import { useEffect } from "react";

interface KeyboardNavOptions {
  enabled: boolean;
  onLeft?: () => void;
  onRight?: () => void;
  onUp?: () => void;
  onDown?: () => void;
  onEnter?: () => void;
  onEscape?: () => void;
  onTab?: () => void;
  onSearch?: () => void;
  onToggleFullscreen?: () => void;
  onAddGame?: () => void;
  onFavorite?: () => void;
  onDetails?: () => void;
  onPlay?: () => void;
}

/**
 * Console-ergonomic keyboard listener for Space.
 * - Ctrl+Space launches Add Game globally.
 * - `/` toggles Search open & closed cleanly (even while focused in the search input).
 * - Arrow keys, Enter, Esc, Tab, F/D/P work smoothly across zones without requiring a mouse.
 */
export function useKeyboardNav({
  enabled,
  onLeft,
  onRight,
  onUp,
  onDown,
  onEnter,
  onEscape,
  onTab,
  onSearch,
  onToggleFullscreen,
  onAddGame,
  onFavorite,
  onDetails,
  onPlay,
}: KeyboardNavOptions): void {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;

      if (
        onAddGame &&
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        (event.code === "Space" || event.key === " ")
      ) {
        event.preventDefault();
        onAddGame();
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      const target = event.composedPath()[0];
      const isSearchInput =
        target instanceof HTMLElement && target.dataset.spaceSearch === "true";

      if (isSearchInput) {
        if (event.key === "/" && onSearch) {
          event.preventDefault();
          onSearch();
          return;
        }
        if (event.key === "Escape" && onEscape) {
          event.preventDefault();
          onEscape();
          return;
        }
        if (event.key === "ArrowDown" && onDown) {
          event.preventDefault();
          (target as HTMLElement).blur();
          onDown();
          return;
        }
        return;
      }

      if (
        target instanceof HTMLElement &&
        target.matches(":read-write, select, textarea, input, [role='slider']")
      ) {
        return;
      }

      switch (event.key) {
        case "ArrowLeft":
          if (onLeft) {
            event.preventDefault();
            onLeft();
          }
          break;
        case "ArrowRight":
          if (onRight) {
            event.preventDefault();
            onRight();
          }
          break;
        case "ArrowUp":
          if (onUp) {
            event.preventDefault();
            onUp();
          }
          break;
        case "ArrowDown":
          if (onDown) {
            event.preventDefault();
            onDown();
          }
          break;
        case "Enter":
          if (onEnter) {
            event.preventDefault();
            onEnter();
          }
          break;
        case "Escape":
          if (onEscape) {
            event.preventDefault();
            onEscape();
          }
          break;
        case "Tab":
          if (onTab) {
            event.preventDefault();
            onTab();
          }
          break;
        case "/":
          if (onSearch) {
            event.preventDefault();
            onSearch();
          }
          break;
        case "f":
        case "F":
          if (onFavorite) {
            event.preventDefault();
            onFavorite();
          }
          break;
        case "d":
        case "D":
          if (onDetails) {
            event.preventDefault();
            onDetails();
          }
          break;
        case "p":
        case "P":
          if (onPlay) {
            event.preventDefault();
            onPlay();
          }
          break;
        case "F11":
          if (onToggleFullscreen) {
            event.preventDefault();
            onToggleFullscreen();
          }
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    enabled,
    onLeft,
    onRight,
    onUp,
    onDown,
    onEnter,
    onEscape,
    onTab,
    onSearch,
    onToggleFullscreen,
    onAddGame,
    onFavorite,
    onDetails,
    onPlay,
  ]);
}
