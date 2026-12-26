import React from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { CURRENT_SCHEMA_VERSION, db } from '@/src/db/database';
import {
  requestPersistentStorage,
  runDatabaseIntegrityCheck,
  type IntegrityCheckReport,
} from '@/src/db/integrity';
import { ALL_TABLE_NAMES, type AppSettings } from '@/src/db/types';
import {
  assessPassphraseStrength,
  DEFAULT_PBKDF2_ITERATIONS,
  isWebCryptoAvailable,
  MIN_BACKUP_PASSPHRASE_LENGTH,
} from '@/src/lib/backup/crypto';
import {
  createEncryptedBackup,
  decryptAndPreviewBackup,
  executeFullReplaceRestore,
  getBackupReminderStatus,
  readBackupHistory,
  triggerBlobDownload,
  type BackupHistoryMetadata,
  type CreatedBackupResult,
  type RestoreExecutionResult,
  type RestorePreviewResult,
} from '@/src/lib/backup';
import { formatBytes, formatDateTimeIN } from '@/src/lib/format';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { NumberInput } from '@/src/components/ui/number-input';
import { Label } from '@/src/components/ui/label';
import { SelectNative } from '@/src/components/ui/select-native';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';

interface BackupRestoreViewProps {
  settings: AppSettings;
}

const ITERATION_PRESETS = [
  { value: 150000, label: 'Fast (150,000 iterations)' },
  { value: 250000, label: 'Recommended (250,000 iterations)' },
  { value: 400000, label: 'High Security (400,000 iterations)' },
  { value: 600000, label: 'Maximum (600,000 iterations)' },
];

const REMINDER_PRESETS = [7, 15, 30];

