export interface BackupEncryptionParams {
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
}

export const DEFAULT_PBKDF2_ITERATIONS = 250_000;
export const MIN_PBKDF2_ITERATIONS = 100_000;
export const MAX_PBKDF2_ITERATIONS = 600_000;
export const MIN_BACKUP_PASSPHRASE_LENGTH = 8;

const SALT_BYTES = 16;
const IV_BYTES = 12;
const CHUNK_SIZE = 0x8000;

function getSubtleCrypto(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error(
      'Web Crypto API is unavailable in this browser context. Encrypted backups require HTTPS (or localhost) and a modern browser.'
    );
  }
  return cryptoObj.subtle;
}

export function isWebCryptoAvailable(): boolean {
  return Boolean(
    globalThis.crypto &&
      globalThis.crypto.subtle &&
      typeof globalThis.crypto.getRandomValues === 'function'
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function base64ToBytes(base64: string): Uint8Array {
  if (typeof base64 !== 'string' || base64.length === 0) {
    throw new Error('Invalid base64 data: value is empty.');
  }
  let binary: string;
  if (typeof atob === 'function') {
    try {
      binary = atob(base64);
    } catch {
      throw new Error('Corrupted base64 encoding in backup file.');
    }
  } else {
    binary = Buffer.from(base64, 'base64').toString('binary');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const subtle = getSubtleCrypto();
  const digest = await subtle.digest('SHA-256', toArrayBuffer(data));
  const out = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < out.length; i++) {
    hex += out[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    usages
  );
}

export interface PassphraseAssessment {
  length: number;
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
  valid: boolean;
}

export function assessPassphraseStrength(passphrase: string): PassphraseAssessment {
  const len = passphrase.length;
  if (len < MIN_BACKUP_PASSPHRASE_LENGTH) {
    return { length: len, score: 0, label: 'Too short', valid: false };
  }
  let score = 1;
  if (len >= 12) score += 1;
  if (/[a-z]/.test(passphrase) && /[A-Z]/.test(passphrase)) score += 1;
  if (/\d/.test(passphrase) || /[^a-zA-Z0-9]/.test(passphrase)) score += 1;
  const clamped = Math.min(4, score) as 1 | 2 | 3 | 4;
  const labels: Record<1 | 2 | 3 | 4, PassphraseAssessment['label']> = {
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very strong',
  };
  return { length: len, score: clamped, label: labels[clamped], valid: true };
}

export interface EncryptionResult {
  encryption: BackupEncryptionParams;
  ciphertextB64: string;
  payloadSha256: string;
  plaintextBytes: number;
}

export async function encryptPayloadString(
  plaintext: string,
  passphrase: string,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): Promise<EncryptionResult> {
  if (!passphrase || passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
    throw new Error(
      `Passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters long.`
    );
  }
  const safeIterations = Math.round(iterations);
  if (
    !Number.isFinite(safeIterations) ||
    safeIterations < MIN_PBKDF2_ITERATIONS ||
    safeIterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new Error(
      `PBKDF2 iteration count must be between ${MIN_PBKDF2_ITERATIONS.toLocaleString('en-IN')} and ${MAX_PBKDF2_ITERATIONS.toLocaleString('en-IN')}.`
    );
  }

  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const plaintextUint8 = encoder.encode(plaintext);
  const payloadSha256 = await sha256Hex(plaintextUint8);

  const salt = new Uint8Array(SALT_BYTES);
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, safeIterations, ['encrypt']);
  const cipherBuffer = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintextUint8)
  );

  return {
    encryption: {
      algorithm: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iterations: safeIterations,
      saltB64: bytesToBase64(salt),
      ivB64: bytesToBase64(iv),
    },
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuffer)),
    payloadSha256,
    plaintextBytes: plaintextUint8.byteLength,
  };
}

export async function decryptPayloadString(
  ciphertextB64: string,
  encryption: BackupEncryptionParams,
  passphrase: string,
  expectedSha256?: string
): Promise<{ plaintext: string; sha256: string; integrityVerified: boolean }> {
  if (!passphrase) {
    throw new Error('Enter the backup passphrase to decrypt this file.');
  }
  if (encryption.algorithm !== 'AES-256-GCM' || encryption.kdf !== 'PBKDF2-SHA256') {
    throw new Error('Unsupported encryption format in backup file.');
  }
  if (
    !Number.isInteger(encryption.iterations) ||
    encryption.iterations < MIN_PBKDF2_ITERATIONS ||
    encryption.iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new Error('Invalid key-derivation parameters in backup file.');
  }

  const subtle = getSubtleCrypto();
  const salt = base64ToBytes(encryption.saltB64);
  const iv = base64ToBytes(encryption.ivB64);
  const ciphertext = base64ToBytes(ciphertextB64);

  if (salt.byteLength !== SALT_BYTES || iv.byteLength !== IV_BYTES) {
    throw new Error('Corrupted encryption salt or IV length in backup file.');
  }

  const key = await deriveAesKey(passphrase, salt, encryption.iterations, ['decrypt']);

  let plainBuffer: ArrayBuffer;
  try {
    plainBuffer = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext)
    );
  } catch {
    throw new Error(
      'Unable to decrypt backup. The passphrase may be incorrect or the file has been modified.'
    );
  }

  const plainBytes = new Uint8Array(plainBuffer);
  const actualSha256 = await sha256Hex(plainBytes);
  if (expectedSha256 && actualSha256 !== expectedSha256) {
    throw new Error(
      'Backup integrity check failed: decrypted payload checksum does not match header.'
    );
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  return {
    plaintext: decoder.decode(plainBytes),
    sha256: actualSha256,
    integrityVerified: expectedSha256 ? actualSha256 === expectedSha256 : true,
  };
}
