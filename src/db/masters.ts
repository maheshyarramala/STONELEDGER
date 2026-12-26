import {
  createUid,
  db,
  DEFAULT_DOCUMENT_FORMATS,
  type StoneledgerDatabase,
} from './database';
import { recordAuditEvent } from './audit';
import { updateDocumentSequenceFormat } from './sequences';
import type {
  AddressBlock,
  BankDetails,
  BusinessProfile,
  BusinessSnapshot,
  Customer,
  CustomerLocation,
  DocumentFormatConfig,
  GstRegistrationType,
  Product,
  Supplier,
  SupplierLocation,
} from './types';

function cloneAddress(addr: AddressBlock): AddressBlock {
  return {
    label: addr.label,
    line1: addr.line1,
    line2: addr.line2,
    city: addr.city,
    district: addr.district,
    state: addr.state,
    stateCode: addr.stateCode,
    pinCode: addr.pinCode,
  };
}

function cloneBankDetails(bank?: BankDetails): BankDetails {
  return {
    bankName: bank?.bankName ?? '',
    accountHolderName: bank?.accountHolderName ?? '',
    accountNumber: bank?.accountNumber ?? '',
    ifsc: bank?.ifsc ?? '',
    branch: bank?.branch ?? '',
  };
}

/**
 * Produces an immutable deep snapshot of the business profile so finalized
 * invoices and documents preserve historical details even after profile edits.
 */
export function createBusinessSnapshot(profile: BusinessProfile): BusinessSnapshot {
  return {
    legalName: profile.legalName,
    tradeName: profile.tradeName || profile.legalName,
    gstin: profile.gstin,
    pan: profile.pan,
    address: cloneAddress(profile.address),
    mobile: profile.mobile,
    email: profile.email,
    bankDetails: cloneBankDetails(profile.bankDetails),
    logoDataUrl: profile.logoDataUrl,
    authorizedSignatory: profile.authorizedSignatory,
  };
}

