import assert from "node:assert/strict";
import { describe, it } from "node:test";
import dns from "node:dns/promises";
import { DnsMailExchangeResolver } from "../../../src/components/mailExchange/index.js";

describe("DNS mail exchange resolver timeout", () => {
  it("returns domain fallback on ETIMEOUT error", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => {
      throw Object.assign(new Error("The name lookup timed out"), { code: "ETIMEOUT" });
    };

    try {
      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve("timeout-example.com");

      assert.equal(results.length, 1);
      assert.equal(results[0].host, "timeout-example.com");
      assert.equal(results[0].port, 25);
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });

  it("propagates non-timeout DNS errors", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => {
      throw Object.assign(new Error("Network error"), { code: "ENETUNREACH" });
    };

    try {
      const resolver = new DnsMailExchangeResolver();
      await assert.rejects(
        () => resolver.resolve("error-example.com"),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal((error as NodeJS.ErrnoException).code, "ENETUNREACH");
          return true;
        }
      );
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });

  it("handles successful MX lookup within timeout", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => [
      { exchange: "mx1.example.com.", priority: 10 },
      { exchange: "mx2.example.com.", priority: 20 }
    ] as any;

    try {
      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve("example.com");

      assert.equal(results.length, 2);
      assert.equal(results[0].host, "mx1.example.com");
      assert.equal(results[0].port, 25);
      assert.equal(results[1].host, "mx2.example.com");
      assert.equal(results[1].port, 25);
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });

  it("respects ENODATA, ENOTFOUND, ESERVFAIL fallbacks", async () => {
    const originalResolveMx = dns.resolveMx;

    const errorCodes = ["ENODATA", "ENOTFOUND", "ESERVFAIL"];

    for (const code of errorCodes) {
      dns.resolveMx = async () => {
        throw Object.assign(new Error(`DNS error: ${code}`), { code });
      };

      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve(`${code}-example.com`);

      assert.equal(results.length, 1);
      assert.equal(results[0].host, `${code}-example.com`);
      assert.equal(results[0].port, 25);
    }

    dns.resolveMx = originalResolveMx;
  });

  it("times out after 3 seconds and falls back to domain", async () => {
    const originalResolveMx = dns.resolveMx;
    let resolveDelay: ReturnType<typeof setTimeout> | null = null;
    dns.resolveMx = () => {
      return new Promise<any>((resolve) => {
        resolveDelay = setTimeout(() => resolve([]), 5000);
      });
    };

    const startTime = Date.now();

    try {
      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve("slow-dns.com");

      const elapsed = Date.now() - startTime;
      assert.ok(elapsed >= 2900, `Resolution took ${elapsed}ms, expected >= 2900ms`);
      assert.ok(elapsed < 4000, `Resolution took ${elapsed}ms, expected < 4000ms`);
      assert.equal(results.length, 1);
      assert.equal(results[0].host, "slow-dns.com");
    } finally {
      if (resolveDelay) {
        clearTimeout(resolveDelay);
      }
      dns.resolveMx = originalResolveMx;
    }
  });
});