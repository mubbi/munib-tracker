import { deviceTimeZone } from "./weekend";

afterEach(() => jest.restoreAllMocks());

function stubResolvedTimeZone(timeZone: string) {
  jest.spyOn(Intl, "DateTimeFormat").mockImplementation(
    () =>
      ({
        resolvedOptions: () => ({ timeZone }),
      }) as unknown as Intl.DateTimeFormat,
  );
}

describe("deviceTimeZone", () => {
  it("returns the device timezone Intl resolves", () => {
    stubResolvedTimeZone("Asia/Karachi");
    expect(deviceTimeZone()).toBe("Asia/Karachi");
  });

  it("returns undefined when Intl resolves an empty timezone", () => {
    stubResolvedTimeZone("");
    expect(deviceTimeZone()).toBeUndefined();
  });

  it("returns undefined when Intl throws", () => {
    jest.spyOn(Intl, "DateTimeFormat").mockImplementation(() => {
      throw new RangeError("no Intl");
    });
    expect(deviceTimeZone()).toBeUndefined();
  });
});
