import { type ArgumentMetadata, BadRequestException, ValidationPipe } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { UpsertPushTokenDto } from "./notifications.dto";

/** Same options as the global pipe in `create-app.ts`. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});
const metadata: ArgumentMetadata = { type: "body", metatype: UpsertPushTokenDto };
const BASE = { token: "ExponentPushToken[abc]", platform: "expo" };

describe("UpsertPushTokenDto.timeZone", () => {
  it("accepts a valid IANA zone", async () => {
    await expect(
      pipe.transform({ ...BASE, timeZone: "Asia/Karachi" }, metadata),
    ).resolves.toMatchObject({ timeZone: "Asia/Karachi" });
  });

  it.each([
    ["garbage", "not a zone!"],
    ["an over-long string", "x".repeat(500)],
    ["a number", 42],
    ["an object", { zone: "Asia/Karachi" }],
    ["null", null],
  ])(
    "never rejects the registration for %s (the service stores null)",
    async (_label, timeZone) => {
      await expect(pipe.transform({ ...BASE, timeZone }, metadata)).resolves.toBeInstanceOf(
        UpsertPushTokenDto,
      );
    },
  );

  it("keeps working for old builds that send no zone", async () => {
    const dto = (await pipe.transform({ ...BASE }, metadata)) as UpsertPushTokenDto;
    expect(dto.timeZone).toBeUndefined();
  });

  it("still forbids unknown fields", async () => {
    await expect(pipe.transform({ ...BASE, tz: "Asia/Karachi" }, metadata)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
