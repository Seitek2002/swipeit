"use client";

import { type KeyboardEvent, useEffect, useRef } from "react";

import { Heart, Plus } from "lucide-react";
import { useReducedMotion } from "motion/react";

import type { WishlistSummary } from "@/entities/wishlist";

import { cn } from "@/shared/lib/utils";

import { listChipLabel } from "../model";

type Props = {
  activeId?: string;
  canCreate: boolean;
  lists: WishlistSummary[];
  onCreate: () => void;
  // Касание чипа: вишлист грузим заранее, пока палец не оторвался.
  onPrefetch: (id: string) => void;
  onSelect: (id: string) => void;
  openId?: string;
  panelId: string;
  tabId: (id: string) => string;
};

// Ряд вишлистов (spec-multi-wishlists §4.1): чипы DESIGN.md §7 Chip, как
// фильтр-чипы библиотеки Spotify. Выбранный — «Бумага» и «Чернила», у
// главного слева сердце. Ряд — tablist, список под ним — tabpanel.
export const WishlistTabs = ({
  lists,
  activeId,
  openId,
  canCreate,
  panelId,
  tabId,
  onSelect,
  onPrefetch,
  onCreate,
}: Props) => {
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const reduceMotion = useReducedMotion();

  // Выбранный чип — в видимой области ряда (длинный ряд на 360 px).
  useEffect(() => {
    if (!openId) return;
    refs.current.get(openId)?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "nearest",
      inline: "nearest",
    });
  }, [openId, reduceMotion]);

  // Стрелки, Home и End — по шаблону ARIA tabs: выбор следует за фокусом.
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = lists.findIndex((list) => list.id === openId);
    const last = lists.length - 1;
    const next =
      event.key === "ArrowRight"
        ? Math.min(last, index + 1)
        : event.key === "ArrowLeft"
          ? Math.max(0, index - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    const list = next === null ? undefined : lists[next];
    if (!list) return;
    event.preventDefault();
    refs.current.get(list.id)?.focus();
    if (list.id !== openId) onSelect(list.id);
  };

  return (
    <div className="no-scrollbar flex scroll-px-5 items-center gap-2 overflow-x-auto px-5 py-1">
      <div
        role="tablist"
        aria-label="Вишлисты"
        className="flex flex-none gap-2"
        onKeyDown={handleKeyDown}
      >
        {lists.map((list) => {
          const selected = list.id === openId;
          const isMain = list.id === activeId;
          return (
            <button
              key={list.id}
              ref={(node) => {
                if (node) refs.current.set(list.id, node);
                else refs.current.delete(list.id);
              }}
              id={tabId(list.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={selected ? panelId : undefined}
              aria-label={listChipLabel(list, isMain)}
              tabIndex={selected ? 0 : -1}
              onPointerDown={() => onPrefetch(list.id)}
              onClick={() => {
                if (!selected) onSelect(list.id);
              }}
              className={cn(
                "rounded-chip ease-out-soft relative inline-flex h-9 max-w-40 flex-none items-center gap-1.5 px-3.5 text-[14px] leading-none font-medium whitespace-nowrap transition-[background-color,color] duration-200 before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']",
                selected ? "bg-paper text-ink" : "bg-velvet-3 text-paper",
              )}
            >
              {isMain && (
                <Heart
                  aria-hidden
                  size={14}
                  strokeWidth={1.75}
                  fill="currentColor"
                  // Мандарин текстом на бумаге нельзя (DESIGN.md §2).
                  className={cn(
                    "flex-none",
                    selected ? "text-mandarin-ink" : "text-mandarin",
                  )}
                />
              )}
              <span className="min-w-0 truncate">{list.name}</span>
              <span
                className={cn(
                  "flex-none tabular-nums",
                  selected ? "text-ink-soft" : "text-rose",
                )}
              >
                {list.activeCount}
              </span>
            </button>
          );
        })}
      </div>
      {canCreate && <NewListChip onCreate={onCreate} />}
    </div>
  );
};

// Пунктирный чип «+ Новый вишлист»: в конце ряда, а при одном вишлисте —
// один под заголовком (решение владельца по В1, NG03).
export const NewListChip = ({
  className,
  onCreate,
}: {
  className?: string;
  onCreate: () => void;
}) => (
  <button
    type="button"
    onClick={onCreate}
    className={cn(
      "rounded-chip text-rose relative inline-flex h-9 flex-none items-center gap-1.5 border-[1.5px] border-dashed border-[rgb(255_241_243/0.28)] px-3.5 text-[14px] leading-none font-medium whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']",
      className,
    )}
  >
    <Plus aria-hidden size={16} strokeWidth={1.75} />
    Новый вишлист
  </button>
);
