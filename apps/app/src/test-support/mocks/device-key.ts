/**
 * `@/lib/storage/device-key` stand-in: a reversible fake "seal" (base64 + the
 * context) so tests can check that a value is stored sealed, plus switches for
 * the two failure modes callers must handle.
 *
 *   jest.mock("@/lib/storage/device-key", () => require("@/test-support/mocks/device-key").deviceKeyMock);
 *   import { mockDeviceKey, resetDeviceKeyMock } from "@/test-support/mocks/device-key";
 *   mockDeviceKey.decryptResult = "null";      // key gone: envelope can never open
 *   mockDeviceKey.decryptResult = "throw";     // DeviceKeyUnavailableError: undecided
 *   mockDeviceKey.state = "session";           // private browsing (page-session key)
 */

class MockDeviceKeyUnavailableError extends Error {
  constructor() {
    super("Device key unavailable");
    this.name = "DeviceKeyUnavailableError";
  }
}

type Envelope = { v: 1; iv: string; ct: string };

export const mockDeviceKey = {
  state: "ready" as "ready" | "absent" | "session",
  decryptResult: "ok" as "ok" | "null" | "throw",
  encryptLocal: jest.fn(
    async (context: string, plaintext: string): Promise<Envelope> => ({
      v: 1,
      iv: Buffer.from(context).toString("base64"),
      ct: Buffer.from(plaintext).toString("base64"),
    }),
  ),
  decryptLocal: jest.fn(async (context: string, envelope: unknown): Promise<string | null> => {
    if (mockDeviceKey.decryptResult === "throw") throw new MockDeviceKeyUnavailableError();
    if (mockDeviceKey.decryptResult === "null") return null;
    const env = envelope as Envelope;
    if (Buffer.from(env.iv, "base64").toString() !== context) return null;
    return Buffer.from(env.ct, "base64").toString();
  }),
};

export function resetDeviceKeyMock(): void {
  mockDeviceKey.state = "ready";
  mockDeviceKey.decryptResult = "ok";
  mockDeviceKey.encryptLocal.mockClear();
  mockDeviceKey.decryptLocal.mockClear();
}

export const deviceKeyMock = {
  __esModule: true,
  DeviceKeyUnavailableError: MockDeviceKeyUnavailableError,
  encryptLocal: (context: string, plaintext: string) =>
    mockDeviceKey.encryptLocal(context, plaintext),
  decryptLocal: (context: string, envelope: unknown) =>
    mockDeviceKey.decryptLocal(context, envelope),
  getDeviceKeyState: async () => mockDeviceKey.state,
  isLocalEnvelope: (value: unknown): value is Envelope =>
    typeof value === "object" &&
    value !== null &&
    (value as Envelope).v === 1 &&
    typeof (value as Envelope).iv === "string" &&
    typeof (value as Envelope).ct === "string",
  resetDeviceKeyCache: () => {},
  configureDeviceKeyStore: () => {},
  DEVICE_KEY_SECURE_KEY: "munib.deviceKey.test",
};
