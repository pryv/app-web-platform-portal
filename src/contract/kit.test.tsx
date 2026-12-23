import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatTime, formatTimeS, Time } from "./time";
import { Badge, Button, Checkbox, Notice, Table, TextInput } from "./ui";

const classes = (el: Element) => el.className.split(/\s+/);

describe("[KITW] kit weights, tones and times", () => {
  it("[KITW1] destructive acts that open a confirmation are outlined, the solid red stays for the confirming button", () => {
    render(
      <>
        <Button variant="danger-outline">Reset</Button>
        <Button variant="danger">Erase</Button>
        <Button variant="danger-link">Force it now...</Button>
        <Button>Save</Button>
      </>,
    );
    expect(classes(screen.getByRole("button", { name: "Reset" }))).toEqual(expect.arrayContaining(["border-danger", "text-danger", "bg-card"]));
    expect(classes(screen.getByRole("button", { name: "Erase" }))).toContain("bg-danger-fill");
    expect(classes(screen.getByRole("button", { name: "Force it now..." }))).toEqual(expect.arrayContaining(["underline", "text-danger"]));
    // Solid buttons use the fill token, which dark mode does not lighten (white text keeps its contrast).
    expect(classes(screen.getByRole("button", { name: "Save" }))).toContain("bg-primary-fill");
  });

  it("[KITW2] success and info notices are told apart from an empty box; success carries a check mark", () => {
    render(
      <>
        <Notice tone="success">Key generated</Notice>
        <Notice>Every core answered</Notice>
      </>,
    );
    const [success, info] = screen.getAllByRole("status");
    expect(classes(success)).toContain("border-l-success");
    expect(success.textContent).toContain("✓");
    expect(classes(info)).toContain("border-l-primary");
  });

  it("[KITW3] a badge keeps its word; a checkbox's whole label toggles it", () => {
    render(
      <>
        <Badge tone="ok">OK</Badge>
        <Checkbox label="Include core-b" defaultChecked={false} />
      </>,
    );
    expect(screen.getByText("OK").getAttribute("data-tone")).toBe("ok");
    const box = screen.getByRole("checkbox", { name: "Include core-b" });
    screen.getByText("Include core-b").click();
    expect((box as HTMLInputElement).checked).toBe(true);
  });

  it("[KITW4] times read the same everywhere: UTC to the minute, the local time as a tooltip", () => {
    const ms = Date.UTC(2026, 10, 28, 10, 0, 5);
    expect(formatTime(ms)).toBe("2026-11-28 10:00 UTC");
    expect(formatTime(ms, { seconds: true })).toBe("2026-11-28 10:00:05 UTC");
    expect(formatTimeS(ms / 1000)).toBe("2026-11-28 10:00 UTC");
    expect(formatTime(null)).toBe("-");
    expect(formatTime(0, { fallback: "never" })).toBe("never");
    render(<Time ms={ms} />);
    const el = screen.getByText("2026-11-28 10:00 UTC");
    expect(el.tagName).toBe("TIME");
    expect(el.getAttribute("dateTime")).toBe(new Date(ms).toISOString());
    expect(el.getAttribute("title")).toBe(new Date(ms).toLocaleString());
  });

  it("[KITW5] tables stack below md, each cell labelled by its column; a number input is not stretched", () => {
    render(
      <>
        <Table columns={[{ key: "a", header: "Account" }, { key: "b", header: <em>Core</em>, label: "Core" }]} rows={[{ a: "alice", b: "core-a" }]} rowKey={(r) => r.a} />
        <TextInput type="number" aria-label="How many" />
      </>,
    );
    expect(screen.getByText("alice").getAttribute("data-label")).toBe("Account");
    expect(screen.getByText("core-a").getAttribute("data-label")).toBe("Core");
    expect(classes(screen.getByRole("table"))).toContain("max-md:block");
    expect(classes(screen.getByRole("spinbutton", { name: "How many" }))).toContain("max-w-60");
  });

  it("[KITW6] dark mode redefines the text colours of links and danger, not the solid fills", () => {
    const css = readFileSync(join(__dirname, "..", "index.css"), "utf8");
    const blocks = [/:root\[data-theme="dark"\]\s*\{([^}]*)\}/, /:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/].map((re) => re.exec(css)?.[1] ?? "");
    expect(blocks.every((b) => b.length > 0)).toBe(true);
    const darkBlocks = blocks.join("\n");
    expect(darkBlocks).toMatch(/--color-primary: var\(--color-primary-dark\)/);
    expect(darkBlocks).toMatch(/--color-danger: var\(--color-danger-dark\)/);
    expect(darkBlocks).not.toMatch(/--color-primary-fill:/);
  });
});
