import { afterEach, describe, expect, it, vi } from "vitest";

import { toast } from "./model";

describe("toast.whenIdle: второстепенный тост — после текущего (T30, 3.17)", () => {
  afterEach(() => {
    toast.dismiss();
    vi.useRealTimers();
  });

  it("экран свободен — сразу", () => {
    const show = vi.fn();
    toast.whenIdle(show);
    expect(show).toHaveBeenCalledOnce();
  });

  it("ждёт, пока тост закроется по таймеру", () => {
    vi.useFakeTimers();
    const id = toast("Добавлено в «Новый год»");
    const show = vi.fn();
    toast.whenIdle(show);
    expect(toast.isShowing(id)).toBe(true);
    expect(show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2500);
    expect(toast.isShowing(id)).toBe(false);
    expect(show).toHaveBeenCalledOnce();
  });

  it("закрыли свайпом — тоже; отменённое ожидание не срабатывает", () => {
    const id = toast("Добавлено в «Новый год»");
    const show = vi.fn();
    const cancelled = vi.fn();
    toast.whenIdle(show);
    toast.whenIdle(cancelled)();
    toast.dismiss(id);
    expect(show).toHaveBeenCalledOnce();
    expect(cancelled).not.toHaveBeenCalled();
  });

  it("первый ждущий показал свой тост — второй ждёт дальше", () => {
    const id = toast("Добавлено в «Новый год»");
    const second = vi.fn();
    toast.whenIdle(() => toast("Подстроили ленту…"));
    toast.whenIdle(second);
    toast.dismiss(id);
    expect(second).not.toHaveBeenCalled();
    toast.dismiss();
    expect(second).toHaveBeenCalledOnce();
  });
});
