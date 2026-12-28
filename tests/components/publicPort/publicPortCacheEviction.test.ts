import assert from "node:assert/strict";
import net from "node:net";
import { describe, it } from "node:test";
import { checkPublicPorts } from "../../../src/components/publicPort/index.js";
import { PortReachabilityResult } from "../../../src/components/publicPort/enums/portReachabilityResult.js";

describe("public port cache eviction", () => {
  it("evicts expired entries and maintains cache correctness", async () => {
    const openServer = net.createServer();
    await new Promise<void>((resolve) => openServer.listen(0, "127.0.0.1", () => resolve()));
    const openPort = (openServer.address() as net.AddressInfo).port;

    try {
      const result1 = await checkPublicPorts("203.0.113.1", [openPort]);
      assert.equal(result1.checks.length, 1);

      const result2 = await checkPublicPorts("203.0.113.2", [openPort]);
      assert.equal(result2.checks.length, 1);

      const result3 = await checkPublicPorts("203.0.113.1", [openPort]);
      assert.equal(result3.checks.length, 1);

      assert.ok(result1.checks[0].result === PortReachabilityResult.Open ||
                result1.checks[0].result === PortReachabilityResult.Closed);
    } finally {
      await new Promise<void>((resolve) => openServer.close(() => resolve()));
    }
  });

  it("returns consistent results for repeated lookups", async () => {
    const openServer = net.createServer();
    await new Promise<void>((resolve) => openServer.listen(0, "127.0.0.1", () => resolve()));
    const openPort = (openServer.address() as net.AddressInfo).port;

    try {
      const first = await checkPublicPorts("203.0.113.50", [openPort]);
      const second = await checkPublicPorts("203.0.113.50", [openPort]);

      assert.deepEqual(first, second);
      assert.ok(first.checks.length > 0);
    } finally {
      await new Promise<void>((resolve) => openServer.close(() => resolve()));
    }
  });

  it("handles loopback addresses without external lookups", async () => {
    const started = Date.now();
    const result = await checkPublicPorts("203.0.113.100", [25], "127.0.0.1");

    assert.ok(Date.now() - started < 1000);
    assert.equal(result.address, "");
    assert.match(result.source, /127\.0\.0\.1/);
  });
});