// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "../client/src/components/ui/dialog";

afterEach(() => cleanup());

describe("diálogo", () => {
  it("o botão de fechar tem nome em português", () => {
    render(createElement(Dialog, { open: true }, createElement(DialogContent, { "aria-describedby": undefined }, createElement(DialogTitle, null, "Teste"))));
    expect(screen.getByRole("button", { name: "Fechar" })).toBeTruthy();
  });
});
