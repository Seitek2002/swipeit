"use client";

import { useState } from "react";

import { type LucideIcon, Pencil, Plus, Trash2 } from "lucide-react";

import { listErrorOf, listNameError } from "@/features/wishlist-edit";

import { type WishlistSummary, useRenameWishlist } from "@/entities/wishlist";

import {
  MAX_WISHLISTS,
  WISHLIST_NAME_COUNTER_FROM,
  WISHLIST_NAME_MAX,
} from "@/shared/api";
import { cn } from "@/shared/lib/utils";
import { BottomSheet, Button, Switch, TextField, toast } from "@/shared/ui";

type Props = {
  // «Скрыть, сколько уже выбрали» открытого вишлиста (NG03: с экрана — сюда).
  hideCount: boolean;
  isMain: boolean;
  limitReached: boolean;
  // Открытый вишлист; null — шторка закрыта.
  list: null | WishlistSummary;
  lists: WishlistSummary[];
  onActivate: (list: WishlistSummary) => void;
  onClose: () => void;
  onCreate: () => void;
  onDelete: (list: WishlistSummary) => void;
  onHideCountChange: (next: boolean) => void;
};

// Настройки открытого вишлиста — ⋮ в шапке (spec-multi-wishlists §4.1):
// переименовать прямо в шторке, «сюда попадают «Хочу»», «скрыть, сколько
// уже выбрали», новый вишлист, удалить (у «Общего» строки нет).
export const WishlistSettingsSheet = ({
  hideCount,
  list,
  lists,
  isMain,
  limitReached,
  onActivate,
  onClose,
  onCreate,
  onDelete,
  onHideCountChange,
}: Props) => {
  const rename = useRenameWishlist();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  // Новое открытие (или другой вишлист) — без начатой правки.
  const [forId, setForId] = useState<null | string>(null);
  const id = list?.id ?? null;
  if (id !== forId) {
    setForId(id);
    setEditing(false);
    setError(undefined);
  }

  const startEditing = () => {
    if (!list) return;
    setName(list.name);
    setError(undefined);
    setEditing(true);
  };

  const handleSave = () => {
    if (!list || rename.isPending) return;
    const trimmed = name.trim();
    if (trimmed === list.name) {
      setEditing(false);
      return;
    }
    const invalid = listNameError(name, lists, list.id);
    setError(invalid);
    if (invalid) return;
    rename.mutate(
      { id: list.id, name: trimmed },
      {
        onSuccess: () => setEditing(false),
        onError: (failure) => {
          const shown = listErrorOf(
            failure,
            "Не получилось переименовать. Попробуй ещё раз",
          );
          setError(shown.field);
          if (shown.toast) toast(shown.toast, { tone: "error" });
        },
      },
    );
  };

  return (
    <BottomSheet
      open={list !== null}
      onClose={onClose}
      title={<span className="block truncate">{list?.name}</span>}
    >
      <div className="flex flex-col">
        {editing ? (
          <form
            className="border-line flex flex-col gap-3 border-b pb-4"
            onSubmit={(event) => {
              event.preventDefault();
              handleSave();
            }}
          >
            <TextField
              label="Название"
              maxLength={WISHLIST_NAME_MAX}
              counterFrom={WISHLIST_NAME_COUNTER_FROM}
              enterKeyHint="done"
              autoComplete="off"
              autoFocus
              value={name}
              error={error}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(undefined);
              }}
            />
            <Button type="submit" variant="paper" loading={rename.isPending}>
              Сохранить
            </Button>
          </form>
        ) : (
          <SettingsRow
            icon={Pencil}
            label="Переименовать"
            onClick={startEditing}
          />
        )}
        <div className="border-line border-b py-1">
          {/* Выключить главный нельзя — только выбрать другой (spec §4.1). */}
          <Switch
            label="Сюда попадают «Хочу» из ленты"
            checked={isMain}
            disabled={isMain}
            onChange={() => {
              if (list && !isMain) onActivate(list);
            }}
          />
          <Switch
            label="Скрыть, сколько уже выбрали"
            checked={hideCount}
            onChange={onHideCountChange}
          />
        </div>
        {limitReached ? (
          <p className="text-caption text-rose border-line flex min-h-12 items-center border-b px-1">
            Можно до {MAX_WISHLISTS} вишлистов
          </p>
        ) : (
          <SettingsRow icon={Plus} label="Новый вишлист" onClick={onCreate} />
        )}
        {list && !list.isDefault && (
          <SettingsRow
            danger
            icon={Trash2}
            label="Удалить вишлист"
            onClick={() => onDelete(list)}
          />
        )}
      </div>
    </BottomSheet>
  );
};

const SettingsRow = ({
  icon: Icon,
  label,
  danger,
  onClick,
}: {
  danger?: boolean;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    className={cn(
      "border-line flex h-12 items-center gap-3.5 border-b px-1 text-left text-[16px] leading-[22px] font-medium last:border-b-0",
      danger ? "text-pomegranate" : "text-paper",
    )}
  >
    <Icon
      aria-hidden
      size={20}
      strokeWidth={1.75}
      className={danger ? "text-pomegranate" : "text-rose"}
    />
    {label}
  </button>
);
