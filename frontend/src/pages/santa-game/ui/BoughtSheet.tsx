"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";

import {
  type Product,
  useProduct,
  useRemovedProductIds,
} from "@/entities/product";
import type { SantaView, SantaWardItem } from "@/entities/santa-game";

import { isApiError, santaKeys, setSantaBought } from "@/shared/api";
import { formatPrice } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { BottomSheet, Button, toast } from "@/shared/ui";

import {
  type BoughtChoice,
  type BoughtState,
  boughtSheetCopy,
  boughtStateOf,
  boughtToast,
  currentBought,
  currentIdea,
  needsDeferredBought,
  sameBought,
} from "../model/bought";
import { REMOVE_UNDO_MS } from "../model/member-actions";
import { wardIdeasRule, wardProductIds } from "../model/ward";
import { useSantaIdeas } from "./use-santa-ideas";

const onSaveError = (error: Error) =>
  toast(isApiError(error) ? error.message : "Не получилось сохранить", {
    tone: "error",
  });

// Смена покупки, которую сервер не сможет отменить (auto-tasks-ux-8 OS06):
// прежняя покупка не из вишлиста, выбранного подопечным сейчас. Экран
// меняется сразу (withPendingBought), а запрос уходит через 7 с — пока его
// нет, «Отменить» просто ничего не шлёт. Ушёл с экрана или свернул вкладку
// — запрос уходит сразу, как у «Убрать» (OR06).
export type PendingBought = {
  pending: BoughtState | null;
  start: (state: BoughtState, toastText: string) => void;
};

export const usePendingBought = (gameId: string): PendingBought => {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<BoughtState | null>(null);
  const waiting = useRef<{
    state: BoughtState;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const flush = useCallback(async () => {
    const current = waiting.current;
    if (!current) return;
    clearTimeout(current.timer);
    waiting.current = null;
    try {
      const next = await setSantaBought(
        gameId,
        current.state.bought,
        current.state.itemKey ?? undefined,
        current.state.ideaId ?? undefined,
      );
      queryClient.setQueryData(santaKeys.detail(gameId), next);
      void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
    } catch (error) {
      // Не получилось — покупка на экране прежняя, тост говорит почему.
      onSaveError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      setPending((state) => (state === current.state ? null : state));
    }
  }, [gameId, queryClient]);

  const undo = useCallback((state: BoughtState) => {
    const current = waiting.current;
    // Время уже вышло — запрос ушёл, возвращать нечего.
    if (current?.state !== state) return;
    clearTimeout(current.timer);
    waiting.current = null;
    setPending(null);
    toast("Вернули как было");
  }, []);

  const start = useCallback(
    (state: BoughtState, toastText: string) => {
      void flush();
      waiting.current = {
        state,
        timer: setTimeout(() => void flush(), REMOVE_UNDO_MS),
      };
      setPending(state);
      toast(toastText, {
        action: { label: "Отменить", onClick: () => undo(state) },
        duration: REMOVE_UNDO_MS,
      });
    },
    [flush, undo],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onHide);
      void flush();
    };
  }, [flush]);

  return { pending, start };
};

// Строка выбора: название, цена, галочка у текущего.
const OptionRow = ({
  current,
  disabled,
  onPick,
  price,
  title,
}: {
  current: boolean;
  disabled: boolean;
  onPick: () => void;
  price: null | string;
  title: string;
}) => (
  <li>
    <button
      type="button"
      disabled={disabled}
      aria-pressed={current}
      onClick={onPick}
      className="border-line flex min-h-14 w-full items-center gap-3 border-b py-2 text-left"
    >
      <span
        className={cn(
          "text-body min-w-0 flex-1 font-semibold",
          current ? "text-mint" : "text-paper",
        )}
      >
        {title}
      </span>
      {price && (
        <span className="text-caption text-rose flex-none">{price}</span>
      )}
      {current && (
        <Check
          aria-hidden
          size={18}
          strokeWidth={2.25}
          className="text-mint flex-none"
        />
      )}
    </button>
  </li>
);

// Название желания: товар — из каталога, своё — как подписал владелец.
const Option = ({
  item,
  current,
  onPick,
  disabled,
}: {
  current: boolean;
  disabled: boolean;
  item: SantaWardItem;
  onPick: (title: string) => void;
}) => {
  const { data: product } = useProduct(item.productId);
  const title = product?.title ?? item.custom?.title ?? "…";
  return (
    <OptionRow
      title={title}
      price={
        item.priceMin === null
          ? null
          : formatPrice(item.priceMin, item.priceMax)
      }
      current={current}
      disabled={disabled}
      onPick={() => onPick(title)}
    />
  );
};