export async function getActiveBusinessProfile(
  targetDb: StoneledgerDatabase = db
): Promise<BusinessProfile | undefined> {
  const all = await targetDb.businessProfiles.toArray();
  const active = all.find((p) => p.isActive);
  if (active) return active;
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

export interface SaveBusinessProfileInput {
  existingUid?: string;
  legalName: string;
  tradeName: string;
  gstRegistrationType: GstRegistrationType;
  gstin: string;
  pan: string;
  address: AddressBlock;
  mobile: string;
  email: string;
  bankDetails: BankDetails;
  logoDataUrl?: string;
  authorizedSignatory: string;
  signatureDataUrl?: string;
  activeFinancialYear: string;
  defaultPlaceOfSupplyRule: 'customer_billing' | 'delivery_location';
  defaultGstNote?: string;
  defaultInvoiceTerms?: string;
  invoiceNumberingFormat: DocumentFormatConfig;
}

/**
 * Saves business profile with revision tracking:
 * - First save creates version 1.
 * - Subsequent edits archive the previous profile row (isActive = false)
 *   and store a new active version so full history is preserved for auditing.
 */
export async function saveBusinessProfile(
  input: SaveBusinessProfileInput,
  targetDb: StoneledgerDatabase = db
): Promise<BusinessProfile> {
  const saved = await targetDb.transaction(
    'rw',
    [targetDb.businessProfiles, targetDb.settings, targetDb.auditLogs],
    async () => {
      const now = new Date().toISOString();
      const existingProfiles = await targetDb.businessProfiles.toArray();
      const maxVersion = existingProfiles.reduce((max, p) => Math.max(max, p.version ?? 1), 0);
      const isUpdate = existingProfiles.length > 0;
      const nextVersion = isUpdate ? maxVersion + 1 : 1;

      for (const prev of existingProfiles) {
        if (prev.isActive && prev.id !== undefined) {
          await targetDb.businessProfiles.update(prev.id, { isActive: false, updatedAt: now });
        }
      }

      const previousActive = existingProfiles.find((p) => p.isActive);
      const documentFormats = {
        ...DEFAULT_DOCUMENT_FORMATS,
        ...(previousActive?.documentFormats ?? {}),
        sales_invoice: input.invoiceNumberingFormat,
      };

      const record: BusinessProfile = {
        uid: createUid('biz'),
        createdAt: now,
        updatedAt: now,
        legalName: input.legalName.trim(),
        tradeName: (input.tradeName || input.legalName).trim(),
        gstRegistrationType: input.gstRegistrationType,
        gstin: input.gstin.trim().toUpperCase(),
        pan: input.pan.trim().toUpperCase(),
        address: cloneAddress(input.address),
        mobile: input.mobile.trim(),
        email: input.email.trim(),
        bankDetails: cloneBankDetails(input.bankDetails),
        logoDataUrl: input.logoDataUrl,
        authorizedSignatory: input.authorizedSignatory.trim(),
        signatureDataUrl: input.signatureDataUrl,
        activeFinancialYear: input.activeFinancialYear,
        defaultPlaceOfSupplyRule: input.defaultPlaceOfSupplyRule,
        defaultGstNote: input.defaultGstNote?.trim() ?? '',
        defaultInvoiceTerms: input.defaultInvoiceTerms?.trim() ?? '',
        version: nextVersion,
        invoiceNumberingFormat: { ...input.invoiceNumberingFormat },
        documentFormats,
        isActive: true,
      };

      const id = await targetDb.businessProfiles.add(record);
      record.id = id;

      // Keep singleton settings FY synced with business profile
      const currentSettings = await targetDb.settings.get('app_settings');
      if (currentSettings) {
        await targetDb.settings.put({
          ...currentSettings,
          activeFinancialYear: input.activeFinancialYear,
          updatedAt: now,
        });
      }

      await recordAuditEvent(
        {
          entityType: 'businessProfile',
          entityUid: record.uid,
          action: isUpdate ? 'update' : 'create',
          summary: isUpdate
            ? `Saved business profile revision v${nextVersion} for ${record.legalName}`
            : `Created business profile for ${record.legalName}`,
        },
        targetDb
      );

      return record;
    }
  );

  // Sync sales invoice document sequence format outside the profile tx
  await updateDocumentSequenceFormat(
    'sales_invoice',
    input.activeFinancialYear,
    input.invoiceNumberingFormat,
    targetDb
  );

  return saved;
}

export interface SaveCustomerInput {
  id?: number;
  uid?: string;
  legalName: string;
  tradeName: string;
  gstin: string;
  contactPerson: string;
  mobile: string;
  email: string;
  billingAddress: AddressBlock;
  deliveryAddresses: CustomerLocation[];
  paymentTermsDays: number;
  openingBalance: number;
  openingBalanceType: 'dr' | 'cr';
  notes: string;
  isActive: boolean;
}

function normalizeDefaultLocation<T extends { isDefault?: boolean }>(items: T[]): T[] {
  if (items.length === 0) return items;
  const hasDefault = items.some((i) => i.isDefault);
  if (!hasDefault) {
    return items.map((item, idx) => ({ ...item, isDefault: idx === 0 }));
  }
  let found = false;
  return items.map((item) => {
    if (item.isDefault && !found) {
      found = true;
      return { ...item, isDefault: true };
    }
    return { ...item, isDefault: false };
  });
}

export async function saveCustomer(
  input: SaveCustomerInput,
  targetDb: StoneledgerDatabase = db
): Promise<Customer> {
  return targetDb.transaction('rw', [targetDb.customers, targetDb.auditLogs], async () => {
    const now = new Date().toISOString();
    const deliveryAddresses = normalizeDefaultLocation(input.deliveryAddresses);

    if (input.id !== undefined) {
      const existing = await targetDb.customers.get(input.id);
      if (!existing) {
        throw new Error('Customer record not found.');
      }
      const updated: Customer = {
        ...existing,
        legalName: input.legalName.trim(),
        tradeName: input.tradeName.trim(),
        gstin: input.gstin.trim().toUpperCase(),
        contactPerson: input.contactPerson.trim(),
        mobile: input.mobile.trim(),
        email: input.email.trim(),
        billingAddress: cloneAddress(input.billingAddress),
        deliveryAddresses,
        paymentTermsDays: input.paymentTermsDays,
        openingBalance: input.openingBalance,
        openingBalanceType: input.openingBalanceType,
        notes: input.notes.trim(),
        isActive: input.isActive,
        updatedAt: now,
      };
      await targetDb.customers.put(updated);
      await recordAuditEvent(
        {
          entityType: 'customer',
          entityUid: updated.uid,
          action: 'update',
          summary: `Updated customer "${updated.legalName}" (${deliveryAddresses.length} delivery location(s))`,
        },
        targetDb
      );
      return updated;
    }

    const record: Customer = {
      uid: createUid('cust'),
      createdAt: now,
      updatedAt: now,
      legalName: input.legalName.trim(),
      tradeName: input.tradeName.trim(),
      gstin: input.gstin.trim().toUpperCase(),
      contactPerson: input.contactPerson.trim(),
      mobile: input.mobile.trim(),
      email: input.email.trim(),
      billingAddress: cloneAddress(input.billingAddress),
      deliveryAddresses,
      paymentTermsDays: input.paymentTermsDays,
      openingBalance: input.openingBalance,
      openingBalanceType: input.openingBalanceType,
      notes: input.notes.trim(),
      isActive: input.isActive,
    };

    const id = await targetDb.customers.add(record);
    record.id = id;
    await recordAuditEvent(
      {
        entityType: 'customer',
        entityUid: record.uid,
        action: 'create',
        summary: `Added customer "${record.legalName}" (${deliveryAddresses.length} delivery location(s))`,
      },
      targetDb
    );
    return record;
  });
}

export async function toggleCustomerActive(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<boolean> {
  return targetDb.transaction('rw', [targetDb.customers, targetDb.auditLogs], async () => {
    const existing = await targetDb.customers.get(id);
    if (!existing) throw new Error('Customer record not found.');
    const nextState = !existing.isActive;
    await targetDb.customers.update(id, {
      isActive: nextState,
      updatedAt: new Date().toISOString(),
    });
    await recordAuditEvent(
      {
        entityType: 'customer',
        entityUid: existing.uid,
        action: 'update',
        summary: `${nextState ? 'Activated' : 'Deactivated'} customer "${existing.legalName}"`,
      },
      targetDb
    );
    return nextState;
  });
}

export async function deleteCustomer(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.transaction(
    'rw',
    [targetDb.customers, targetDb.salesOrders, targetDb.salesInvoices, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.customers.get(id);
      if (!existing) throw new Error('Customer record not found.');

      const soCount = await targetDb.salesOrders.where('customerUid').equals(existing.uid).count();
      const siCount = await targetDb.salesInvoices.where('customerUid').equals(existing.uid).count();
      if (soCount > 0 || siCount > 0) {
        throw new Error(
          `Cannot delete "${existing.legalName}" because it is linked to ${soCount} sales order(s) and ${siCount} invoice(s). Mark it inactive instead.`
        );
      }

      await targetDb.customers.delete(id);
      await recordAuditEvent(
        {
          entityType: 'customer',
          entityUid: existing.uid,
          action: 'delete',
          summary: `Deleted customer "${existing.legalName}"`,
        },
        targetDb
      );
    }
  );
}

export interface SaveSupplierInput {
  id?: number;
  uid?: string;
  factoryName: string;
  legalName: string;
  gstin: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: AddressBlock;
  locations: SupplierLocation[];
  bankDetails?: BankDetails;
  paymentTermsDays: number;
  openingBalance: number;
  openingBalanceType: 'dr' | 'cr';
  notes: string;
  isActive: boolean;
}

export async function saveSupplier(
  input: SaveSupplierInput,
  targetDb: StoneledgerDatabase = db
): Promise<Supplier> {
  return targetDb.transaction('rw', [targetDb.suppliers, targetDb.auditLogs], async () => {
    const now = new Date().toISOString();
    const locations = normalizeDefaultLocation(input.locations);
    const hasBank = Boolean(
      input.bankDetails &&
        (input.bankDetails.bankName ||
          input.bankDetails.accountNumber ||
          input.bankDetails.ifsc ||
          input.bankDetails.branch)
    );

    if (input.id !== undefined) {
      const existing = await targetDb.suppliers.get(input.id);
      if (!existing) throw new Error('Supplier record not found.');
      const updated: Supplier = {
        ...existing,
        factoryName: input.factoryName.trim(),
        legalName: input.legalName.trim(),
        gstin: input.gstin.trim().toUpperCase(),
        contactPerson: input.contactPerson.trim(),
        phone: input.phone.trim(),
        email: input.email.trim(),
        address: cloneAddress(input.address),
        locations,
        bankDetails: hasBank ? cloneBankDetails(input.bankDetails) : undefined,
        paymentTermsDays: input.paymentTermsDays,
        openingBalance: input.openingBalance,
        openingBalanceType: input.openingBalanceType,
        notes: input.notes.trim(),
        isActive: input.isActive,
        updatedAt: now,
      };
      await targetDb.suppliers.put(updated);
      await recordAuditEvent(
        {
          entityType: 'supplier',
          entityUid: updated.uid,
          action: 'update',
          summary: `Updated supplier "${updated.factoryName}" (${locations.length} location(s))`,
        },
        targetDb
      );
      return updated;
    }

    const record: Supplier = {
      uid: createUid('sup'),
      createdAt: now,
      updatedAt: now,
      factoryName: input.factoryName.trim(),
      legalName: input.legalName.trim(),
      gstin: input.gstin.trim().toUpperCase(),
      contactPerson: input.contactPerson.trim(),
      phone: input.phone.trim(),
      email: input.email.trim(),
      address: cloneAddress(input.address),
      locations,
      bankDetails: hasBank ? cloneBankDetails(input.bankDetails) : undefined,
      paymentTermsDays: input.paymentTermsDays,
      openingBalance: input.openingBalance,
      openingBalanceType: input.openingBalanceType,
      notes: input.notes.trim(),
      isActive: input.isActive,
    };

    const id = await targetDb.suppliers.add(record);
    record.id = id;
    await recordAuditEvent(
      {
        entityType: 'supplier',
        entityUid: record.uid,
        action: 'create',
        summary: `Added supplier "${record.factoryName}" (${locations.length} location(s))`,
      },
      targetDb
    );
    return record;
  });
}

export async function toggleSupplierActive(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<boolean> {
  return targetDb.transaction('rw', [targetDb.suppliers, targetDb.auditLogs], async () => {
    const existing = await targetDb.suppliers.get(id);
    if (!existing) throw new Error('Supplier record not found.');
    const nextState = !existing.isActive;
    await targetDb.suppliers.update(id, {
      isActive: nextState,
      updatedAt: new Date().toISOString(),
    });
    await recordAuditEvent(
      {
        entityType: 'supplier',
        entityUid: existing.uid,
        action: 'update',
        summary: `${nextState ? 'Activated' : 'Deactivated'} supplier "${existing.factoryName}"`,
      },
      targetDb
    );
    return nextState;
  });
}

export async function deleteSupplier(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.transaction(
    'rw',
    [targetDb.suppliers, targetDb.purchaseOrders, targetDb.purchaseInvoices, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.suppliers.get(id);
      if (!existing) throw new Error('Supplier record not found.');

      const poCount = await targetDb.purchaseOrders.where('supplierUid').equals(existing.uid).count();
      const piCount = await targetDb.purchaseInvoices.where('supplierUid').equals(existing.uid).count();
      if (poCount > 0 || piCount > 0) {
        throw new Error(
          `Cannot delete "${existing.factoryName}" because it is linked to ${poCount} purchase order(s) and ${piCount} purchase invoice(s). Mark it inactive instead.`
        );
      }

      await targetDb.suppliers.delete(id);
      await recordAuditEvent(
        {
          entityType: 'supplier',
          entityUid: existing.uid,
          action: 'delete',
          summary: `Deleted supplier "${existing.factoryName}"`,
        },
        targetDb
      );
    }
  );
}

export interface SaveProductInput {
  id?: number;
  uid?: string;
  name: string;
  limestoneVariety: string;
  description: string;
  hsnCode: string;
  unit: string;
  customUnitLabel?: string;
  gstRatePercent: number | null;
  gstRateVerified: boolean;
  gstReferenceNote?: string;
  purchaseRate: number;
  sellingRate: number;
  isActive: boolean;
}

export async function saveProduct(
  input: SaveProductInput,
  targetDb: StoneledgerDatabase = db
): Promise<Product> {
  return targetDb.transaction('rw', [targetDb.products, targetDb.auditLogs], async () => {
    const now = new Date().toISOString();

    if (input.id !== undefined) {
      const existing = await targetDb.products.get(input.id);
      if (!existing) throw new Error('Product record not found.');
      const updated: Product = {
        ...existing,
        name: input.name.trim(),
        limestoneVariety: input.limestoneVariety.trim(),
        description: input.description.trim(),
        hsnCode: input.hsnCode.trim(),
        unit: input.unit,
        customUnitLabel: input.unit === 'CUSTOM' ? input.customUnitLabel?.trim() : undefined,
        gstRatePercent: input.gstRatePercent,
        gstRateVerified: input.gstRateVerified,
        gstReferenceNote: input.gstReferenceNote?.trim() ?? '',
        purchaseRate: input.purchaseRate,
        sellingRate: input.sellingRate,
        isActive: input.isActive,
        updatedAt: now,
      };
      await targetDb.products.put(updated);
      await recordAuditEvent(
        {
          entityType: 'product',
          entityUid: updated.uid,
          action: 'update',
          summary: `Updated product "${updated.name}" (HSN: ${updated.hsnCode || 'unset'}, GST: ${
            updated.gstRatePercent !== null ? `${updated.gstRatePercent}%` : 'unset'
          })`,
        },
        targetDb
      );
      return updated;
    }

    const record: Product = {
      uid: createUid('prd'),
      createdAt: now,
      updatedAt: now,
      name: input.name.trim(),
      limestoneVariety: input.limestoneVariety.trim(),
      description: input.description.trim(),
      hsnCode: input.hsnCode.trim(),
      unit: input.unit,
      customUnitLabel: input.unit === 'CUSTOM' ? input.customUnitLabel?.trim() : undefined,
      gstRatePercent: input.gstRatePercent,
      gstRateVerified: input.gstRateVerified,
      gstReferenceNote: input.gstReferenceNote?.trim() ?? '',
      purchaseRate: input.purchaseRate,
      sellingRate: input.sellingRate,
      isActive: input.isActive,
    };

    const id = await targetDb.products.add(record);
    record.id = id;
    await recordAuditEvent(
      {
        entityType: 'product',
        entityUid: record.uid,
        action: 'create',
        summary: `Added product "${record.name}" (HSN: ${record.hsnCode || 'unset'}, GST: ${
          record.gstRatePercent !== null ? `${record.gstRatePercent}%` : 'unset'
        })`,
      },
      targetDb
    );
    return record;
  });
}

export async function toggleProductActive(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<boolean> {
  return targetDb.transaction('rw', [targetDb.products, targetDb.auditLogs], async () => {
    const existing = await targetDb.products.get(id);
    if (!existing) throw new Error('Product record not found.');
    const nextState = !existing.isActive;
    await targetDb.products.update(id, {
      isActive: nextState,
      updatedAt: new Date().toISOString(),
    });
    await recordAuditEvent(
      {
        entityType: 'product',
        entityUid: existing.uid,
        action: 'update',
        summary: `${nextState ? 'Activated' : 'Deactivated'} product "${existing.name}"`,
      },
      targetDb
    );
    return nextState;
  });
}

export async function deleteProduct(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.transaction(
    'rw',
    [
      targetDb.products,
      targetDb.purchaseOrders,
      targetDb.salesOrders,
      targetDb.purchaseInvoices,
      targetDb.salesInvoices,
      targetDb.auditLogs,
    ],
    async () => {
      const existing = await targetDb.products.get(id);
      if (!existing) throw new Error('Product record not found.');

      const [pos, sos, pis, sis] = await Promise.all([
        targetDb.purchaseOrders.toArray(),
        targetDb.salesOrders.toArray(),
        targetDb.purchaseInvoices.toArray(),
        targetDb.salesInvoices.toArray(),
      ]);

      const usedInPO = pos.some((po) => po.items.some((item) => item.productUid === existing.uid));
      const usedInSO = sos.some((so) => so.items.some((item) => item.productUid === existing.uid));
      const usedInPI = pis.some((pi) => pi.items.some((item) => item.productUid === existing.uid));
      const usedInSI = sis.some((si) => si.items.some((item) => item.productUid === existing.uid));

      if (usedInPO || usedInSO || usedInPI || usedInSI) {
        throw new Error(
          `Cannot delete "${existing.name}" because it is referenced in existing orders or invoices. Mark it inactive instead.`
        );
      }

      await targetDb.products.delete(id);
      await recordAuditEvent(
        {
          entityType: 'product',
          entityUid: existing.uid,
          action: 'delete',
          summary: `Deleted product "${existing.name}"`,
        },
        targetDb
      );
    }
  );
}
