import React from 'react';
import { toast } from 'sonner';
import { Save, Upload, Trash2, CheckCircle2, History } from 'lucide-react';
import { getStateByCode } from '@/src/db/indianStates';
import type {
  AddressBlock,
  AppSettings,
  BusinessProfile,
  GstRegistrationType,
} from '@/src/db/types';
import { loadCloudBusinessProfile, saveCloudBusinessProfile } from '@/src/lib/cloudBusinessProfile';
import {
  formatDateTimeIN,
  formatDocumentNumber,
  isValidGSTINFormat,
} from '@/src/lib/format';
import {
  businessProfileSchema,
  extractPANFromGSTIN,
  extractStateCodeFromGSTIN,
  readFileAsDataUrl,
  validateImageUpload,
} from '@/src/lib/validation';
import { AddressFields } from '@/src/components/shared/AddressFields';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { NumberInput } from '@/src/components/ui/number-input';
import { Label } from '@/src/components/ui/label';
import { SelectNative } from '@/src/components/ui/select-native';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Textarea } from '@/src/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';

interface BusinessProfileViewProps {
  settings: AppSettings;
}

const FY_OPTIONS = ['2024-25', '2025-26', '2026-27', '2027-28', '2028-29'];

const EMPTY_ADDRESS: AddressBlock = {
  line1: '',
  line2: '',
  city: '',
  district: '',
  state: 'Andhra Pradesh',
  stateCode: '37',
  pinCode: '',
};

type FieldErrorMap = Record<string, string>;

