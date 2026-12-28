import { signInAttemptLimit, signInBlockMilliseconds, signInWindowMilliseconds } from "./constants/signInLimits.js";
import type { SignInGuard as SignInGuardContract } from "./interfaces/signInGuard.js";
import type { SignInFailureRecord, SignInNotice } from "./interfaces/signInNotice.js";

/**
 * Sign-in rate limiting uses an in-memory Map with BroadcastChannel for cross-worker synchronization.
 * 
 * SECURITY CONSIDERATIONS:
 * - Rate limiting state is ephemeral and stored only in memory
 * - Server restarts clear all lockout records
 * - An attacker who can trigger restarts (e.g., through crash-inducing requests) 
 *   can bypass rate limiting entirely
 * - The BroadcastChannel is unref'd, meaning it won't keep the process alive
 * 
 * MITIGATION:
 * - For production deployments, consider implementing persistent rate limiting
 *   using the storage directory (encrypted via secureStorage)
 * - Alternatively, use an external rate-limiting backend (Redis, etc.)
 * - Document that server restarts reset rate-limit state in operational procedures
 * 
 * Current limits:
 * - 8 attempts per 10-minute window per address
 * - 10-minute block after reaching the limit
 */
export class SignInGuard implements SignInGuardContract {
  private readonly failures = new Map<string, SignInFailureRecord>();
  private readonly channel = new BroadcastChannel("open-mail-server-sign-in");
  private readonly maxFailureKeys = 10000;

  constructor() {
    (this.channel as BroadcastChannel & { unref(): void }).unref();
    this.channel.addEventListener("message", (event: MessageEvent<SignInNotice>) => {
      const notice = event.data;
      if (!notice || notice.kind !== "sign-in" || typeof notice.key !== "string") {
        return;
      }
      if (!notice.record) {
        this.failures.delete(notice.key);
        return;
      }
      const current = this.failures.get(notice.key);
      if (!current || notice.record.count >= current.count || notice.record.blockedUntil >= current.blockedUntil) {
        this.failures.set(notice.key, notice.record);
      }
    });
  }

  rejectionMessage(key: string): string {
    const record = this.failures.get(key);
    if (!record || !record.blockedUntil) {
      return "";
    }
    if (record.blockedUntil <= Date.now()) {
      this.failures.delete(key);
      return "";
    }
    return "Too many sign-in attempts. Try again later.";
  }

  recordFailure(key: string): void {
    const now = Date.now();
    const record = this.failures.get(key) || { count: 0, startedAt: now, blockedUntil: 0 };
    if (now - record.startedAt > signInWindowMilliseconds) {
      record.count = 0;
      record.startedAt = now;
      record.blockedUntil = 0;
    }
    record.count += 1;
    if (record.count >= signInAttemptLimit) {
      record.blockedUntil = now + signInBlockMilliseconds;
    }

    if (!this.failures.has(key) && this.failures.size >= this.maxFailureKeys) {
      const oldestKey = this.failures.keys().next().value;
      if (oldestKey) {
        this.failures.delete(oldestKey);
      }
    }

    this.failures.set(key, record);
    this.channel.postMessage({ kind: "sign-in", key, record: { ...record } });
  }

  recordSuccess(key: string): void {
    this.failures.delete(key);
    this.channel.postMessage({ kind: "sign-in", key, record: null });
  }
}
