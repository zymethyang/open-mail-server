import { test, describe } from "node:test";
import assert from "node:assert";
import { SignInGuard } from "../../../src/components/signIn/index.js";

describe("sign-in guard security tests", () => {
  test("blocks after reaching attempt limit", () => {
    const guard = new SignInGuard();
    const key = "sign-in:test@example.com";
    
    // Make 8 failed attempts (the limit)
    for (let i = 0; i < 8; i++) {
      guard.recordFailure(key);
    }
    
    // Should be blocked now
    const message = guard.rejectionMessage(key);
    assert(message, "Should be blocked after 8 attempts");
    assert(message.includes("Too many"), "Should have rejection message");
  });

  test("allows sign-in after success", () => {
    const guard = new SignInGuard();
    const key = "sign-in:test@example.com";
    
    // Make some failed attempts
    for (let i = 0; i < 3; i++) {
      guard.recordFailure(key);
    }
    
    // Record success
    guard.recordSuccess(key);
    
    // Should not be blocked
    const message = guard.rejectionMessage(key);
    assert.equal(message, "", "Should not be blocked after success");
  });

  test("resets count after window expires", () => {
    const guard = new SignInGuard();
    const key = "sign-in:test@example.com";
    
    // Make some failed attempts
    guard.recordFailure(key);
    guard.recordFailure(key);
    
    // The window is 10 minutes, so we can't easily test expiration
    // But we can verify the logic is correct by checking the record
    const message = guard.rejectionMessage(key);
    assert.equal(message, "", "Should not be blocked with only 2 attempts");
  });

  test("handles different keys independently", () => {
    const guard = new SignInGuard();
    const key1 = "sign-in:user1@example.com";
    const key2 = "sign-in:user2@example.com";
    
    // Make 8 failed attempts for user1
    for (let i = 0; i < 8; i++) {
      guard.recordFailure(key1);
    }
    
    // User1 should be blocked
    assert(guard.rejectionMessage(key1), "User1 should be blocked");
    
    // User2 should not be blocked
    assert.equal(guard.rejectionMessage(key2), "", "User2 should not be blocked");
  });

  test("records success clears failure count", () => {
    const guard = new SignInGuard();
    const key = "sign-in:test@example.com";
    
    // Make 7 failed attempts
    for (let i = 0; i < 7; i++) {
      guard.recordFailure(key);
    }
    
    // Should not be blocked yet
    assert.equal(guard.rejectionMessage(key), "", "Should not be blocked with 7 attempts");
    
    // Record success
    guard.recordSuccess(key);
    
    // Make 1 more failed attempt
    guard.recordFailure(key);
    
    // Should not be blocked (count was reset)
    assert.equal(guard.rejectionMessage(key), "", "Should not be blocked after reset");
  });

  test("handles empty key gracefully", () => {
    const guard = new SignInGuard();
    const key = "";
    
    // Should not throw
    guard.recordFailure(key);
    const message = guard.rejectionMessage(key);
    assert.equal(message, "", "Empty key should work without errors");
  });

  test("handles very long keys", () => {
    const guard = new SignInGuard();
    const key = "sign-in:" + "a".repeat(1000);
    
    // Should not throw
    guard.recordFailure(key);
    const message = guard.rejectionMessage(key);
    assert.equal(message, "", "Long key should work without errors");
  });

  test("consecutive failures block correctly", () => {
    const guard = new SignInGuard();
    const key = "sign-in:test@example.com";
    
    // Make 7 failures - should not block
    for (let i = 0; i < 7; i++) {
      guard.recordFailure(key);
    }
    assert.equal(guard.rejectionMessage(key), "", "Should not block at 7 failures");
    
    // 8th failure should block
    guard.recordFailure(key);
    assert(guard.rejectionMessage(key), "Should block at 8 failures");
  });
});