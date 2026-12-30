// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Sem o código do pedido o servidor manda itens vazios e total zero: a tela não pode mostrar "R$ 0,00". */
const track = vi.hoisted(() => ({ data: [{ id: 1, status: "PENDING", fulfillmentType: "PICKUP", createdAt: 1, history: [], full: false, items: [], totalCents: 0 }] }));
vi.mock("@/components/WhatsAppButton", () => ({ default: () => null, whatsAppHref: () => null }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    order: { track: { useQuery: () => ({ data: track.data, error: null, isFetching: false, refetch: vi.fn() }) } },
    catalog: { settings: { useQuery: () => ({ data: undefined }) } },
  },
}));

import OrderTracking from "../client/src/pages/OrderTracking";

afterEach(() => cleanup());

describe("acompanhamento só com o telefone", () => {
  it("mostra o andamento e o aviso de privacidade, sem resumo nem valores", () => {
    window.scrollTo = vi.fn() as never;
    render(createElement(OrderTracking));
    expect(screen.getByText(/só com o telefone mostramos o andamento/)).toBeTruthy();
    expect(screen.queryByText("O que você pediu")).toBeNull();
    expect(document.body.textContent).not.toMatch(/R\$/);
  });
});
