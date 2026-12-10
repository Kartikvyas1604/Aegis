import { generateKeyPairSync, sign, verify, createPublicKey } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
import nacl from 'tweetnacl'

/**
 * Generates a real Ed25519 oracle keypair for the aegis-proxy RiskAttestation
 * signer. Node's Ed25519 keys are seed-compatible with tweetnacl, so the
 * output works directly as ORACLE_SECRET_KEY (base64 64-byte secret key).
 * Run from aegis-proxy:  node scripts/gen-oracle-key.mjs
 */

function base58Encode(bytes) {
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const digits = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8
      digits[i] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }
  let out = ''
  for (const byte of bytes) {
    if (byte === 0) out += '1'
    else break
  }
  for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i]]
  return out
}

const { publicKey, privateKey } = generateKeyPairSync('ed25519')

// Node stores the raw seed as the first 32 bytes of the PKCS8 DER private key.
const raw = privateKey.export({ type: 'pkcs8', format: 'der' })
const seed = raw.subarray(16, 48)
const naclKeypair = nacl.sign.keyPair.fromSeed(new Uint8Array(seed))

// Node PKCS8 Ed25519: version(2) + algorithm(12) + octet-tag(2) + 32B seed = 48 header bytes
const nodePubRaw = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }).subarray(12))
if (base58Encode(naclKeypair.publicKey) !== base58Encode(nodePubRaw)) {
  throw new Error('Key derivation mismatch — aborting rather than emitting a wrong key')
}

// Cross-verify the key really signs (belt and braces, two implementations).
const message = new Uint8Array(94).fill(9)
const nodeSig = sign(null, message, privateKey)
if (!verify(null, message, publicKey, nodeSig)) {
  throw new Error('Node signature verification failed — aborting')
}
const naclSig = nacl.sign.detached(message, naclKeypair.secretKey)
if (!nacl.sign.detached.verify(message, naclSig, naclKeypair.publicKey)) {
  throw new Error('nacl signature verification failed — aborting')
}

mkdirSync('data', { recursive: true })
writeFileSync('data/oracle-info.json', JSON.stringify({ publicKeyBase58: base58Encode(naclKeypair.publicKey) }, null, 2))
writeFileSync('.env.oracle', `ORACLE_SECRET_KEY=${Buffer.from(naclKeypair.secretKey).toString('base64')}\n`)

console.log('Oracle Ed25519 keypair generated and verified:')
console.log(`  public key (register onchain): ${base58Encode(naclKeypair.publicKey)}`)
console.log('  secret written to:             .env.oracle (gitignored — merge into .env)')
