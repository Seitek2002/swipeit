"use client";

import { Check, Plus } from "lucide-react";

import { ListCover, type useActiveWishlist } from "@/entities/wishlist";

import { pluralize } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { BottomSheet } from "@/shared/ui";

const WISHES = ["желание", "желания", "желаний"] as const;

type Props = {
  onChoose: (id: string, name: string) => void;
  onClose: () => void;
  onCreate: () => void;
  open: boolean;
  state: ReturnType<typeof useActiveWishlist>;
};

// Шторка «Куда попадают «Хочу»» (spec-multi-wishlists §4.3) — отдельным
// модулем, грузится лениво (T31, lazy-sheets.ts): до нажатия на плашку она
// не нужна.
export const WishTargetSheet = ({
  open,
  state,
  onClose,
  onChoose,
  onCreate,
}: Props) => (
  <BottomSheet open={open} onClose={onClose} title="Куда попадают «Хочу»">
    <div
      role="radiogroup"
      aria-label="Куда попадают «Хочу»"
      className="flex flex-col"
    >
      {state.lists.map((list) => {
        const selected = list.id === state.activeId;
        return (
          <button
            key={list.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChoose(list.id, list.name)}
            className="border-line flex h-14 w-full items-center gap-3 border-b px-1 text-left"
          >
            <ListCover cover={list.cover[0]} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-paper truncate text-[16px] leading-[22px] font-medium">
                {list.name}
              </span>
              <span className="text-caption text-rose">
                {pluralize(list.activeCount, WISHES)}
              </span>
            </span>
            {/* Радио: выбранный — бумажный круг с галочкой. */}
            <span
              aria-hidden
              className={cn(
                "grid size-6 flex-none place-items-center rounded-full",
                selected
                  ? "bg-paper text-ink"
                  : "border-[1.5px] border-[rgb(255_241_243/0.4)]",
              )}
            >
              {selected && <Check size={16} strokeWidth={2.4} />}
            </span>
          </button>
        );
      })}
    </div>
    {state.canCreate && (
      <button
        type="button"
        onClick={onCreate}
        className="text-rose flex h-14 w-full items-center gap-3 px-1 text-left text-[16px] leading-[22px] font-semibold"
      >
        <span className="grid size-10 flex-none place-items-center rounded-[10px] border-[1.5px] border-dashed border-[rgb(255_241_243/0.28)]">
          <Plus aria-hidden size={20} strokeWidth={1.75} />
        </span>
        Новый вишлист
      </button>
    )}
  </BottomSheet>
);
