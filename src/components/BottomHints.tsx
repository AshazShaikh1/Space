import type { GamepadFamily } from "../hooks/useGamepad";

interface BottomHintsProps {
  mode: "home" | "ranking" | "details";
  gamepadConnected: boolean;
  gamepadFamily?: GamepadFamily;
}

export function BottomHints({
  mode,
  gamepadConnected,
  gamepadFamily = "xbox",
}: BottomHintsProps) {
  const isPs = gamepadFamily === "playstation";
  const btnA = isPs ? "×" : "A";
  const btnB = isPs ? "○" : "B";
  const btnX = isPs ? "□" : "X";
  const btnY = isPs ? "△" : "Y";
  const bumpers = isPs ? "L1/R1" : "LB/RB";
  const triggers = isPs ? "L2/R2" : "LT/RT";
  const startBtn = isPs ? "Options" : "Menu";

  return (
    <footer className="relative z-20 flex items-center justify-between px-8 py-2.5 text-xs font-light tracking-wider text-white/40 md:px-14">
      <div className="flex items-center gap-5">
        {gamepadConnected ? (
          <>
            <span>
              <kbd className="font-mono-tech text-white/65">{bumpers}</kbd> Switch Tab
            </span>
            {mode === "home" && (
              <span className="hidden sm:inline">
                <kbd className="font-mono-tech text-white/65">{startBtn}</kbd> Add Game
              </span>
            )}
          </>
        ) : (
          <>
            <span>
              <kbd className="font-mono-tech text-white/65">Ctrl+Space</kbd> Add
            </span>
            {mode === "home" && (
              <span>
                <kbd className="font-mono-tech text-white/65">Tab</kbd> All Games
              </span>
            )}
            {mode !== "details" && (
              <span className="hidden sm:inline">
                <kbd className="font-mono-tech text-white/65">/</kbd> Search
              </span>
            )}
          </>
        )}
      </div>

      <div className="flex items-center gap-5">
        {mode === "ranking" ? (
          gamepadConnected ? (
            <span>
              <kbd className="font-mono-tech text-white/65">D-Pad</kbd> Select ·{" "}
              <kbd className="font-mono-tech text-white/65">{triggers}</kbd> Move Tier ·{" "}
              <kbd className="font-mono-tech text-white/65">{btnA}</kbd> Details ·{" "}
              <kbd className="font-mono-tech text-white/65">{btnB}</kbd> Back
            </span>
          ) : (
            <span>
              <kbd className="font-mono-tech text-white/65">← →</kbd> Select ·{" "}
              <kbd className="font-mono-tech text-white/65">S A B C U</kbd> Rank ·{" "}
              <kbd className="font-mono-tech text-white/65">Enter</kbd> Details
            </span>
          )
        ) : mode === "details" ? (
          gamepadConnected ? (
            <span>
              <kbd className="font-mono-tech text-white/65">D-Pad</kbd> Select ·{" "}
              <kbd className="font-mono-tech text-white/65">{btnA}</kbd> Confirm ·{" "}
              <kbd className="font-mono-tech text-white/65">{btnY}</kbd> Favorite ·{" "}
              <kbd className="font-mono-tech text-white/65">{startBtn}</kbd> Manage ·{" "}
              <kbd className="font-mono-tech text-white/65">{btnB}</kbd> Back
            </span>
          ) : (
            <span>
              <kbd className="font-mono-tech text-white/65">← →</kbd> Select ·{" "}
              <kbd className="font-mono-tech text-white/65">Enter</kbd> Confirm ·{" "}
              <kbd className="font-mono-tech text-white/65">Esc</kbd> Back
            </span>
          )
        ) : gamepadConnected ? (
          <>
            <span>
              <kbd className="font-mono-tech text-white/65">D-Pad</kbd> Navigate
            </span>
            <span>
              <kbd className="font-mono-tech text-white/65">{btnA}</kbd> Activate
            </span>
            <span>
              <kbd className="font-mono-tech text-white/65">{btnX}</kbd> Details
            </span>
            <span className="hidden sm:inline">
              <kbd className="font-mono-tech text-white/65">{btnY}</kbd> Favorite
            </span>
          </>
        ) : (
          <>
            <span>
              <kbd className="font-mono-tech text-white/65">← → ↑ ↓</kbd> Navigate
            </span>
            <span>
              <kbd className="font-mono-tech text-white/65">Enter</kbd> Activate
            </span>
            <span className="hidden sm:inline">
              <kbd className="font-mono-tech text-white/65">F</kbd> Favorite
            </span>
          </>
        )}
      </div>
    </footer>
  );
}
