import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  utf8Decode,
  utf8Encode,
  wipeBytes,
} from "./encoding";

const bytes = (...values: number[]) => Uint8Array.from(values);

describe("vault encoding", () => {
  describe("base64", () => {
    it.each([
      [bytes(), ""],
      [bytes(0x66), "Zg=="],
      [bytes(0x66, 0x6f), "Zm8="],
      [bytes(0x66, 0x6f, 0x6f), "Zm9v"],
      [bytes(0xff, 0xfe, 0xfd, 0xfc), "//79/A=="],
    ])("encodes %p as %p and decodes it back", (input, encoded) => {
      expect(bytesToBase64(input)).toBe(encoded);
      expect(base64ToBytes(encoded)).toEqual(input);
    });

    it("matches Node's encoder on arbitrary bytes", () => {
      const input = Uint8Array.from({ length: 257 }, (_, i) => (i * 37) % 256);
      const encoded = bytesToBase64(input);
      expect(encoded).toBe(Buffer.from(input).toString("base64"));
      expect(base64ToBytes(encoded)).toEqual(input);
    });

    it("rejects a length that is not a multiple of four", () => {
      expect(() => base64ToBytes("abc")).toThrow(TypeError);
    });

    it("rejects characters outside the alphabet", () => {
      expect(() => base64ToBytes("ab$d")).toThrow("invalid base64");
    });

    it("rejects padding in the middle of the value", () => {
      expect(() => base64ToBytes("a=bcdefg")).toThrow("invalid base64");
    });
  });

  it("hex-encodes with zero padding", () => {
    expect(bytesToHex(bytes(0, 1, 0xab, 0xff))).toBe("0001abff");
    expect(bytesToHex(bytes())).toBe("");
  });

  describe("utf-8", () => {
    it.each([
      ["ascii", "A", [0x41]],
      ["two-byte", "é", [0xc3, 0xa9]],
      ["three-byte", "€", [0xe2, 0x82, 0xac]],
      ["four-byte", "😀", [0xf0, 0x9f, 0x98, 0x80]],
    ])("round-trips a %s character", (_label, text, encoded) => {
      expect([...utf8Encode(text)]).toEqual(encoded);
      expect(utf8Decode(Uint8Array.from(encoded))).toBe(text);
    });

    it("round-trips mixed Arabic and English text", () => {
      const text = "Salah — الصلاة ✓";
      expect(utf8Decode(utf8Encode(text))).toBe(text);
    });

    it("replaces a lone surrogate with U+FFFD", () => {
      expect([...utf8Encode("\ud800")]).toEqual([0xef, 0xbf, 0xbd]);
    });

    it("rejects an invalid lead byte", () => {
      expect(() => utf8Decode(bytes(0xff))).toThrow("invalid utf-8");
    });

    it("rejects a bad continuation byte", () => {
      expect(() => utf8Decode(bytes(0xc3, 0x41))).toThrow("invalid utf-8");
    });

    it("rejects a truncated sequence", () => {
      expect(() => utf8Decode(bytes(0xe2, 0x82))).toThrow("invalid utf-8");
    });
  });

  describe("wipeBytes", () => {
    it("zeroes the buffer in place", () => {
      const secret = bytes(1, 2, 3);
      wipeBytes(secret);
      expect([...secret]).toEqual([0, 0, 0]);
    });

    it("ignores null and undefined", () => {
      expect(() => wipeBytes(null)).not.toThrow();
      expect(() => wipeBytes(undefined)).not.toThrow();
    });
  });
});
