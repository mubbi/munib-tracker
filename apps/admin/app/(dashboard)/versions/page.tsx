export const dynamic = "force-dynamic";

import { Pencil, Plus, Smartphone, Trash2 } from "lucide-react";
import Link from "next/link";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field, FormActions } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { DataTable, PageShell, SectionCard } from "@/components/ui/shell";
import { InstalledVersionsCard } from "@/components/versions/installed-versions-card";
import { VersionImpactHint } from "@/components/versions/version-impact-hint";
import { withNoticeParam } from "@/lib/action-notices";
import { deleteAppVersion, upsertAppVersion } from "@/lib/actions/support";
import {
  APP_VERSION_PLATFORM_LABELS,
  type AppVersionPlatform,
  describeAppVersionGate,
  isAppVersionPlatform,
  isTvAppVersionPlatform,
  listAppVersionSlots,
} from "@/lib/app-versions";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { runFormAction } from "@/lib/form-action";
import { type PlatformInstalls, summarizeInstalledVersions } from "@/lib/installed-versions";
import { canManageAppVersions } from "@/lib/permissions";
import { getInstalledVersions } from "@/lib/queries/installed-versions";
import { getAppVersions } from "@/lib/queries/metrics";
import { formatDate } from "@/lib/utils";

type VersionsPageProps = {
  searchParams: Promise<{ edit?: string; error?: string; done?: string }>;
};

/** Same rule the server action and API enforce (x.y.z, up to 5 digits per part). */
const VERSION_INPUT_PROPS = {
  required: true,
  pattern: "\\d{1,5}\\.\\d{1,5}\\.\\d{1,5}",
  title: "Use x.y.z, e.g. 1.9.0",
  inputMode: "decimal",
  autoComplete: "off",
  spellCheck: false,
} as const;

const MESSAGE_MAX = 500;

