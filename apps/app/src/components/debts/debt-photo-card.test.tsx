import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import i18n from "@/i18n";
import {
  pickAttachmentFromCamera,
  pickAttachmentFromGallery,
} from "@/lib/attachments/attachment-file-manager";
import { discardPickedFile } from "@/lib/attachments/discard-picked-file";
import { loadDebtPhoto, preparePickedPhoto } from "@/lib/debts/debt-photo";
import { debtsActions } from "@/lib/debts/debts-store";
import { deferred } from "@/test-support/async";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { DebtPhotoCard } from "./debt-photo-card";

jest.mock("@/lib/attachments/attachment-file-manager", () => ({
  pickAttachmentFromCamera: jest.fn(),
  pickAttachmentFromGallery: jest.fn(),
}));
jest.mock("@/lib/attachments/discard-picked-file", () => ({ discardPickedFile: jest.fn() }));
jest.mock("@/lib/debts/debt-photo", () => ({
  loadDebtPhoto: jest.fn(async () => null),
  preparePickedPhoto: jest.fn(),
}));
jest.mock("@/lib/debts/debts-store", () => ({
  debtsActions: {
    setDocumentPhoto: jest.fn(async () => undefined),
    removeDocumentPhoto: jest.fn(async () => undefined),
  },
}));

const PICKED = "file:///cache/ImagePicker/receipt.jpg";
const pick = pickAttachmentFromGallery as jest.Mock;
const prepare = preparePickedPhoto as jest.Mock;
const setDocumentPhoto = debtsActions.setDocumentPhoto as jest.Mock;
const discard = discardPickedFile as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  pick.mockResolvedValue({
    kind: "picked",
    attachment: { uri: PICKED, fileName: "receipt.jpg", mimeType: "image/jpeg", sizeBytes: 10 },
  });
});

async function chooseFromGallery() {
  await renderWithTheme(<DebtPhotoCard debtId="d1" documentUri={undefined} />);
  await fireEvent.press(screen.getByText(i18n.t("debts.photo.choose")));
}

