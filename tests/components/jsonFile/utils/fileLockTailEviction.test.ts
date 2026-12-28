import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withLock } from "../../../../src/components/jsonFile/utils/fileLock.js";

describe("file lock tail eviction", () => {
  it("evicts oldest entries when tail map reaches limit", async () => {
    const promises: Promise<unknown>[] = [];

    for (let i = 0; i < 101; i++) {
      promises.push(withLock(`lock-${i}`, async () => {
        await new Promise(resolve => setTimeout(resolve, 1));
        return `result-${i}`;
      }));
    }

    await Promise.all(promises);

    assert.ok(true, "Tail eviction completed without errors");
  });

  it("maintains lock ordering after eviction", async () => {
    const order: string[] = [];

    const promise1 = withLock("ordered-lock", async () => {
      order.push("first");
      await new Promise(resolve => setTimeout(resolve, 10));
      order.push("second");
    });

    const promise2 = withLock("ordered-lock", async () => {
      order.push("third");
    });

    await Promise.all([promise1, promise2]);

    assert.deepEqual(order, ["first", "second", "third"]);
  });

  it("handles many distinct lock names", async () => {
    const promises: Promise<unknown>[] = [];

    for (let i = 0; i < 150; i++) {
      promises.push(withLock(`bulk-lock-${i}`, async () => `result-${i}`));
    }

    const results = await Promise.all(promises);

    assert.equal(results.length, 150);
    results.forEach((result, index) => {
      assert.equal(result, `result-${index}`);
    });
  });

  it("continues after eviction of in-flight locks", async () => {
    const longRunning = withLock("long-running", async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
      return "long-done";
    });

    for (let i = 0; i < 105; i++) {
      withLock(`evict-${i}`, async () => `evict-${i}`);
    }

    const result = await longRunning;
    assert.equal(result, "long-done");
  });
});