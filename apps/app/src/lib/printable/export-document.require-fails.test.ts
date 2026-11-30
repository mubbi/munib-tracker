import * as Sharing from "expo-sharing";

import { mockDeletePath, resetNativeFileStoreMock } from "@/test-support/mocks/native-file-store";

import { exportPrintableDocument } from "./export-document";

jest.mock(
  "@/lib/native-file-store",
  () => require("@/test-support/mocks/native-file-store").nativeFileStoreMock,
);
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}));
// The native module is registered but its JS throws on require (a half-linked binary).
jest.mock("expo-print", () => {
  throw new Error("Cannot find native module 'ExpoPrint'");
});
jest.mock("@/lib/sentry", () => ({ captureAppException: jest.fn() }));
jest
  .spyOn(require("expo") as typeof import("expo"), "requireOptionalNativeModule")
  .mockImplementation((() => ({})) as never);

const shareAsync = Sharing.shareAsync as jest.Mock;

beforeEach(() => {
  resetNativeFileStoreMock();
  shareAsync.mockClear();
});

it("falls back to sharing the HTML file when expo-print cannot be required", async () => {
  await expect(
    exportPrintableDocument("<p>Will</p>", "wasiyyah", "Will", { mode: "print" }),
  ).resolves.toBe("shared");
  expect(shareAsync).toHaveBeenCalledWith("file:///cache/printable/wasiyyah.html", {
    mimeType: "text/html",
    UTI: "public.html",
    dialogTitle: "Will",
  });
  expect(mockDeletePath).toHaveBeenLastCalledWith("file:///cache/printable/wasiyyah.html");
});
