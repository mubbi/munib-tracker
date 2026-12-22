import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { circleJoinRequestsTable, circlesTable } from "./circles";

/**
 * The D90 public khatm mirror must match the API migration
 * `1720000084000-PublicKhatms` (which owns the DDL): same names, lengths,
 * defaults and indexes, so admin reads and writes hit real columns.
 */

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
  Object.fromEntries(
    getTableConfig(table).columns.map((column) => [
      column.name,
      {
        type: column.getSQLType(),
        notNull: column.notNull,
        default: column.default,
      },
    ]),
  );

const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
  Object.fromEntries(
    getTableConfig(table).indexes.map((index) => [
      index.config.name,
      {
        unique: index.config.unique,
        partial: index.config.where !== undefined,
        columns: index.config.columns.map((column) => ("name" in column ? column.name : "?")),
      },
    ]),
  );

describe("circles mirror: public khatm columns (D90)", () => {
  it("adds visibility + joinMode with the migration's lengths and defaults", () => {
    expect(columnsOf(circlesTable)).toMatchObject({
      visibility: { type: "varchar(8)", notNull: true, default: "private" },
      joinMode: { type: "varchar(8)", notNull: true, default: "instant" },
    });
  });

  it("mirrors the partial browse index over public khatm groups", () => {
    expect(indexesOf(circlesTable).circles_public_khatm_idx).toEqual({
      unique: false,
      partial: true,
      columns: ["updatedAt"],
    });
  });
});

describe("circle_join_requests mirror (D90)", () => {
  it("is the migration's table with its columns", () => {
    expect(getTableConfig(circleJoinRequestsTable).name).toBe("circle_join_requests");
    expect(columnsOf(circleJoinRequestsTable)).toEqual({
      id: { type: "uuid", notNull: true, default: undefined },
      circleId: { type: "uuid", notNull: true, default: undefined },
      requesterId: { type: "uuid", notNull: true, default: undefined },
      displayName: { type: "varchar(32)", notNull: false, default: undefined },
      status: { type: "varchar(10)", notNull: true, default: "pending" },
      createdAt: expect.objectContaining({ type: "timestamp", notNull: true }),
      decidedAt: { type: "timestamp", notNull: false, default: undefined },
    });
  });

  it("keeps one pending request per circle + requester and the lookup indexes", () => {
    expect(indexesOf(circleJoinRequestsTable)).toEqual({
      circle_join_requests_pending_unique: {
        unique: true,
        partial: true,
        columns: ["circleId", "requesterId"],
      },
      circle_join_requests_circle_idx: {
        unique: false,
        partial: false,
        columns: ["circleId", "status", "createdAt"],
      },
      circle_join_requests_requester_idx: {
        unique: false,
        partial: false,
        columns: ["requesterId", "status"],
      },
    });
  });

  it("goes with its circle (ON DELETE CASCADE)", () => {
    const [fk] = getTableConfig(circleJoinRequestsTable).foreignKeys;
    expect(fk?.onDelete).toBe("cascade");
    expect(fk?.reference().foreignTable).toBe(circlesTable);
  });
});