export function BackupRestoreView({ settings }: BackupRestoreViewProps) {
  const cryptoAvailable = isWebCryptoAvailable();
  const [history, setHistory] = React.useState<BackupHistoryMetadata[]>(() => readBackupHistory());
  const [health, setHealth] = React.useState<IntegrityCheckReport | null>(null);
  const [checkingHealth, setCheckingHealth] = React.useState(false);
  const [requestingPersist, setRequestingPersist] = React.useState(false);
  const [reminderDaysInput, setReminderDaysInput] = React.useState(settings.backupReminderDays || 7);

  // Create Backup State
  const [passphrase, setPassphrase] = React.useState('');
  const [confirmPassphrase, setConfirmPassphrase] = React.useState('');
  const [iterations, setIterations] = React.useState<number>(DEFAULT_PBKDF2_ITERATIONS);
  const [creatingBackup, setCreatingBackup] = React.useState(false);
  const [lastCreated, setLastCreated] = React.useState<CreatedBackupResult | null>(null);
  const [backupError, setBackupError] = React.useState<string | null>(null);

  // Restore State
  const [restoreFileName, setRestoreFileName] = React.useState('');
  const [restoreFileText, setRestoreFileText] = React.useState('');
  const [restorePassphrase, setRestorePassphrase] = React.useState('');
  const [decrypting, setDecrypting] = React.useState(false);
  const [restoreError, setRestoreError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<RestorePreviewResult | null>(null);
  const [confirmReplaceChecked, setConfirmReplaceChecked] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const [restoreResult, setRestoreResult] = React.useState<RestoreExecutionResult | null>(null);

  const strength = assessPassphraseStrength(passphrase);
  const reminder = getBackupReminderStatus(settings);

  const refreshHealth = React.useCallback(async () => {
    setCheckingHealth(true);
    try {
      const report = await runDatabaseIntegrityCheck(db);
      setHealth(report);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to run data health check.');
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  React.useEffect(() => {
    setReminderDaysInput(settings.backupReminderDays || 7);
  }, [settings.backupReminderDays]);

  const handleSaveReminderDays = async (days: number) => {
    const clean = Math.max(1, Math.min(365, Math.round(days)));
    try {
      await db.settings.put({
        ...settings,
        backupReminderDays: clean,
        updatedAt: new Date().toISOString(),
      });
      setReminderDaysInput(clean);
      toast.success(`Backup reminder set to every ${clean} day(s).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update reminder interval.');
    }
  };

  const handleRequestPersistence = async () => {
    setRequestingPersist(true);
    try {
      const res = await requestPersistentStorage();
      if (!res.supported) {
        toast.info('This browser does not expose persistent storage permission controls.');
      } else if (res.persisted) {
        toast.success('Persistent storage granted by browser.');
      } else {
        toast.warning(
          'Browser kept storage as best-effort. Keep regular encrypted .stledger backups outside this browser.'
        );
      }
      await refreshHealth();
    } finally {
      setRequestingPersist(false);
    }
  };

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBackupError(null);
    setLastCreated(null);

    if (!cryptoAvailable) {
      setBackupError(
        'Encrypted backups require the Web Crypto API (HTTPS or localhost). Cannot create an unencrypted fallback silently.'
      );
      return;
    }
    if (passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
      setBackupError(`Passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters.`);
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setBackupError('Passphrase and confirmation do not match.');
      return;
    }

    setCreatingBackup(true);
    try {
      const created = await createEncryptedBackup(passphrase, db, {
        iterations,
        recordHistory: true,
        markLastBackup: true,
      });
      setLastCreated(created);
      setHistory(readBackupHistory());
      setPassphrase('');
      setConfirmPassphrase('');
      triggerBlobDownload(created.blob, created.fileName);
      toast.success(`Encrypted backup downloaded: ${created.fileName}`);
      await refreshHealth();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create encrypted backup.';
      setBackupError(msg);
      toast.error(msg);
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setPreview(null);
    setRestoreResult(null);
    setRestoreError(null);
    setConfirmReplaceChecked(false);
    if (!file) {
      setRestoreFileName('');
      setRestoreFileText('');
      return;
    }
    try {
      const text = await file.text();
      setRestoreFileName(file.name);
      setRestoreFileText(text);
    } catch {
      setRestoreError('Unable to read the selected file.');
    }
  };

  const handleDecryptAndPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestoreError(null);
    setPreview(null);
    setRestoreResult(null);
    setConfirmReplaceChecked(false);

    if (!restoreFileText) {
      setRestoreError('Select a StoneLedger encrypted backup (.stledger) file first.');
      return;
    }
    if (!restorePassphrase) {
      setRestoreError('Enter the passphrase used when this backup was created.');
      return;
    }

    setDecrypting(true);
    try {
      const result = await decryptAndPreviewBackup(restoreFileText, restorePassphrase, db);
      setPreview(result);
      toast.success('Backup decrypted and verified. Review the preview before restoring.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to decrypt backup.';
      setRestoreError(msg);
      toast.error(msg);
    } finally {
      setDecrypting(false);
    }
  };

  const handleExecuteRestore = async () => {
    if (!preview) return;
    setRestoreError(null);
    setRestoring(true);
    try {
      const result = await executeFullReplaceRestore(preview, {
        confirmedReplace: confirmReplaceChecked,
        targetDb: db,
        safetyBackupPassphrase: restorePassphrase,
        fileName: restoreFileName || undefined,
        recordHistory: true,
      });
      setRestoreResult(result);
      setPreview(null);
      setRestorePassphrase('');
      setConfirmReplaceChecked(false);
      setHistory(readBackupHistory());
      toast.success(`Restored ${result.restoredRecords} records across ${result.restoredTables} tables.`);
      await refreshHealth();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore failed; existing data was preserved.';
      setRestoreError(msg);
      toast.error(msg);
    } finally {
      setRestoring(false);
    }
  };

  const usagePercent =
    health && health.storageUsageBytes !== null && health.storageQuotaBytes && health.storageQuotaBytes > 0
      ? Math.min(100, (health.storageUsageBytes / health.storageQuotaBytes) * 100)
      : null;

  const nonEmptyDiffTables = preview
    ? ALL_TABLE_NAMES.filter((t) => (preview.sourceCounts[t] ?? 0) > 0 || (preview.currentCounts[t] ?? 0) > 0)
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Backup, Restore &amp; Data Health
          </h1>
          <p className="text-sm text-muted-foreground">
            Create password-encrypted <span className="font-mono text-xs">.stledger</span> backups
            covering all {ALL_TABLE_NAMES.length} tables and attachments. Everything is encrypted
            locally in your browser — never uploaded.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span
            className={`font-medium ${reminder.isOverdue ? 'text-amber-700' : 'text-emerald-700'}`}
          >
            {reminder.statusLabel}
          </span>
        </div>
      </div>

      {/* Explicit local-storage warning & backup reminder */}
      <Card className="border-amber-200 bg-amber-50/70">
        <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-xs text-amber-950">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-semibold">Local Browser Storage Warning</p>
              <p className="mt-0.5 text-amber-900">
                Clearing browser site data, uninstalling your browser, or switching devices can
                permanently erase local IndexedDB records. Save encrypted{' '}
                <span className="font-mono">.stledger</span> backups to external storage (USB,
                computer folder, or private drive) regularly.
              </p>
            </div>
          </div>
          {!cryptoAvailable && (
            <span className="shrink-0 rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-800">
              Web Crypto Unavailable
            </span>
          )}
        </CardContent>
      </Card>

      <Tabs defaultValue="backup">
        <TabsList>
          <TabsTrigger value="backup">Create Encrypted Backup</TabsTrigger>
          <TabsTrigger value="restore">Restore Backup</TabsTrigger>
          <TabsTrigger value="health">Storage &amp; Data Health</TabsTrigger>
        </TabsList>

        {/* CREATE BACKUP TAB */}
        <TabsContent value="backup" className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
                  Encrypt &amp; Download Full Database Backup
                </CardTitle>
                <CardDescription>
                  AES-256-GCM encryption with PBKDF2-SHA256 key derivation and a fresh random salt
                  and IV on every backup. Passphrases are never stored, logged, or transmitted.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateBackup} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="backup-passphrase">Encryption passphrase</Label>
                      <Input
                        id="backup-passphrase"
                        type="password"
                        autoComplete="new-password"
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        placeholder={`At least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters`}
                      />
                      {passphrase.length > 0 && (
                        <div className="flex items-center justify-between text-[11px]">
                          <span
                            className={
                              strength.score <= 1
                                ? 'text-rose-700'
                                : strength.score === 2
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }
                          >
                            Strength: {strength.label}
                          </span>
                          <span className="font-mono text-muted-foreground">
                            {strength.length} chars
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="backup-confirm">Confirm passphrase</Label>
                      <Input
                        id="backup-confirm"
                        type="password"
                        autoComplete="new-password"
                        value={confirmPassphrase}
                        onChange={(e) => setConfirmPassphrase(e.target.value)}
                        placeholder="Re-enter passphrase"
                      />
                      {confirmPassphrase.length > 0 && passphrase !== confirmPassphrase && (
                        <p className="text-[11px] text-rose-700">Passphrases do not match.</p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="backup-iterations">Key derivation strength</Label>
                      <SelectNative
                        id="backup-iterations"
                        value={String(iterations)}
                        onChange={(e) => setIterations(Number(e.target.value))}
                      >
                        {ITERATION_PRESETS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </SelectNative>
                    </div>
                    <div className="flex items-end text-xs text-muted-foreground">
                      If you lose this passphrase, the encrypted backup cannot be recovered by
                      anyone. Store it separately in a safe place.
                    </div>
                  </div>

                  {backupError && (
                    <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{backupError}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    <span className="text-xs text-muted-foreground">
                      Includes all {ALL_TABLE_NAMES.length} tables, sequences, immutable snapshots,
                      audit logs, and attachments.
                    </span>
                    <Button type="submit" disabled={creatingBackup || !cryptoAvailable}>
                      <Download className="h-4 w-4" />
                      {creatingBackup ? 'Encrypting & Verifying...' : 'Create Encrypted Backup'}
                    </Button>
                  </div>
                </form>

                {lastCreated && (
                  <div className="mt-5 space-y-3 rounded-md border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold">
                        Backup created: <span className="font-mono">{lastCreated.fileName}</span>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 bg-white text-xs"
                        onClick={() => triggerBlobDownload(lastCreated.blob, lastCreated.fileName)}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Again
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono tabular-nums">
                      <div>Records: {lastCreated.totalRecords}</div>
                      <div>Attachments: {lastCreated.attachmentCount}</div>
                      <div>File Size: {formatBytes(lastCreated.sizeBytes)}</div>
                      <div>SHA-256: {lastCreated.container.payloadSha256.slice(0, 10)}…</div>
                    </div>
                    <VerificationBadges result={lastCreated.verification} />
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Backup Readiness</CardTitle>
                <CardDescription>Live summary of your local database</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex justify-between border-b border-border pb-2">
                  <span className="text-muted-foreground">Database schema</span>
                  <span className="font-mono font-medium">v{CURRENT_SCHEMA_VERSION}</span>
                </div>
                <div className="flex justify-between border-b border-border pb-2">
                  <span className="text-muted-foreground">IndexedDB tables</span>
                  <span className="font-mono font-medium">{ALL_TABLE_NAMES.length}</span>
                </div>
                <div className="flex justify-between border-b border-border pb-2">
                  <span className="text-muted-foreground">Total records</span>
                  <span className="font-mono font-medium">{health?.totalRecords ?? '—'}</span>
                </div>
                <div className="flex justify-between border-b border-border pb-2">
                  <span className="text-muted-foreground">Embedded attachments</span>
                  <span className="font-mono font-medium">
                    {health ? `${health.attachmentCount} (${formatBytes(health.attachmentTotalBytes)})` : '—'}
                  </span>
                </div>
                <div className="flex justify-between border-b border-border pb-2">
                  <span className="text-muted-foreground">Last backup</span>
                  <span className="font-mono font-medium">
                    {settings.lastBackupAt ? formatDateTimeIN(settings.lastBackupAt) : 'Never'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Reminder interval</span>
                  <span className="font-mono font-medium">Every {reminder.reminderIntervalDays} days</span>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Recent Backup &amp; Restore History</CardTitle>
              <CardDescription>
                Metadata only (timestamps, counts, checksum prefix). Passphrases and business data
                are never saved in history.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Date &amp; Time</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>File</TableHead>
                    <TableHead className="text-right">Records</TableHead>
                    <TableHead className="text-right">Size</TableHead>
                    <TableHead className="pr-5 text-right">Checksum</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                        No backup or restore events recorded in this browser yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    history.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="pl-5 font-mono text-xs text-muted-foreground whitespace-nowrap">
                          {formatDateTimeIN(item.createdAt)}
                        </TableCell>
                        <TableCell className="text-xs font-medium capitalize">
                          {item.type}
                        </TableCell>
                        <TableCell className="font-mono text-xs truncate max-w-[220px]">
                          {item.fileName}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {item.totalRecords}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : '—'}
                        </TableCell>
                        <TableCell className="pr-5 text-right font-mono text-xs text-muted-foreground">
                          {item.checksumShort}…
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* RESTORE BACKUP TAB */}
        <TabsContent value="restore" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-primary" aria-hidden="true" />
                Full Replace Restore from Encrypted Backup
              </CardTitle>
              <CardDescription>
                Decrypt and preview a <span className="font-mono text-xs">.stledger</span> backup
                file. StoneLedger uses safe <strong>Full Replace Restore</strong> only (no ambiguous
                partial merges) and creates an automatic pre-restore safety backup before modifying
                your database.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <form onSubmit={handleDecryptAndPreview} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="restore-file">Backup file (.stledger)</Label>
                    <Input
                      id="restore-file"
                      type="file"
                      accept=".stledger,application/octet-stream,application/json"
                      onChange={handleSelectRestoreFile}
                    />
                    {restoreFileName && (
                      <p className="text-[11px] font-mono text-muted-foreground truncate">
                        Selected: {restoreFileName}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="restore-passphrase">Backup passphrase</Label>
                    <Input
                      id="restore-passphrase"
                      type="password"
                      autoComplete="off"
                      value={restorePassphrase}
                      onChange={(e) => setRestorePassphrase(e.target.value)}
                      placeholder="Enter passphrase to decrypt & preview"
                    />
                  </div>
                </div>

                {restoreError && (
                  <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{restoreError}</span>
                  </div>
                )}

                <div className="flex justify-end">
                  <Button type="submit" variant="navy" disabled={decrypting || !restoreFileText}>
                    <ShieldCheck className="h-4 w-4" />
                    {decrypting ? 'Decrypting & Validating...' : 'Decrypt & Preview Backup'}
                  </Button>
                </div>
              </form>

              {preview && (
                <div className="space-y-4 rounded-md border border-border bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-navy-900">Restore Preview</h3>
                      <p className="text-xs text-muted-foreground">
                        Created {formatDateTimeIN(preview.container.createdAt)} · Backup schema v
                        {preview.sourceSchemaVersion} → App schema v{preview.targetSchemaVersion}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium ${
                        preview.compatibility === 'exact'
                          ? 'text-emerald-700'
                          : preview.compatibility === 'older_migratable'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {preview.compatibility === 'exact'
                        ? 'Schema Compatible (Exact)'
                        : preview.compatibility === 'older_migratable'
                          ? `Older Schema — Auto-migrate v${preview.sourceSchemaVersion} → v${preview.targetSchemaVersion}`
                          : 'Unsupported Newer Schema'}
                    </span>
                  </div>

                  <VerificationBadges result={preview.verification} />

                  {preview.verification.warnings.length > 0 && (
                    <ul className="space-y-1 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      {preview.verification.warnings.map((w, i) => (
                        <li key={i}>• {w}</li>
                      ))}
                    </ul>
                  )}

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                    <div className="rounded border border-border bg-card p-2.5">
                      <div className="text-muted-foreground">Backup records</div>
                      <div className="mt-1 font-mono text-base font-semibold">
                        {preview.sourceTotalRecords}
                      </div>
                    </div>
                    <div className="rounded border border-border bg-card p-2.5">
                      <div className="text-muted-foreground">Current records</div>
                      <div className="mt-1 font-mono text-base font-semibold">
                        {preview.currentTotalRecords}
                      </div>
                    </div>
                    <div className="rounded border border-border bg-card p-2.5">
                      <div className="text-muted-foreground">Backup attachments</div>
                      <div className="mt-1 font-mono text-base font-semibold">
                        {preview.attachmentScan.count}
                      </div>
                    </div>
                    <div className="rounded border border-border bg-card p-2.5">
                      <div className="text-muted-foreground">Attachment size</div>
                      <div className="mt-1 font-mono text-base font-semibold">
                        {formatBytes(preview.attachmentScan.totalBytes)}
                      </div>
                    </div>
                  </div>

                  {nonEmptyDiffTables.length > 0 && (
                    <div className="max-h-60 overflow-auto rounded-md border border-border bg-card">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="pl-3">Table</TableHead>
                            <TableHead className="text-right">Current</TableHead>
                            <TableHead className="pr-3 text-right">Backup</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {nonEmptyDiffTables.map((t) => (
                            <TableRow key={t}>
                              <TableCell className="pl-3 font-mono text-xs">{t}</TableCell>
                              <TableCell className="text-right font-mono text-xs tabular-nums">
                                {preview.currentCounts[t] ?? 0}
                              </TableCell>
                              <TableCell className="pr-3 text-right font-mono text-xs font-semibold tabular-nums">
                                {preview.sourceCounts[t] ?? 0}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}

                  <label className="flex items-start gap-2.5 rounded border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-950 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-rose-700"
                      checked={confirmReplaceChecked}
                      onChange={(e) => setConfirmReplaceChecked(e.target.checked)}
                    />
                    <span>
                      I understand that <strong>Full Replace Restore</strong> will replace all{' '}
                      <strong>{preview.currentTotalRecords}</strong> current local records across{' '}
                      {ALL_TABLE_NAMES.length} tables with the{' '}
                      <strong>{preview.sourceTotalRecords}</strong> records from this backup. An
                      automatic safety backup will be created first, and restore aborts if that
                      safety check fails.
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setPreview(null);
                        setConfirmReplaceChecked(false);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={!confirmReplaceChecked || restoring}
                      onClick={() => void handleExecuteRestore()}
                    >
                      <Database className="h-4 w-4" />
                      {restoring ? 'Restoring & Verifying...' : 'Confirm Full Replace Restore'}
                    </Button>
                  </div>
                </div>
              )}

              {restoreResult && (
                <div className="space-y-3 rounded-md border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-950">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                      <span>
                        Restore complete: {restoreResult.restoredRecords} records across{' '}
                        {restoreResult.restoredTables} tables.
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {restoreResult.safetyBackupBlob && restoreResult.safetyBackupFileName && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="bg-white"
                          onClick={() =>
                            triggerBlobDownload(
                              restoreResult.safetyBackupBlob!,
                              restoreResult.safetyBackupFileName!
                            )
                          }
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download Safety Backup
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => window.location.reload()}
                      >
                        Reload Workspace
                      </Button>
                    </div>
                  </div>
                  <p>
                    Post-restore integrity status:{' '}
                    <strong className="capitalize">
                      {restoreResult.postRestoreIntegrity.status}
                    </strong>{' '}
                    ({restoreResult.postRestoreIntegrity.warnings.length} warning(s)).
                  </p>
                  {restoreResult.migratedFromVersion !== null && (
                    <p>
                      Migrated cleanly from schema v{restoreResult.migratedFromVersion} to v
                      {CURRENT_SCHEMA_VERSION}.
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* STORAGE & DATA HEALTH TAB */}
        <TabsContent value="health" className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <HardDrive className="h-4 w-4 text-primary" aria-hidden="true" />
                  Browser Storage &amp; Persistence
                </CardTitle>
                <CardDescription>
                  IndexedDB usage and persistent storage status reported by this browser.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded border border-border p-3">
                    <div className="text-muted-foreground">Used storage</div>
                    <div className="mt-1 font-mono text-base font-semibold">
                      {health?.storageUsageBytes !== null && health?.storageUsageBytes !== undefined
                        ? formatBytes(health.storageUsageBytes)
                        : 'Unavailable'}
                    </div>
                  </div>
                  <div className="rounded border border-border p-3">
                    <div className="text-muted-foreground">Estimated quota</div>
                    <div className="mt-1 font-mono text-base font-semibold">
                      {health?.storageQuotaBytes !== null && health?.storageQuotaBytes !== undefined
                        ? formatBytes(health.storageQuotaBytes)
                        : 'Unavailable'}
                    </div>
                  </div>
                </div>

                {usagePercent !== null && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Quota utilization</span>
                      <span className="font-mono">{usagePercent.toFixed(2)}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded bg-slate-200">
                      <div
                        className="h-full bg-navy-900 transition-all"
                        style={{ width: `${Math.max(1, usagePercent)}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-xs">
                  <div>
                    <div className="font-medium text-foreground">Persistent storage permission</div>
                    <div className="text-muted-foreground">
                      Status:{' '}
                      {health?.storagePersisted === true
                        ? 'Granted (protected against automatic eviction)'
                        : health?.storagePersisted === false
                          ? 'Best-effort (may be evicted under low disk space)'
                          : 'Not reported by browser'}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={requestingPersist || health?.storagePersisted === true}
                    onClick={() => void handleRequestPersistence()}
                  >
                    {health?.storagePersisted === true ? 'Already Persistent' : 'Request Persistence'}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Backup Reminder Schedule</CardTitle>
                <CardDescription>
                  Choose how often StoneLedger reminds you to create a fresh encrypted backup.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {REMINDER_PRESETS.map((days) => (
                    <Button
                      key={days}
                      type="button"
                      size="sm"
                      variant={reminderDaysInput === days ? 'navy' : 'outline'}
                      onClick={() => void handleSaveReminderDays(days)}
                    >
                      Every {days} days
                    </Button>
                  ))}
                </div>
                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="custom-reminder-days">Custom interval (days)</Label>
                    <NumberInput
                      id="custom-reminder-days"
                      integer
                      min={1}
                      max={365}
                      value={reminderDaysInput}
                      onValueChange={(val) => setReminderDaysInput(val ?? 7)}
                      className="font-mono tabular-nums"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleSaveReminderDays(reminderDaysInput)}
                  >
                    Save Interval
                  </Button>
                </div>
                <div className="border-t border-border pt-3 text-xs text-muted-foreground">
                  Status: <span className="font-medium text-foreground">{reminder.statusLabel}</span>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base">Non-Destructive Data Health Check</CardTitle>
                <CardDescription>
                  Verifies orphaned links, missing snapshots, negative sequences, and attachment
                  integrity across all {ALL_TABLE_NAMES.length} tables without modifying any data.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshHealth()}
                disabled={checkingHealth}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
                Run Health Check
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {health && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-3 text-xs">
                    <div className="flex items-center gap-2">
                      {health.status === 'healthy' ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                          <span className="font-semibold text-emerald-800">
                            All checks passed — No integrity warnings
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="h-4 w-4 text-amber-700" />
                          <span className="font-semibold text-amber-800">
                            {health.warnings.length} item(s) flagged for review
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-4 font-mono text-muted-foreground tabular-nums">
                      <span>Tables: {health.totalTables}</span>
                      <span>Records: {health.totalRecords}</span>
                      <span>
                        Attachments: {health.attachmentCount} ({formatBytes(health.attachmentTotalBytes)})
                      </span>
                    </div>
                  </div>

                  {health.warnings.length > 0 && (
                    <ul className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      {health.warnings.map((w, i) => (
                        <li key={i}>• {w}</li>
                      ))}
                    </ul>
                  )}

                  <div className="max-h-72 overflow-auto rounded-md border border-border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-4">Table Name</TableHead>
                          <TableHead className="pr-4 text-right">Records</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {health.tables.map((entry) => (
                          <TableRow key={entry.tableName}>
                            <TableCell className="pl-4 font-mono text-xs">
                              {entry.tableName}
                            </TableCell>
                            <TableCell className="pr-4 text-right font-mono text-xs tabular-nums">
                              {entry.recordCount}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function VerificationBadges({
  result,
}: {
  result: {
    encryptionCompleted: boolean;
    structureValidated: boolean;
    integrityVerified: boolean;
    relationshipsPassed: boolean;
    sequencesValid: boolean;
    attachmentsValid: boolean;
  };
}) {
  const items = [
    { label: 'Encryption', ok: result.encryptionCompleted },
    { label: 'Structure', ok: result.structureValidated },
    { label: 'Integrity / Auth', ok: result.integrityVerified },
    { label: 'Relationships', ok: result.relationshipsPassed },
    { label: 'Sequences', ok: result.sequencesValid },
    { label: 'Attachments', ok: result.attachmentsValid },
  ];

  return (
    <div className="flex flex-wrap gap-2 pt-1">
      {items.map((item) => (
        <span
          key={item.label}
          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
            item.ok
              ? 'border-emerald-300 bg-white text-emerald-800'
              : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          {item.ok ? (
            <CheckCircle2 className="h-3 w-3 text-emerald-700" />
          ) : (
            <AlertTriangle className="h-3 w-3 text-amber-700" />
          )}
          {item.label}
        </span>
      ))}
    </div>
  );
}
