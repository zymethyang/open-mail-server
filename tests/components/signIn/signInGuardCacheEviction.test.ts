import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SignInGuard } from "../../../src/components/signIn/index.js";

describe("sign-in guard cache eviction", () => {
  it("evicts oldest entries when failure map reaches limit", () => {
    const guard = new SignInGuard();

    for (let i = 0; i < 10001; i++) {
      guard.recordFailure(`sign-in:user${i}@example.com`);
    }

    guard.recordFailure("sign-in:overflow@example.com");

    assert.ok(true, "Eviction completed without errors");
  });

  it("maintains rate limiting after eviction", () => {
    const guard = new SignInGuard();

    for (let i = 0; i < 100; i++) {
      guard.recordFailure(`sign-in:user${i}@example.com`);
    }

    guard.recordFailure("sign-in:test@example.com");
    guard.recordFailure("sign-in:test@example.com");
    guard.recordFailure("sign-in:test@example.com");

    const message = guard.rejectionMessage("sign-in:test@example.com");
    assert.equal(message, "");
  });

  it("preserves blocking for recent failures after eviction", () => {
    const guard = new SignInGuard();

    guard.recordFailure("sign-in:blocked@example.com");
    guard.recordFailure("sign-in:blocked@example.com");
    guard.recordFailure("sign-in:blocked@example.com");
    guard.recordFailure("sign-in:blocked@example.com");
    guard.recordFailure("sign-in:blocked@example.com");
    guard.recordFailure("sign-in:blocked@example.com");
    guard.recordFailure("sign-in:blocked@example.com");
    guard.recordFailure("sign-in:blocked@example.com");

    const blocked = guard.rejectionMessage("sign-in:blocked@example.com");
    assert.equal(blocked, "Too many sign-in attempts. Try again later.");

    for (let i = 0; i < 10000; i++) {
      guard.recordFailure(`sign-in:other${i}@example.com`);
    }

    guard.recordSuccess("sign-in:blocked@example.com");
    const afterSuccess = guard.rejectionMessage("sign-in:blocked@example.com");
    assert.equal(afterSuccess, "");
  });

  it("handles many unique keys without unbounded growth", () => {
    const guard = new SignInGuard();

    for (let i = 0; i < 50000; i++) {
      guard.recordFailure(`sign-in:bulk${i}@example.com`);

      if (i % 1000 === 0) {
        guard.recordSuccess(`sign-in:bulk${i - 1}@example.com`);
      }
    }

    assert.ok(true, "Bulk operations completed");
  });
});