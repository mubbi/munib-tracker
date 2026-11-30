import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Share, StyleSheet, View } from "react-native";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SettingsDetailScreen } from "@/components/settings/settings-screen";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { SectionHeader } from "@/components/ui/section-header";
import { Stagger } from "@/components/ui/stagger";
import { TextField } from "@/components/ui/text-field";
import { canSubmitNewPassphrase, NewPassphraseFields, PassphraseField } from "@/components/vault";
import { Spacing } from "@/constants/theme";
import { attempt } from "@/lib/attempt";
import {
  applyBackup,
  type BackupFile,
  type EncryptedBackupEnvelope,
  encryptBackup,
  exportBackup,
  invalidateSyncStateAfterRestore,
  readBackupText,
  unlockBackup,
} from "@/lib/backup";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { backupFileName, pickBackupFileText, saveBackupFile } from "@/lib/settings/backup-file";
import { type BackupSummary, summarizeBackup } from "@/lib/settings/backup-summary";
import { formatDisplayDate } from "@/lib/time";
import { useToast } from "@/providers/toast-provider";
import { reloadAllStores } from "@/stores/reload-all-stores";

type Pending = { file: BackupFile; summary: BackupSummary };

/**
 * Backup & restore (P5-46, D-03). Backups are files: "Save backup file" shares
 * (native) or downloads (web) a dated `.json`; "Copy as text" keeps the old
 * text path. Restore picks a file (or pasted text), shows what it contains, and
 * only then asks for the destructive confirm, which stays busy while the
 * restore runs and reports failures inline. The backup format and
 * `applyBackup` are unchanged.
 *
 * MOB-SEC-10 (2026-11-30): export can be protected with an optional passphrase
 * (scrypt + AES-256-GCM envelope, `lib/vault/backup-envelope.ts`); without one
 * the screen says what the readable file contains, and "Copy / Share as text"
 * carries a warning (it copies the encrypted envelope when a passphrase is
 * set). Restore detects an encrypted file and asks for its passphrase before
 * the preview; a wrong passphrase or damaged file changes nothing. The
 * passphrases live only in this screen's state — never stored or logged.
 */
