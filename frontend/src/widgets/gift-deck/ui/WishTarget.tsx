"use client";

import { useEffect, useRef, useState } from "react";

import { ChevronDown, Heart } from "lucide-react";

import { useActivateWishlist, useActiveWishlist } from "@/entities/wishlist";

import { cn } from "@/shared/lib/utils";
import { toast } from "@/shared/ui";

import { activatedToast, targetPillLabel } from "../model";
import { WishTargetSheet, WishlistCreateSheet } from "./lazy-sheets";

// Шторка уезжает 220 мс (DESIGN.md §6 sheet) — следующая после неё.
const SHEET_EXIT_MS = 230;

// Плашка «куда летят «Хочу»» над колодой (spec-multi-wishlists §4.3): только
// при двух и больше вишлистах. pill — первым чипом ряда фильтров,
// compactPill — в ряд ленты прогресса или на её место (UX-аудит WL07),
// sheets — рядом с колодой (шторки в портале).
export const useWishTargetBanner = () => {
  const state = useActiveWishlist();
  const activate = useActivateWishlist();
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const active = state.hasMany ? state.active : undefined;

  const choose = (id: string, name: string) => {
    setOpen(false);
    if (id === state.activeId) return;
    activate.mutate(id, {
      onSuccess: () => toast(activatedToast(name)),
      onError: () =>
        toast("Не получилось. Попробуй ещё раз", { tone: "error" }),
    });
  };

  const startCreate = () => {
    setOpen(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCreateOpen(true), SHEET_EXIT_MS);
  };

  // compact — в ряду ленты прогресса (30 px, UX-аудит WL07); зона нажатия
  // всё равно 44 px — за счёт before.
  const renderPill = (compact: boolean) =>
    active ? (
      <button
        type="button"
        aria-label={targetPillLabel(active.name)}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          "bg-velvet-2 border-line text-paper rounded-chip relative inline-flex flex-none items-center gap-1.5 border pr-2.5 pl-3 text-[14px] leading-none font-medium whitespace-nowrap before:absolute before:inset-x-0 before:content-['']",
          compact
            ? "h-[30px] text-[13px] before:-inset-y-[7px]"
            : "h-9 before:-inset-y-1",
        )}
      >
        <Heart
          aria-hidden
          size={14}
          strokeWidth={1.75}
          fill="currentColor"
          className="text-mandarin flex-none"
        />
        <span
          className={cn(
            "truncate",
            compact ? "max-w-[120px]" : "max-w-[140px]",
          )}
        >
          {active.name}
        </span>
        <ChevronDown
          aria-hidden
          size={16}
          strokeWidth={1.75}
          className="text-rose flex-none"
        />
      </button>
    ) : null;
  const pill = renderPill(false);
  const compactPill = renderPill(true);

  const sheets = state.enabled ? (
    <>
      <WishTargetSheet
        open={open && state.hasMany}
        state={state}
        onClose={() => setOpen(false)}
        onChoose={choose}
        onCreate={startCreate}
      />
      <WishlistCreateSheet
        open={createOpen}
        // Из плашки над колодой новый — сразу главный (решение В7): ради
        // этого её и открыли.
        makeActive
        onClose={() => setCreateOpen(false)}
      />
    </>
  ) : null;

  return { compactPill, pill, sheets };
};
