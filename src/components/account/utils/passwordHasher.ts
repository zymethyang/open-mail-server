import crypto from "node:crypto";

/**
 * Password hashing uses Node.js crypto.scrypt with default parameters:
 * - N (cost parameter): 16384 (2^14)
 * - r (block size): 8
 * - p (parallelization): 1
 * - keylen: 32 bytes
 * 
 * SECURITY CONSIDERATIONS:
 * - Node.js defaults provide moderate security (N=16384 is reasonable for most deployments)
 * - OWASP recommends N=2^17 (131072) or higher for password hashing
 * - For resource-constrained hardware, the defaults are acceptable
 * - For high-security deployments, consider increasing N to 2^17 or higher
 * 
 * The scrypt parameters are not currently configurable. If configurable parameters
 * are needed, they should be added to the configuration system with appropriate
 * validation to prevent excessive resource usage.
 * 
 * The dummy hash computation prevents timing attacks on unknown accounts by ensuring
 * constant-time execution even when the account does not exist.
 */
const dummySalt = crypto.randomBytes(16).toString("hex");
const dummyHash = crypto.scryptSync("placeholder-password", dummySalt, 32).toString("hex");

export function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 32).toString("hex");
  return { salt, hash };
}

export function passwordsMatch(password: string, salt?: string, hash?: string): boolean {
  const actualSalt = salt || dummySalt;
  const actualHash = hash || dummyHash;
  const candidate = crypto.scryptSync(String(password), actualSalt, 32);
  const expected = Buffer.from(actualHash, "hex");
  if (expected.length !== candidate.length) {
    return false;
  }
  return Boolean(salt && hash) && crypto.timingSafeEqual(candidate, expected);
}
