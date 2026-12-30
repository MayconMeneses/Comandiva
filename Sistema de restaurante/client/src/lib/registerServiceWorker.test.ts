// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "./registerServiceWorker";

function fakeWorkerContainer(controller: object | null) {
  const waiting = { postMessage: vi.fn() };
  const registration = Object.assign(new EventTarget(), { waiting: waiting as typeof waiting | null, installing: null, update: vi.fn() });
  const container = Object.assign(new EventTarget(), { controller, register: vi.fn().mockResolvedValue(registration) });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: container });
  return { container, registration, waiting };
}

afterEach(() => { Reflect.deleteProperty(navigator, "serviceWorker"); });

describe("registro do Service Worker", () => {
  it("com uma versão esperando, avisa; o botão manda ela assumir", async () => {
    const fake = fakeWorkerContainer({});
    const onNeedRefresh = vi.fn();
    const update = registerServiceWorker({ onNeedRefresh }, false);
    await vi.waitFor(() => expect(onNeedRefresh).toHaveBeenCalledTimes(1));
    expect(fake.container.register).toHaveBeenCalledWith("/sw.js", { scope: "/", type: "classic" });
    await update();
    expect(fake.waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  });

  it("na primeira instalação não há versão anterior: não avisa", async () => {
    const fake = fakeWorkerContainer(null);
    const onNeedRefresh = vi.fn();
    const onRegisteredSW = vi.fn();
    registerServiceWorker({ onNeedRefresh, onRegisteredSW }, false);
    await vi.waitFor(() => expect(onRegisteredSW).toHaveBeenCalledWith("/sw.js", fake.registration));
    expect(onNeedRefresh).not.toHaveBeenCalled();
  });
});
