import { fireEvent, screen } from "@testing-library/react-native";

import { ContentActions } from "@/components/content/content-actions";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { ancestorProps } from "@/test-support/fiber";
import { resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

const twoActions = [
  { id: "copy", title: "Copy text" },
  { id: "report", title: "Report an issue" },
];

async function dangerText() {
  const { result } = await renderHookWithTheme(() => useThemeTokens());
  return result.current.tokens.status.danger.text;
}

/** The SymbolView props inside the button labelled `label`. */
function iconOf(label: string) {
  const symbol = screen
    .getByLabelText(label)
    .queryAll((node) => node.type === "ViewManagerAdapter_SymbolModule")[0];
  if (!symbol) throw new Error(`no icon in ${label}`);
  return symbol.props as { name: string; tintColor: string };
}

beforeEach(resetAudioPlayerMock);

describe("ContentActions (edge cases)", () => {
  const onPlatform = usePlatformSwitch();

  it("opens and closes the More sheet from a labelled row", async () => {
    const onAction = jest.fn();
    await renderWithTheme(<ContentActions labelled more={{ actions: twoActions, onAction }} />);
    expect(screen.queryByTestId("sheet")).toBeNull();
    await fireEvent.press(screen.getByLabelText("More actions"));
    expect(screen.getByTestId("sheet")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("closes the sheet before running the chosen action", async () => {
    const onAction = jest.fn();
    await renderWithTheme(<ContentActions more={{ actions: twoActions, onAction }} />);
    await fireEvent.press(screen.getByLabelText("More actions"));
    await fireEvent.press(screen.getByLabelText("Report an issue"));
    expect(onAction).toHaveBeenCalledWith("report");
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("tints a single destructive action as danger, with the More icon by default", async () => {
    const danger = await dangerText();
    await renderWithTheme(
      <ContentActions
        more={{
          actions: [{ id: "delete", title: "Delete", destructive: true }],
          onAction: jest.fn(),
        }}
      />,
    );
    const icon = iconOf("Delete");
    expect(icon.tintColor).toBe(danger);
    expect(icon.name).toBe("ellipsis.circle");
  });

  it("colours a labelled destructive caption as danger", async () => {
    const danger = await dangerText();
    await renderWithTheme(
      <ContentActions
        labelled
        more={{
          actions: [{ id: "delete", title: "Delete", destructive: true }],
          onAction: jest.fn(),
        }}
      />,
    );
    expect(flattenStyle(screen.getByText("Delete").props.style).color).toBe(danger);
    expect(iconOf("Delete").tintColor).toBe(danger);
  });

  describe("on TV", () => {
    it.each([false, true])(
      "gives Save the first focus only without Play (labelled=%s)",
      async (labelled) => {
        onPlatform({ isTV: true });
        await renderWithTheme(
          <ContentActions
            labelled={labelled}
            preferredFocus
            save={{ saved: false, onToggle: jest.fn() }}
            share={{ onShare: jest.fn() }}
          />,
        );
        const save = ancestorProps<{ hasTVPreferredFocus?: boolean }>(
          screen.getByLabelText("Save"),
          (p) => "hasTVPreferredFocus" in p,
        );
        expect(save.hasTVPreferredFocus).toBe(true);
        // Sharing is a phone action — hidden on TV.
        expect(screen.queryByLabelText("Share")).toBeNull();
      },
    );

    it.each([false, true])("leaves first focus to Play (labelled=%s)", async (labelled) => {
      onPlatform({ isTV: true });
      await renderWithTheme(
        <ContentActions
          labelled={labelled}
          preferredFocus
          play={{ trackId: "t", onPlay: jest.fn() }}
          save={{ saved: false, onToggle: jest.fn() }}
        />,
      );
      expect(screen.getByLabelText("Save").props.hasTVPreferredFocus).toBeUndefined();
    });
  });
});
