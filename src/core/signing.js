// Bundle signatures (Ed25519, node:crypto; no dependencies).
// A signature covers the exact bytes of manifest.json. The manifest holds the sha256 of
// records.jsonl, decisions.jsonl and removed.jsonl, so one signature authenticates the
// whole bundle. The signature file, manifest.sig.json, names the key by id and embeds the
// public key; trust comes only from keys the importer already holds (never from the bundle).
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const SIGNATURE_FILE = 'manifest.sig.json';

export function keyIdOf(publicKeyPem) {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  return 'ed25519:' + createHash('sha256').update(der).digest('hex').slice(0, 32);
}

export function generateSigningKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  return { keyId: keyIdOf(publicKeyPem), publicKeyPem, privateKeyPem };
}

export function signBundle(dir, privateKeyPem, { signer } = {}) {
  const manifest = readFileSync(join(dir, 'manifest.json'));
  const key = createPrivateKey(privateKeyPem);
  const publicKeyPem = createPublicKey(key).export({ type: 'spki', format: 'pem' });
  const sig = {
    alg: 'ed25519', key_id: keyIdOf(publicKeyPem), public_key: publicKeyPem, signer: signer || undefined,
    signed: 'manifest.json', manifest_sha256: 'sha256:' + createHash('sha256').update(manifest).digest('hex'),
    signature: sign(null, manifest, key).toString('base64'), signed_at: new Date().toISOString(),
  };
  writeFileSync(join(dir, SIGNATURE_FILE), JSON.stringify(sig, null, 2) + '\n', 'utf8');
  return { key_id: sig.key_id };
}

/** Verify a bundle signature. `trustedKeys` are PEM public keys the importer already trusts;
 *  `revokedKeyIds` are key ids (`ed25519:…`) that must never be trusted again, even if listed as trusted. */
export function verifyBundleSignature(dir, { trustedKeys = [], revokedKeyIds = [] } = {}) {
  const path = join(dir, SIGNATURE_FILE);
  if (!existsSync(path)) return { signed: false, valid: false, trusted: false };
  let sig;
  try { sig = JSON.parse(readFileSync(path, 'utf8')); } catch { return { signed: true, valid: false, trusted: false, error: 'unreadable signature file' }; }
  if (sig.alg !== 'ed25519' || typeof sig.signature !== 'string' || typeof sig.public_key !== 'string') return { signed: true, valid: false, trusted: false, error: 'unsupported signature' };
  let valid = false;
  try { valid = verify(null, readFileSync(join(dir, 'manifest.json')), createPublicKey(sig.public_key), Buffer.from(sig.signature, 'base64')); } catch { valid = false; }
  let keyId = null;
  try { keyId = keyIdOf(sig.public_key); } catch { /* invalid key */ }
  const trustedIds = new Set(trustedKeys.map((k) => { try { return keyIdOf(k); } catch { return null; } }).filter(Boolean));
  const revoked = Boolean(keyId) && revokedKeyIds.includes(keyId);
  return { signed: true, valid, key_id: keyId, revoked, trusted: valid && !revoked && trustedIds.has(keyId), signer: sig.signer };
}
