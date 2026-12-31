"use client";

import { Menu } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function MobileAdminMenu({
  active,
  children,
}: {
  active: boolean;
  children: React.ReactNode;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const panel = menu.current;
    if (!open || !panel) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !panel?.contains(event.target)) {
        panel?.removeAttribute("open");
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && panel) {
        panel.open = false;
        panel.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <details ref={menu} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary
        className={`flex cursor-pointer list-none flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium [&::-webkit-details-marker]:hidden ${active || open ? "text-indigo-600" : "text-slate-500"}`}
      >
        <Menu className="h-5 w-5" aria-hidden />
        管理
      </summary>
      <div
        className="absolute inset-x-2 bottom-full mb-2 grid max-h-[70dvh] grid-cols-2 gap-1 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-lg"
        onClick={event => {
          if (event.target instanceof Element && event.target.closest("a") && menu.current) {
            menu.current.open = false;
          }
        }}
      >
        {children}
      </div>
    </details>
  );
}
