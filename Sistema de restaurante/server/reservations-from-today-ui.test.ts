// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Sem período, o servidor devolve as 500 reservas mais antigas: com o tempo a tela deixaria de ver as novas, e as de
 * dias passados apareciam como futuras.
 */
const state = vi.hoisted(() => ({ input: undefined as { fromAt?: number } | undefined, data: [] as unknown[] }));

vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false, mutate: vi.fn() }) };
  return { trpc: {
    useUtils: () => ({ admin: { reservations: { invalidate: vi.fn() } } }),
    admin: { reservations: { useQuery: (input: { fromAt?: number }) => { state.input = input; return { data: state.data }; } }, createReservation: mutation, updateReservation: mutation },
  } };
});

import ReservationsManager from "../client/src/components/ReservationsManager";
import { startOfDayInRestaurantTimezone } from "../shared/orderDomain";

const reservation = (id: number, customerName: string, reservedFor: number) => ({ id, customerName, customerPhone: "85999990000", partySize: 2, reservedFor, status: "CONFIRMED", notes: null });

afterEach(() => cleanup());

describe("reservas na tela", () => {
  it("consulta a partir do início de hoje no fuso do restaurante", () => {
    render(createElement(ReservationsManager));
    expect(state.input).toEqual({ fromAt: startOfDayInRestaurantTimezone() });
  });

  it("horário que já passou não aparece como reserva futura", () => {
    state.data = [reservation(1, "Passada", Date.now() - 60_000), reservation(2, "Futura", Date.now() + 3_600_000)];
    render(createElement(ReservationsManager));
    const earlier = screen.getByRole("region", { name: "Mais cedo hoje" });
    expect(within(earlier).getByText(/Passada/)).toBeTruthy();
    expect(within(earlier).queryByText(/Futura/)).toBeNull();
    expect(screen.getByText(/Futura/)).toBeTruthy();
  });
});
