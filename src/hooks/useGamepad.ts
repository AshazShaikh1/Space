import { useEffect, useRef, useState } from "react";

export type GamepadFamily = "xbox" | "playstation";

export interface GamepadActions {
  enabled: boolean;
  onLeft?: () => void;
  onRight?: () => void;
  onUp?: () => void;
  onDown?: () => void;
  onConfirm?: () => void; // A / Cross
  onBack?: () => void; // B / Circle
  onDetails?: () => void; // X / Square
  onToggleView?: () => void; // Y / Triangle (legacy alias)
  onFavorite?: () => void; // Y / Triangle (alias if provided)
  onPrevFilter?: () => void; // LB / L1
  onNextFilter?: () => void; // RB / R1
  onPrevTrigger?: () => void; // LT / L2
  onNextTrigger?: () => void; // RT / R2
  onSelect?: () => void; // View / Share / Back
  onStart?: () => void; // Menu / Options / Start
  onScrollY?: (deltaPx: number) => void; // Right stick vertical scroll
}

function detectFamily(pad: Gamepad | null | undefined): GamepadFamily {
  const id = (pad?.id ?? "").toLowerCase();
  if (id.includes("dualsense") || id.includes("dualshock") || id.includes("playstation") || id.includes("054c")) {
    return "playstation";
  }
  return "xbox";
}

function readConnectedPad(): Gamepad | null {
  if (typeof navigator === "undefined" || !navigator.getGamepads) return null;
  const pads = Array.from(navigator.getGamepads());
  return pads.find((p): p is Gamepad => Boolean(p && p.connected)) ?? null;
}

export function useGamepadInfo(): { connected: boolean; family: GamepadFamily } {
  const [info, setInfo] = useState<{ connected: boolean; family: GamepadFamily }>(() => {
    const pad = readConnectedPad();
    return { connected: Boolean(pad), family: detectFamily(pad) };
  });

  useEffect(() => {
    const sync = () => {
      const pad = readConnectedPad();
      setInfo({ connected: Boolean(pad), family: detectFamily(pad) });
    };
    window.addEventListener("gamepadconnected", sync);
    window.addEventListener("gamepaddisconnected", sync);
    return () => {
      window.removeEventListener("gamepadconnected", sync);
      window.removeEventListener("gamepaddisconnected", sync);
    };
  }, []);

  return info;
}

/**
 * Browser Gamepad API polling hook for Xbox / PlayStation / XInput controllers.
 * - Runs a rAF loop only while a controller is connected.
 * - Uses proper initial hold delay (320ms) and steady repeat (115ms) for D-pad / Left Stick.
 * - Supports Right Stick continuous scrolling and full bumper/trigger/start/select bindings.
 */
export function useGamepad(actions: GamepadActions): boolean {
  const { connected } = useGamepadInfo();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    if (!connected) return;

    let rafId = 0;
    let lastDir: "left" | "right" | "up" | "down" | null = null;
    let dirHeldSince = 0;
    let lastRepeat = 0;
    const prevButtons = new Map<number, boolean>();
    let wasEnabled = false;

    const triggerOnce = (btnIdx: number, pressed: boolean, fn?: () => void) => {
      const wasPressed = prevButtons.get(btnIdx) ?? false;
      prevButtons.set(btnIdx, pressed);
      if (pressed && !wasPressed) fn?.();
    };

    const syncButtonsSilently = (pad: Gamepad) => {
      for (let i = 0; i < pad.buttons.length; i++) {
        prevButtons.set(i, Boolean(pad.buttons[i]?.pressed));
      }
    };

    const tick = (now: number) => {
      const opts = actionsRef.current;
      const pad = readConnectedPad();

      if (!opts.enabled) {
        if (pad) syncButtonsSilently(pad);
        lastDir = null;
        wasEnabled = false;
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (pad && !wasEnabled) {
        // Prevent a button held during a view transition from firing immediately in the new layer
        syncButtonsSilently(pad);
        lastDir = null;
        wasEnabled = true;
      }

      if (pad) {
        const axX = pad.axes[0] ?? 0;
        const axY = pad.axes[1] ?? 0;
        const rxY = pad.axes[3] ?? 0;

        const left = (pad.buttons[14]?.pressed ?? false) || axX < -0.5;
        const right = (pad.buttons[15]?.pressed ?? false) || axX > 0.5;
        const up = (pad.buttons[12]?.pressed ?? false) || axY < -0.5;
        const down = (pad.buttons[13]?.pressed ?? false) || axY > 0.5;

        const currentDir: "left" | "right" | "up" | "down" | null = left
          ? "left"
          : right
          ? "right"
          : up
          ? "up"
          : down
          ? "down"
          : null;

        if (!currentDir) {
          lastDir = null;
        } else if (currentDir !== lastDir) {
          lastDir = currentDir;
          dirHeldSince = now;
          lastRepeat = now;
          if (currentDir === "left") opts.onLeft?.();
          else if (currentDir === "right") opts.onRight?.();
          else if (currentDir === "up") opts.onUp?.();
          else opts.onDown?.();
        } else {
          const heldMs = now - dirHeldSince;
          const sinceRepeat = now - lastRepeat;
          if (heldMs >= 320 && sinceRepeat >= 115) {
            lastRepeat = now;
            if (currentDir === "left") opts.onLeft?.();
            else if (currentDir === "right") opts.onRight?.();
            else if (currentDir === "up") opts.onUp?.();
            else opts.onDown?.();
          }
        }

        if (opts.onScrollY && Math.abs(rxY) > 0.2) {
          opts.onScrollY(rxY * 14);
        }

        triggerOnce(0, Boolean(pad.buttons[0]?.pressed), opts.onConfirm);
        triggerOnce(1, Boolean(pad.buttons[1]?.pressed), opts.onBack);
        triggerOnce(2, Boolean(pad.buttons[2]?.pressed), opts.onDetails);
        triggerOnce(3, Boolean(pad.buttons[3]?.pressed), opts.onFavorite ?? opts.onToggleView);
        triggerOnce(4, Boolean(pad.buttons[4]?.pressed), opts.onPrevFilter);
        triggerOnce(5, Boolean(pad.buttons[5]?.pressed), opts.onNextFilter);
        triggerOnce(
          6,
          Boolean(pad.buttons[6]?.pressed) || (pad.buttons[6]?.value ?? 0) > 0.55,
          opts.onPrevTrigger
        );
        triggerOnce(
          7,
          Boolean(pad.buttons[7]?.pressed) || (pad.buttons[7]?.value ?? 0) > 0.55,
          opts.onNextTrigger
        );
        triggerOnce(8, Boolean(pad.buttons[8]?.pressed), opts.onSelect);
        triggerOnce(9, Boolean(pad.buttons[9]?.pressed), opts.onStart);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [connected]);

  return connected;
}