// Купленная идея, которой сейчас нет среди идей (подопечный добавил её в
// вишлист или набрал три желания в бюджете, T32), — отдельной строкой: её и
// меняем.
const BoughtIdeaOption = ({
  productId,
  disabled,
  onPick,
}: {
  disabled: boolean;
  onPick: (title: string) => void;
  productId: string;
}) => {
  const { data: product } = useProduct(productId);
  const title = product?.title ?? "…";
  return (
    <OptionRow
      title={title}
      price={product ? formatPrice(product.priceMin, product.priceMax) : null}
      current
      disabled={disabled}
      onPick={() => onPick(title)}
    />
  );
};

// «Что купил?» (UX-аудит X02): выбранное желание бронируется обычной бронью
// — у гостей и других Сант оно занято, и два одинаковых подарка не выйдет.
// «Другое» — купил не из вишлиста: просто отметка. Открыта по «Изменить»
// (Y05) — текущий выбор отмечен галочкой, внизу «Подарка ещё нет — снять
// отметку»: промахнулся по строке — бронь не держит чужое желание до
// повода. В бюджете меньше трёх желаний (T30, 3.15; T32 — то же правило,
// что у письма) — «Что подаришь?»: желания подопечного, «Идеи до 2 000 сом»
// и в конце «Другое».
const BoughtSheet = ({
  open,
  items,
  ideas,
  budget,
  current,
  idea,
  pending,
  wishes,
  onClose,
  onPick,
  onUnmark,
}: {
  budget: number;
  // Что отмечено сейчас: ключ желания, null — «Другое», undefined — ещё не
  // отмечено.
  current: null | string | undefined;
  // Отмеченная идея из письма (при «Другое»); null — не идея.
  idea: null | string;
  // Идеи из письма — по правилу письма (wardIdeasRule); пусто — не нужны.
  ideas: readonly Product[];
  items: readonly SantaWardItem[];
  onClose: () => void;
  onPick: (choice: BoughtChoice) => void;
  onUnmark: () => void;
  open: boolean;
  pending: boolean;
  // В вишлисте подопечного есть желания (без купленного не из него).
  wishes: boolean;
}) => {
  // Своё (reservedByMe) — в списке, даже если дороже бюджета: его и меняем.
  const choices = items.filter(
    (item) => item.reservedByMe || (!item.reserved && !item.overBudget),
  );
  const marked = current !== undefined;
  // Купленная идея не среди идей — своей строкой (BoughtIdeaOption).
  const ideaElsewhere =
    idea !== null && !ideas.some((product) => product.id === idea);
  const showIdeas = ideas.length > 0 || ideaElsewhere;
  const copy = boughtSheetCopy({ ideas: showIdeas, wishes });
  // «Другое» отмечено, если отмечено «Другое» и это не идея.
  const other = current === null && idea === null;
  const pickIdea = (productId: string, title: string) =>
    onPick({ itemKey: null, title, ideaId: productId });
  return (
    <BottomSheet open={open} onClose={onClose} title={copy.title}>
      {copy.caption && (
        <p className="text-caption text-rose mb-2">{copy.caption}</p>
      )}
      <ul>
        {choices.map((item) => (
          <Option
            key={item.key}
            item={item}
            current={current === item.key}
            disabled={pending}
            onPick={(title) => onPick({ itemKey: item.key, title })}
          />
        ))}
      </ul>
      {showIdeas && (
        <section aria-label="Идеи в бюджете">
          <h3 className="text-label text-rose mt-4">
            Идеи до {formatPrice(budget)}
          </h3>
          <ul>
            {ideaElsewhere && idea && (
              <BoughtIdeaOption
                productId={idea}
                disabled={pending}
                onPick={(title) => pickIdea(idea, title)}
              />
            )}
            {ideas.map((product) => (
              <OptionRow
                key={product.id}
                title={product.title}
                price={formatPrice(product.priceMin, product.priceMax)}
                current={idea === product.id}
                disabled={pending}
                onPick={() => pickIdea(product.id, product.title)}
              />
            ))}
          </ul>
        </section>
      )}
      <Button
        variant="ghost"
        className={cn("mt-2 w-full", other && "text-mint")}
        aria-pressed={other}
        icon={
          other ? <Check aria-hidden size={18} strokeWidth={2.25} /> : undefined
        }
        disabled={pending}
        onClick={() => onPick({ itemKey: null, title: null })}
      >
        {copy.other}
      </Button>
      {marked && (
        <Button
          variant="danger"
          className="w-full"
          disabled={pending}
          onClick={onUnmark}
        >
          Подарка ещё нет — снять отметку
        </Button>
      )}
    </BottomSheet>
  );
};

