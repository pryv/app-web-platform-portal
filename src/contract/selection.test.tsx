import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { selectionPath, useSelection } from "./selection";

function SelectionProbe() {
  const selection = useSelection();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="selected">{`${selection.get("core") ?? "-"}|${selection.get("username") ?? "-"}`}</p>
      <button type="button" onClick={() => navigate(selectionPath("/users/account", { core: "core b", username: "alice" }))}>
        Go
      </button>
    </>
  );
}

describe("[KITS] page selection in the URL fragment", () => {
  it("[KITS1] selectionPath writes the fragment, leaves empty values out, never a query string", () => {
    expect(selectionPath("/users/account", { core: "core-a", username: "alice" })).toBe("/users/account#core=core-a&username=alice");
    expect(selectionPath("/oauth-review/client", { id: "https://agent.example/c.json" })).toBe("/oauth-review/client#id=https%3A%2F%2Fagent.example%2Fc.json");
    expect(selectionPath("/users/account", { core: "", username: null })).toBe("/users/account");
  });

  it("[KITS2] useSelection reads it back, also from an address opened as is", () => {
    render(
      <MemoryRouter initialEntries={["/users/account#core=core-a&username=bob%2Dy"]}>
        <SelectionProbe />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("selected").textContent).toBe("core-a|bob-y");
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(screen.getByTestId("selected").textContent).toBe("core b|alice");
  });
});
