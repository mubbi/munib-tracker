export const dynamic = "force-dynamic";
// Saving a model source downloads and checks each new URL first (up to 5 × 88 MB).
export const maxDuration = 300;

import {
  APP_VERSION_PLATFORM_LABELS,
  APP_VERSION_PLATFORMS,
} from "@munib-tracker/shared/app-version-platforms";
import { listRecitationModelFiles } from "@munib-tracker/shared/recitation-models";
import {
  MODEL_SOURCES_MAX_URLS_PER_FILE,
  REMOTE_CONFIG_BANNER_MAX_LENGTH,
  REMOTE_CONFIG_BANNER_SEVERITIES,
  REMOTE_CONFIG_CACHE_SECONDS,
  REMOTE_CONFIG_SWITCH_INFO,
  REMOTE_CONFIG_SWITCHES,
} from "@munib-tracker/shared/remote-config";
import { ToggleRight } from "lucide-react";
import Link from "next/link";
import { BannerPreview } from "@/components/remote-config/banner-preview";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Checkbox, Select, Textarea } from "@/components/ui/input";
import { PageShell, SectionCard } from "@/components/ui/shell";
import { SubmitButton } from "@/components/ui/submit-button";
import { withNoticeParam } from "@/lib/action-notices";
import {
  clearRemoteConfigBanner,
  saveModelSources,
  saveRemoteConfigBanner,
  setRemoteConfigSwitch,
} from "@/lib/actions/remote-config";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { humanizeEnum } from "@/lib/display";
import { runFormAction } from "@/lib/form-action";
import {
  checkModelFiles,
  listModelSources,
  type ModelSourceCheck,
  type ModelSourceRole,
  PROBLEM_LABEL,
  summarizeChecks,
} from "@/lib/model-source-health";
import { getRemoteConfigState } from "@/lib/queries/remote-config";
import { formatDate } from "@/lib/utils";

const PATH = "/remote-config";

const SEVERITY_BADGE = { info: "info", warning: "warning", critical: "danger" } as const;

const ENGINE_LABEL = {
  "tilawa-zipformer": "Zipformer (recommended)",
  "tilawa-fastconformer": "FastConformer (alternate)",
} as const;

function formatMegabytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${bytes} B`;
}

const ROLE_LABEL: Record<ModelSourceRole, string> = {
  admin: "Yours",
  bundled: "Bundled",
  mirror: "Mirror",
  web: "Web",
};

const LEVEL_BADGE = { ok: "brand", degraded: "warning", down: "danger" } as const;

/** One source's check result: status, size, browser access and time. */
function SourceCheckBadge({ check }: { check: ModelSourceCheck }) {
  const detail = [
    check.status != null ? `HTTP ${check.status}` : null,
    check.bytes != null ? formatMegabytes(check.bytes) : null,
    check.cors == null ? null : check.cors ? "browser OK" : "no CORS (native only)",
    `${check.ms} ms`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Badge variant={check.ok ? "brand" : "danger"} dot>
        {check.ok ? "OK" : check.problem ? PROBLEM_LABEL[check.problem] : "Failed"}
      </Badge>
      <span className="text-fg-subtle">{detail}</span>
    </span>
  );
}

type RemoteConfigPageProps = {
  searchParams: Promise<{ error?: string; done?: string; check?: string }>;
};

export default async function RemoteConfigPage({ searchParams }: RemoteConfigPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, PATH);
  const params = await searchParams;
  const state = await getRemoteConfigState().catch(() => null);
  // "Check sources" (?check=<sha256> or all): live HEAD probes of every source.
  const modelFiles = listRecitationModelFiles();
  const checkFiles =
    params.check === "all" ? modelFiles : modelFiles.filter((file) => file.sha256 === params.check);
  const health =
    state && checkFiles.length > 0
      ? await checkModelFiles(checkFiles, state.config.modelSources)
      : null;

  return (
    <PageShell
      title="Remote config"
      moduleLabel="20"
      icon={<ToggleRight className="h-5 w-5" />}
      description="Kill switches for features that depend on outside services, one in-app banner, and download sources for the on-device listener. The API serves them to the app; nothing here changes stored user data."
    >
      <ActionErrorAlert error={params.error} />
      <ActionNoticeAlert params={params} />
      <Alert variant="info">
        Changes reach apps within about {REMOTE_CONFIG_CACHE_SECONDS} seconds (API cache), the next
        time the app opens or returns to the foreground. App builds from before Dec 2026 ignore
        remote config entirely. A switch only ever turns a feature off; if the API can’t be reached,
        apps keep everything on.
        {state?.lastChange
          ? ` Last changed by ${state.lastChange.by ?? "unknown"} at ${formatDate(state.lastChange.at)}.`
          : ""}
      </Alert>

      {state ? (
        <>
          <SectionCard
            title="Kill switches"
            description="Off hides the feature in the app with a short ‘temporarily unavailable’ note."
            action={
              state.switchesOff.length > 0 ? (
                <Badge variant="warning" dot>
                  {state.switchesOff.length} off
                </Badge>
              ) : (
                <Badge variant="brand" dot>
                  All on
                </Badge>
              )
            }
          >
            <ul className="grid gap-3 md:grid-cols-2">
              {REMOTE_CONFIG_SWITCHES.map((name) => {
                const info = REMOTE_CONFIG_SWITCH_INFO[name];
                const enabled = state.config.switches[name];
                return (
                  <li
                    key={name}
                    className="flex flex-col gap-3 rounded-lg border border-line p-4 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-medium text-fg">
                        {info.label}
                        <Badge variant={enabled ? "brand" : "danger"} dot>
                          {enabled ? "On" : "Off"}
                        </Badge>
                      </p>
                      <p className="mt-1 text-xs text-fg-subtle">Off: {info.off}</p>
                    </div>
                    <form
                      className="shrink-0"
                      action={async () => {
                        "use server";
                        await runFormAction(
                          PATH,
                          async () =>
                            setRemoteConfigSwitch(await getActionContext(), name, !enabled),
                          { success: withNoticeParam(PATH, "switch_saved") },
                        );
                      }}
                    >
                      {enabled ? (
                        <ConfirmSubmit
                          variant="danger"
                          size="sm"
                          tone="danger"
                          title={`Turn off ${info.label}?`}
                          message={`${info.off} Every user on a current app build is affected within about a minute.`}
                          confirmLabel="Turn off"
                        >
                          Turn off
                        </ConfirmSubmit>
                      ) : (
                        <SubmitButton size="sm" pendingLabel="Turning on…">
                          Turn back on
                        </SubmitButton>
                      )}
                    </form>
                  </li>
                );
              })}
            </ul>
          </SectionCard>

          <SectionCard
            title="In-app banner"
            description="One dismissible banner at the top of the app. Publishing again (even unchanged) shows it again to people who dismissed it."
            action={
              state.config.banner ? (
                <Badge variant={SEVERITY_BADGE[state.config.banner.severity]} dot>
                  Live · {humanizeEnum(state.config.banner.severity)}
                </Badge>
              ) : (
                <Badge variant="muted">No banner</Badge>
              )
            }
          >
            {state.config.banner ? (
              <div className="mb-4 flex flex-col gap-2 rounded-lg border border-line bg-surface-muted/40 p-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="whitespace-pre-wrap break-words text-sm text-fg">
                    {state.config.banner.message}
                  </p>
                  <p className="mt-1 text-xs text-fg-subtle">
                    Shown on{" "}
                    {state.config.banner.platforms
                      ? state.config.banner.platforms
                          .map((p) => APP_VERSION_PLATFORM_LABELS[p])
                          .join(", ")
                      : "every platform"}
                  </p>
                </div>
                <form
                  className="shrink-0"
                  action={async () => {
                    "use server";
                    await runFormAction(
                      PATH,
                      async () => clearRemoteConfigBanner(await getActionContext()),
                      { success: withNoticeParam(PATH, "banner_cleared") },
                    );
                  }}
                >
                  <ConfirmSubmit
                    variant="secondary"
                    size="sm"
                    title="Remove the banner?"
                    message="Apps stop showing it within about a minute."
                    confirmLabel="Remove"
                  >
                    Remove banner
                  </ConfirmSubmit>
                </form>
              </div>
            ) : null}

            <form
              className="space-y-4"
              action={async (formData) => {
                "use server";
                await runFormAction(
                  PATH,
                  async () =>
                    saveRemoteConfigBanner(await getActionContext(), {
                      message: formData.get("message"),
                      severity: formData.get("severity"),
                      platforms: formData.getAll("platforms"),
                    }),
                  { success: withNoticeParam(PATH, "banner_saved") },
                );
              }}
            >
              <Field
                label="Message"
                required
                hint={`Up to ${REMOTE_CONFIG_BANNER_MAX_LENGTH} characters, shown as written in every language.`}
              >
                <Textarea
                  name="message"
                  required
                  rows={3}
                  maxLength={REMOTE_CONFIG_BANNER_MAX_LENGTH}
                  defaultValue={state.config.banner?.message ?? ""}
                />
              </Field>
              <Field label="Severity">
                <Select name="severity" defaultValue={state.config.banner?.severity ?? "info"}>
                  {REMOTE_CONFIG_BANNER_SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {humanizeEnum(s)}
                    </option>
                  ))}
                </Select>
              </Field>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-fg">
                  Platforms <span className="font-normal text-fg-subtle">(none ticked = all)</span>
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {APP_VERSION_PLATFORMS.map((p) => (
                    <Checkbox
                      key={p}
                      name="platforms"
                      value={p}
                      label={APP_VERSION_PLATFORM_LABELS[p]}
                      defaultChecked={state.config.banner?.platforms?.includes(p) ?? false}
                    />
                  ))}
                </div>
              </fieldset>
              <BannerPreview />
              <div className="flex justify-end">
                <ConfirmSubmit
                  variant="primary"
                  size="sm"
                  title="Publish the banner?"
                  message="Every user on the chosen platforms (current app builds) sees it within about a minute."
                  confirmLabel="Publish"
                >
                  {state.config.banner ? "Replace banner" : "Publish banner"}
                </ConfirmSubmit>
              </div>
            </form>
          </SectionCard>

          <SectionCard
            title="Model download sources"
            description="Where the app downloads the Qur'an practice listener files. Your URLs are tried first, then the bundled ones, then mirrors (native apps also try this site's own copy of the recommended listener). The app checks every file against its pinned SHA-256, so a source can only serve these exact bytes, and gives up on a host that stops sending for 30 s. When a host removes a file: re-host the same file, add its URL here (it's downloaded and checked before saving), then use Check sources."
            action={
              <span className="flex flex-wrap items-center gap-2">
                {Object.keys(state.config.modelSources).length > 0 ? (
                  <Badge variant="info" dot>
                    {Object.keys(state.config.modelSources).length} overridden
                  </Badge>
                ) : (
                  <Badge variant="muted">Bundled only</Badge>
                )}
                <Link href={`${PATH}?check=all`} className={buttonClasses("secondary", "", "sm")}>
                  Check all sources
                </Link>
              </span>
            }
          >
            <ul className="space-y-3">
              {modelFiles.map((file) => {
                const extra = state.config.modelSources[file.sha256] ?? [];
                const sources = listModelSources(file, state.config.modelSources);
                const checks = health?.get(file.sha256) ?? null;
                const summary = checks ? summarizeChecks(checks) : null;
                return (
                  <li key={file.sha256} className="rounded-lg border border-line p-4">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-fg">
                      <span className="break-all">{file.fileName}</span>
                      <Badge variant="muted">{ENGINE_LABEL[file.engine]}</Badge>
                      <span className="text-xs font-normal text-fg-subtle">
                        {formatMegabytes(file.bytes)}
                      </span>
                      {summary ? (
                        <Badge variant={LEVEL_BADGE[summary.level]} dot>
                          {summary.up}/{summary.total} sources OK
                        </Badge>
                      ) : null}
                      <Link
                        href={`${PATH}?check=${file.sha256}`}
                        className={buttonClasses("ghost", "ml-auto", "xs")}
                      >
                        Check sources
                      </Link>
                    </p>
                    <p className="mt-1 break-all font-mono text-xs text-fg-subtle">
                      sha256 {file.sha256}
                    </p>
                    <details className="mt-2 text-xs text-fg-subtle" open={checks != null}>
                      <summary className="cursor-pointer">
                        Sources the app tries ({sources.length})
                      </summary>
                      <ol className="mt-1 list-decimal space-y-2 pl-5">
                        {sources.map((source) => {
                          const check = checks?.find((c) => c.url === source.url);
                          return (
                            <li key={source.url} className="space-y-1">
                              <span className="flex flex-wrap items-center gap-2">
                                <Badge variant={source.role === "admin" ? "info" : "muted"}>
                                  {ROLE_LABEL[source.role]}
                                </Badge>
                                <span className="break-all">{source.url}</span>
                              </span>
                              {check ? <SourceCheckBadge check={check} /> : null}
                            </li>
                          );
                        })}
                      </ol>
                    </details>
                    <form
                      className="mt-3 space-y-2"
                      action={async (formData) => {
                        "use server";
                        await runFormAction(
                          PATH,
                          async () =>
                            saveModelSources(
                              await getActionContext(),
                              file.sha256,
                              formData.get("urls"),
                            ),
                          { success: withNoticeParam(PATH, "model_sources_saved") },
                        );
                      }}
                    >
                      <Field
                        label="Extra sources"
                        hint={`One https URL per line, up to ${MODEL_SOURCES_MAX_URLS_PER_FILE}, tried in order before the bundled ones. New URLs are downloaded and checked against the pinned size and SHA-256 before saving. Leave empty to use only the bundled sources.`}
                      >
                        <Textarea
                          name="urls"
                          rows={2}
                          spellCheck={false}
                          className="font-mono text-xs"
                          defaultValue={extra.join("\n")}
                        />
                      </Field>
                      <div className="flex justify-end">
                        <ConfirmSubmit
                          variant="secondary"
                          size="sm"
                          title={`Save sources for ${file.fileName}?`}
                          message="Each new URL is downloaded and checked first (this can take a minute for large files). Apps on current builds then try these first within about a minute."
                          confirmLabel="Save"
                        >
                          Save sources
                        </ConfirmSubmit>
                      </div>
                    </form>
                  </li>
                );
              })}
            </ul>
          </SectionCard>
        </>
      ) : (
        <Alert variant="warning">
          Couldn’t read app_remote_config — the API migration that creates it may not have run yet.
        </Alert>
      )}
    </PageShell>
  );
}
