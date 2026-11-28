"use client";

import { useState } from "react";

import { Plus, Tag } from "lucide-react";

import { imageForChoice, useProduct } from "@/entities/product";
import {
  type Wishlist,
  type WishlistCover,
  type WishlistItem,
  useActiveWishlist,
  useWishlistsItems,
} from "@/entities/wishlist";

import { withBasePath } from "@/shared/lib/base-path";
import { useCustomImageUrl } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";
import { BottomSheet } from "@/shared/ui";

import { PICK_TITLES, type PickMode, pickRowsOf } from "../list-pick";
import { type WishlistTarget, useCopyItem, useMoveItem } from "../model";
import { WishlistCreateSheet } from "./WishlistCreateSheet";

export type WishlistPick = {
  // Открытый вишлист — на случай старых данных без item.wishlistId: где
  // желание лежит, того в списке нет.
  fromId?: string;
  item: WishlistItem;
  mode: PickMode;
};

// Шторка уезжает 220 мс (DESIGN.md §6 sheet) — следующая после неё.
const SHEET_EXIT_MS = 230;

// Обложка строки 40 px: первое фото вишлиста, иначе пустая бирка.
const ListCover = ({ cover }: { cover?: WishlistCover }) => {
  const { data: product } = useProduct(cover?.productId);
  const customImage = useCustomImageUrl(cover?.imageKey);
  const image = product ? imageForChoice(product) : undefined;
  const src = cover?.productId
    ? image
      ? withBasePath(image.src)
      : null
    : customImage;
  return (
    <span className="bg-paper-2 grid size-10 flex-none place-items-center overflow-hidden rounded-[10px]">
      {src ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <Tag
          aria-hidden
          size={18}
          strokeWidth={1.75}
          className="text-ink-soft"
        />
      )}
    </span>
  );
};

// «Переместить в…» / «Скопировать в…» (spec-multi-wishlists §4.2): другие
// вишлисты с обложкой и числом, где подарок уже есть — «Уже есть»; последней
// строкой «+ Новый вишлист»: создаём (не главным, решение В7) и сразу кладём
// туда. Тосты с «Отменить» — у мутаций (useMoveItem, useCopyItem).
export const WishlistPickSheet = ({
  pick,
  onClose,
}: {
  onClose: () => void;
  pick: null | WishlistPick;
}) => {
  const { canCreate, lists } = useActiveWishlist();
  const moveItem = useMoveItem();
  const copyItem = useCopyItem();
  // Для «+ Новый вишлист»: шторка выбора уже закрыта, а желание нужно.
  const [creating, setCreating] = useState<null | WishlistPick>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const fromId = pick ? (pick.item.wishlistId ?? pick.fromId) : undefined;
  const otherIds = lists.map((list) => list.id).filter((id) => id !== fromId);
  const itemsById = useWishlistsItems(otherIds, pick !== null);
  const rows = pick
    ? pickRowsOf({
        fromId,
        item: pick.item,
        itemsOf: (id) => itemsById.get(id),
        lists,
        mode: pick.mode,
      })
    : [];

  const run = ({ item, mode }: WishlistPick, to: WishlistTarget) => {
    if (mode === "move") moveItem.mutate({ item, to });
    else copyItem.mutate({ item, to });
  };

  const handlePick = (to: WishlistTarget) => {
    if (!pick) return;
    onClose();
    run(pick, to);
  };

  const handleCreate = () => {
    if (!pick) return;
    setCreating(pick);
    onClose();
    setTimeout(() => setCreateOpen(true), SHEET_EXIT_MS);
  };

  const handleCreated = (list: Wishlist) => {
    if (creating) run(creating, { id: list.id, name: list.name });
  };

  return (
    <>
      <BottomSheet
        open={pick !== null}
        onClose={onClose}
        title={pick ? PICK_TITLES[pick.mode] : undefined}
      >
        <ul className="flex flex-col">
          {rows.map(({ list, caption, alreadyThere, disabled }) => (
            <li key={list.id} className="border-line border-b last:border-b-0">
              <button
                type="button"
                disabled={disabled}
                onClick={() => handlePick({ id: list.id, name: list.name })}
                className={cn(
                  "flex h-14 w-full items-center gap-3 px-1 text-left",
                  alreadyThere && "opacity-55",
                )}
              >
                <ListCover cover={list.cover[0]} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-paper truncate text-[16px] leading-[22px] font-medium">
                    {list.name}
                  </span>
                  <span className="text-caption text-rose">{caption}</span>
                </span>
              </button>
            </li>
          ))}
          {canCreate && (
            <li>
              <button
                type="button"
                onClick={handleCreate}
                className="text-rose flex h-14 w-full items-center gap-3 px-1 text-left text-[16px] leading-[22px] font-semibold"
              >
                <span className="grid size-10 flex-none place-items-center rounded-[10px] border-[1.5px] border-dashed border-[rgb(255_241_243/0.28)]">
                  <Plus aria-hidden size={20} strokeWidth={1.75} />
                </span>
                Новый вишлист
              </button>
            </li>
          )}
        </ul>
      </BottomSheet>
      <WishlistCreateSheet
        open={createOpen}
        // Из «Переместить / Скопировать» новый не главный (решение В7):
        // человек кладёт туда один подарок.
        makeActive={false}
        onClose={() => {
          setCreateOpen(false);
          setCreating(null);
        }}
        onCreated={handleCreated}
      />
    </>
  );
};
