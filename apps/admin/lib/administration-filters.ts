/**
 * The Administration page has three independent GET filter bars (admin users,
 * admin sessions, audit log) on one URL. Each bar must carry the other two
 * sections' params, or applying one filter silently clears the others.
 */
export const ADMINISTRATION_FILTER_SECTIONS = {
  admins: ["role", "enabled"],
  sessions: ["sessionPeriod", "sessionFrom", "sessionTo"],
  audit: ["period", "from", "to", "action", "actor", "targetType"],
} as const;

export type AdministrationFilterSection = keyof typeof ADMINISTRATION_FILTER_SECTIONS;

type Params = Record<string, string | string[] | undefined>;

function clean(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

/** Filter params of every section except `section` (hidden inputs for that section's bar). */
export function otherSectionParams(
  params: Params,
  section: AdministrationFilterSection,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [name, keys] of Object.entries(ADMINISTRATION_FILTER_SECTIONS)) {
    if (name === section) continue;
    for (const key of keys) {
      const value = clean(params[key]);
      if (value) out[key] = value;
    }
  }
  return out;
}

/** `/administration` with the given params (empty values dropped). */
export function administrationHref(values: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) query.set(key, value);
  }
  const qs = query.toString();
  return qs ? `/administration?${qs}` : "/administration";
}

/** Every filter param plus the audit `page` — where form actions return to. */
export function currentAdministrationHref(params: Params): string {
  const values: Record<string, string | undefined> = {};
  for (const keys of Object.values(ADMINISTRATION_FILTER_SECTIONS)) {
    for (const key of keys) values[key] = clean(params[key]);
  }
  const page = clean(params.page);
  if (page && page !== "1") values.page = page;
  return administrationHref(values);
}
