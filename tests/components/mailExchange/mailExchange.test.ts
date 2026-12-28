import assert from "node:assert/strict";
import { describe, it } from "node:test";
import dns from "node:dns/promises";
import { DnsMailExchangeResolver } from "../../../src/components/mailExchange/index.js";

describe("DnsMailExchangeResolver", () => {
  it("returns MX records sorted by priority with trailing dots removed", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => [
      { exchange: "mx2.example.com.", priority: 20 },
      { exchange: "mx1.example.com.", priority: 10 }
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

  it("filters out records with empty exchange field", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => [
      { exchange: "mx1.example.com.", priority: 10 },
      { exchange: "", priority: 5 }
    ] as any;
    try {
      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve("example.com");
      assert.equal(results.length, 1);
      assert.equal(results[0].host, "mx1.example.com");
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });

  it("falls back to the domain itself on ENODATA", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => {
      throw Object.assign(new Error("No MX records"), { code: "ENODATA" });
    };
    try {
      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve("example.com");
      assert.equal(results.length, 1);
      assert.equal(results[0].host, "example.com");
      assert.equal(results[0].port, 25);
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });

  it("falls back to the domain itself on ENOTFOUND", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => {
      throw Object.assign(new Error("Domain not found"), { code: "ENOTFOUND" });
    };
    try {
      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve("example.com");
      assert.equal(results.length, 1);
      assert.equal(results[0].host, "example.com");
      assert.equal(results[0].port, 25);
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });

  it("falls back to the domain itself on ESERVFAIL", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => {
      throw Object.assign(new Error("Server failure"), { code: "ESERVFAIL" });
    };
    try {
      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve("example.com");
      assert.equal(results.length, 1);
      assert.equal(results[0].host, "example.com");
      assert.equal(results[0].port, 25);
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });

  it("propagates unexpected DNS errors", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => {
      throw new Error("Unexpected network failure");
    };
    try {
      const resolver = new DnsMailExchangeResolver();
      await assert.rejects(
        () => resolver.resolve("example.com"),
        /Unexpected network failure/
      );
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });

  it("returns domain fallback when all MX records are filtered out", async () => {
    const originalResolveMx = dns.resolveMx;
    dns.resolveMx = async () => [
      { exchange: "", priority: 10 }
    ] as any;
    try {
      const resolver = new DnsMailExchangeResolver();
      const results = await resolver.resolve("example.com");
      assert.equal(results.length, 1);
      assert.equal(results[0].host, "example.com");
    } finally {
      dns.resolveMx = originalResolveMx;
    }
  });
});