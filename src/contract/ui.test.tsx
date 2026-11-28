import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Modal } from "./ui";

function Harness() {
  const [open, setOpen] = useState(false);
  const [inner, setInner] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <button type="button">Behind</button>
      <Modal
        open={open}
        title="Outer"
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setInner(true)}>
              Nested
            </button>
            <button type="button">Last</button>
          </>
        }
      >
        <input aria-label="First field" />
      </Modal>
      <Modal open={inner} title="Inner" onClose={() => setInner(false)}>
        <button type="button">Inner only</button>
      </Modal>
    </>
  );
}

const focused = () => document.activeElement as HTMLElement;

describe("[KITM] kit modal", () => {
  it("[KITM1] focus moves in, Tab and Shift+Tab cycle inside, focus behind comes back, Escape closes, focus returns", () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    expect(focused()).toBe(screen.getByLabelText("First field"));
    const last = screen.getByRole("button", { name: "Last" });
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(focused()).toBe(screen.getByLabelText("First field"));
    fireEvent.keyDown(focused(), { key: "Tab", shiftKey: true });
    expect(focused()).toBe(last);
    act(() => screen.getByRole("button", { name: "Behind" }).focus());
    expect(focused()).toBe(screen.getByLabelText("First field"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(focused()).toBe(opener);
  });

  it("[KITM2] a dialog over another: only the top one traps the focus and closes on Escape", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const nested = screen.getByRole("button", { name: "Nested" });
    nested.focus();
    fireEvent.click(nested);
    const innerOnly = screen.getByRole("button", { name: "Inner only" });
    expect(focused()).toBe(innerOnly);
    fireEvent.keyDown(innerOnly, { key: "Tab" });
    expect(focused()).toBe(innerOnly);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Outer" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Inner" })).toBeNull();
    expect(focused()).toBe(nested);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

