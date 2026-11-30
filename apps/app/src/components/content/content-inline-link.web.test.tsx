import { fireEvent, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import { ancestorProps } from "@/test-support/fiber";
import { setPlatform, usePlatform } from "@/test-support/platform";
import { parentOf } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

// The link styles read `Platform.OS` once, when the module is first loaded.
const restorePlatform = setPlatform({ OS: "web" });
const { ContentInlineLink, ContentInlineLinkGroup, ContentLinkList } =
  require("./content-inline-link") as typeof import("./content-inline-link");
restorePlatform();

function linkStyle(label: string) {
  const props = ancestorProps<{ style: unknown; hitSlop?: number }>(
    screen.getByLabelText(label),
    (p) => p.haptic === "light",
  );
  return { style: flattenStyle(props.style), hitSlop: props.hitSlop };
}

describe("ContentInlineLink on web", () => {
  usePlatform({ OS: "web" });

  it("keeps the compact inline look without a native hit slop", async () => {
    const onPress = jest.fn();
    await renderWithTheme(<ContentInlineLink label="Open" onPress={onPress} />);
    const { style, hitSlop } = linkStyle("Open");
    expect(style).toMatchObject({ paddingVertical: 0, paddingHorizontal: 0 });
    expect(style.minHeight).toBeUndefined();
    expect(hitSlop).toBeUndefined();
    await fireEvent.press(screen.getByLabelText("Open"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("uses compact list rows and wider gaps", async () => {
    await renderWithTheme(
      <>
        <ContentLinkList links={[{ label: "Duas", onPress: jest.fn() }]} />
        <ContentInlineLinkGroup>
          <Text>child</Text>
        </ContentInlineLinkGroup>
      </>,
    );
    const { style } = linkStyle("Duas");
    expect(style.paddingVertical).toBe(2);
    expect(style.minHeight).toBeUndefined();
    const list = flattenStyle(parentOf(screen.getByLabelText("Duas")).props.style);
    const group = flattenStyle(parentOf(screen.getByText("child")).props.style);
    expect(list.gap).toBe(group.gap);
    expect(group.gap).toBe(8);
  });
});
