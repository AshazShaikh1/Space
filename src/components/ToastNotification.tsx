import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check } from "lucide-react";

export interface ToastItem {
  id: number;
  title: string;
  subtitle?: string;
  variant?: "success" | "error";
}

interface ToastNotificationProps {
  toast: ToastItem | null;
}

export function ToastNotification({ toast }: ToastNotificationProps) {
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-8 top-6 z-50 md:right-14">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className={`flex items-start gap-3 rounded-lg border bg-[#0B0D12]/90 px-4 py-2.5 backdrop-blur-md shadow-2xl ${
              toast.variant === "error" ? "border-rose-400/35" : "border-white/15"
            }`}
          >
            {toast.variant === "error" ? (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
            ) : (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white" />
            )}
            <div>
              <p className="text-sm font-normal tracking-wide text-white">{toast.title}</p>
              {toast.subtitle && (
                <p className="font-mono-tech mt-0.5 text-xs font-light text-white/60">
                  {toast.subtitle}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
