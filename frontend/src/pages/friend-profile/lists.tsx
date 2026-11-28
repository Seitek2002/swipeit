"use client";

import { useEffect, useRef } from "react";

import { useReducedMotion } from "motion/react";

import type { FriendWishlistSummary } from "@/entities/wishlist";

import { pluralize } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";

type Props = {
  lists: FriendWishlistSummary[];
  // Касание чипа: вишлист грузим заранее, пока палец не оторвался.
  onPrefetch: (id: string) => void;
  onSelect: (id: string) => void;
  openId?: string;
};

// Ряд вишлистов друга (spec-multi-wishlists §4.9): те же чипы, что на «Моём
// вишлисте» (§4.1), но без «+ Новый вишлист», без ⋮ и без сердца главного —
// какой вишлист у друга главный, не видно. Ряд стоит внутри шапки вишлиста,
// который он переключает, поэтому это группа кнопок-переключателей, как
// чипы бюджета ниже, а не tablist.
export const FriendWishlistTabs = ({
  lists,
  openId,
  onSelect,
  onPrefetch,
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

  return (
    // Ряд во всю ширину экрана: чипы уезжают под край, а не обрезаются
    // отступом шапки.
    <div
      role="group"
      aria-label="Вишлисты"
      className="no-scrollbar -mx-5 flex scroll-px-5 gap-2 overflow-x-auto px-5 py-1"
    >
      {lists.map((list) => {
        const selected = list.id === openId;
        return (
          <button
            key={list.id}
            ref={(node) => {
              if (node) refs.current.set(list.id, node);
              else refs.current.delete(list.id);
            }}
            type="button"
            aria-pressed={selected}
            // Видимое название обрезается многоточием, здесь — полное.
            aria-label={`${list.name}, ${pluralize(list.activeCount, ["желание", "желания", "желаний"])}`}
            onPointerDown={() => onPrefetch(list.id)}
            onClick={() => {
              if (!selected) onSelect(list.id);
            }}
            className={cn(
              "rounded-chip ease-out-soft relative inline-flex h-9 max-w-40 flex-none items-center gap-1.5 px-3.5 text-[14px] leading-none font-medium whitespace-nowrap transition-[background-color,color] duration-200 before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']",
              selected ? "bg-paper text-ink" : "bg-velvet-3 text-paper",
            )}
          >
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
  );
};
