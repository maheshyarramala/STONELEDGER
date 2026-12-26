import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { CheckCircle2, AlertTriangle, Download, RefreshCw, Save, Smartphone } from 'lucide-react';
import { CURRENT_SCHEMA_VERSION, db, DOCUMENT_TYPE_LABELS } from '@/src/db/database';
import { ALL_TABLE_NAMES } from '@/src/db/types';
import { recordAuditEvent } from '@/src/db/audit';
import {
  requestPersistentStorage,
  runDatabaseIntegrityCheck,
  type IntegrityCheckReport,
} from '@/src/db/integrity';
import { updateDocumentSequenceFormat } from '@/src/db/sequences';
import { usePWAInstall } from '@/src/hooks/usePWA';
import type { AppSettings, DocumentSequenceType, TransactionModel } from '@/src/db/types';
import { formatBytes, formatDateTimeIN, formatDocumentNumber } from '@/src/lib/format';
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

const settingsSchema = z.object({
  activeFinancialYear: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'Use Indian FY format such as 2026-27'),
  defaultQuantityUnit: z.enum(['MT', 'KG']),
  defaultTransactionModel: z.enum(['purchase_resale', 'commission_agency', 'bill_to_ship_to']),
  dateDisplayFormat: z.enum(['DD/MM/YYYY', 'DD MMM YYYY']),
  backupReminderDays: z.number().int().min(1).max(90),
  showDecimalsInSummary: z.boolean(),
});

type SettingsFormValues = z.infer<typeof settingsSchema>;

interface SettingsViewProps {
  settings: AppSettings;
}

const FY_OPTIONS = ['2024-25', '2025-26', '2026-27', '2027-28', '2028-29'];

