"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useRouter } from "next/navigation";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";

import type { SantaView } from "@/entities/santa-game";

import {
  handOverSantaGame,
  isApiError,
  leaveSantaGame,
  removeSantaMember,
  santaKeys,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { Avatar, BottomSheet, Button, ConfirmDialog, toast } from "@/shared/ui";

import {
  REMOVE_UNDO_MS,
  handOverCandidates,
  handOverCopy,
  removeMemberCopy,
  removedToast,
  restoredToast,
} from "../model/member-actions";

const onError = (error: Error) =>
  toast(isApiError(error) ? error.message : "Не получилось. Попробуй ещё раз", {
    tone: "error",
  });

type Member = { id: string; name: string };

// «Убрать» до жеребьёвки с «Отменить» (auto-tasks-ux-7 OR06): строка
// исчезает сразу, а запрос уходит через 7 с — пока его нет, человек в игре
// с прежним вишлистом и исключениями, и «Отменить» просто ничего не шлёт.
// Ушёл с экрана, свернул вкладку или нажал «Провести жеребьёвку» — запрос
// уходит сразу (flush). Убрать второго — первый уходит сразу.
export type PendingRemoval = {
  flush: () => Promise<void>;
  // Кого не показываем, пока ждём «Отменить».
  pendingId: null | string;
  start: (member: Member) => void;
};

export const usePendingRemoval = (gameId: string): PendingRemoval => {
  const queryClient = useQueryClient();
  const [pendingId, setPendingId] = useState<null | string>(null);
  const waiting = useRef<{
    member: Member;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const flush = useCallback(async () => {
    const current = waiting.current;
    if (!current) return;
    clearTimeout(current.timer);
    waiting.current = null;
    try {
      const next = await removeSantaMember(gameId, current.member.id);
      queryClient.setQueryData(santaKeys.detail(gameId), next);
      void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
    } catch (error) {
      // Не получилось — человек снова в списке, тост говорит почему.
      onError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      setPendingId((id) => (id === current.member.id ? null : id));
    }
  }, [gameId, queryClient]);

  const undo = useCallback((member: Member) => {
    const current = waiting.current;
    // Время уже вышло — запрос ушёл, возвращать нечего.
    if (current?.member.id !== member.id) return;
    clearTimeout(current.timer);
    waiting.current = null;
    setPendingId(null);
    toast(restoredToast(member.name));
  }, []);

  const start = useCallback(
    (member: Member) => {
      void flush();
      waiting.current = {
        member,
        timer: setTimeout(() => void flush(), REMOVE_UNDO_MS),
      };
      setPendingId(member.id);
      toast(removedToast({ name: member.name, drawn: false }), {
        action: { label: "Отменить", onClick: () => undo(member) },
        duration: REMOVE_UNDO_MS,
      });
    },
    [flush, undo],
  );

  // Ушёл с экрана или свернул вкладку — дослать сразу: таймер в фоне
  // может не дожить.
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

  return { flush, pendingId, start };
};

// «Убрать из игры» у строки участника — организатору (auto-tasks-pm-2 Q05):
// ссылку переслали дальше или коллега передумал. После жеребьёвки (R05) —
// коллега заболел или уволился: Санта убранного получит новое письмо.
// Убранный снова вступить не сможет.
export const RemoveMemberButton = ({
  view,
  member,
  pending,
}: {
  member: Member;
  // До жеребьёвки — «Убрать» с «Отменить» (OR06).
  pending: PendingRemoval;
  view: SantaView;
}) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const drawn = view.game.status === "drawn";
  const copy = removeMemberCopy({
    name: member.name,
    gameTitle: view.game.title,
    drawn,
  });
  const remove = useMutation({
    mutationFn: () => removeSantaMember(view.game.id, member.id),
    onSuccess: (next) => {
      setOpen(false);
      queryClient.setQueryData(santaKeys.detail(view.game.id), next);
      void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
      // Строка просто исчезла бы молча (Z08).
      toast(removedToast({ name: member.name, drawn }));
    },
    onError: (error: Error) => {
      setOpen(false);
      onError(error);
    },
  });
  return (
    <>
      <button
        type="button"
        aria-label={`Убрать из игры: ${member.name}`}
        onClick={() => setOpen(true)}
        className="text-rose -mr-2 grid size-11 flex-none place-items-center rounded-full"
      >
        <X aria-hidden size={18} strokeWidth={1.75} />
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={() => {
          // После жеребьёвки отмены нет: подопечный сразу уходит другому
          // Санте (R05).
          if (drawn) {
            remove.mutate();
            return;
          }
          setOpen(false);
          pending.start(member);
        }}
        isLoading={remove.isPending}
        title={copy.title}
        description={copy.description}
        confirmLabel="Убрать"
        variant="danger"
      />
    </>
  );
};

// «Выйти из игры» — участнику или позванному до жеребьёвки (Q05).
export const LeaveGameButton = ({ view }: { view: SantaView }) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const leave = useMutation({
    mutationFn: () => leaveSantaGame(view.game.id),
    onSuccess: () => {
      setOpen(false);
      router.replace(ROUTES.SANTA);
      queryClient.removeQueries({ queryKey: santaKeys.detail(view.game.id) });
      void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
      toast(`Готово — тебя нет в игре «${view.game.title}»`);
    },
    onError: (error: Error) => {
      setOpen(false);
      onError(error);
    },
  });
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Выйти из игры
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={() => leave.mutate()}
        isLoading={leave.isPending}
        title="Выйти из игры?"
        description={`Тебя уберут из «${view.game.title}» до жеребьёвки — подопечного у тебя не будет`}
        confirmLabel="Выйти"
        variant="danger"
      />
    </>
  );
};

