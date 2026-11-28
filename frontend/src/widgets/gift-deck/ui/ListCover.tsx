"use client";

import { Tag } from "lucide-react";

import { imageForChoice, useProduct } from "@/entities/product";
import type { WishlistCover } from "@/entities/wishlist";

import { withBasePath } from "@/shared/lib/base-path";
import { useCustomImageUrl } from "@/shared/lib/dom";

// Обложка строки вишлиста 40 px (spec-multi-wishlists §4.2, §4.3): первое
// фото вишлиста, иначе пустая бирка в линию.
export const ListCover = ({ cover }: { cover?: WishlistCover }) => {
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
