import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION, initializeDatabase, StoneledgerDatabase } from '../database';
import { runDatabaseIntegrityCheck } from '../integrity';
import { ALL_TABLE_NAMES } from '../types';
import {
  assessPassphraseStrength,
  decryptPayloadString,
  encryptPayloadString,
  MIN_PBKDF2_ITERATIONS,
} from '@/src/lib/backup/crypto';
import {
  BACKUP_FORMAT_ID,
  BACKUP_FORMAT_VERSION,
  buildBackupFileName,
  createEncryptedBackup,
  decryptAndPreviewBackup,
  executeFullReplaceRestore,
  getBackupReminderStatus,
  scanRecordsForAttachments,
} from '@/src/lib/backup';

const TEST_PASS = 'StoneLedger#2026!';
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function uniqueDbName(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

async function seedRichFixture(targetDb: StoneledgerDatabase): Promise<void> {
  const now = '2026-06-15T10:00:00.000Z';

  await targetDb.businessProfiles.add({
    uid: 'bp-1',
    legalName: 'Test Minerals Pvt Ltd',
    tradeName: 'Test Minerals',
    gstin: '36ABCDE1234F1Z5',
    pan: 'ABCDE1234F',
    address: {
      line1: 'Plot 1',
      city: 'Hyderabad',
      state: 'Telangana',
      stateCode: '36',
      pinCode: '500001',
    },
    mobile: '9000000001',
    email: 'test@example.invalid',
    bankDetails: {
      bankName: 'Test Bank',
      accountNumber: '1234567890',
      ifsc: 'TEST0001234',
      branch: 'Main',
    },
    logoDataUrl: SAMPLE_PNG_DATA_URL,
    signatureDataUrl: SAMPLE_PNG_DATA_URL,
    authorizedSignatory: 'Director',
    activeFinancialYear: '2026-27',
    invoiceNumberingFormat: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
    documentFormats: {},
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  await targetDb.customers.add({
    uid: 'cust-1',
    legalName: 'Sample Poultry Farm',
    tradeName: 'Sample Farm',
    gstin: '36BBBBB1111B1Z2',
    contactPerson: 'Manager',
    mobile: '9000000002',
    email: 'farm@example.invalid',
    billingAddress: {
      line1: 'Road 2',
      city: 'Sangareddy',
      state: 'Telangana',
      stateCode: '36',
      pinCode: '502001',
    },
    deliveryAddresses: [],
    paymentTermsDays: 15,
    openingBalance: 0,
    openingBalanceType: 'dr',
    notes: '',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  await targetDb.suppliers.add({
    factoryName: 'Sample Quarry Plant',
    uid: 'sup-1',
    legalName: 'Sample Quarry LLP',
    gstin: '36CCCCC2222C1Z3',
    contactPerson: 'Supervisor',
    phone: '9000000003',
    email: 'quarry@example.invalid',
    address: {
      line1: 'Quarry Rd',
      city: 'Tandur',
      state: 'Telangana',
      stateCode: '36',
      pinCode: '501141',
    },
    locations: [],
    paymentTermsDays: 10,
    openingBalance: 0,
    openingBalanceType: 'cr',
    notes: '',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  await targetDb.salesInvoices.add({
    uid: 'si-1',
    invoiceNumber: 'SL-INV/2026-27/0001',
    financialYear: '2026-27',
    invoiceDate: '2026-06-15',
    documentKind: 'tax_invoice',
    transactionModel: 'purchase_resale',
    dispatchUids: [],
    businessSnapshot: {
      legalName: 'Test Minerals Pvt Ltd',
      tradeName: 'Test Minerals',
      gstin: '36ABCDE1234F1Z5',
      pan: 'ABCDE1234F',
      address: {
        line1: 'Plot 1',
        city: 'Hyderabad',
        state: 'Telangana',
        stateCode: '36',
        pinCode: '500001',
      },
      mobile: '9000000001',
      email: 'test@example.invalid',
      bankDetails: {
        bankName: 'Test Bank',
        accountNumber: '1234567890',
        ifsc: 'TEST0001234',
        branch: 'Main',
      },
      logoDataUrl: SAMPLE_PNG_DATA_URL,
      authorizedSignatory: 'Director',
    },
    customerUid: 'cust-1',
    billToSnapshot: {
      uid: 'cust-1',
      legalName: 'Sample Poultry Farm',
      gstin: '36BBBBB1111B1Z2',
      address: {
        line1: 'Road 2',
        city: 'Sangareddy',
        state: 'Telangana',
        stateCode: '36',
        pinCode: '502001',
      },
    },
    shipToSnapshot: {
      uid: 'cust-1',
      legalName: 'Sample Poultry Farm',
      gstin: '36BBBBB1111B1Z2',
      address: {
        line1: 'Road 2',
        city: 'Sangareddy',
        state: 'Telangana',
        stateCode: '36',
        pinCode: '502001',
      },
    },
    placeOfSupplyStateCode: '36',
    isInterState: false,
    reverseCharge: false,
    items: [],
    taxableValue: 10000,
    cgstTotal: 250,
    sgstTotal: 250,
    igstTotal: 0,
    roundOff: 0,
    totalAmount: 10500,
    receivedAmount: 0,
    balanceDue: 10500,
    isImmutable: true,
    status: 'finalized',
    notes: 'Test invoice',
    createdAt: now,
    updatedAt: now,
  });

  await targetDb.documentSnapshots.add({
    uid: 'snap-1',
    documentType: 'tax_invoice',
    documentUid: 'si-1',
    documentNumber: 'SL-INV/2026-27/0001',
    financialYear: '2026-27',
    snapshotVersion: 1,
    partySnapshot: {
      uid: 'cust-1',
      legalName: 'Sample Poultry Farm',
      gstin: '36BBBBB1111B1Z2',
      address: {
        line1: 'Road 2',
        city: 'Sangareddy',
        state: 'Telangana',
        stateCode: '36',
        pinCode: '502001',
      },
    },
    documentPayloadJson: JSON.stringify({ invoiceNumber: 'SL-INV/2026-27/0001', totalAmount: 10500 }),
    sealedAt: now,
  });

  await targetDb.weighments.add({
    uid: 'wg-1',
    slipNumber: 'WB-101',
    weighmentDate: '2026-06-15',
    vehicleNumber: 'TS09AB1234',
    weighbridgeName: 'Test Bridge',
    emptyWeightMT: 10,
    grossWeightMT: 30,
    netWeightMT: 20,
    slipAttachmentName: 'slip.png',
    slipAttachmentDataUrl: SAMPLE_PNG_DATA_URL,
    notes: '',
    createdAt: now,
    updatedAt: now,
  });

  await targetDb.expenses.add({
    uid: 'exp-1',
    expenseNumber: 'SL-EXP/2026-27/0001',
    financialYear: '2026-27',
    expenseDate: '2026-06-15',
    category: 'weighbridge_charges',
    amount: 250,
    paymentMode: 'cash',
    paidTo: 'Test Bridge',
    attachmentName: 'receipt.png',
    attachmentDataUrl: SAMPLE_PNG_DATA_URL,
    status: 'posted',
    notes: '',
    createdAt: now,
    updatedAt: now,
  });

  await targetDb.auditLogs.add({
    uid: 'aud-1',
    timestamp: now,
    entityType: 'salesInvoice',
    entityUid: 'si-1',
    action: 'finalize',
    summary: 'Finalized SL-INV/2026-27/0001',
  });
}

describe('Bundle 7 — Crypto & Encrypted Backup / Restore Engine', () => {
  let sourceDb: StoneledgerDatabase;
  let targetDb: StoneledgerDatabase;

  beforeEach(async () => {
    sourceDb = new StoneledgerDatabase(uniqueDbName('sl_backup_src'));
    targetDb = new StoneledgerDatabase(uniqueDbName('sl_backup_dst'));
    await initializeDatabase(sourceDb);
    await initializeDatabase(targetDb);
  });

  afterEach(async () => {
    sourceDb.close();
    targetDb.close();
    await sourceDb.delete();
    await targetDb.delete();
  });

  it('assesses passphrase strength and enforces minimum length', () => {
    expect(assessPassphraseStrength('short').valid).toBe(false);
    expect(assessPassphraseStrength('abcdefgh').valid).toBe(true);
    expect(assessPassphraseStrength('StrongPass123!').score).toBe(4);
  });

  it('uses fresh random salt and IV on every encryption and rejects wrong passphrase or tampering', async () => {
    const plaintext = JSON.stringify({ hello: 'stoneledger', amount: 10500 });
    const enc1 = await encryptPayloadString(plaintext, TEST_PASS, MIN_PBKDF2_ITERATIONS);
    const enc2 = await encryptPayloadString(plaintext, TEST_PASS, MIN_PBKDF2_ITERATIONS);

    expect(enc1.encryption.saltB64).not.toBe(enc2.encryption.saltB64);
    expect(enc1.encryption.ivB64).not.toBe(enc2.encryption.ivB64);
    expect(enc1.ciphertextB64).not.toBe(enc2.ciphertextB64);

    const dec = await decryptPayloadString(
      enc1.ciphertextB64,
      enc1.encryption,
      TEST_PASS,
      enc1.payloadSha256
    );
    expect(dec.plaintext).toBe(plaintext);
    expect(dec.integrityVerified).toBe(true);

    await expect(
      decryptPayloadString(enc1.ciphertextB64, enc1.encryption, 'WrongPass#9999', enc1.payloadSha256)
    ).rejects.toThrow(/Unable to decrypt/i);

    const tampered = enc1.ciphertextB64.slice(0, -4) + 'AAAA';
    await expect(
      decryptPayloadString(tampered, enc1.encryption, TEST_PASS, enc1.payloadSha256)
    ).rejects.toThrow();

    await expect(
      decryptPayloadString(enc1.ciphertextB64, enc1.encryption, TEST_PASS, '0'.repeat(64))
    ).rejects.toThrow(/checksum|integrity/i);
  });

  it('creates a valid .stledger encrypted backup with all 38 tables, attachments, snapshots, and audit logs', async () => {
    await seedRichFixture(sourceDb);

    const created = await createEncryptedBackup(TEST_PASS, sourceDb, {
      iterations: MIN_PBKDF2_ITERATIONS,
      recordHistory: false,
      markLastBackup: true,
    });

    expect(created.fileName).toMatch(/^StoneLedger_Backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.stledger$/);
    expect(created.container.format).toBe(BACKUP_FORMAT_ID);
    expect(created.container.formatVersion).toBe(BACKUP_FORMAT_VERSION);
    expect(created.container.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(created.container.summary.tableCount).toBe(ALL_TABLE_NAMES.length);
    // logo + signature + invoice snapshot logo + weighment slip + expense receipt = 5 attachments
    expect(created.attachmentCount).toBe(5);
    expect(created.verification.encryptionCompleted).toBe(true);
    expect(created.verification.structureValidated).toBe(true);
    expect(created.verification.integrityVerified).toBe(true);
    expect(created.verification.relationshipsPassed).toBe(true);
    expect(created.verification.sequencesValid).toBe(true);
    expect(created.verification.attachmentsValid).toBe(true);
    expect(created.verification.snapshotsValid).toBe(true);
    expect(created.verification.auditValid).toBe(true);

    // Confirm passphrase is never embedded in backup file text
    expect(created.jsonText).not.toContain(TEST_PASS);
    // Confirm sensitive business name is encrypted (not plaintext in container)
    expect(created.jsonText).not.toContain('Sample Poultry Farm');
  });

  it('rejects corrupted JSON, unrecognized formats, and unsupported newer schemas', async () => {
    await expect(decryptAndPreviewBackup('not-json', TEST_PASS, targetDb)).rejects.toThrow(
      /corrupted JSON/i
    );
    await expect(
      decryptAndPreviewBackup(JSON.stringify({ foo: 'bar' }), TEST_PASS, targetDb)
    ).rejects.toThrow(/Unrecognized backup format/i);

    const futureContainer = {
      format: BACKUP_FORMAT_ID,
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: '9.9.9',
      schemaVersion: CURRENT_SCHEMA_VERSION + 5,
      createdAt: new Date().toISOString(),
      activeFinancialYear: '2026-27',
      encryption: {
        algorithm: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA256',
        iterations: MIN_PBKDF2_ITERATIONS,
        saltB64: 'AAAA',
        ivB64: 'BBBB',
      },
      payloadSha256: '0'.repeat(64),
      ciphertextB64: 'CCCC',
      summary: { tableCount: 38, totalRecords: 0, attachmentCount: 0, attachmentBytes: 0 },
    };

    await expect(
      decryptAndPreviewBackup(JSON.stringify(futureContainer), TEST_PASS, targetDb)
    ).rejects.toThrow(/newer than this app version/i);
  });

  it('previews, requires explicit confirmation, and restores into a clean database with full integrity', async () => {
    await seedRichFixture(sourceDb);
    const created = await createEncryptedBackup(TEST_PASS, sourceDb, {
      iterations: MIN_PBKDF2_ITERATIONS,
      recordHistory: false,
      markLastBackup: true,
    });

    const preview = await decryptAndPreviewBackup(created.jsonText, TEST_PASS, targetDb);
    expect(preview.compatibility).toBe('exact');
    expect(preview.requiresMigration).toBe(false);
    expect(preview.sourceCounts.customers).toBe(1);
    expect(preview.currentCounts.customers).toBe(0);
    expect(preview.attachmentScan.count).toBe(5);

    // Must reject without explicit confirmation
    await expect(
      executeFullReplaceRestore(preview, {
        confirmedReplace: false,
        targetDb,
        recordHistory: false,
      })
    ).rejects.toThrow(/Explicit confirmation/i);
    expect(await targetDb.customers.count()).toBe(0);

    // Execute Full Replace Restore
    const result = await executeFullReplaceRestore(preview, {
      confirmedReplace: true,
      targetDb,
      fileName: created.fileName,
      recordHistory: false,
    });

    expect(result.success).toBe(true);
    expect(result.safetyBackupBlob).toBeTruthy();
    expect(result.postRestoreIntegrity.status).toBe('healthy');
    expect(result.postRestoreIntegrity.attachmentCount).toBe(4); // direct table attachment fields

    // Verify exact records, IDs, UIDs, attachments, snapshots, and audit logs survived
    const restoredCust = await targetDb.customers.where('uid').equals('cust-1').first();
    expect(restoredCust?.legalName).toBe('Sample Poultry Farm');

    const restoredBp = await targetDb.businessProfiles.where('uid').equals('bp-1').first();
    expect(restoredBp?.logoDataUrl).toBe(SAMPLE_PNG_DATA_URL);
    expect(restoredBp?.signatureDataUrl).toBe(SAMPLE_PNG_DATA_URL);

    const restoredInv = await targetDb.salesInvoices.where('uid').equals('si-1').first();
    expect(restoredInv?.invoiceNumber).toBe('SL-INV/2026-27/0001');
    expect(restoredInv?.isImmutable).toBe(true);

    const restoredSnap = await targetDb.documentSnapshots.where('uid').equals('snap-1').first();
    expect(restoredSnap?.documentNumber).toBe('SL-INV/2026-27/0001');

    const restoredWeigh = await targetDb.weighments.where('uid').equals('wg-1').first();
    expect(restoredWeigh?.slipAttachmentDataUrl).toBe(SAMPLE_PNG_DATA_URL);
  });

  it('migrates an older compatible v5 backup into v6 during restore without losing records', async () => {
    await seedRichFixture(sourceDb);
    const rawBackup = await createEncryptedBackup(TEST_PASS, sourceDb, {
      iterations: MIN_PBKDF2_ITERATIONS,
      recordHistory: false,
      markLastBackup: false,
    });
    const decrypted = await decryptPayloadString(
      rawBackup.container.ciphertextB64,
      rawBackup.container.encryption,
      TEST_PASS,
      rawBackup.container.payloadSha256
    );
    const parsedPayload = JSON.parse(decrypted.plaintext) as Record<string, unknown>;
    parsedPayload.schemaVersion = 5;
    const reEncrypted = await encryptPayloadString(
      JSON.stringify(parsedPayload),
      TEST_PASS,
      MIN_PBKDF2_ITERATIONS
    );
    const v5Container = {
      ...rawBackup.container,
      schemaVersion: 5,
      encryption: reEncrypted.encryption,
      payloadSha256: reEncrypted.payloadSha256,
      ciphertextB64: reEncrypted.ciphertextB64,
    };

    const preview = await decryptAndPreviewBackup(JSON.stringify(v5Container), TEST_PASS, targetDb);
    expect(preview.compatibility).toBe('older_migratable');
    expect(preview.requiresMigration).toBe(true);

    const restored = await executeFullReplaceRestore(preview, {
      confirmedReplace: true,
      targetDb,
      recordHistory: false,
    });
    expect(restored.migratedFromVersion).toBe(5);
    expect(restored.postRestoreIntegrity.status).toBe('healthy');
    expect(await targetDb.customers.count()).toBe(1);
    expect(await targetDb.salesInvoices.count()).toBe(1);
  });

  it('detects malformed attachments and calculates backup reminder status accurately', async () => {
    const scan = scanRecordsForAttachments({
      expenses: [{ uid: 'bad-1', attachmentDataUrl: 'not-a-valid-data-url' }],
    });
    expect(scan.count).toBe(1);
    expect(scan.broken.length).toBe(1);

    await sourceDb.expenses.add({
      uid: 'exp-bad',
      expenseNumber: 'SL-EXP/2026-27/0099',
      financialYear: '2026-27',
      expenseDate: '2026-06-15',
      category: 'miscellaneous',
      amount: 100,
      paymentMode: 'cash',
      paidTo: 'Misc',
      attachmentDataUrl: 'corrupted-data',
      status: 'posted',
      notes: '',
      createdAt: '2026-06-15T00:00:00.000Z',
      updatedAt: '2026-06-15T00:00:00.000Z',
    });
    const health = await runDatabaseIntegrityCheck(sourceDb);
    expect(health.status).toBe('attention');
    expect(health.brokenAttachments.length).toBe(1);

    const fileName = buildBackupFileName(new Date('2026-06-15T09:05:00'));
    expect(fileName).toBe('StoneLedger_Backup_2026-06-15_09-05.stledger');

    const never = getBackupReminderStatus({
      key: 'app_settings',
      activeFinancialYear: '2026-27',
      defaultQuantityUnit: 'MT',
      defaultTransactionModel: 'purchase_resale',
      dateDisplayFormat: 'DD/MM/YYYY',
      backupReminderDays: 7,
      lastBackupAt: null,
      showDecimalsInSummary: true,
      updatedAt: '2026-06-15T00:00:00.000Z',
    });
    expect(never.isNeverBackedUp).toBe(true);
    expect(never.isOverdue).toBe(true);

    const fresh = getBackupReminderStatus({
      key: 'app_settings',
      activeFinancialYear: '2026-27',
      defaultQuantityUnit: 'MT',
      defaultTransactionModel: 'purchase_resale',
      dateDisplayFormat: 'DD/MM/YYYY',
      backupReminderDays: 7,
      lastBackupAt: new Date().toISOString(),
      showDecimalsInSummary: true,
      updatedAt: new Date().toISOString(),
    });
    expect(fresh.isOverdue).toBe(false);
    expect(fresh.daysSinceLastBackup).toBe(0);
  });
});