export function BusinessProfileView({ settings }: BusinessProfileViewProps) {
  const [allProfiles, setAllProfiles] = React.useState<BusinessProfile[] | undefined>(undefined);
  const [invoiceSequence, setInvoiceSequence] = React.useState<{ currentValue: number } | undefined>(undefined);
  const [cloudLoading, setCloudLoading] = React.useState(true);
  const [cloudLoadError, setCloudLoadError] = React.useState<string | null>(null);
  const refreshCloudProfile = React.useCallback(async () => {
    setCloudLoading(true);
    setCloudLoadError(null);
    try {
      const result = await loadCloudBusinessProfile(settings.activeFinancialYear);
      setAllProfiles(result.profiles.map((row) => row.record));
      setInvoiceSequence(result.invoiceSequence?.record);
    } catch (error) {
      setCloudLoadError(error instanceof Error ? error.message : 'Unable to load company settings from cloud.');
    } finally {
      setCloudLoading(false);
    }
  }, [settings.activeFinancialYear]);
  React.useEffect(() => { void refreshCloudProfile(); }, [refreshCloudProfile]);
  const activeProfile: BusinessProfile | undefined = React.useMemo(
    () => allProfiles?.find((p) => p.isActive) ?? allProfiles?.[0],
    [allProfiles]
  );

  const [legalName, setLegalName] = React.useState('');
  const [tradeName, setTradeName] = React.useState('');
  const [gstRegistrationType, setGstRegistrationType] =
    React.useState<GstRegistrationType>('regular');
  const [gstin, setGstin] = React.useState('');
  const [pan, setPan] = React.useState('');
  const [mobile, setMobile] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [address, setAddress] = React.useState<AddressBlock>(EMPTY_ADDRESS);
  const [bankName, setBankName] = React.useState('');
  const [accountHolderName, setAccountHolderName] = React.useState('');
  const [accountNumber, setAccountNumber] = React.useState('');
  const [ifsc, setIfsc] = React.useState('');
  const [branch, setBranch] = React.useState('');
  const [authorizedSignatory, setAuthorizedSignatory] = React.useState('');
  const [logoDataUrl, setLogoDataUrl] = React.useState<string | undefined>(undefined);
  const [signatureDataUrl, setSignatureDataUrl] = React.useState<string | undefined>(undefined);
  const [activeFinancialYear, setActiveFinancialYear] = React.useState(settings.activeFinancialYear);
  const [defaultPlaceOfSupplyRule, setDefaultPlaceOfSupplyRule] = React.useState<
    'customer_billing' | 'delivery_location'
  >('delivery_location');
  const [defaultGstNote, setDefaultGstNote] = React.useState('');
  const [defaultInvoiceTerms, setDefaultInvoiceTerms] = React.useState('');
  const [invoicePrefix, setInvoicePrefix] = React.useState('SL-INV');
  const [invoicePadding, setInvoicePadding] = React.useState(4);
  const [invoiceSeparator, setInvoiceSeparator] = React.useState<'/' | '-'>('/');
  const [invoiceIncludeFY, setInvoiceIncludeFY] = React.useState(true);
  const [errors, setErrors] = React.useState<FieldErrorMap>({});
  const [saving, setSaving] = React.useState(false);
  const hydratedUidRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (activeProfile && hydratedUidRef.current !== activeProfile.uid) {
      hydratedUidRef.current = activeProfile.uid;
      setLegalName(activeProfile.legalName);
      setTradeName(activeProfile.tradeName);
      setGstRegistrationType(
        activeProfile.gstRegistrationType ?? (activeProfile.gstin ? 'regular' : 'unregistered')
      );
      setGstin(activeProfile.gstin);
      setPan(activeProfile.pan);
      setMobile(activeProfile.mobile);
      setEmail(activeProfile.email);
      setAddress(activeProfile.address);
      setBankName(activeProfile.bankDetails?.bankName ?? '');
      setAccountHolderName(activeProfile.bankDetails?.accountHolderName ?? '');
      setAccountNumber(activeProfile.bankDetails?.accountNumber ?? '');
      setIfsc(activeProfile.bankDetails?.ifsc ?? '');
      setBranch(activeProfile.bankDetails?.branch ?? '');
      setAuthorizedSignatory(activeProfile.authorizedSignatory);
      setLogoDataUrl(activeProfile.logoDataUrl);
      setSignatureDataUrl(activeProfile.signatureDataUrl);
      setActiveFinancialYear(activeProfile.activeFinancialYear || settings.activeFinancialYear);
      setDefaultPlaceOfSupplyRule(activeProfile.defaultPlaceOfSupplyRule ?? 'delivery_location');
      setDefaultGstNote(activeProfile.defaultGstNote ?? '');
      setDefaultInvoiceTerms(activeProfile.defaultInvoiceTerms ?? '');
      setInvoicePrefix(activeProfile.invoiceNumberingFormat?.prefix ?? 'SL-INV');
      setInvoicePadding(activeProfile.invoiceNumberingFormat?.padding ?? 4);
      setInvoiceSeparator(
        activeProfile.invoiceNumberingFormat?.separator === '-' ? '-' : '/'
      );
      setInvoiceIncludeFY(activeProfile.invoiceNumberingFormat?.includeFY ?? true);
    }
  }, [activeProfile, settings.activeFinancialYear]);

  const handleAutoExtractFromGSTIN = () => {
    const clean = gstin.trim().toUpperCase();
    if (!isValidGSTINFormat(clean)) {
      toast.error('Enter a valid 15-character GSTIN first.');
      return;
    }
    const extractedStateCode = extractStateCodeFromGSTIN(clean);
    const extractedPan = extractPANFromGSTIN(clean);
    if (extractedPan) setPan(extractedPan);
    if (extractedStateCode) {
      const stateInfo = getStateByCode(extractedStateCode);
      if (stateInfo) {
        setAddress((prev) => ({
          ...prev,
          state: stateInfo.name,
          stateCode: stateInfo.code,
        }));
      }
    }
    toast.success('Extracted PAN and State from GSTIN.');
  };

  const handleImageSelect = async (
    event: React.ChangeEvent<HTMLInputElement>,
    target: 'logo' | 'signature'
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const validationError = validateImageUpload(file);
    if (validationError) {
      toast.error(validationError);
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (target === 'logo') {
        setLogoDataUrl(dataUrl);
      } else {
        setSignatureDataUrl(dataUrl);
      }
      toast.success(target === 'logo' ? 'Logo loaded. Click Save Profile to store.' : 'Signature loaded. Click Save Profile to store.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to read image file.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    const parsed = businessProfileSchema.safeParse({
      legalName,
      tradeName,
      gstRegistrationType,
      gstin,
      pan,
      address,
      mobile,
      email,
      bankDetails: {
        bankName,
        accountHolderName,
        accountNumber,
        ifsc,
        branch,
      },
      authorizedSignatory,
      activeFinancialYear,
      defaultPlaceOfSupplyRule,
      defaultGstNote,
      defaultInvoiceTerms,
      invoicePrefix,
      invoicePadding,
      invoiceSeparator,
      invoiceIncludeFY,
    });

    if (!parsed.success) {
      const map: FieldErrorMap = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.');
        if (!map[key]) map[key] = issue.message;
      }
      setErrors(map);
      toast.error('Please review the highlighted fields before saving.');
      return;
    }

    setSaving(true);
    try {
      const data = parsed.data;
      const saved = await saveCloudBusinessProfile({
        legalName: data.legalName,
        tradeName: data.tradeName,
        gstRegistrationType: data.gstRegistrationType,
        gstin: data.gstin,
        pan: data.pan,
        address: data.address,
        mobile: data.mobile,
        email: data.email,
        bankDetails: data.bankDetails,
        logoDataUrl,
        authorizedSignatory: data.authorizedSignatory,
        signatureDataUrl,
        activeFinancialYear: data.activeFinancialYear,
        defaultPlaceOfSupplyRule: data.defaultPlaceOfSupplyRule,
        defaultGstNote: data.defaultGstNote,
        defaultInvoiceTerms: data.defaultInvoiceTerms,
        invoiceNumberingFormat: {
          prefix: data.invoicePrefix,
          padding: data.invoicePadding,
          separator: data.invoiceSeparator,
          includeFY: data.invoiceIncludeFY,
        },
      });
      hydratedUidRef.current = saved.uid;
      await refreshCloudProfile();
      toast.success(`Business profile saved to cloud (Revision v${saved.version ?? 1}).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save business profile.');
    } finally {
      setSaving(false);
    }
  };

  const nextInvoicePreview = formatDocumentNumber({
    prefix: invoicePrefix || 'SL-INV',
    financialYear: activeFinancialYear,
    sequence: (invoiceSequence?.currentValue ?? 0) + 1,
    padding: invoicePadding,
    includeFY: invoiceIncludeFY,
    separator: invoiceSeparator,
  });

  const errorCount = Object.keys(errors).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Masters · Single-Entry Company Setup
            {activeProfile ? ` · Revision v${activeProfile.version ?? 1}` : ''}
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Business Profile &amp; GST Configuration
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Enter your business details once to auto-populate all future invoices, delivery
            challans, E-Way Bills, and statements. Existing finalized documents retain their
            original saved snapshot.
          </p>
        </div>

        <Button type="button" variant="outline" onClick={() => void refreshCloudProfile()} disabled={cloudLoading || saving} className="shrink-0">
          Refresh Cloud Data
        </Button>
        <Button
          type="submit"
          form="business-profile-form"
          disabled={saving}
          className="shrink-0"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving...' : 'Save Business Profile'}
        </Button>
      </div>

      {activeProfile && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-border py-2.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Profile Active
          </span>
          <span className="font-medium text-foreground">{activeProfile.legalName}</span>
          {activeProfile.gstin && (
            <span className="font-mono text-foreground">{activeProfile.gstin}</span>
          )}
          <span>
            {activeProfile.address.city}, {activeProfile.address.state} (
            {activeProfile.address.stateCode})
          </span>
          <span className="ml-auto font-mono tabular-nums">
            Updated {formatDateTimeIN(activeProfile.updatedAt)}
          </span>
        </div>
      )}

      {errorCount > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <div className="font-medium">
            {errorCount} validation {errorCount === 1 ? 'issue needs' : 'issues need'} attention:
          </div>
          <ul className="mt-1 list-disc pl-5 text-xs space-y-0.5">
            {Object.values(errors)
              .slice(0, 5)
              .map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
          </ul>
        </div>
      )}

      {cloudLoadError && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">Cloud profile load failed: {cloudLoadError}</div>}
      {cloudLoading && <p className="text-xs text-muted-foreground">Loading company profile from cloud…</p>}
      <form id="business-profile-form" onSubmit={handleSubmit}>
        <Tabs defaultValue="identity">
          <TabsList>
            <TabsTrigger value="identity">Identity &amp; Address</TabsTrigger>
            <TabsTrigger value="gst">GST &amp; Numbering</TabsTrigger>
            <TabsTrigger value="bank">Bank Details</TabsTrigger>
            <TabsTrigger value="branding">Logo &amp; Signatory</TabsTrigger>
            <TabsTrigger value="history">
              Revisions ({allProfiles?.length ?? 0})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="identity" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Legal Identity &amp; Contact</CardTitle>
                <CardDescription>
                  Used as the supplier/seller heading on GST tax invoices and transport documents.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="biz-legalName">Legal business name *</Label>
                  <Input
                    id="biz-legalName"
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    placeholder="Registered legal name"
                  />
                  {errors.legalName && (
                    <p className="text-xs text-destructive">{errors.legalName}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="biz-tradeName">Trade name</Label>
                  <Input
                    id="biz-tradeName"
                    value={tradeName}
                    onChange={(e) => setTradeName(e.target.value)}
                    placeholder="Defaults to legal name if blank"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="biz-mobile">Mobile number *</Label>
                  <Input
                    id="biz-mobile"
                    value={mobile}
                    maxLength={10}
                    inputMode="tel"
                    onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
                    placeholder="10-digit Indian mobile"
                    className="font-mono tabular-nums"
                  />
                  {errors.mobile && <p className="text-xs text-destructive">{errors.mobile}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="biz-email">Email address</Label>
                  <Input
                    id="biz-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="billing@yourbusiness.in"
                  />
                  {errors.email && <p className="text-xs text-destructive">{errors.email}</p>}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Registered Business Address</CardTitle>
                <CardDescription>
                  State code is automatically paired with your selected Indian State/UT for
                  CGST/SGST vs IGST place-of-supply checks.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <AddressFields
                  idPrefix="biz-addr"
                  value={address}
                  onChange={setAddress}
                  pinRequired
                  errors={{
                    line1: errors['address.line1'],
                    city: errors['address.city'],
                    state: errors['address.state'],
                    pinCode: errors['address.pinCode'],
                  }}
                />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="gst" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>GST Registration Details</CardTitle>
                <CardDescription>
                  GSTIN prefix and embedded PAN are cross-checked against your registered State Code
                  and PAN field.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="biz-regType">GST registration type</Label>
                    <SelectNative
                      id="biz-regType"
                      value={gstRegistrationType}
                      onChange={(e) =>
                        setGstRegistrationType(e.target.value as GstRegistrationType)
                      }
                    >
                      <option value="regular">Regular GST Registered</option>
                      <option value="composition">Composition Scheme</option>
                      <option value="unregistered">Unregistered Business</option>
                    </SelectNative>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="biz-gstin">
                      GSTIN {gstRegistrationType !== 'unregistered' ? '*' : '(optional)'}
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="biz-gstin"
                        value={gstin}
                        maxLength={15}
                        onChange={(e) => setGstin(e.target.value.toUpperCase())}
                        placeholder="e.g. 37AABCU9603R1ZM"
                        className="font-mono uppercase"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleAutoExtractFromGSTIN}
                        className="shrink-0"
                        title="Fill PAN and State from GSTIN"
                      >
                        Parse
                      </Button>
                    </div>
                    {errors.gstin && <p className="text-xs text-destructive">{errors.gstin}</p>}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="biz-pan">PAN (optional)</Label>
                    <Input
                      id="biz-pan"
                      value={pan}
                      maxLength={10}
                      onChange={(e) => setPan(e.target.value.toUpperCase())}
                      placeholder="e.g. AABCU9603R"
                      className="font-mono uppercase"
                    />
                    {errors.pan && <p className="text-xs text-destructive">{errors.pan}</p>}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="biz-fy">Active financial year</Label>
                    <SelectNative
                      id="biz-fy"
                      value={activeFinancialYear}
                      onChange={(e) => setActiveFinancialYear(e.target.value)}
                    >
                      {FY_OPTIONS.map((fy) => (
                        <option key={fy} value={fy}>
                          FY {fy}
                        </option>
                      ))}
                    </SelectNative>
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="biz-posRule">Default place of supply rule</Label>
                    <SelectNative
                      id="biz-posRule"
                      value={defaultPlaceOfSupplyRule}
                      onChange={(e) =>
                        setDefaultPlaceOfSupplyRule(
                          e.target.value as 'customer_billing' | 'delivery_location'
                        )
                      }
                    >
                      <option value="delivery_location">
                        Goods delivery destination (recommended for bill-to / ship-to review)
                      </option>
                      <option value="customer_billing">Customer billing state</option>
                    </SelectNative>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="biz-gstNote">Default GST declaration / tax note</Label>
                    <Textarea
                      id="biz-gstNote"
                      value={defaultGstNote}
                      onChange={(e) => setDefaultGstNote(e.target.value)}
                      placeholder="Optional declaration printed at bottom of tax invoices"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="biz-terms">Default invoice terms &amp; conditions</Label>
                    <Textarea
                      id="biz-terms"
                      value={defaultInvoiceTerms}
                      onChange={(e) => setDefaultInvoiceTerms(e.target.value)}
                      placeholder="e.g. Payment due per agreed terms. Subject to local jurisdiction."
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Tax Invoice Numbering Format</CardTitle>
                <CardDescription>
                  Synced with the atomic FY sequence counter in Settings. Existing finalized invoice
                  numbers never change.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="biz-invPrefix">Invoice prefix *</Label>
                  <Input
                    id="biz-invPrefix"
                    value={invoicePrefix}
                    maxLength={12}
                    onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
                    className="font-mono uppercase"
                  />
                  {errors.invoicePrefix && (
                    <p className="text-xs text-destructive">{errors.invoicePrefix}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="biz-invSep">Separator</Label>
                  <SelectNative
                    id="biz-invSep"
                    value={invoiceSeparator}
                    onChange={(e) => setInvoiceSeparator(e.target.value === '-' ? '-' : '/')}
                  >
                    <option value="/">Slash (/)</option>
                    <option value="-">Hyphen (-)</option>
                  </SelectNative>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="biz-invPad">Sequence digits</Label>
                  <NumberInput
                    id="biz-invPad"
                    integer
                    min={2}
                    max={6}
                    value={invoicePadding}
                    onValueChange={(val) => setInvoicePadding(val ?? 4)}
                    className="font-mono tabular-nums"
                  />
                </div>

                <div className="flex flex-col justify-between gap-2">
                  <label className="flex items-center gap-2 text-sm cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={invoiceIncludeFY}
                      onChange={(e) => setInvoiceIncludeFY(e.target.checked)}
                      className="h-4 w-4 rounded border-input accent-primary"
                    />
                    Include FY ({activeFinancialYear})
                  </label>
                  <div className="text-xs text-muted-foreground">
                    Next preview:{' '}
                    <span className="font-mono font-semibold text-navy-900 tabular-nums">
                      {nextInvoicePreview}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="bank">
            <Card>
              <CardHeader>
                <CardTitle>Business Bank Account</CardTitle>
                <CardDescription>
                  Printed automatically on Tax Invoices, Proforma Invoices, and Customer Statements.
                  Leave blank if you prefer not to show bank details yet.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="biz-bankName">Bank name</Label>
                  <Input
                    id="biz-bankName"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g. State Bank of India"
                  />
                  {errors['bankDetails.bankName'] && (
                    <p className="text-xs text-destructive">{errors['bankDetails.bankName']}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="biz-accountHolder">Account holder name</Label>
                  <Input
                    id="biz-accountHolder"
                    value={accountHolderName}
                    onChange={(e) => setAccountHolderName(e.target.value)}
                    placeholder="Optional if same as legal name"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="biz-accountNo">Account number</Label>
                  <Input
                    id="biz-accountNo"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                  {errors['bankDetails.accountNumber'] && (
                    <p className="text-xs text-destructive">
                      {errors['bankDetails.accountNumber']}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="biz-ifsc">IFSC code</Label>
                  <Input
                    id="biz-ifsc"
                    value={ifsc}
                    maxLength={11}
                    onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                    placeholder="e.g. SBIN0001234"
                    className="font-mono uppercase"
                  />
                  {errors['bankDetails.ifsc'] && (
                    <p className="text-xs text-destructive">{errors['bankDetails.ifsc']}</p>
                  )}
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="biz-branch">Branch name &amp; city</Label>
                  <Input
                    id="biz-branch"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="e.g. Main Branch, Guntur"
                  />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="branding">
            <Card>
              <CardHeader>
                <CardTitle>Logo &amp; Authorized Signatory</CardTitle>
                <CardDescription>
                  PNG, JPG, or WEBP images up to 1 MB are stored locally inside IndexedDB for
                  offline PDF generation.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div className="space-y-3">
                    <Label>Business logo</Label>
                    <div className="flex items-center gap-4 rounded-md border border-dashed border-input bg-muted/40 p-4">
                      {logoDataUrl ? (
                        <img
                          src={logoDataUrl}
                          alt="Business logo preview"
                          className="h-16 w-16 rounded object-contain bg-white border border-border p-1"
                        />
                      ) : (
                        <div className="flex h-16 w-16 items-center justify-center rounded bg-card border border-border text-xs text-muted-foreground">
                          No logo
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-card px-3 text-xs font-medium hover:bg-muted cursor-pointer">
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          Upload Logo
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="sr-only"
                            onChange={(e) => void handleImageSelect(e, 'logo')}
                          />
                        </label>
                        {logoDataUrl && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setLogoDataUrl(undefined)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <Label>Signature image (optional)</Label>
                    <div className="flex items-center gap-4 rounded-md border border-dashed border-input bg-muted/40 p-4">
                      {signatureDataUrl ? (
                        <img
                          src={signatureDataUrl}
                          alt="Authorized signature preview"
                          className="h-16 w-28 rounded object-contain bg-white border border-border p-1"
                        />
                      ) : (
                        <div className="flex h-16 w-28 items-center justify-center rounded bg-card border border-border text-xs text-muted-foreground">
                          No signature
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-card px-3 text-xs font-medium hover:bg-muted cursor-pointer">
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          Upload
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="sr-only"
                            onChange={(e) => void handleImageSelect(e, 'signature')}
                          />
                        </label>
                        {signatureDataUrl && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setSignatureDataUrl(undefined)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="max-w-md space-y-1.5">
                  <Label htmlFor="biz-signatory">Authorized signatory name *</Label>
                  <Input
                    id="biz-signatory"
                    value={authorizedSignatory}
                    onChange={(e) => setAuthorizedSignatory(e.target.value)}
                    placeholder="Name printed above signature line"
                  />
                  {errors.authorizedSignatory && (
                    <p className="text-xs text-destructive">{errors.authorizedSignatory}</p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="history">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-primary" aria-hidden="true" />
                  <CardTitle>Saved Profile Revisions</CardTitle>
                </div>
                <CardDescription>
                  Every update archives the prior profile so your business identity history stays
                  fully traceable.
                </CardDescription>
              </CardHeader>
              <CardContent className="px-0 pb-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Revision</TableHead>
                      <TableHead>Legal Name</TableHead>
                      <TableHead>GSTIN</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead>Saved At</TableHead>
                      <TableHead className="pr-5 text-right">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {!allProfiles || allProfiles.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={6}
                          className="py-10 text-center text-sm text-muted-foreground"
                        >
                          No business profile saved yet. Complete the Identity &amp; Address and
                          GST tabs, then click Save Business Profile.
                        </TableCell>
                      </TableRow>
                    ) : (
                      allProfiles.map((p) => (
                        <TableRow key={p.uid}>
                          <TableCell className="pl-5 font-mono text-xs tabular-nums">
                            v{p.version ?? 1}
                          </TableCell>
                          <TableCell className="font-medium">{p.legalName}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {p.gstin || 'Unregistered'}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {p.address.state} ({p.address.stateCode})
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                            {formatDateTimeIN(p.updatedAt)}
                          </TableCell>
                          <TableCell className="pr-5 text-right text-xs font-medium">
                            {p.isActive ? (
                              <span className="text-emerald-700">Active</span>
                            ) : (
                              <span className="text-slate-500">Archived</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </form>
    </div>
  );
}