export function SettingsView({ settings }: SettingsViewProps) {
  const { canInstall, isInstalled, promptInstall } = usePWAInstall();
  const [integrityReport, setIntegrityReport] = React.useState<IntegrityCheckReport | null>(null);
  const [checkingIntegrity, setCheckingIntegrity] = React.useState(false);

  // Numbering edit state
  const [editingSeqType, setEditingSeqType] = React.useState<DocumentSequenceType>('sales_invoice');
  const [seqPrefix, setSeqPrefix] = React.useState('SL-INV');
  const [seqPadding, setSeqPadding] = React.useState(4);
  const [seqSeparator, setSeqSeparator] = React.useState('/');
  const [seqIncludeFY, setSeqIncludeFY] = React.useState(true);

  const form = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      activeFinancialYear: settings.activeFinancialYear,
      defaultQuantityUnit: settings.defaultQuantityUnit,
      defaultTransactionModel: settings.defaultTransactionModel,
      dateDisplayFormat: settings.dateDisplayFormat,
      backupReminderDays: settings.backupReminderDays,
      showDecimalsInSummary: settings.showDecimalsInSummary,
    },
  });

  React.useEffect(() => {
    form.reset({
      activeFinancialYear: settings.activeFinancialYear,
      defaultQuantityUnit: settings.defaultQuantityUnit,
      defaultTransactionModel: settings.defaultTransactionModel,
      dateDisplayFormat: settings.dateDisplayFormat,
      backupReminderDays: settings.backupReminderDays,
      showDecimalsInSummary: settings.showDecimalsInSummary,
    });
  }, [settings, form]);

  const sequences = useLiveQuery(
    () =>
      db.documentSequences
        .where('financialYear')
        .equals(settings.activeFinancialYear)
        .toArray(),
    [settings.activeFinancialYear]
  );

  const auditLogs = useLiveQuery(
    () => db.auditLogs.orderBy('timestamp').reverse().limit(50).toArray(),
    []
  );

  React.useEffect(() => {
    const selected = sequences?.find((s) => s.documentType === editingSeqType);
    if (selected) {
      setSeqPrefix(selected.prefix);
      setSeqPadding(selected.padding);
      setSeqSeparator(selected.separator);
      setSeqIncludeFY(selected.includeFY);
    }
  }, [editingSeqType, sequences]);

  const runIntegrity = React.useCallback(async () => {
    setCheckingIntegrity(true);
    try {
      const report = await runDatabaseIntegrityCheck(db);
      setIntegrityReport(report);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to run integrity check.');
    } finally {
      setCheckingIntegrity(false);
    }
  }, []);

  React.useEffect(() => {
    void runIntegrity();
  }, [runIntegrity]);

  const onSaveSettings = async (values: SettingsFormValues) => {
    try {
      const updated: AppSettings = {
        ...settings,
        activeFinancialYear: values.activeFinancialYear,
        defaultQuantityUnit: values.defaultQuantityUnit,
        defaultTransactionModel: values.defaultTransactionModel as TransactionModel,
        dateDisplayFormat: values.dateDisplayFormat,
        backupReminderDays: values.backupReminderDays,
        showDecimalsInSummary: values.showDecimalsInSummary,
        updatedAt: new Date().toISOString(),
      };

      await db.settings.put(updated);
      await recordAuditEvent({
        entityType: 'settings',
        entityUid: 'app_settings',
        action: 'update',
        summary: `Updated workspace settings (FY ${values.activeFinancialYear}, Unit ${values.defaultQuantityUnit})`,
      });
      toast.success('Settings saved to local database.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save settings.');
    }
  };

  const onSaveSequenceFormat = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPrefix = seqPrefix.trim().toUpperCase();
    if (!cleanedPrefix) {
      toast.error('Prefix cannot be empty.');
      return;
    }
    try {
      await updateDocumentSequenceFormat(editingSeqType, settings.activeFinancialYear, {
        prefix: cleanedPrefix,
        padding: seqPadding,
        separator: seqSeparator,
        includeFY: seqIncludeFY,
      });
      await recordAuditEvent({
        entityType: 'documentSequence',
        entityUid: `${editingSeqType}::${settings.activeFinancialYear}`,
        action: 'update',
        summary: `Updated numbering format for ${DOCUMENT_TYPE_LABELS[editingSeqType]} to prefix "${cleanedPrefix}"`,
      });
      toast.success(`Updated ${DOCUMENT_TYPE_LABELS[editingSeqType]} numbering format.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update sequence format.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
          Settings &amp; Local Database
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage financial year defaults, document numbering series, IndexedDB health checks, and
          local audit history.
        </p>
      </div>

      <Tabs defaultValue="preferences">
        <TabsList>
          <TabsTrigger value="preferences">Workspace Defaults</TabsTrigger>
          <TabsTrigger value="numbering">Document Numbering</TabsTrigger>
          <TabsTrigger value="database">
            Database Health ({ALL_TABLE_NAMES.length} Tables)
          </TabsTrigger>
          <TabsTrigger value="audit">Audit Log</TabsTrigger>
          <TabsTrigger value="install">Install App &amp; About</TabsTrigger>
        </TabsList>

        <TabsContent value="preferences">
          <Card>
            <CardHeader>
              <CardTitle>General ERP Preferences</CardTitle>
              <CardDescription>
                Saved automatically in IndexedDB and reused across all upcoming modules.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={form.handleSubmit(onSaveSettings)} className="space-y-5 max-w-2xl">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="activeFinancialYear">Active financial year</Label>
                    <SelectNative
                      id="activeFinancialYear"
                      {...form.register('activeFinancialYear')}
                    >
                      {FY_OPTIONS.map((fy) => (
                        <option key={fy} value={fy}>
                          FY {fy} (Apr {fy.slice(0, 4)} – Mar 20{fy.slice(5)})
                        </option>
                      ))}
                    </SelectNative>
                    {form.formState.errors.activeFinancialYear && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.activeFinancialYear.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="defaultQuantityUnit">Default quantity unit</Label>
                    <SelectNative
                      id="defaultQuantityUnit"
                      {...form.register('defaultQuantityUnit')}
                    >
                      <option value="MT">Metric Tonnes (MT)</option>
                      <option value="KG">Kilograms (KG)</option>
                    </SelectNative>
                  </div>

                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="defaultTransactionModel">Default transaction model</Label>
                    <SelectNative
                      id="defaultTransactionModel"
                      {...form.register('defaultTransactionModel')}
                    >
                      <option value="purchase_resale">Purchase and resale</option>
                      <option value="commission_agency">Commission / agency</option>
                      <option value="bill_to_ship_to">Other bill-to / ship-to arrangement</option>
                    </SelectNative>
                    <p className="text-xs text-muted-foreground">
                      Individual orders and invoices can still override this model so billing, goods
                      movement, and accounting parties remain separate.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="dateDisplayFormat">Date display format</Label>
                    <SelectNative id="dateDisplayFormat" {...form.register('dateDisplayFormat')}>
                      <option value="DD/MM/YYYY">DD/MM/YYYY (e.g. 25/12/2026)</option>
                      <option value="DD MMM YYYY">DD MMM YYYY (e.g. 25 Dec 2026)</option>
                    </SelectNative>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="backupReminderDays">Backup reminder interval (days)</Label>
                    <Input
                      id="backupReminderDays"
                      type="number"
                      min={1}
                      max={90}
                      {...form.register('backupReminderDays', { valueAsNumber: true })}
                    />
                    {form.formState.errors.backupReminderDays && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.backupReminderDays.message}
                      </p>
                    )}
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-sm text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-input accent-primary"
                    {...form.register('showDecimalsInSummary')}
                  />
                  <span>Show paise decimals (₹0.00) on dashboard KPI summaries</span>
                </label>

                <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
                  <span className="text-xs text-muted-foreground">
                    Last updated: {formatDateTimeIN(settings.updatedAt)}
                  </span>
                  <Button type="submit" disabled={form.formState.isSubmitting}>
                    <Save className="h-4 w-4" />
                    Save Settings
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="numbering" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Customize Numbering Format — FY {settings.activeFinancialYear}</CardTitle>
              <CardDescription>
                Changes update only the format for future documents. Consecutive counters are never
                rewound.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={onSaveSequenceFormat} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="seqDocType">Document series</Label>
                    <SelectNative
                      id="seqDocType"
                      value={editingSeqType}
                      onChange={(e) => setEditingSeqType(e.target.value as DocumentSequenceType)}
                    >
                      {(Object.keys(DOCUMENT_TYPE_LABELS) as DocumentSequenceType[]).map((type) => (
                        <option key={type} value={type}>
                          {DOCUMENT_TYPE_LABELS[type]}
                        </option>
                      ))}
                    </SelectNative>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="seqPrefix">Prefix</Label>
                    <Input
                      id="seqPrefix"
                      value={seqPrefix}
                      onChange={(e) => setSeqPrefix(e.target.value)}
                      maxLength={12}
                      className="font-mono uppercase"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="seqSeparator">Separator</Label>
                    <SelectNative
                      id="seqSeparator"
                      value={seqSeparator}
                      onChange={(e) => setSeqSeparator(e.target.value)}
                    >
                      <option value="/">Slash (/)</option>
                      <option value="-">Hyphen (-)</option>
                    </SelectNative>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="seqPadding">Number padding digits</Label>
                    <NumberInput
                      id="seqPadding"
                      integer
                      min={2}
                      max={6}
                      value={seqPadding}
                      onValueChange={(val) => setSeqPadding(val ?? 4)}
                      className="font-mono tabular-nums"
                    />
                  </div>

                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={seqIncludeFY}
                        onChange={(e) => setSeqIncludeFY(e.target.checked)}
                        className="h-4 w-4 rounded border-input accent-primary"
                      />
                      Include FY ({settings.activeFinancialYear})
                    </label>
                  </div>

                  <div className="sm:col-span-2 flex items-end justify-between gap-4">
                    <div>
                      <div className="text-xs text-muted-foreground">Preview next number</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-navy-900 tabular-nums">
                        {formatDocumentNumber({
                          prefix: seqPrefix || 'SL',
                          financialYear: settings.activeFinancialYear,
                          sequence:
                            (sequences?.find((s) => s.documentType === editingSeqType)
                              ?.currentValue ?? 0) + 1,
                          padding: seqPadding,
                          includeFY: seqIncludeFY,
                          separator: seqSeparator,
                        })}
                      </div>
                    </div>
                    <Button type="submit">Save Format</Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Active Document Series</CardTitle>
              <CardDescription>
                Atomic counters scoped by document type and financial year.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Document Type</TableHead>
                    <TableHead>Prefix</TableHead>
                    <TableHead className="text-right">Issued Count</TableHead>
                    <TableHead className="pr-5 text-right">Next Number Preview</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(sequences ?? []).map((seq) => (
                    <TableRow key={seq.key}>
                      <TableCell className="pl-5 font-medium">
                        {DOCUMENT_TYPE_LABELS[seq.documentType]}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {seq.prefix}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {seq.currentValue}
                      </TableCell>
                      <TableCell className="pr-5 text-right font-mono text-xs font-medium text-navy-900 tabular-nums">
                        {formatDocumentNumber({
                          prefix: seq.prefix,
                          financialYear: seq.financialYear,
                          sequence: seq.currentValue + 1,
                          padding: seq.padding,
                          includeFY: seq.includeFY,
                          separator: seq.separator,
                        })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="database">
          <Card>
            <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>IndexedDB Storage &amp; Integrity Check</CardTitle>
                <CardDescription>
                  Database: <span className="font-mono text-xs">stoneledger_erp_db</span> (Schema
                  v{CURRENT_SCHEMA_VERSION} · {ALL_TABLE_NAMES.length} tables)
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void runIntegrity()}
                disabled={checkingIntegrity}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingIntegrity ? 'animate-spin' : ''}`} />
                Run Check
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {integrityReport && (
                <div className="flex flex-wrap items-center justify-between gap-4 border-y border-border py-3 text-sm">
                  <div className="flex items-center gap-2">
                    {integrityReport.status === 'healthy' ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                        <span className="font-medium text-emerald-800">
                          Integrity Healthy — No warnings found
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
                        <span className="font-medium text-amber-800">
                          {integrityReport.warnings.length} item(s) need attention
                        </span>
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground font-mono tabular-nums">
                    <span>Records: {integrityReport.totalRecords}</span>
                    {integrityReport.storageUsageBytes !== null && (
                      <span>
                        Browser Usage: {formatBytes(integrityReport.storageUsageBytes)}
                      </span>
                    )}
                    {integrityReport.storagePersisted !== null && (
                      <span>
                        Storage: {integrityReport.storagePersisted ? 'Persistent' : 'Best-effort'}
                      </span>
                    )}
                    <span>Checked: {formatDateTimeIN(integrityReport.checkedAt)}</span>
                  </div>
                </div>
              )}

              {integrityReport && integrityReport.storagePersisted === false && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  <span>
                    Browser storage is currently best-effort. Request persistent storage to reduce
                    automatic eviction risk.
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={async () => {
                      const res = await requestPersistentStorage();
                      toast.info(
                        res.persisted
                          ? 'Persistent storage granted.'
                          : 'Browser kept storage as best-effort. Keep regular .stledger backups.'
                      );
                      void runIntegrity();
                    }}
                  >
                    Request Persistence
                  </Button>
                </div>
              )}

              {integrityReport && integrityReport.warnings.length > 0 && (
                <ul className="space-y-1 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md p-3">
                  {integrityReport.warnings.map((warn, i) => (
                    <li key={i}>{warn}</li>
                  ))}
                </ul>
              )}

              <div className="rounded-md border border-border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">IndexedDB Table</TableHead>
                      <TableHead className="pr-4 text-right">Records</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(integrityReport?.tables ?? []).map((entry) => (
                      <TableRow key={entry.tableName}>
                        <TableCell className="pl-4 font-mono text-xs text-foreground">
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
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="audit">
          <Card>
            <CardHeader>
              <CardTitle>Local Audit Trail</CardTitle>
              <CardDescription>
                Append-only log of document creation, numbering changes, exports, and settings
                updates.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Timestamp</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Entity</TableHead>
                    <TableHead className="pr-5">Summary</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!auditLogs || auditLogs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="py-10 text-center text-sm text-muted-foreground">
                        No audit events recorded yet. Save workspace defaults or update a numbering
                        format to record your first entry.
                      </TableCell>
                    </TableRow>
                  ) : (
                    auditLogs.map((log) => (
                      <TableRow key={log.uid}>
                        <TableCell className="pl-5 font-mono text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                          {formatDateTimeIN(log.timestamp)}
                        </TableCell>
                        <TableCell className="text-xs font-medium capitalize text-foreground whitespace-nowrap">
                          {log.action}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                          {log.entityType}
                        </TableCell>
                        <TableCell className="pr-5 text-sm text-foreground">{log.summary}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="install" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-primary" aria-hidden="true" />
                Install StoneLedger as an Offline App
              </CardTitle>
              <CardDescription>
                Installing adds StoneLedger to your home screen or desktop so it opens full-screen
                and runs offline after the first load.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5 text-sm">
              {isInstalled ? (
                <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>StoneLedger is currently running in installed standalone app mode.</span>
                </div>
              ) : canInstall ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-slate-50 p-4">
                  <div className="text-xs text-slate-700">
                    Your browser supports one-click installation for StoneLedger.
                  </div>
                  <Button
                    type="button"
                    onClick={async () => {
                      const outcome = await promptInstall();
                      if (outcome === 'accepted') {
                        toast.success('StoneLedger installed.');
                      }
                    }}
                  >
                    <Download className="h-4 w-4" />
                    Install StoneLedger
                  </Button>
                </div>
              ) : (
                <div className="text-xs text-muted-foreground">
                  Automatic install prompts appear only in supported browsers after serving over
                  HTTPS. Use the platform instructions below anytime:
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
                <div className="rounded-md border border-border p-4 space-y-1.5">
                  <div className="font-semibold text-navy-900">Chrome / Edge (Desktop)</div>
                  <p className="text-muted-foreground">
                    Click the install icon in the address bar (or Menu → Install StoneLedger / Apps
                    → Install this site as an app).
                  </p>
                </div>
                <div className="rounded-md border border-border p-4 space-y-1.5">
                  <div className="font-semibold text-navy-900">Android (Chrome)</div>
                  <p className="text-muted-foreground">
                    Tap the three-dot menu in the top-right corner and select{' '}
                    <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                  </p>
                </div>
                <div className="rounded-md border border-border p-4 space-y-1.5">
                  <div className="font-semibold text-navy-900">iPhone / iPad (Safari)</div>
                  <p className="text-muted-foreground">
                    Tap the <strong>Share</strong> button, scroll down, and tap{' '}
                    <strong>Add to Home Screen</strong>.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">About StoneLedger</CardTitle>
              <CardDescription>Every Trip. Every Invoice. Every Rupee.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs text-muted-foreground">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-b border-border pb-3">
                <div>
                  <span className="text-foreground font-medium">Version:</span> 1.0.0 (Schema v
                  {CURRENT_SCHEMA_VERSION}, {ALL_TABLE_NAMES.length} tables)
                </div>
                <div>
                  <span className="text-foreground font-medium">Modules:</span> 19 of 19 Ready
                </div>
                <div>
                  <span className="text-foreground font-medium">Storage:</span> Local IndexedDB
                  (no cloud sync or mandatory login)
                </div>
                <div>
                  <span className="text-foreground font-medium">Developer Contact:</span>{' '}
                  yarramalamaheshbabu@gmail.com
                </div>
              </div>
              <p>
                <strong>Offline Scope &amp; Limitations:</strong> All master records, orders, GST
                calculations, invoices, credit/debit notes, lorry trips, weighbridge entries,
                delivery challans, payments, expenses, ledgers, reports, A4 PDF downloads, and
                encrypted <span className="font-mono">.stledger</span> backups work completely
                offline after installation. Submitting E-Way Bill JSON and downloading official
                government E-Way Bill responses must still be performed on the official government
                portal when online.
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