export default function BackupScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const toast = useToast();

  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  // Web clipboard can fail (insecure context, denied permission): show the text to copy by hand (B-33).
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Optional export passphrase (never persisted).
  const [encrypt, setEncrypt] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [passphraseConfirm, setPassphraseConfirm] = useState("");
  // An encrypted backup waiting for its passphrase before the preview.
  const [locked, setLocked] = useState<EncryptedBackupEnvelope | null>(null);
  const [unlockPassphrase, setUnlockPassphrase] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // No route-level empty state on TV (§4.5.10): bounce to the group.
  if (isTV()) {
    return (
      <SettingsDetailScreen
        parent="data"
        path="/settings/backup"
        title={t("backup.title")}
        available={false}
      />
    );
  }

  const web = Platform.OS === "web";
  const canExport = !encrypt || canSubmitNewPassphrase(passphrase, passphraseConfirm);

  /** The backup text to save or copy: plaintext, or the encrypted envelope. */
  const buildExportText = async (nowIso?: string): Promise<string> => {
    const plaintext = await exportBackup(nowIso);
    return encrypt ? encryptBackup(plaintext, passphrase) : plaintext;
  };

  const onSaveFile = async () => {
    if (saving || !canExport) return;
    setSaving(true);
    setExportError(null);
    // `attempt()` instead of try/catch/finally keeps this screen compilable by the React Compiler.
    const outcome = await attempt(async () => {
      const nowIso = new Date().toISOString();
      const text = await buildExportText(nowIso);
      const result = await saveBackupFile(
        text,
        backupFileName(nowIso),
        t("backup.saveDialogTitle"),
      );
      if (result === "unavailable") setExportError(t("backup.saveUnavailable"));
      else if (web) toast.success(t("backup.downloaded"));
    });
    if (!outcome.ok) setExportError(t("backup.exportFailed"));
    setSaving(false);
  };

  const onCopyText = async () => {
    if (copying || !canExport) return;
    setCopying(true);
    setExportError(null);
    setCopyFallback(null);
    const built = await attempt(() => buildExportText());
    const text = built.ok ? built.value : null;
    const shared =
      text == null
        ? null
        : await attempt(async () => {
            if (web) {
              await navigator.clipboard.writeText(text);
              toast.success(t("backup.copied"));
            } else {
              await Share.share({ message: text });
            }
          });
    if (shared == null || !shared.ok) {
      // The text was built but the web clipboard refused it: show it to copy by hand.
      if (web && text != null) setCopyFallback(text);
      else setExportError(t("backup.exportFailed"));
    }
    setCopying(false);
  };

  /** Validates text from a file or the paste field and shows its contents. */
  const preview = (text: string) => {
    const read = readBackupText(text);
    setUnlockError(null);
    setUnlockPassphrase("");
    if (read.kind === "encrypted") {
      // Ask for the passphrase first; nothing is decrypted or written yet.
      setPending(null);
      setRestoreError(null);
      setLocked(read.envelope);
      return;
    }
    setLocked(null);
    const result = read.result;
    if (!result.ok) {
      setPending(null);
      setRestoreError(t(`backup.error.${result.error}`));
      return;
    }
    setRestoreError(null);
    setPending({ file: result.file, summary: summarizeBackup(result.file, result.entries) });
  };

  const onUnlock = async () => {
    if (!locked || unlocking || unlockPassphrase.length === 0) return;
    setUnlocking(true);
    setUnlockError(null);
    const outcome = await attempt(async () => {
      const result = await unlockBackup(locked, unlockPassphrase);
      if (!result.ok) {
        setUnlockError(t(`backup.error.${result.error}`));
        return;
      }
      setUnlockPassphrase("");
      setLocked(null);
      setPending({ file: result.file, summary: summarizeBackup(result.file, result.entries) });
    });
    if (!outcome.ok) setUnlockError(t("backup.unlockFailed"));
    setUnlocking(false);
  };

  const onChooseFile = async () => {
    if (picking) return;
    setPicking(true);
    setRestoreError(null);
    const outcome = await attempt(async () => {
      const text = await pickBackupFileText();
      if (text != null) preview(text);
    });
    if (!outcome.ok) setRestoreError(t("backup.pickFailed"));
    setPicking(false);
  };

  const onRestore = async () => {
    if (!pending) return;
    await applyBackup(pending.file);
    // Restored data replaced everything on disk — invalidate the sync cursors so
    // the next cloud sync re-uploads it instead of the delta filter skipping it.
    await invalidateSyncStateAfterRestore();
    await reloadAllStores();
    setPending(null);
    setPasteText("");
    toast.success(t("backup.restored"));
    goBackOrReplace(router, "/settings/data");
  };

  const savedOn = pending?.summary.exportedAt
    ? formatDisplayDate(new Date(pending.summary.exportedAt), i18n.language)
    : null;

  return (
    <SettingsDetailScreen
      parent="data"
      path="/settings/backup"
      title={t("backup.title")}
      subtitle={t("backup.subtitle")}
    >
      <Stagger>
        <Card>
          <SectionHeader
            title={t("backup.exportTitle")}
            icon={{ ios: "square.and.arrow.up", android: "ios_share", web: "ios_share" }}
          />
          <ThemedText type="small" themeColor="mutedForeground" style={styles.hint}>
            {t("backup.exportHint")}
          </ThemedText>
          <Checkbox
            checked={encrypt}
            onChange={setEncrypt}
            label={t("backup.encrypt.label")}
            description={t("backup.encrypt.description")}
            style={styles.callout}
          />
          {encrypt ? (
            <View style={styles.passphrase}>
              <NewPassphraseFields
                value={passphrase}
                onChangeText={setPassphrase}
                confirm={passphraseConfirm}
                onChangeConfirm={setPassphraseConfirm}
              />
            </View>
          ) : (
            <Callout tone="warning" style={styles.callout}>
              {t("backup.encrypt.plainWarning")}
            </Callout>
          )}
          <View style={styles.actions}>
            <Button
              label={t("backup.saveFile")}
              fullWidth
              loading={saving}
              disabled={!canExport}
              onPress={() => void onSaveFile()}
            />
            <Button
              label={web ? t("backup.copyText") : t("backup.shareText")}
              variant="secondary"
              fullWidth
              loading={copying}
              disabled={!canExport}
              onPress={() => void onCopyText()}
            />
            <ThemedText type="caption" themeColor="mutedForeground">
              {t(encrypt ? "backup.copyWarningEncrypted" : "backup.copyWarningPlain")}
            </ThemedText>
          </View>
          {exportError ? (
            <Callout tone="danger" style={styles.callout}>
              {exportError}
            </Callout>
          ) : null}
          {copyFallback != null ? (
            <View style={styles.callout}>
              <Callout tone="warning">{t("backup.copyFallbackHint")}</Callout>
              <TextField
                label={t("backup.copyFallbackLabel")}
                value={copyFallback}
                // Read-only in effect: the text stays the backup, but remains selectable.
                onChangeText={() => undefined}
                multiline
                selectTextOnFocus
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
              />
            </View>
          ) : null}
        </Card>

        <Card>
          <SectionHeader
            title={t("backup.importTitle")}
            icon={{ ios: "square.and.arrow.down", android: "download", web: "download" }}
          />
          <ThemedText type="small" themeColor="mutedForeground" style={styles.hint}>
            {t("backup.restoreHint")}
          </ThemedText>
          <View style={styles.actions}>
            <Button
              label={t("backup.chooseFile")}
              variant="secondary"
              fullWidth
              loading={picking}
              onPress={() => void onChooseFile()}
            />
          </View>
          <View style={styles.paste}>
            <CollapsibleSection title={t("backup.pasteInstead")}>
              <TextField
                label={t("backup.pasteLabel")}
                value={pasteText}
                onChangeText={setPasteText}
                placeholder={t("backup.importPlaceholder")}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
              />
              <Button
                label={t("backup.checkPasted")}
                variant="secondary"
                fullWidth
                disabled={pasteText.trim().length === 0}
                onPress={() => preview(pasteText)}
                style={styles.action}
              />
            </CollapsibleSection>
          </View>
          {restoreError ? (
            <Callout tone="danger" style={styles.callout}>
              {restoreError}
            </Callout>
          ) : null}
        </Card>

        {locked ? (
          <Card>
            <SectionHeader
              title={t("backup.encryptedTitle")}
              icon={{ ios: "lock.fill", android: "lock", web: "lock" }}
            />
            <ThemedText type="small" themeColor="mutedForeground" style={styles.hint}>
              {t("backup.encryptedHint")}
            </ThemedText>
            <View style={styles.actions}>
              <PassphraseField
                label={t("backup.unlockLabel")}
                value={unlockPassphrase}
                onChangeText={setUnlockPassphrase}
                onSubmitEditing={() => void onUnlock()}
                error={unlockError ?? undefined}
              />
              <Button
                label={t("backup.unlockAction")}
                fullWidth
                loading={unlocking}
                disabled={unlockPassphrase.length === 0}
                onPress={() => void onUnlock()}
              />
              <Button
                label={t("backup.chooseAnother")}
                variant="ghost"
                fullWidth
                onPress={() => {
                  setLocked(null);
                  setUnlockPassphrase("");
                  setUnlockError(null);
                }}
              />
            </View>
          </Card>
        ) : null}

        {pending ? (
          <Card>
            <SectionHeader
              title={t("backup.previewTitle")}
              icon={{ ios: "list.bullet.rectangle", android: "fact_check", web: "fact_check" }}
            />
            <View style={styles.summary}>
              {savedOn ? (
                <ThemedText type="small">
                  {t("backup.summary.savedOn", { date: savedOn })}
                </ThemedText>
              ) : null}
              {pending.summary.areas.map((area) => (
                <ThemedText key={area.id} type="small">
                  {t("backup.summary.row", {
                    label: t(`backup.summary.area.${area.id}`),
                    count: area.count,
                  })}
                </ThemedText>
              ))}
              <ThemedText type="caption" themeColor="mutedForeground">
                {t("backup.summary.sections", { count: pending.summary.sections })}
              </ThemedText>
            </View>
            <View style={styles.actions}>
              <Button
                label={t("backup.restoreAction")}
                variant="destructive"
                fullWidth
                onPress={() => setConfirmOpen(true)}
              />
              <Button
                label={t("backup.chooseAnother")}
                variant="ghost"
                fullWidth
                onPress={() => setPending(null)}
              />
            </View>
          </Card>
        ) : null}
      </Stagger>

      <ConfirmDialog
        visible={confirmOpen}
        title={t("backup.confirmTitle")}
        message={t("backup.confirmMessage")}
        confirmLabel={t("backup.confirmAction")}
        destructive
        onConfirm={onRestore}
        errorMessage={t("backup.restoreFailed")}
        onClose={() => setConfirmOpen(false)}
      />
    </SettingsDetailScreen>
  );
}

const styles = StyleSheet.create({
  hint: { marginTop: Spacing.two },
  actions: { marginTop: Spacing.three, gap: Spacing.two },
  action: { marginTop: Spacing.three },
  paste: { marginTop: Spacing.two },
  callout: { marginTop: Spacing.three },
  passphrase: { marginTop: Spacing.three, gap: Spacing.two },
  summary: { marginTop: Spacing.three, gap: Spacing.half },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/settings/backup");
