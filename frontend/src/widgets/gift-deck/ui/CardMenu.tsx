"use client";

import { type MouseEvent, type PointerEvent, useState } from "react";

import {
  ChevronLeft,
  Link,
  ListPlus,
  type LucideIcon,
  MoreVertical,
  Plus,
} from "lucide-react";

import { type Product, imageForChoice } from "@/entities/product";
import type { WishlistSummary } from "@/entities/wishlist";

import { withBasePath } from "@/shared/lib/base-path";
import { pluralize } from "@/shared/lib/format";
import { BottomSheet } from "@/shared/ui";

import type { CardMenu } from "../model";
import { ListCover } from "./ListCover";

const WISHES = ["желание", "желания", "желаний"] as const;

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

type SheetProps = {
  menu: CardMenu;
  onClose: () => void;
  onCopy: (product: Product) => void;
  onCreate: (product: Product) => void;
  onSend: (product: Product, list: WishlistSummary) => void;
  // Карточка, чьё меню открыто; null — шторка закрыта.
  product: null | Product;
};

// Шторка «Ещё действия» (spec §4.4): мини-шапка товара, «В „…“» по вишлисту,
// «В другой вишлист…» (остальные — тут же, вторым видом), «В новый
// вишлист…», «Скопировать ссылку на магазин».
export const CardMenuSheet = ({
  product,
  menu,
  onClose,
  onSend,
  onCreate,
  onCopy,
}: SheetProps) => {
  const [view, setView] = useState<"main" | "more">("main");
  // Каждое открытие — с главного вида.
  const [openedFor, setOpenedFor] = useState<null | string>(null);
  const openId = product?.id ?? null;
  if (openId !== openedFor) {
    setOpenedFor(openId);
    setView("main");
  }

  const image = product ? imageForChoice(product) : undefined;
  const more = view === "more";

  return (
    <BottomSheet
      open={product !== null}
      onClose={onClose}
      headerStart={
        more ? (
          <button
            type="button"
            aria-label="Назад"
            onClick={() => setView("main")}
            className="text-paper -ml-2 grid size-11 flex-none place-items-center rounded-full"
          >
            <ChevronLeft aria-hidden size={24} strokeWidth={1.75} />
          </button>
        ) : image ? (
          <span className="mr-2 size-10 flex-none overflow-hidden rounded-[10px] bg-white">
            <img
              src={withBasePath(image.src)}
              alt=""
              className="size-full object-contain"
            />
          </span>
        ) : undefined
      }
      title={
        <span className="block truncate text-[17px] leading-[22px] font-semibold">
          {more ? "В другой вишлист" : product?.title}
        </span>
      }
    >
      {product && more && (
        <ul className="flex flex-col">
          {menu.more.map((list) => (
            <li key={list.id} className="border-line border-b last:border-b-0">
              <button
                type="button"
                onClick={() => onSend(product, list)}
                className="flex h-14 w-full items-center gap-3 px-1 text-left"
              >
                <ListCover cover={list.cover[0]} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-paper truncate text-[16px] leading-[22px] font-medium">
                    {list.name}
                  </span>
                  <span className="text-caption text-rose">
                    {pluralize(list.activeCount, WISHES)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {product && !more && (
        <div className="flex flex-col">
          {menu.targets.map((list) => (
            <MenuRow
              key={list.id}
              icon={ListPlus}
              label={`В „${list.name}“`}
              onClick={() => onSend(product, list)}
            />
          ))}
          {menu.more.length > 0 && (
            <MenuRow
              icon={ListPlus}
              label="В другой вишлист…"
              onClick={() => setView("more")}
            />
          )}
          {menu.canCreate && (
            <MenuRow
              icon={Plus}
              label="В новый вишлист…"
              onClick={() => onCreate(product)}
            />
          )}
          {menu.canCopy && (
            <MenuRow
              icon={Link}
              label="Скопировать ссылку на магазин"
              onClick={() => onCopy(product)}
            />
          )}
        </div>
      )}
    </BottomSheet>
  );
};

const MenuRow = ({
  icon: Icon,
  label,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    className="border-line text-paper flex h-12 min-w-0 items-center gap-3.5 border-b px-1 text-left text-[16px] leading-[22px] font-medium last:border-b-0"
  >
    <Icon
      aria-hidden
      size={20}
      strokeWidth={1.75}
      className="text-rose flex-none"
    />
    <span className="min-w-0 truncate">{label}</span>
  </button>
);