// Покупка в письме Санты (X02, Y05): «Отметить покупку подарка» или
// «Подарок куплен» с тихой «Изменить». После выбора — тост «Отмечено: …» с
// «Отменить» (7 с): возвращает прежнюю отметку и бронь.
export const BoughtSection = ({
  view,
  items,
  deferred,
}: {
  // Смена, которую сервер потом не отменит, — через 7 с (OS06).
  deferred: PendingBought;
  items: readonly SantaWardItem[];
  view: SantaView;
}) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const current = currentBought(view.me);
  // Идея из письма (T32): сервер помнит её при «Купил» без брони.
  const idea = currentIdea(view.me);
  // Идеи — по правилу письма (T32): те же, что в письме, без второго
  // запроса (один ключ ленты и товаров).
  const removedIds = useRemovedProductIds(wardProductIds(items));
  const rule = wardIdeasRule(items, removedIds);
  const { ideas } = useSantaIdeas({
    audience: view.me?.ward?.audience,
    budget: view.game.budget,
    enabled: rule.show,
    exclude: rule.exclude,
  });
  const save = (next: SantaView) => {
    queryClient.setQueryData(santaKeys.detail(view.game.id), next);
    void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
  };
  const fail = onSaveError;
  const send = (state: BoughtState) =>
    setSantaBought(
      view.game.id,
      state.bought,
      state.itemKey ?? undefined,
      state.ideaId ?? undefined,
    );

  // «Отменить» — вернуть как было до выбора, без второго «Отменить».
  const undo = useMutation({
    mutationFn: send,
    onSuccess: (next) => {
      save(next);
      toast("Вернули как было");
    },
    onError: fail,
  });
  const mark = useMutation({
    // before — отметка на момент нажатия: к ответу экран мог обновиться.
    mutationFn: ({
      state,
    }: {
      before: BoughtState;
      state: BoughtState;
      title: null | string;
    }) => send(state),
    onSuccess: (next, { before, state, title }) => {
      setOpen(false);
      save(next);
      toast(boughtToast(state, title), {
        action: { label: "Отменить", onClick: () => undo.mutate(before) },
      });
    },
    onError: fail,
  });

  const change = (state: BoughtState, title: null | string) => {
    const before = boughtStateOf(current, idea);
    // Прежнюю покупку не из вишлиста сервер не вернёт (OS06) — ждём 7 с.
    if (needsDeferredBought(items, before)) {
      setOpen(false);
      deferred.start(state, boughtToast(state, title));
      return;
    }
    mark.mutate({ before, state, title });
  };

  const pick = (choice: BoughtChoice) => {
    const next: BoughtState = {
      bought: true,
      itemKey: choice.itemKey,
      ideaId: choice.itemKey === null ? (choice.ideaId ?? null) : null,
    };
    // Та же отметка на сервере — запрос не нужен.
    if (sameBought(boughtStateOf(current, idea), next)) {
      setOpen(false);
      return;
    }
    change(next, choice.title);
  };

  return (
    <>
      {current === undefined ? (
        <Button size="lg" variant="secondary" onClick={() => setOpen(true)}>
          Отметить покупку подарка
        </Button>
      ) : (
        <div className="flex items-center justify-center gap-2">
          <p className="text-caption text-mint inline-flex items-center gap-1.5">
            <Check aria-hidden size={16} strokeWidth={2.25} />
            Подарок куплен
          </p>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Изменить покупку"
            onClick={() => setOpen(true)}
          >
            Изменить
          </Button>
        </div>
      )}
      <BoughtSheet
        open={open}
        items={items}
        ideas={rule.show ? ideas : []}
        budget={view.game.budget}
        wishes={rule.list.length > 0}
        current={current}
        idea={idea}
        pending={mark.isPending || undo.isPending}
        onClose={() => setOpen(false)}
        onPick={pick}
        onUnmark={() =>
          change({ bought: false, itemKey: null, ideaId: null }, null)
        }
      />
    </>
  );
};