export default async function VersionsPage({ searchParams }: VersionsPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/versions");
  const [versions, installed] = await Promise.all([getAppVersions(), getInstalledVersions()]);
  const slots = listAppVersionSlots(versions);
  const installs = installed ? summarizeInstalledVersions(installed.rows, slots) : null;
  const canManage = canManageAppVersions(session.role);
  const { edit, error, done } = await searchParams;
  // The platform comes from the URL and is locked in the form, so saving can only ever
  // write the row being edited — never silently overwrite another platform.
  const editing =
    canManage && edit && isAppVersionPlatform(edit)
      ? (slots.find((s) => s.platform === edit) ?? null)
      : null;
  const missing = slots.filter((s) => s.row == null);

  return (
    <PageShell
      title="App versions & force update"
      moduleLabel="5"
      icon={<Smartphone className="h-5 w-5" />}
      description="Each build family is gated on its own row. Below Latest: a dismissible “Update available” prompt (closing it is remembered). Below Soft min: the same prompt, back on every launch. Below Hard min: blocked until they update."
    >
      <ActionErrorAlert error={error} />
      <ActionNoticeAlert params={{ error, done }} />

      {!canManage ? (
        <Alert variant="info">
          Read-only for your role. App version control requires the ops or super_admin role.
        </Alert>
      ) : missing.length > 0 && !editing ? (
        <Alert variant="warning" title="Platforms without a version gate">
          {missing.map((s) => APP_VERSION_PLATFORM_LABELS[s.platform]).join(", ")} — these installs
          never see an update prompt. Use “Set up” below to add one.
        </Alert>
      ) : null}

      {editing ? (
        <VersionForm
          platform={editing.platform}
          row={editing.row}
          installs={installs?.find((p) => p.platform === editing.platform) ?? null}
        />
      ) : null}

      <SectionCard
        title="Platforms"
        description="Apple Watch and Wear OS have no row: they never contact the API and update together with the phone app."
      >
        <DataTable
          rows={slots}
          rowKey={(s) => s.platform}
          columns={[
            {
              key: "platform",
              header: "Platform",
              render: (s) => (
                <div>
                  <span className="font-medium text-fg">
                    {APP_VERSION_PLATFORM_LABELS[s.platform]}
                  </span>
                  <p className="font-mono text-xs text-fg-subtle">{s.platform}</p>
                </div>
              ),
            },
            {
              key: "effect",
              header: "Effect",
              render: (s) => {
                if (!s.row) return <Badge variant="muted">Not configured — no prompts</Badge>;
                const { blocksBelow, repromptsBelow, promptsOnceBelow } = describeAppVersionGate(
                  s.row,
                );
                return (
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="danger" dot>
                      Blocked &lt; {blocksBelow}
                    </Badge>
                    {repromptsBelow ? (
                      <Badge variant="warning" dot>
                        Every launch &lt; {repromptsBelow}
                      </Badge>
                    ) : null}
                    {promptsOnceBelow ? (
                      <Badge variant="info" dot>
                        Once &lt; {promptsOnceBelow}
                      </Badge>
                    ) : null}
                  </div>
                );
              },
            },
            { key: "latest", header: "Latest", render: (s) => s.row?.latestVersion ?? "—" },
            { key: "soft", header: "Soft min", render: (s) => s.row?.minSoftVersion ?? "—" },
            { key: "hard", header: "Hard min", render: (s) => s.row?.minHardVersion ?? "—" },
            {
              key: "message",
              header: "Message",
              className: "max-w-xs truncate",
              render: (s) =>
                s.row?.message ? (
                  <span title={s.row.message}>{s.row.message}</span>
                ) : (
                  <span className="text-fg-faint">Default (translated)</span>
                ),
            },
            {
              key: "updated",
              header: "Updated",
              render: (s) => (s.row ? formatDate(s.row.updatedAt) : "—"),
            },
            ...(canManage
              ? [
                  {
                    key: "actions",
                    header: "Actions",
                    className: "text-right",
                    render: (s: (typeof slots)[number]) => (
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <Link
                          href={`/versions?edit=${s.platform}`}
                          className={buttonClasses(
                            s.row ? "secondary" : "primary",
                            undefined,
                            "sm",
                          )}
                          aria-current={editing?.platform === s.platform ? "true" : undefined}
                        >
                          {s.row ? (
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                          ) : (
                            <Plus className="h-3.5 w-3.5" aria-hidden />
                          )}
                          {s.row ? "Edit" : "Set up"}
                        </Link>
                        {s.row ? (
                          <form
                            action={async () => {
                              "use server";
                              await runFormAction(
                                "/versions",
                                async () => deleteAppVersion(await getActionContext(), s.platform),
                                { success: withNoticeParam("/versions", "version_deleted") },
                              );
                            }}
                          >
                            <ConfirmSubmit
                              variant="danger"
                              size="sm"
                              tone="danger"
                              title="Delete version config"
                              message={`Delete the version config for ${APP_VERSION_PLATFORM_LABELS[s.platform]}? Those installs get no update prompt until it is set up again.`}
                              confirmLabel="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                              Delete
                            </ConfirmSubmit>
                          </form>
                        ) : null}
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </SectionCard>

      <InstalledVersionsCard
        installs={installs}
        unreported={installed?.unreported ?? 0}
        generatedAt={installed?.generatedAt ?? null}
      />
    </PageShell>
  );
}

type VersionFormProps = {
  platform: AppVersionPlatform;
  row: {
    latestVersion: string;
    minSoftVersion: string;
    minHardVersion: string;
    message: string | null;
    storeUrl: string | null;
  } | null;
  /** Active devices on this platform per installed version (D82); null when unavailable. */
  installs?: PlatformInstalls | null;
};

/** Edit (or first set-up) form for exactly one platform. */
function VersionForm({ platform, row, installs }: VersionFormProps) {
  const label = APP_VERSION_PLATFORM_LABELS[platform];
  const tv = isTvAppVersionPlatform(platform);

  return (
    <SectionCard
      title={row ? `Edit ${label}` : `Set up ${label}`}
      description={
        tv
          ? "TV builds open the TV's own store app (App Store, Play Store app or Amazon Appstore) — no store URL needed."
          : "Changes reach clients within about 5 minutes (API version cache)."
      }
      action={
        <Link href="/versions" className={buttonClasses("ghost", undefined, "sm")}>
          Cancel
        </Link>
      }
    >
      <form
        className="space-y-5"
        action={async (formData) => {
          "use server";
          // A rejected save keeps the editor open (?edit=) so the error shows next to it.
          await runFormAction(
            `/versions?edit=${platform}`,
            async () =>
              upsertAppVersion(await getActionContext(), {
                platform,
                latestVersion: String(formData.get("latestVersion") ?? ""),
                minSoftVersion: String(formData.get("minSoftVersion") ?? ""),
                minHardVersion: String(formData.get("minHardVersion") ?? ""),
                message: String(formData.get("message") ?? ""),
                storeUrl: tv ? "" : String(formData.get("storeUrl") ?? ""),
              }),
            { success: withNoticeParam("/versions", "version_saved") },
          );
        }}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="Latest version"
            hint="Below this: prompt once (closing it is remembered)"
            required
          >
            <Input
              name="latestVersion"
              placeholder="1.9.0"
              defaultValue={row?.latestVersion ?? ""}
              {...VERSION_INPUT_PROPS}
            />
          </Field>
          <Field label="Soft min" hint="Below this: prompt returns every launch" required>
            <Input
              name="minSoftVersion"
              placeholder="1.8.0"
              defaultValue={row?.minSoftVersion ?? ""}
              {...VERSION_INPUT_PROPS}
            />
          </Field>
          <Field label="Hard min" hint="Below this: blocked until updated" required>
            <Input
              name="minHardVersion"
              placeholder="1.5.0"
              defaultValue={row?.minHardVersion ?? ""}
              {...VERSION_INPUT_PROPS}
            />
          </Field>
          {tv ? null : (
            <Field
              label="Store URL"
              hint="Optional — defaults to the official listing in the user's country"
              className="sm:col-span-3"
            >
              <Input
                name="storeUrl"
                type="url"
                placeholder="https://apps.apple.com/app/id6787222180"
                defaultValue={row?.storeUrl ?? ""}
              />
            </Field>
          )}
          <Field
            label="Update message"
            hint={`Optional, up to ${MESSAGE_MAX} characters. Replaces the translated default text and is shown as written in every language.`}
            className="sm:col-span-3"
          >
            <Textarea
              name="message"
              rows={2}
              maxLength={MESSAGE_MAX}
              className="min-h-[72px]"
              placeholder="Leave empty to use the translated default"
              defaultValue={row?.message ?? ""}
            />
          </Field>
        </div>
        <FormActions className="flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-xs text-fg-subtle">Required order: Hard min ≤ Soft min ≤ Latest.</p>
            {installs ? (
              <VersionImpactHint versions={installs.versions} total={installs.total} />
            ) : null}
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
            <Link href="/versions" className={buttonClasses("secondary", undefined, "sm")}>
              Cancel
            </Link>
            <ConfirmSubmit
              variant="primary"
              size="sm"
              title={`Save ${label} versions`}
              message={`Save these requirements for ${label}? Builds below Hard min will be blocked, and builds below Soft min will see the prompt on every launch.`}
              confirmLabel="Save"
            >
              {row ? "Save changes" : "Set up platform"}
            </ConfirmSubmit>
          </div>
        </FormActions>
      </form>
    </SectionCard>
  );
}
