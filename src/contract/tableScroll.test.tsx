import { render, screen } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { Table, TableScroll } from "./ui";

const SRC = join(__dirname, "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return p.endsWith(".tsx") && !p.endsWith(".test.tsx") ? [p] : [];
  });
}

const classes = (el: Element) => el.className.split(/\s+/);

describe("[TSCR] wide tables scroll in their own frame, never the page", () => {
  it("[TSCR1] TableScroll: a horizontal scroll frame no wider than its parent, the table inside at its own width", () => {
    render(
      <TableScroll className="mb-2">
        <table data-testid="t">
          <tbody>
            <tr>
              <td>x</td>
            </tr>
          </tbody>
        </table>
      </TableScroll>,
    );
    const frame = screen.getByTestId("t").parentElement as HTMLElement;
    expect(frame.hasAttribute("data-table-scroll")).toBe(true);
    // `relative`: an absolutely placed descendant (a sr-only header label) is clipped by the frame, not the page.
    expect(classes(frame)).toEqual(expect.arrayContaining(["relative", "overflow-x-auto", "max-w-full", "mb-2"]));
  });

  it("[TSCR2] the kit's Table renders inside the frame", () => {
    render(<Table columns={[{ key: "a", header: "A" }]} rows={[{ a: "1" }]} rowKey={(r) => r.a} />);
    const frame = screen.getByRole("table").parentElement as HTMLElement;
    expect(frame.hasAttribute("data-table-scroll")).toBe(true);
    expect(classes(frame)).toContain("overflow-x-auto");
  });

  it("[TSCR3] every <table> of the portal's sources sits directly in a TableScroll", () => {
    const bare: string[] = [];
    let seen = 0;
    for (const file of sources(SRC)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!/<table[\s>]/.test(line)) return;
        seen++;
        if (!/^\s*<table[\s>]/.test(line) || !/^\s*<TableScroll[\s>]/.test(lines[i - 1] ?? "")) bare.push(`${relative(SRC, file)}:${i + 1}`);
      });
    }
    expect(seen).toBeGreaterThanOrEqual(7);
    expect(bare).toEqual([]);
  });
});
