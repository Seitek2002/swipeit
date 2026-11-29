"use client";

import { useState } from "react";

import { useMe } from "@/entities/user";
import {
  type Wishlist,
  useCreateWishlist,
  useWishlists,
} from "@/entities/wishlist";

import { WISHLIST_NAME_COUNTER_FROM, WISHLIST_NAME_MAX } from "@/shared/api";
import {
  BottomSheet,
  Button,
  Chip,
  Switch,
  TextField,
  toast,
} from "@/shared/ui";

import {
  createdToast,
  hintsFor,
  listErrorOf,
  listNameError,
  occasionForName,
} from "../list-form";

type Props = {
  // Переключатель «Пусть „Хочу“ из ленты попадают сюда» при открытии: с
  // экрана вишлиста и из плашки над колодой — включён, из меню карточки и
  // «Переместить / Скопировать» — выключен (решение владельца В7).
  makeActive: boolean;
  onClose: () => void;
  // Вишлист создан: экран открывает его (или кладёт туда подарок).
  onCreated?: (list: Wishlist, madeMain: boolean) => void;
  open: boolean;
};

// Шторка «Новый вишлист» (spec-multi-wishlists §4.1): чипы-подсказки,
// название, «сделать главным». Ошибки (повтор, лимит) — под полем,
// введённое не теряется.
export const WishlistCreateSheet = ({
  open,
  makeActive,
  onClose,
  onCreated,
}: Props) => {
  const lists = useWishlists().data?.lists ?? [];
  const birthdayKnown = Boolean(useMe().data?.birthday);
  const create = useCreateWishlist();
  const [name, setName] = useState("");
  const [main, setMain] = useState(makeActive);
  const [error, setError] = useState<string>();

  // Каждое открытие — с чистого листа и с умолчанием переключателя.
  const [openedFor, setOpenedFor] = useState(false);
  if (open !== openedFor) {
    setOpenedFor(open);
    if (open) {
      setName("");
      setMain(makeActive);
      setError(undefined);
    }
  }

  const hints = hintsFor(lists);

  const handleSubmit = () => {
    if (create.isPending) return;
    const invalid = listNameError(name, lists);
    setError(invalid);
    if (invalid) return;
    const trimmed = name.trim();
    const occasion = occasionForName(trimmed, { birthdayKnown });
    create.mutate(
      {
        name: trimmed,
        ...(occasion ? { occasion } : {}),
        makeActive: main,
      },
      {
        onSuccess: (list) => {
          toast(createdToast(list.name, main));
          onCreated?.(list, main);
          onClose();
        },
        onError: (failure) => {
          const shown = listErrorOf(
            failure,
            "Не получилось создать вишлист. Попробуй ещё раз",
          );
          setError(shown.field);
          if (shown.toast) toast(shown.toast, { tone: "error" });
        },
      },
    );
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Новый вишлист"
      footer={
        <Button size="lg" loading={create.isPending} onClick={handleSubmit}>
          Создать вишлист
        </Button>
      }
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          handleSubmit();
        }}
      >
        {hints.length > 0 && (
          <div
            role="group"
            aria-label="Подсказки названия"
            className="flex flex-wrap gap-2"
          >
            {hints.map((hint) => (
              <Chip
                key={hint.name}
                selected={name.trim() === hint.name}
                onClick={() => {
                  setName(hint.name);
                  setError(undefined);
                }}
              >
                {hint.name}
              </Chip>
            ))}
          </div>
        )}
        <TextField
          label="Название"
          placeholder="Например, Новоселье"
          maxLength={WISHLIST_NAME_MAX}
          counterFrom={WISHLIST_NAME_COUNTER_FROM}
          enterKeyHint="done"
          autoComplete="off"
          value={name}
          error={error}
          onChange={(event) => {
            setName(event.target.value);
            if (error) setError(undefined);
          }}
        />
        <Switch
          label="Пусть «Хочу» из ленты попадают сюда"
          checked={main}
          onChange={setMain}
        />
      </form>
    </BottomSheet>
  );
};
