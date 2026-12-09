import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from 'node:crypto';
import { env } from '../env.js';

export interface SignedLicensePayload {
  v: 1;
  kid: string;
  licenseId: string;
  licenseNumber: string;
  productCode: string;
  installationId: string;
  planCode: string;
  planName: string;
  maxActivations: number;
  features: string[];
  issuedAt: string;
  expiresAt: string;
  nonce: string;
}

export interface DeactivationProof {
  type: 'deactivation';
  oldInstallationId: string;
  oldLicenseKey: string;
  deactivatedAt: string;
}

interface KeyRing {
  activeKid: string;
  privateKey: KeyObject;
  publicKeys: Map<string, { publicKey: KeyObject; spkiPem: string; jwk: JsonWebKey }>;
}

let cachedKeyRing: KeyRing | null = null;

function normalizePem(raw: string): string {
  return raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw;
}

function loadKeyRing(): KeyRing {
  if (cachedKeyRing) return cachedKeyRing;

  const activeKid = env.LICENSE_ACTIVE_KID || 'k1';
  let privateKey: KeyObject;
  if (env.LICENSE_SIGNING_PRIVATE_KEY_PEM) {
    privateKey = createPrivateKey(normalizePem(env.LICENSE_SIGNING_PRIVATE_KEY_PEM));
  } else {
    // Ephemeral dev/test keypair; staging/production requires LICENSE_SIGNING_PRIVATE_KEY_PEM in env.ts.
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    privateKey = pair.privateKey;
  }

  const publicKeys = new Map<string, { publicKey: KeyObject; spkiPem: string; jwk: JsonWebKey }>();
  const activePublic = createPublicKey(privateKey);
  publicKeys.set(activeKid, {
    publicKey: activePublic,
    spkiPem: activePublic.export({ type: 'spki', format: 'pem' }).toString(),
    jwk: activePublic.export({ format: 'jwk' }) as JsonWebKey,
  });

  if (env.LICENSE_PUBLIC_KEYS_JSON) {
    const extra = JSON.parse(env.LICENSE_PUBLIC_KEYS_JSON) as Record<string, string>;
    for (const [kid, pem] of Object.entries(extra)) {
      if (publicKeys.has(kid)) continue;
      const pub = createPublicKey(normalizePem(pem));
      publicKeys.set(kid, {
        publicKey: pub,
        spkiPem: pub.export({ type: 'spki', format: 'pem' }).toString(),
        jwk: pub.export({ format: 'jwk' }) as JsonWebKey,
      });
    }
  }

  cachedKeyRing = { activeKid, privateKey, publicKeys };
  return cachedKeyRing;
}

