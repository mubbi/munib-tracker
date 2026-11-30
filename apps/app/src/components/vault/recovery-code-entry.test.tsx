import { fireEvent, screen } from "@testing-library/react-native";

import { RecoveryCodeEntry } from "@/components/vault/recovery-code-entry";
import i18n from "@/i18n";
import { VAULT_RECOVERY_WORD_COUNT } from "@/lib/vault/keyring";
import { renderWithTheme } from "@/test-support/render";

/** BIP-39 test vector: 256 bits of zero entropy — a checksum-valid 24-word code. */
const VALID_CODE = `${"abandon ".repeat(23)}art`;
/** 24 real words whose checksum does not match. */
const BAD_CHECKSUM = "abandon ".repeat(24).trim();

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);
const label = () => t("vault.recoveryEntry.label");

async function renderEntry(value: string) {
  const onChangeText = jest.fn();
  const onSubmitEditing = jest.fn();
  await renderWithTheme(
    <RecoveryCodeEntry
      value={value}
      onChangeText={onChangeText}
      onSubmitEditing={onSubmitEditing}
    />,
  );
  return { onChangeText, onSubmitEditing };
}

describe("RecoveryCodeEntry", () => {
  it("counts the words typed so far", async () => {
    await renderEntry("1. abandon 2) ability, able");

    expect(
      screen.getByText(
        t("vault.recoveryEntry.progress", { current: 3, total: VAULT_RECOVERY_WORD_COUNT }),
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says a complete, checksum-valid code looks right", async () => {
    await renderEntry(VALID_CODE);

    expect(screen.getByText(t("vault.recoveryEntry.looksRight"))).toBeTruthy();
    expect(screen.queryByText(t("vault.recoveryEntry.checksumFailed"))).toBeNull();
  });

  it("flags a complete code whose checksum fails as an error", async () => {
    await renderEntry(BAD_CHECKSUM);

    expect(screen.getByText(t("vault.recoveryEntry.checksumFailed"))).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("forwards edits and submit, with autocorrect off and the hint read out", async () => {
    const { onChangeText, onSubmitEditing } = await renderEntry("");
    const input = screen.getByLabelText(label());

    await fireEvent.changeText(input, "abandon");
    await fireEvent(input, "submitEditing");

    expect(onChangeText).toHaveBeenCalledWith("abandon");
    expect(onSubmitEditing).toHaveBeenCalledTimes(1);
    expect(input.props.autoCorrect).toBe(false);
    expect(input.props.accessibilityHint).toBe(
      t("vault.recoveryEntry.hint", { total: VAULT_RECOVERY_WORD_COUNT }),
    );
  });
});