// «Передать роль организатора» (auto-tasks-pm-4 S04) — организатору, до и
// после жеребьёвки: потерял телефон, уезжает, пусть игру ведёт другой. Кому —
// шторка со списком вступивших, потом подтверждение. Пары не меняются, и
// новый организатор их не увидит; ему придёт тост «Теперь ты организатор».
export const HandOverButton = ({
  view,
  meId,
}: {
  meId: string;
  view: SantaView;
}) => {
  const queryClient = useQueryClient();
  const [sheetOpen, setSheetOpen] = useState(false);
  // Кого выбрали — живёт и после закрытия подтверждения: иначе текст
  // пропал бы посреди анимации закрытия.
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const candidates = handOverCandidates(view, meId);
  const handOver = useMutation({
    mutationFn: (userId: string) => handOverSantaGame(view.game.id, userId),
    onSuccess: (next) => {
      setConfirmOpen(false);
      queryClient.setQueryData(santaKeys.detail(view.game.id), next);
      void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
      toast(`Готово — игру ведёт ${picked?.name ?? ""}`);
    },
    onError: (error: Error) => {
      setConfirmOpen(false);
      onError(error);
    },
  });
  if (candidates.length === 0) return null;
  const copy = picked
    ? handOverCopy({ name: picked.name, drawn: view.game.status === "drawn" })
    : null;
  return (
    <>
      <Button variant="ghost" onClick={() => setSheetOpen(true)}>
        Передать роль организатора
      </Button>
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Кому передать игру"
      >
        <p className="text-body text-rose mb-2">
          Новый организатор будет вести игру вместо тебя. Ты останешься
          участником.
        </p>
        <ul className="pb-2">
          {candidates.map((member) => (
            <li key={member.id} className="border-line border-b">
              <button
                type="button"
                onClick={() => {
                  setSheetOpen(false);
                  setPicked({ id: member.id, name: member.name });
                  setConfirmOpen(true);
                }}
                className="text-body text-paper flex min-h-[56px] w-full items-center gap-3 text-left font-semibold"
              >
                <Avatar
                  name={member.name}
                  color={member.avatarColor}
                  size={36}
                  decorative
                />
                {member.name}
              </button>
            </li>
          ))}
        </ul>
      </BottomSheet>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => picked && handOver.mutate(picked.id)}
        isLoading={handOver.isPending}
        title={copy?.title ?? ""}
        description={copy?.description ?? ""}
        confirmLabel="Передать"
      />
    </>
  );
};
