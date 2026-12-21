import "server-only";
import { syncRecordsTable } from "@munib-tracker/db/schema";
import { type SQL, sql } from "drizzle-orm";
import { getDb } from "../db";
import {
  assertSafePath,
  CUSTOMISED,
  DEFAULT,
  type DistributionRow,
  JSON_NULL_MARKER,
  SETTING_FIELDS,
  SETTINGS_ENTITIES,
  type SettingField,
  type SettingsEntity,
} from "../settings-mix";

/**
 * App settings (module 19): per-setting distributions from the synced settings
 * blobs. One scan per entity; every setting of that entity is a branch of a
 * `union all` over the parsed rows. Only the categorical paths in
 * `SETTING_FIELDS` are read — never coordinates, labels, names or other free
 * text — and small buckets are folded on the page (`foldDistribution`).
 * Cached per instance for 10 minutes.
 */

const OVERVIEW_TTL_MS = 10 * 60_000;
/** Longest code we show; anything longer is cut (codes are short ids). */
const MAX_VALUE_LENGTH = 64;
/** Row key for the per-entity holder count (no `SETTING_FIELDS` key may use it). */
const TOTAL_FIELD = "holders";

function jsonPath(path: readonly string[]): SQL {
  assertSafePath(path);
  return sql.raw(`'{${path.join(",")}}'`);
}

function fieldKey(key: string): SQL {
  assertSafePath([key]);
  return sql.raw(`'${key}'`);
}

/** One `union all` branch: `(field, value, people)` rows for a setting. */
function fieldBranch(field: SettingField): SQL {
  const p = jsonPath(field.path);
  const at = sql`(d #> ${p})`;
  const key = fieldKey(field.key);
  const people = sql`count(distinct uid)::int`;
  switch (field.kind) {
    case "value":
      return sql`select ${key} as field,
        case jsonb_typeof(${at})
          when 'string' then left(${at} #>> '{}', ${sql.raw(String(MAX_VALUE_LENGTH))})
          when 'number' then ${at} #>> '{}'
          when 'boolean' then ${at} #>> '{}'
          when 'null' then ${sql.raw(`'${JSON_NULL_MARKER}'`)}
        end as value, ${people} as people
        from parsed group by 2`;
    case "elements":
      return sql`select ${key} as field,
        left(e #>> '{}', ${sql.raw(String(MAX_VALUE_LENGTH))}) as value, ${people} as people
        from parsed cross join lateral jsonb_array_elements(
          case when jsonb_typeof(${at}) = 'array' then ${at} else '[]'::jsonb end
        ) as e
        where jsonb_typeof(e) = 'string'
        group by 2`;
    case "customised":
      return sql`select ${key} as field,
        case
          when jsonb_typeof(${at}) = 'array'
            then case when jsonb_array_length(${at}) > 0 then '${sql.raw(CUSTOMISED)}' else '${sql.raw(DEFAULT)}' end
          when jsonb_typeof(${at}) = 'object'
            then case when ${at} <> '{}'::jsonb then '${sql.raw(CUSTOMISED)}' else '${sql.raw(DEFAULT)}' end
          else '${sql.raw(DEFAULT)}'
        end as value, ${people} as people
        from parsed group by 2`;
    case "nonZeroOffsets":
      return sql`select ${key} as field,
        case when exists (
          select 1 from jsonb_each(case when jsonb_typeof(${at}) = 'object' then ${at} else '{}'::jsonb end) as a
          where jsonb_typeof(a.value) = 'number' and (a.value #>> '{}')::numeric <> 0
        ) then '${sql.raw(CUSTOMISED)}' else '${sql.raw(DEFAULT)}' end as value, ${people} as people
        from parsed group by 2`;
  }
}

/**
 * Rows of one entity: `parsed` holds each live record's JSON object. A row whose
 * text doesn't look like a JSON object is skipped instead of failing the page
 * (CASE fixes the evaluation order; pg_input_is_valid needs PG16+).
 */
async function entityDistributions(entity: SettingsEntity, fields: readonly SettingField[]) {
  const branches = [
    sql`select ${fieldKey(TOTAL_FIELD)} as field, null::text as value, ${sql`count(distinct uid)::int`} as people from parsed`,
    ...fields.map(fieldBranch),
  ];
  const result = await getDb().execute(sql`
    with raw as (
      select ${syncRecordsTable.userId} as uid,
        case
          when ${syncRecordsTable.data}::text ~ '^\\s*[{]' and ${syncRecordsTable.data}::text ~ '[}]\\s*$'
          then (${syncRecordsTable.data}::text)::jsonb
        end as d
      from ${syncRecordsTable}
      where ${syncRecordsTable.entity} = ${entity} and ${syncRecordsTable.deletedAt} is null
    ),
    parsed as materialized (select uid, d from raw where jsonb_typeof(d) = 'object')
    ${sql.join(branches, sql` union all `)}
  `);
  const rows = result.rows as { field: string; value: string | null; people: unknown }[];
  let holders = 0;
  const byField = new Map<string, DistributionRow[]>();
  for (const row of rows) {
    const people = Number(row.people ?? 0);
    if (row.field === TOTAL_FIELD) {
      holders = people;
      continue;
    }
    const list = byField.get(row.field) ?? [];
    list.push({ value: row.value ?? null, people });
    byField.set(row.field, list);
  }
  return { holders, byField };
}

export type SettingsMixOverview = {
  /** People with each settings record (signed-in sync users only). */
  holders: Record<SettingsEntity, number>;
  /** Raw (unfolded) rows per `SETTING_FIELDS` key — fold before display. */
  distributions: Record<string, DistributionRow[]>;
  generatedAt: Date;
};

async function loadSettingsMix(now: Date): Promise<SettingsMixOverview> {
  const holders = {} as Record<SettingsEntity, number>;
  const distributions: Record<string, DistributionRow[]> = {};
  // Sequential on purpose: the serverless pool has one connection anyway.
  for (const entity of SETTINGS_ENTITIES) {
    const fields = SETTING_FIELDS.filter((f) => f.entity === entity);
    const { holders: count, byField } = await entityDistributions(entity, fields);
    holders[entity] = count;
    for (const field of fields) distributions[field.key] = byField.get(field.key) ?? [];
  }
  return { holders, distributions, generatedAt: now };
}

let cached: SettingsMixOverview | null = null;

export async function getSettingsMixOverview(now = new Date()): Promise<SettingsMixOverview> {
  if (cached && now.getTime() - cached.generatedAt.getTime() < OVERVIEW_TTL_MS) return cached;
  cached = await loadSettingsMix(now);
  return cached;
}