describe("DebtPhotoCard — plaintext picker copy", () => {
  it("deletes the picker's cache copy after sealing the photo into the vault", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
    prepare.mockResolvedValue({ ok: true, bytes, mimeType: "image/jpeg" });

    await chooseFromGallery();

    await waitFor(() => expect(discard).toHaveBeenCalledWith(PICKED));
    expect(setDocumentPhoto).toHaveBeenCalledWith("d1", bytes, "image/jpeg");
    expect(setDocumentPhoto.mock.invocationCallOrder[0]).toBeLessThan(
      discard.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("still deletes it when the photo is refused or saving fails", async () => {
    prepare.mockResolvedValueOnce({ ok: false, reason: "too-large" });
    await chooseFromGallery();
    await waitFor(() => expect(discard).toHaveBeenCalledWith(PICKED));
    expect(setDocumentPhoto).not.toHaveBeenCalled();

    discard.mockClear();
    prepare.mockResolvedValueOnce({ ok: true, bytes: new Uint8Array([1]), mimeType: "image/png" });
    setDocumentPhoto.mockRejectedValueOnce(new Error("vault locked"));
    await fireEvent.press(screen.getByText(i18n.t("debts.photo.choose")));
    await waitFor(() => expect(discard).toHaveBeenCalledWith(PICKED));
  });

  it("has nothing to delete when the picker was cancelled", async () => {
    pick.mockResolvedValueOnce({ kind: "canceled" });
    await chooseFromGallery();
    await waitFor(() => expect(discard).toHaveBeenCalledWith(null));
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe("DebtPhotoCard — stored photo", () => {
  const load = loadDebtPhoto as jest.Mock;
  const removeDocumentPhoto = debtsActions.removeDocumentPhoto as jest.Mock;

  it("shows the decrypted photo with replace and remove actions", async () => {
    load.mockResolvedValueOnce("blob:photo");
    await renderWithTheme(<DebtPhotoCard debtId="d1" documentUri="vault://d1" />);
    await waitFor(() =>
      expect(screen.getByLabelText(i18n.t("debts.photo.imageA11y"))).toBeTruthy(),
    );
    expect(load).toHaveBeenCalledWith("vault://d1");
    expect(screen.getByText(i18n.t("debts.photo.replace"))).toBeTruthy();
    expect(screen.getByText(i18n.t("debts.photo.remove"))).toBeTruthy();
  });

  it("explains a photo kept on another device", async () => {
    load.mockResolvedValueOnce(null);
    await renderWithTheme(<DebtPhotoCard debtId="d1" documentUri="vault://d1" />);
    await waitFor(() => expect(screen.getByText(i18n.t("debts.photo.elsewhere"))).toBeTruthy());
  });

  it("explains a photo that can't be opened", async () => {
    load.mockRejectedValueOnce(new Error("decrypt"));
    await renderWithTheme(<DebtPhotoCard debtId="d1" documentUri="vault://d1" />);
    await waitFor(() => expect(screen.getByText(i18n.t("debts.photo.unavailable"))).toBeTruthy());
  });

  it("ignores a load that finishes after the card is gone", async () => {
    const pending = deferred<string | null>();
    const failing = deferred<string | null>();
    load.mockReturnValueOnce(pending.promise).mockReturnValueOnce(failing.promise);
    const view = await renderWithTheme(<DebtPhotoCard debtId="d1" documentUri="vault://a" />);
    await view.rerender(<DebtPhotoCard debtId="d1" documentUri="vault://b" />);
    await view.rerender(<DebtPhotoCard debtId="d1" documentUri={undefined} />);
    pending.resolve("blob:late");
    failing.reject(new Error("late"));
    await Promise.resolve();
    expect(screen.queryByLabelText(i18n.t("debts.photo.imageA11y"))).toBeNull();
    expect(screen.queryByText(i18n.t("debts.photo.unavailable"))).toBeNull();
    expect(screen.getByText(i18n.t("debts.photo.choose"))).toBeTruthy();
  });

  it("removes the photo and reports a failed removal", async () => {
    load.mockResolvedValueOnce("blob:photo");
    removeDocumentPhoto.mockRejectedValueOnce(new Error("vault locked"));
    await renderWithTheme(<DebtPhotoCard debtId="d1" documentUri="vault://d1" />);
    await fireEvent.press(screen.getByText(i18n.t("debts.photo.remove")));
    expect(removeDocumentPhoto).toHaveBeenCalledWith("d1");
    await waitFor(() =>
      expect(screen.getByText(i18n.t("debts.photo.error.save-failed"))).toBeTruthy(),
    );
    await fireEvent.press(screen.getByText(i18n.t("debts.photo.remove")));
    await waitFor(() =>
      expect(screen.queryByText(i18n.t("debts.photo.error.save-failed"))).toBeNull(),
    );
  });
});

describe("DebtPhotoCard — picking", () => {
  const camera = pickAttachmentFromCamera as jest.Mock;

  it("takes a photo with the camera on native", async () => {
    camera.mockResolvedValueOnce({
      kind: "picked",
      attachment: { uri: "file:///cam.jpg", fileName: "cam.jpg", mimeType: "image/jpeg" },
    });
    prepare.mockResolvedValueOnce({ ok: true, bytes: new Uint8Array([1]), mimeType: "image/jpeg" });
    await renderWithTheme(<DebtPhotoCard debtId="d1" documentUri={undefined} />);
    await fireEvent.press(screen.getByText(i18n.t("debts.photo.camera")));
    await waitFor(() => expect(setDocumentPhoto).toHaveBeenCalledTimes(1));
    expect(prepare).toHaveBeenCalledWith("file:///cam.jpg");
  });

  it("explains a refused permission", async () => {
    pick.mockResolvedValueOnce({ kind: "permission_denied" });
    await chooseFromGallery();
    await waitFor(() =>
      expect(screen.getByText(i18n.t("debts.photo.error.permission"))).toBeTruthy(),
    );
    expect(prepare).not.toHaveBeenCalled();
  });

  it("names why a picked photo was refused", async () => {
    prepare.mockResolvedValueOnce({ ok: false, reason: "unsupported" });
    await chooseFromGallery();
    await waitFor(() =>
      expect(screen.getByText(i18n.t("debts.photo.error.unsupported"))).toBeTruthy(),
    );
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });

    it("offers only the photo library (no camera button)", async () => {
      await renderWithTheme(<DebtPhotoCard debtId="d1" documentUri={undefined} />);
      expect(screen.queryByText(i18n.t("debts.photo.camera"))).toBeNull();
      expect(screen.getByText(i18n.t("debts.photo.choose"))).toBeTruthy();
    });
  });
});
