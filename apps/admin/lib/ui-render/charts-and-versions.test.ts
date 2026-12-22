// @vitest-environment jsdom
/**
 * Render tests for `components/ui/charts.tsx` and the version gate cards
 * (`components/versions/*`). They live under lib/ because the admin Vitest
 * config only collects `lib/**` tests.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BarList,
  DonutChart,
  EmptyChart,
  StackedColumns,
  uniqueLabelKeys,
} from "@/components/ui/charts";
import { InstalledVersionsCard } from "@/components/versions/installed-versions-card";
import { VersionImpactHint } from "@/components/versions/version-impact-hint";
import { ACTIVE_DEVICE_DAYS, type PlatformInstalls } from "@/lib/installed-versions";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("uniqueLabelKeys", () => {
  it("suffixes repeated labels and keeps the first one as-is", () => {
    expect(uniqueLabelKeys(["iOS", "Other", "Other", "iOS", "Other"])).toEqual([
      "iOS",
      "Other",
      "Other#2",
      "iOS#2",
      "Other#3",
    ]);
  });
});

describe("charts with repeated labels", () => {
  // Two raw values can map to one display label (e.g. "unknown" and null → "Unknown").
  const data = [
    { label: "Unknown", value: 3 },
    { label: "Unknown", value: 2 },
    { label: "Android", value: 1 },
  ];

  it("render every row without a duplicate-key warning", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(createElement(BarList, { data }));
    render(createElement(DonutChart, { data }));
    render(
      createElement(StackedColumns, {
        title: "Per day",
        series: [{ key: "n", label: "Count", color: "red" }],
        columns: [
          { label: "Dec 1", values: { n: 1 } },
          { label: "Dec 1", values: { n: 2 } },
        ],
      }),
    );
    expect(consoleError).not.toHaveBeenCalled();
    expect(screen.getAllByText("Unknown")).toHaveLength(4);
  });

  it("show the shared empty state", () => {
    render(createElement(EmptyChart, { message: "Nothing yet" }));
    render(createElement(BarList, { data: [], emptyMessage: "No rows" }));
    expect(screen.getByText("Nothing yet")).toBeTruthy();
    expect(screen.getByText("No rows")).toBeTruthy();
  });
});

describe("InstalledVersionsCard", () => {
  const install = (over: Partial<PlatformInstalls>): PlatformInstalls => ({
    platform: "ios",
    total: 10,
    versions: [{ version: "1.2.0", devices: 10 }],
    belowHard: 1,
    belowSoft: 4,
    belowLatest: 9,
    ...over,
  });

  it("splits the gate into blocked / every launch / once bands", () => {
    render(
      createElement(InstalledVersionsCard, {
        installs: [install({})],
        unreported: 0,
        generatedAt: null,
      }),
    );
    expect(screen.getByText(/1 \(10%\) blocked/)).toBeTruthy();
    expect(screen.getByText("3 prompted every launch")).toBeTruthy();
    expect(screen.getByText("5 prompted once")).toBeTruthy();
  });

  it("never shows a negative band for an out-of-order gate", () => {
    render(
      createElement(InstalledVersionsCard, {
        installs: [install({ belowHard: 5, belowSoft: 2, belowLatest: 1 })],
        unreported: 0,
        generatedAt: null,
      }),
    );
    expect(screen.getByText("0 prompted every launch")).toBeTruthy();
    expect(screen.getByText("0 prompted once")).toBeTruthy();
  });

  it("says when there is no gate or no data", () => {
    render(
      createElement(InstalledVersionsCard, {
        installs: [install({ belowHard: null, belowSoft: null, belowLatest: null })],
        unreported: 2,
        generatedAt: null,
      }),
    );
    expect(screen.getByText("No gate")).toBeTruthy();
    expect(screen.getByText("2 live sessions not reported yet")).toBeTruthy();
    cleanup();
    render(
      createElement(InstalledVersionsCard, { installs: null, unreported: 0, generatedAt: null }),
    );
    expect(screen.getByText(/Installed versions are unavailable/)).toBeTruthy();
  });
});

describe("VersionImpactHint", () => {
  function renderInForm() {
    const form = document.createElement("form");
    for (const [name, value] of [
      ["minHardVersion", "1.1.0"],
      ["minSoftVersion", "1.2.0"],
      ["latestVersion", "1.3.0"],
    ]) {
      const input = document.createElement("input");
      input.name = name ?? "";
      input.value = value ?? "";
      form.append(input);
    }
    document.body.append(form);
    render(
      createElement(VersionImpactHint, {
        versions: [
          { version: "1.3.0", devices: 4 },
          { version: "1.2.0", devices: 3 },
          { version: "1.0.0", devices: 2 },
        ],
        total: 9,
      }),
      { container: form.appendChild(document.createElement("div")) },
    );
    return form;
  }

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("counts the devices each gate in its form would catch, over the active window", () => {
    renderInForm();
    const hint = screen.getByText(new RegExp(`active in the last ${ACTIVE_DEVICE_DAYS} days`));
    expect(hint.textContent).toContain("2 devices blocked");
    expect(hint.textContent).toContain("0 devices prompted every launch");
    expect(hint.textContent).toContain("3 devices prompted once");
  });

  it("updates as the version inputs change", () => {
    const form = renderInForm();
    const hard = form.elements.namedItem("minHardVersion") as HTMLInputElement;
    hard.value = "1.3.0";
    fireEvent.input(hard);
    expect(screen.getByText(/blocked/).textContent).toContain("5 devices blocked");
  });
});
