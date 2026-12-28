import assert from "node:assert/strict";
import { describe, it } from "node:test";
import dns from "node:dns/promises";
import { dnsMailAuthenticationLookup, emptyMailAuthenticationLookup, lookupIsMissingName } from "../../../src/components/mailAuthentication/dnsLookup.js";

describe("dnsLookup", () => {
  describe("dnsMailAuthenticationLookup().resolveText()", () => {
    it("returns joined TXT record chunks", async () => {
      const originalResolveTxt = dns.resolveTxt;
      dns.resolveTxt = async () => [
        ["v=DMARC1", "; p=reject"],
        ["v=DMARC1", "; p=quarantine"]
      ] as any;
      try {
        const lookup = dnsMailAuthenticationLookup();
        const result = await lookup.resolveText("_dmarc.example.test");
        assert.deepEqual(result, ["v=DMARC1; p=reject", "v=DMARC1; p=quarantine"]);
      } finally {
        dns.resolveTxt = originalResolveTxt;
      }
    });

    it("returns empty array when no TXT records exist", async () => {
      const originalResolveTxt = dns.resolveTxt;
      dns.resolveTxt = async () => [] as any;
      try {
        const lookup = dnsMailAuthenticationLookup();
        const result = await lookup.resolveText("_dmarc.example.test");
        assert.deepEqual(result, []);
      } finally {
        dns.resolveTxt = originalResolveTxt;
      }
    });
  });

  describe("dnsMailAuthenticationLookup().resolveAddresses()", () => {
    it("combines IPv4 and IPv6 addresses", async () => {
      const originalResolve4 = dns.resolve4;
      const originalResolve6 = dns.resolve6;
      dns.resolve4 = async () => ["192.0.2.1", "192.0.2.2"] as any;
      dns.resolve6 = async () => ["2001:db8::1", "2001:db8::2"] as any;
      try {
        const lookup = dnsMailAuthenticationLookup();
        const result = await lookup.resolveAddresses("example.test");
        assert.deepEqual(result, ["192.0.2.1", "192.0.2.2", "2001:db8::1", "2001:db8::2"]);
      } finally {
        dns.resolve4 = originalResolve4;
        dns.resolve6 = originalResolve6;
      }
    });

    it("handles ENOTFOUND gracefully for IPv4 and IPv6", async () => {
      const originalResolve4 = dns.resolve4;
      const originalResolve6 = dns.resolve6;
      dns.resolve4 = async () => {
        throw Object.assign(new Error("Not found"), { code: "ENOTFOUND" });
      };
      dns.resolve6 = async () => {
        throw Object.assign(new Error("Not found"), { code: "ENOTFOUND" });
      };
      try {
        const lookup = dnsMailAuthenticationLookup();
        const result = await lookup.resolveAddresses("example.test");
        assert.deepEqual(result, []);
      } finally {
        dns.resolve4 = originalResolve4;
        dns.resolve6 = originalResolve6;
      }
    });

    it("handles ENODATA gracefully for IPv4 only", async () => {
      const originalResolve4 = dns.resolve4;
      const originalResolve6 = dns.resolve6;
      dns.resolve4 = async () => {
        throw Object.assign(new Error("No data"), { code: "ENODATA" });
      };
      dns.resolve6 = async () => ["2001:db8::1"] as any;
      try {
        const lookup = dnsMailAuthenticationLookup();
        const result = await lookup.resolveAddresses("example.test");
        assert.deepEqual(result, ["2001:db8::1"]);
      } finally {
        dns.resolve4 = originalResolve4;
        dns.resolve6 = originalResolve6;
      }
    });

    it("propagates non-missing-name errors", async () => {
      const originalResolve4 = dns.resolve4;
      dns.resolve4 = async () => {
        throw new Error("Network failure");
      };
      try {
        const lookup = dnsMailAuthenticationLookup();
        await assert.rejects(
          () => lookup.resolveAddresses("example.test"),
          /Network failure/
        );
      } finally {
        dns.resolve4 = originalResolve4;
      }
    });
  });

  describe("dnsMailAuthenticationLookup().resolveMailExchanges()", () => {
    it("returns exchange hosts with trailing dots removed", async () => {
      const originalResolveMx = dns.resolveMx;
      dns.resolveMx = async () => [
        { exchange: "mx1.example.test.", priority: 10 },
        { exchange: "mx2.example.test.", priority: 20 }
      ] as any;
      try {
        const lookup = dnsMailAuthenticationLookup();
        const result = await lookup.resolveMailExchanges("example.test");
        assert.deepEqual(result, ["mx1.example.test", "mx2.example.test"]);
      } finally {
        dns.resolveMx = originalResolveMx;
      }
    });
  });

  describe("emptyMailAuthenticationLookup()", () => {
    it("all methods return empty arrays", async () => {
      const lookup = emptyMailAuthenticationLookup();
      assert.deepEqual(await lookup.resolveText("any.name"), []);
      assert.deepEqual(await lookup.resolveAddresses("any.name"), []);
      assert.deepEqual(await lookup.resolveMailExchanges("any.name"), []);
    });
  });

  describe("lookupIsMissingName()", () => {
    it("returns true for ENOTFOUND, ENODATA, ENOENT", () => {
      assert.equal(lookupIsMissingName(Object.assign(new Error("Not found"), { code: "ENOTFOUND" })), true);
      assert.equal(lookupIsMissingName(Object.assign(new Error("No data"), { code: "ENODATA" })), true);
      assert.equal(lookupIsMissingName(Object.assign(new Error("No entry"), { code: "ENOENT" })), true);
    });

    it("returns false for other errors", () => {
      assert.equal(lookupIsMissingName(new Error("Generic error")), false);
      assert.equal(lookupIsMissingName(Object.assign(new Error("Server failure"), { code: "ESERVFAIL" })), false);
      assert.equal(lookupIsMissingName(Object.assign(new Error("Timeout"), { code: "ETIMEOUT" })), false);
    });
  });

  describe("withTimeout wrapper", () => {
    it("rejects with ETIMEOUT after 3 seconds", async () => {
      const originalResolveTxt = dns.resolveTxt;
      dns.resolveTxt = () => new Promise(() => {}) as any;
      try {
        const lookup = dnsMailAuthenticationLookup();
        const start = Date.now();
        await assert.rejects(
          () => lookup.resolveText("_dmarc.example.test"),
          (error: unknown) => {
            const elapsed = Date.now() - start;
            assert.ok(elapsed >= 2900, `Expected at least 2900ms, got ${elapsed}ms`);
            assert.equal((error as NodeJS.ErrnoException).code, "ETIMEOUT");
            return true;
          }
        );
      } finally {
        dns.resolveTxt = originalResolveTxt;
      }
    });
  });
});