"use client";

import type { MouseEvent, PointerEvent } from "react";

import { MoreVertical } from "lucide-react";

// Ни тап, ни начало жеста с кнопки не достаются карточке: правая половина
// фото — зона «Следующее фото», а вся карточка — свайп (spec §4.4).
const stop = (event: MouseEvent | PointerEvent) => event.stopPropagation();

// Кнопка ⋮ на фото карточки (spec-multi-wishlists §4.4): справа сверху, под
// полосками фото, круг стекла.
export const CardMenuButton = ({
  title,
  disabled,
  onOpen,
}: {
  disabled?: boolean;
  onOpen: () => void;
  title: string;
}) => (
  <button
    type="button"
    aria-label={`Ещё действия: ${title}`}
    aria-haspopup="dialog"
    disabled={disabled}
    data-swipe-ignore
    onPointerDown={stop}
    onClick={(event) => {
      stop(event);
      onOpen();
    }}
    className="text-paper absolute top-5 right-3 z-[2] grid size-11 place-items-center rounded-full bg-[rgb(42_16_36/0.38)] backdrop-blur-[12px] transition-transform duration-[120ms] active:scale-[0.94] disabled:opacity-40"
  >
    <MoreVertical aria-hidden size={20} strokeWidth={2} />
  </button>
);
