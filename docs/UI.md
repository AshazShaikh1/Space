# UI & Motion Design Specification ("Big Art" Console Mode)

## 1. Design Philosophy
Inspired by the **Steam Deck / Steam Big Picture Mode** interface:
* **Art-First, Zero Clutter:** High-resolution artwork dominates the viewport. Text, buttons, and metadata sit cleanly over deep translucent glass surfaces without crowding the art.
* **10-Foot Console Ergonomics:** Designed for seamless navigation via **Keyboard** (`Arrow Keys`, `Enter`, `Esc`, `Tab`) and **Gamepad** (Xbox/PlayStation controllers via browser Gamepad API), while remaining crisp with a mouse.
* **60fps GPU-Accelerated Motion:** All transitions use `transform` and `opacity` only (no layout-thrashing animations) to keep GPU/RAM overhead near zero.

---

## 2. Color System & Typography
* **Base Canvas:** Deep obsidian `#090B0E` (prevents harsh glare in dark rooms).
* **Glass Surfaces:** `rgba(18, 22, 29, 0.72)` with `backdrop-filter: blur(20px)` and subtle `1px solid rgba(255, 255, 255, 0.08)` borders.
* **Primary Accent:** Emerald / Electric Mint `#10B981` (for the primary **PLAY** action button, active focus rings, and installed status badges).
* **Secondary Accent:** Warm Gold `#F59E0B` (exclusively for `S-Tier` badges and `100% Completed` indicators).
* **Text Hierarchy:**
  * Primary Text: `#F8FAFC`
  * Secondary Metadata: `#94A3B8`
  * Muted Labels: `#64748B`
* **Typography:** Clean geometric sans-serif (`Inter` or `Plus Jakarta Sans`) for UI headers, paired with monospace (`JetBrains Mono`) for playtime counters, file sizes, and timestamps.

---

## 3. Screen Architecture & Layouts

### Screen 1: Home / Big-Art Showcase (Default View)
1. **Full-Viewport Dynamic Backdrop (Z-Index 0):**
   * Displays the currently focused game's wide **Hero Banner** across 100% of the screen.
   * Layered with a radial vignette and bottom-up linear gradient (`transparent 20% -> #090B0E 92%`) so foreground text and covers stay sharply legible.
2. **Top Floating HUD Bar (Z-Index 20):**
   * Left: Library filter pills (`All Games`, `Installed`, `Playing`, `S-Tier`, `Archived`) + quick search trigger.
   * Right: System clock, quick `+ Add Game` button, Settings gear, and Power/Exit button.
3. **Hero Focal Zone (Middle-Left, Z-Index 10):**
   * **Transparent Game Logo** (or large bold title fallback if no logo exists).
   * Quick metadata row: `Status Pill` • `Tier Badge` • `Total Playtime (e.g., 48.5 hrs)` • `Last Played`.
   * Primary Action Bar: Glowing emerald **`▶ PLAY`** button (or **`INSTALLED: NO`** badge if archived) + secondary **`Details`** and **`Backup Saves`** buttons.
4. **Bottom Cover Carousel (Bottom 35% of Viewport, Z-Index 15):**
   * Horizontal scrollable strip of vertical `2:3` game cover cards (`220px × 330px`).
   * **Active Card State:** Scales up (`scale(1.12)`), lifts vertically (`-14px`), displays a crisp glowing focus border, and casts a soft ambient drop shadow sampled from the cover's dominant color.
   * **Inactive Cards:** Slightly dimmed (`brightness(0.75)`) at `scale(1.0)` so the user's eye locks immediately onto the selected title.

### Screen 2: Full Grid Library View (`Tab` or `View All` Toggle)
* Smoothly transitions from the single-row carousel into a responsive `5-to-6` column poster grid with instant filter tabs (`S / A / B / C Tiers`, `Installed Only`, `Completed`) and live search.

### Screen 3: Game Detail Drawer / Overlay
* Triggered by pressing `Enter` on secondary details or clicking a game card:
  * **Left Column:** Large vertical cover, `Installed / Archived` toggle, `.exe` path display, and launch arguments input.
  * **Center Column:** Game synopsis, personal tier selector (`S / A / B / C`), completion status dropdown, and editable personal notes box.
  * **Right Column:** **Session History Log** (recent play sessions with dates/durations) + **Save Backup Manager** (lists timestamped `.zip` backups with a one-click `Restore` button and `Backup Now` trigger).

### Screen 4: `+ Add Game` Modal
* Step 1: Pick `.exe` file via native Windows file dialog + auto-fill title from folder/exe name.
* Step 2: Live SteamGridDB search preview letting the user pick their preferred vertical cover, hero banner, and logo before saving.
* Step 3: Optional save-folder path picker (with quick preset buttons for `Documents`, `AppData\Local`, `AppData\Roaming`, `Saved Games`).

---

## 4. Detailed Animation & Micro-Interaction Specs (Framer Motion)

| Interaction | Animation Behavior | Physics / Timing |
| :--- | :--- | :--- |
| **Carousel Focus Change** | Active card scales `1.0 -> 1.12` and translates `y: -14px`; glow border fades in. | Spring: `stiffness: 380, damping: 28, mass: 0.8` |
| **Hero Background Cross-Fade** | Previous hero image fades out while new hero image fades in with a subtle `1.04 -> 1.0` slow Ken Burns settle. | `duration: 0.45s`, `ease: [0.22, 1, 0.36, 1]` (debounced by `120ms` during fast scrolling so rapid arrow presses don't stutter) |
| **Transparent Logo Entrance** | Slides upward `y: 12px -> 0` and fades `opacity: 0 -> 1` slightly after the hero background shifts. | `duration: 0.3s`, `delay: 0.08s` |
| **Play Button Launch Sequence** | Clicking **Play** triggers a brief emerald pulse ripple, displays a sleek *"Launching [Game Title]..."* overlay, and minimizes the Tauri window cleanly once the game `.exe` spawns. | `duration: 0.35s` ease-out |
| **Game Exit & Save Toast** | When the game closes and Tauri restores focus, a top-right glass toast slides in: *"Session Logged (+1h 42m) • Save Backed Up"*. | Spring slide-in from `x: 60px -> 0`, auto-dismiss after `4s` |
| **Modal / Detail Sheet** | Backdrop blurs in (`opacity: 0 -> 1`) while panel scales `0.96 -> 1.0`. | `duration: 0.22s`, `ease: "easeOut"` |
