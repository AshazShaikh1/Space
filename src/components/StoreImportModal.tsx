import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, ChevronUp, CloudDownload, ExternalLink, KeyRound, Loader2, RefreshCw, X } from "lucide-react";
import { StoreImportResponse, StoreStatusResponse, api } from "../api/client";
import { useGamepad } from "../hooks/useGamepad";

interface StoreImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
  onNotify: (title: string, subtitle?: string, variant?: "success" | "error") => void;
}

type StoreTab = "steam" | "epic";

export function StoreImportModal({
  open,
  onClose,
  onImported,
  onNotify,
}: StoreImportModalProps) {
  const [tab, setTab] = useState<StoreTab>("steam");
  const [status, setStatus] = useState<StoreStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  // Steam state
  const [steamId, setSteamId] = useState("");
  const [steamApiKey, setSteamApiKey] = useState("");
  const [showSteamAdvanced, setShowSteamAdvanced] = useState(false);
  const [tagSteamCat, setTagSteamCat] = useState(true);
  const [syncingSteam, setSyncingSteam] = useState(false);

  // Epic state
  const [epicAuthCode, setEpicAuthCode] = useState("");
  const [tagEpicCat, setTagEpicCat] = useState(true);
  const [syncingEpic, setSyncingEpic] = useState(false);

  const [lastResult, setLastResult] = useState<StoreImportResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStatus = () => {
    setLoadingStatus(true);
    api
      .getStoreStatus()
      .then((res) => {
        setStatus(res);
        if (res.steam_accounts.length > 0 && !steamId) {
          setSteamId(res.steam_accounts[0].steam_id);
        }
      })
      .catch(() => {
        // ignore transient error
      })
      .finally(() => setLoadingStatus(false));
  };

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setLastResult(null);
    loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleImportSteam = async (
    e?: React.FormEvent,
    mode: "auto" | "local" | "public" | "api" = "auto"
  ) => {
    e?.preventDefault();
    setErrorMsg(null);
    setLastResult(null);
    setSyncingSteam(true);
    try {
      const res = await api.importSteam({
        steam_id: steamId.trim() || undefined,
        api_key: steamApiKey.trim() || undefined,
        save_api_key: true,
        tag_category: tagSteamCat,
        mode,
      });
      setLastResult(res);
      setSteamApiKey("");
      loadStatus();
      onImported();
      onNotify(
        "Steam Library Synced",
        `${res.imported_count} added · ${res.updated_count} updated`
      );
    } catch (err) {
      const msg = (err as Error).message;
      setErrorMsg(msg);
      onNotify("Steam import failed", msg, "error");
    } finally {
      setSyncingSteam(false);
    }
  };

  const handleOpenEpicLogin = async () => {
    const url = status?.epic_login_url;
    if (!url) return;
    try {
      await api.openExternalUrl(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleOpenSteamKeyPage = async () => {
    const url = "https://steamcommunity.com/dev/apikey";
    try {
      await api.openExternalUrl(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleImportEpic = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLastResult(null);
    setSyncingEpic(true);
    try {
      const res = await api.importEpic({
        auth_code: epicAuthCode.trim() || undefined,
        tag_category: tagEpicCat,
      });
      setLastResult(res);
      setEpicAuthCode("");
      loadStatus();
      onImported();
      onNotify(
        "Epic Library Synced",
        `${res.imported_count} added · ${res.updated_count} updated`
      );
    } catch (err) {
      const msg = (err as Error).message;
      setErrorMsg(msg);
      onNotify("Epic import failed", msg, "error");
    } finally {
      setSyncingEpic(false);
    }
  };

  useGamepad({
    enabled: open,
    onBack: onClose,
    onPrevFilter: () => {
      setTab("steam");
      setErrorMsg(null);
      setLastResult(null);
    },
    onNextFilter: () => {
      setTab("epic");
      setErrorMsg(null);
      setLastResult(null);
    },
    onConfirm: () => {
      if (tab === "steam" && !syncingSteam) void handleImportSteam(undefined, "auto");
    },
  });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Import Store Libraries"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#090B0F]/95 shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <div className="flex items-center gap-3">
                <CloudDownload className="h-4 w-4 text-white/80" />
                <h2 className="text-base font-normal uppercase tracking-[0.14em] text-white">
                  Import Store Libraries
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close Store Import"
                onClick={onClose}
                className="cursor-pointer rounded-full p-1 text-white/45 transition-colors hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Store Tabs */}
            <div className="flex items-center gap-6 border-b border-white/[0.07] px-6 pt-3">
              {(
                [
                  { id: "steam", label: "Steam" },
                  { id: "epic", label: "Epic Games" },
                ] as Array<{ id: StoreTab; label: string }>
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setErrorMsg(null);
                      setLastResult(null);
                    }}
                    className={`relative cursor-pointer pb-3 text-[13px] uppercase tracking-[0.14em] transition ${
                      active ? "font-normal text-white" : "font-light text-white/45 hover:text-white/85"
                    }`}
                  >
                    {item.label}
                    {active && <span className="absolute inset-x-0 bottom-0 h-[1.5px] bg-white" />}
                  </button>
                );
              })}
            </div>

            <div className="custom-scroll flex-1 overflow-y-auto p-6">
              {loadingStatus && !status ? (
                <div className="flex items-center justify-center py-10">
                  <Loader2 className="h-5 w-5 animate-spin text-white/60" />
                </div>
              ) : tab === "steam" ? (
                <form onSubmit={(e) => void handleImportSteam(e, "auto")} className="space-y-5">
                  <div className="rounded-xl border border-white/12 bg-white/[0.02] p-4 text-sm font-light leading-relaxed text-white/75">
                    <p>
                      <span className="font-normal text-white">No API key required.</span> Space
                      scans your installed Steam manifests locally
                      {status && status.steam_installed_count > 0
                        ? ` (${status.steam_installed_count} game${status.steam_installed_count === 1 ? "" : "s"} detected)`
                        : ""}{" "}
                      and checks your public Steam profile for uninstalled titles.
                    </p>
                    <p className="mt-2 text-xs text-white/50">
                      To also include uninstalled games without an API key, set Steam → Profile →
                      Edit Profile → Privacy Settings → <span className="text-white/75">Game Details</span>{" "}
                      to <span className="text-white/75">Public</span>.
                    </p>
                  </div>

                  {status && status.steam_accounts.length > 0 && (
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-[0.14em] text-white/50">
                        Detected Local Accounts
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {status.steam_accounts.map((acc) => {
                          const selected = steamId === acc.steam_id;
                          return (
                            <button
                              key={acc.steam_id}
                              type="button"
                              onClick={() => setSteamId(acc.steam_id)}
                              className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs transition ${
                                selected
                                  ? "border-white bg-white font-medium text-[#07080B]"
                                  : "border-white/15 font-light text-white/80 hover:border-white/45"
                              }`}
                            >
                              {acc.persona_name} ({acc.steam_id})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.14em] text-white/50">
                      SteamID64 (optional for local scan)
                    </span>
                    <input
                      type="text"
                      value={steamId}
                      onChange={(e) => setSteamId(e.target.value)}
                      placeholder="7656119..."
                      className="font-mono-tech w-full border-b border-white/20 bg-transparent py-2 text-[13px] font-light text-white placeholder-white/30 focus:border-white focus:outline-none"
                    />
                  </label>

                  <div className="rounded-xl border border-white/10 bg-white/[0.015]">
                    <button
                      type="button"
                      onClick={() => setShowSteamAdvanced((prev) => !prev)}
                      className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-xs uppercase tracking-[0.14em] text-white/55 hover:text-white"
                    >
                      <span className="flex items-center gap-1.5">
                        <KeyRound className="h-3.5 w-3.5" />
                        Advanced · Optional Web API Key{" "}
                        {status?.steam_api_key_configured ? "(Saved)" : ""}
                      </span>
                      {showSteamAdvanced ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {showSteamAdvanced && (
                      <div className="space-y-2.5 border-t border-white/10 px-4 py-3">
                        <div className="flex items-center justify-between gap-2 text-xs font-light text-white/50">
                          <span>
                            Only needed if your Steam profile stays private. Steam requires a
                            non-limited account ($5+ spent) and Steam Guard to issue a Web API key.
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleOpenSteamKeyPage()}
                            className="flex shrink-0 cursor-pointer items-center gap-1 text-white/75 hover:text-white"
                          >
                            <span>Get Key</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                        <input
                          type="password"
                          value={steamApiKey}
                          onChange={(e) => setSteamApiKey(e.target.value)}
                          placeholder={
                            status?.steam_api_key_configured
                              ? "Leave blank to use saved key, or paste new key"
                              : "Paste Steam Web API Key (saved locally to backend/.env)"
                          }
                          className="font-mono-tech w-full border-b border-white/20 bg-transparent py-2 text-[13px] font-light text-white placeholder-white/30 focus:border-white focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  <label className="flex cursor-pointer items-center gap-2.5 text-sm font-light text-white/80">
                    <input
                      type="checkbox"
                      checked={tagSteamCat}
                      onChange={(e) => setTagSteamCat(e.target.checked)}
                      className="accent-white"
                    />
                    <span>Tag imported games in a "Steam" category</span>
                  </label>

                  {errorMsg && <p className="text-sm text-rose-300">{errorMsg}</p>}
                  {lastResult && lastResult.store === "steam" && (
                    <div className="space-y-1.5 rounded-lg border border-white/15 bg-white/[0.04] p-3 text-sm text-white/85">
                      <p>
                        Found {lastResult.total_found} Steam games —{" "}
                        <span className="font-normal text-white">
                          {lastResult.imported_count} added
                        </span>
                        , {lastResult.updated_count} updated, {lastResult.skipped_count} already in
                        library.
                      </p>
                      {lastResult.warning && (
                        <p className="text-xs font-light text-amber-200/80">{lastResult.warning}</p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="cursor-pointer rounded-full border border-white/15 px-5 py-2 text-[13px] font-light uppercase tracking-[0.12em] text-white/75 hover:border-white/40 hover:text-white"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      disabled={syncingSteam}
                      onClick={() => void handleImportSteam(undefined, "local")}
                      className="cursor-pointer rounded-full border border-white/25 px-5 py-2 text-[13px] font-light uppercase tracking-[0.12em] text-white/85 hover:border-white/55 hover:bg-white/10 disabled:opacity-50"
                    >
                      Installed Only
                    </button>
                    <button
                      type="submit"
                      disabled={syncingSteam}
                      className="flex cursor-pointer items-center gap-2 rounded-full bg-white px-6 py-2 text-[13px] font-medium uppercase tracking-[0.12em] text-[#07080B] shadow-[0_0_24px_rgba(255,255,255,0.25)] transition hover:bg-white/95 disabled:opacity-50"
                    >
                      {syncingSteam ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>{syncingSteam ? "Syncing..." : "Sync Steam Library"}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleImportEpic} className="space-y-5">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-light leading-relaxed text-white/70">
                      Connect your Epic Games account using a one-time OAuth code to import every
                      free/claimed game in your library.
                    </p>
                    {status?.epic_connected && (
                      <span className="ml-3 flex shrink-0 items-center gap-1 rounded-full border border-white/30 bg-white/10 px-3 py-1 text-xs text-white">
                        <Check className="h-3 w-3" />
                        Connected
                      </span>
                    )}
                  </div>

                  <div className="space-y-3 rounded-xl border border-white/12 bg-white/[0.02] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs uppercase tracking-[0.14em] text-white/60">
                        Step 1 · Sign into Epic in your browser
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleOpenEpicLogin()}
                        className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/30 px-4 py-1.5 text-xs font-normal uppercase tracking-[0.12em] text-white transition hover:border-white hover:bg-white/10"
                      >
                        <span>Open Epic Login</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-xs font-light leading-relaxed text-white/45">
                      After signing in, Epic displays a small JSON snippet containing{" "}
                      <code className="font-mono-tech text-white/75">authorizationCode</code>. Copy
                      either the code or the whole JSON and paste it below.
                    </p>
                  </div>

                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.14em] text-white/50">
                      Step 2 · One-Time Authorization Code{" "}
                      {status?.epic_connected ? "(optional if already connected)" : ""}
                    </span>
                    <input
                      type="text"
                      value={epicAuthCode}
                      onChange={(e) => setEpicAuthCode(e.target.value)}
                      placeholder={
                        status?.epic_connected
                          ? "Leave blank to sync using saved Epic session, or paste new code"
                          : 'Paste authorizationCode or full {"authorizationCode": "..."} JSON'
                      }
                      className="font-mono-tech w-full border-b border-white/20 bg-transparent py-2 text-[13px] font-light text-white placeholder-white/30 focus:border-white focus:outline-none"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center gap-2.5 text-sm font-light text-white/80">
                    <input
                      type="checkbox"
                      checked={tagEpicCat}
                      onChange={(e) => setTagEpicCat(e.target.checked)}
                      className="accent-white"
                    />
                    <span>Tag imported games in an "Epic Games" category</span>
                  </label>

                  {errorMsg && <p className="text-sm text-rose-300">{errorMsg}</p>}
                  {lastResult && lastResult.store === "epic" && (
                    <div className="rounded-lg border border-white/15 bg-white/[0.04] p-3 text-sm text-white/85">
                      Found {lastResult.total_found} Epic games —{" "}
                      <span className="font-normal text-white">
                        {lastResult.imported_count} added
                      </span>
                      , {lastResult.updated_count} updated, {lastResult.skipped_count} already in
                      library.
                    </div>
                  )}

                  <div className="flex justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="cursor-pointer rounded-full border border-white/15 px-5 py-2 text-[13px] font-light uppercase tracking-[0.12em] text-white/75 hover:border-white/40 hover:text-white"
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      disabled={syncingEpic}
                      className="flex cursor-pointer items-center gap-2 rounded-full bg-white px-6 py-2 text-[13px] font-medium uppercase tracking-[0.12em] text-[#07080B] shadow-[0_0_24px_rgba(255,255,255,0.25)] transition hover:bg-white/95 disabled:opacity-50"
                    >
                      {syncingEpic ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CloudDownload className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {syncingEpic
                          ? "Importing..."
                          : status?.epic_connected && !epicAuthCode.trim()
                          ? "Sync Epic Library"
                          : "Connect & Import Epic"}
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
