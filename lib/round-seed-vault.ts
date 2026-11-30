import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";

function getEncryptionKey(): Buffer {
  const encodedKey =
    process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY;

  if (!encodedKey) {
    throw new Error(
      "Round seed encryption key is not configured."
    );
  }

  const key = Buffer.from(encodedKey, "base64");

  if (
    key.length !== 32 ||
    key.toString("base64") !== encodedKey
  ) {
    throw new Error(
      "Round seed encryption key must be a valid base64-encoded 32-byte key."
    );
  }

  return key;
}

export function encryptRoundSeed(seed: string): string {
  if (!/^[0-9a-f]{64}$/i.test(seed)) {
    throw new Error("Invalid round seed.");
  }

  const iv = randomBytes(12);

  const cipher = createCipheriv(
    ALGORITHM,
    getEncryptionKey(),
    iv
  );

  const encrypted = Buffer.concat([
    cipher.update(seed, "utf8"),
    cipher.final(),
  ]);

  const authTag = cipher.getAuthTag();

  return [
    VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptRoundSeed(
  encryptedSeed: string
): string {
  const parts = encryptedSeed.split(":");

  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error("Invalid encrypted round seed.");
  }

  const [, encodedIv, encodedTag, encodedData] = parts;

  const iv = Buffer.from(encodedIv, "base64url");
  const authTag = Buffer.from(encodedTag, "base64url");
  const encrypted = Buffer.from(encodedData, "base64url");

  if (
    iv.length !== 12 ||
    authTag.length !== 16 ||
    encrypted.length !== 64
  ) {
    throw new Error("Invalid encrypted round seed format.");
  }

  const decipher = createDecipheriv(
    ALGORITHM,
    getEncryptionKey(),
    iv
  );

  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString("utf8");

  if (!/^[0-9a-f]{64}$/i.test(decrypted)) {
    throw new Error("Decrypted round seed is invalid.");
  }

  return decrypted;
}
