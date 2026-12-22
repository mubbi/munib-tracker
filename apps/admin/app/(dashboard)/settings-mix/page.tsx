export const dynamic = "force-dynamic";

import { SlidersHorizontal } from "lucide-react";
import { BarList } from "@/components/ui/charts";
import { PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { getSettingsMixOverview } from "@/lib/queries/settings-mix";
import {
  fieldsByGroup,
  foldDistribution,
  MIN_BUCKET_PEOPLE,
  SETTING_GROUP_TITLES,
  type SettingsEntity,
} from "@/lib/settings-mix";
import { formatDate, formatNumber, formatRelativeTime } from "@/lib/utils";

const HOLDER_LABELS: Record<SettingsEntity, string> = {
  preferences: "With synced preferences",
  location: "With a synced prayer location",
  quran_prefs: "With Qur'an reader settings",
  hadith_prefs: "With hadith reader settings",
  tours_seen: "With feature tours recorded",
};

function share(value: number, total: number): string {
  return total > 0 ? `${((value / total) * 100).toFixed(1)}%` : "—";
}

/**
 * Module 19 — App settings. Which settings signed-in people choose (language,
 * theme, prayer calculation, fiqh school, reader options, tours), from the
 * synced settings blobs. Aggregates only: categorical codes, no coordinates,
 * places or names, and values held by fewer than 10 people are grouped.
 */
export default async function SettingsMixPage() {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/settings-mix");
  const { holders, distributions, generatedAt } = await getSettingsMixOverview();

  return (
    <PageShell
      title="App settings"
      moduleLabel="19"
      icon={<SlidersHorizontal className="h-5 w-5" />}
      description="Which settings signed-in people choose: language, theme, prayer calculation, fiqh school and reader options. Aggregates only — guests and device-only settings aren't visible."
    >
      <p className="text-xs text-fg-subtle">
        Figures are cached for up to 10 minutes — updated{" "}
        <time dateTime={generatedAt.toISOString()} title={formatDate(generatedAt)}>
          {formatRelativeTime(generatedAt)}
        </time>
        . Values held by fewer than {MIN_BUCKET_PEOPLE} people are grouped as "Other"; locations are
        never read beyond the country code.
      </p>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {(Object.keys(HOLDER_LABELS) as SettingsEntity[]).map((entity) => (
          <StatCard
            key={entity}
            label={HOLDER_LABELS[entity]}
            value={formatNumber(holders[entity] ?? 0)}
          />
        ))}
      </div>

      {fieldsByGroup().map(({ group, fields }) => {
        const meta = SETTING_GROUP_TITLES[group];
        return (
          <section key={group} className="space-y-3" aria-labelledby={`settings-${group}`}>
            <div>
              <h2 id={`settings-${group}`} className="text-base font-semibold text-fg">
                {meta.title}
              </h2>
              <p className="text-sm text-fg-subtle">{meta.description}</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {fields.map((field) => {
                const total = holders[field.entity] ?? 0;
                const bars = foldDistribution(field, distributions[field.key] ?? []);
                return (
                  <SectionCard
                    key={field.key}
                    title={field.title}
                    description={field.description ?? `Share of ${formatNumber(total)} people.`}
                  >
                    <BarList
                      data={bars.map((bar) => ({
                        label: bar.label,
                        value: bar.value,
                        hint: share(bar.value, total),
                      }))}
                      emptyMessage="No synced data yet"
                    />
                  </SectionCard>
                );
              })}
            </div>
          </section>
        );
      })}
    </PageShell>
  );
}