export function resetLicenseKeyRingForTests() {
  cachedKeyRing = null;
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function generateLicenseNonce(): string {
  return randomBytes(16).toString('hex');
}

export function getPublicLicenseKeys() {
  const ring = loadKeyRing();
  return {
    activeKid: ring.activeKid,
    algorithm: 'ECDSA-P256-SHA256',
    keys: Array.from(ring.publicKeys.entries()).map(([kid, entry]) => ({
      kid,
      spkiPem: entry.spkiPem,
      jwk: entry.jwk,
    })),
  };
}

export function signLicensePayload(input: Omit<SignedLicensePayload, 'v' | 'kid' | 'nonce'> & { nonce?: string }): {
  payload: SignedLicensePayload;
  signature: string;
  licenseKey: string;
  licenseKeyHash: string;
  keyId: string;
  nonce: string;
} {
  const ring = loadKeyRing();
  const nonce = input.nonce || generateLicenseNonce();
  const payload: SignedLicensePayload = {
    v: 1,
    kid: ring.activeKid,
    licenseId: input.licenseId,
    licenseNumber: input.licenseNumber,
    productCode: input.productCode,
    installationId: input.installationId,
    planCode: input.planCode,
    planName: input.planName,
    maxActivations: input.maxActivations,
    features: [...input.features],
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
    nonce,
  };

  const canonical = canonicalJson(payload);
  const sigBytes = cryptoSign('sha256', Buffer.from(canonical, 'utf8'), {
    key: ring.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  const signature = sigBytes.toString('base64url');
  const payloadB64 = Buffer.from(canonical, 'utf8').toString('base64url');
  const licenseKey = `AKAI-LIC-${payloadB64}.${signature}`;
  return {
    payload,
    signature,
    licenseKey,
    licenseKeyHash: sha256Hex(licenseKey),
    keyId: ring.activeKid,
    nonce,
  };
}

export function verifyLicenseKey(licenseKey: string): { valid: true; payload: SignedLicensePayload; signature: string } | { valid: false; reason: string } {
  const trimmed = licenseKey.trim();
  if (!trimmed.startsWith('AKAI-LIC-')) return { valid: false, reason: 'Unsupported license key prefix.' };
  const body = trimmed.slice('AKAI-LIC-'.length);
  const parts = body.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { valid: false, reason: 'Malformed license key structure.' };

  let payload: SignedLicensePayload;
  try {
    const rawJson = Buffer.from(parts[0], 'base64url').toString('utf8');
    payload = JSON.parse(rawJson) as SignedLicensePayload;
  } catch {
    return { valid: false, reason: 'License payload could not be decoded.' };
  }

  if (
    payload.v !== 1 ||
    typeof payload.kid !== 'string' ||
    typeof payload.licenseId !== 'string' ||
    typeof payload.installationId !== 'string' ||
    typeof payload.expiresAt !== 'string' ||
    typeof payload.nonce !== 'string'
  ) {
    return { valid: false, reason: 'License payload is missing required fields.' };
  }

  const ring = loadKeyRing();
  const keyEntry = ring.publicKeys.get(payload.kid);
  if (!keyEntry) return { valid: false, reason: `Unknown signing key id (${payload.kid}).` };

  try {
    const canonical = canonicalJson(payload);
    const sigBuf = Buffer.from(parts[1], 'base64url');
    const ok = cryptoVerify(
      'sha256',
      Buffer.from(canonical, 'utf8'),
      { key: keyEntry.publicKey, dsaEncoding: 'ieee-p1363' },
      sigBuf,
    );
    if (!ok) return { valid: false, reason: 'License signature verification failed.' };
    return { valid: true, payload, signature: parts[1] };
  } catch {
    return { valid: false, reason: 'License signature could not be verified.' };
  }
}

export function encodeDeactivationProof(proof: DeactivationProof): string {
  const json = canonicalJson(proof);
  return `AKAI-DEACT-${Buffer.from(json, 'utf8').toString('base64url')}`;
}

export function parseAndVerifyDeactivationProof(code: string):
  | { valid: true; proof: DeactivationProof; oldPayload: SignedLicensePayload; codeHash: string }
  | { valid: false; reason: string } {
  const trimmed = code.trim();
  let encoded = '';
  let encoding: 'base64url' | 'base64' = 'base64url';

  if (trimmed.startsWith('AKAI-DEACT-')) {
    encoded = trimmed.slice('AKAI-DEACT-'.length);
    encoding = 'base64url';
  } else if (trimmed.startsWith('ARS-DEACT-')) {
    encoded = trimmed.slice('ARS-DEACT-'.length);
    encoding = 'base64';
  } else {
    return { valid: false, reason: 'Deactivation code must start with AKAI-DEACT- or ARS-DEACT-.' };
  }

  let proof: DeactivationProof;
  try {
    proof = JSON.parse(Buffer.from(encoded, encoding).toString('utf8')) as DeactivationProof;
  } catch {
    return { valid: false, reason: 'Malformed deactivation code payload.' };
  }

  if (
    proof.type !== 'deactivation' ||
    typeof proof.oldInstallationId !== 'string' ||
    typeof proof.oldLicenseKey !== 'string' ||
    typeof proof.deactivatedAt !== 'string'
  ) {
    return { valid: false, reason: 'Deactivation code is missing required fields.' };
  }

  const verified = verifyLicenseKey(proof.oldLicenseKey);
  if (!verified.valid) return { valid: false, reason: `Old license invalid: ${verified.reason}` };
  if (verified.payload.installationId !== proof.oldInstallationId.trim().toUpperCase()) {
    return { valid: false, reason: 'Deactivation Installation ID does not match the license key.' };
  }

  return {
    valid: true,
    proof,
    oldPayload: verified.payload,
    codeHash: sha256Hex(trimmed),
  };
}

export function computeTransferExpiry(
  oldExpiresAt: Date,
  policy: 'keep_expiry' | 'reset_from_transfer',
  referenceDeactivatedAt?: Date,
  now = new Date(),
): { ok: true; newExpiresAt: Date } | { ok: false; reason: string } {
  const oldMs = oldExpiresAt.getTime();
  const nowMs = now.getTime();
  if (oldMs <= nowMs) {
    return { ok: false, reason: 'Original license has already expired and cannot be transferred.' };
  }
  if (policy === 'keep_expiry') {
    return { ok: true, newExpiresAt: new Date(oldMs) };
  }
  // Reset remaining duration from transfer date based on remaining time at deactivation (or now).
  const anchorMs = referenceDeactivatedAt && referenceDeactivatedAt.getTime() <= nowMs
    ? referenceDeactivatedAt.getTime()
    : nowMs;
  const remainingMs = Math.max(0, oldMs - anchorMs);
  if (remainingMs <= 0) {
    return { ok: false, reason: 'No remaining subscription duration to transfer.' };
  }
  return { ok: true, newExpiresAt: new Date(nowMs + remainingMs) };
}
