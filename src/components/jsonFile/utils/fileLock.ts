import { createHash } from "node:crypto";
import { mkdir, open, rm, stat, utimes } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tails = new Map<string, Promise<void>>();
const lockDirectory = path.join(os.tmpdir(), "open-mail-server-file-locks");
const staleLockMilliseconds = 15_000;
const refreshLockMilliseconds = 5_000;
const MAX_TAIL_ENTRIES = 100;

function evictOldestTail(): void {
  if (tails.size <= MAX_TAIL_ENTRIES) {
    return;
  }
  const oldestKey = tails.keys().next().value;
  if (oldestKey) {
    tails.delete(oldestKey);
  }
}

export function fileLockPath(name: string): string {
  return path.join(lockDirectory, createHash("sha256").update(name).digest("hex"));
}

async function acquireFileLock(name: string): Promise<() => Promise<void>> {
  await mkdir(lockDirectory, { recursive: true });
  const lockPath = fileLockPath(name);
  for (;;) {
    try {
      const handle = await open(lockPath, "wx");
      await handle.close();
      const refreshTimer = setInterval(() => {
        const now = new Date();
        void utimes(lockPath, now, now).catch(() => undefined);
      }, refreshLockMilliseconds);
      refreshTimer.unref?.();
      return async () => {
        clearInterval(refreshTimer);
        await rm(lockPath, { force: true });
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // On POSIX, opening an existing file with "wx" fails with EEXIST; on Windows it fails with EPERM.
      if (code !== "EEXIST" && code !== "EPERM") {
        throw error;
      }
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > staleLockMilliseconds) {
          const current = await stat(lockPath);
          if (Date.now() - current.mtimeMs > staleLockMilliseconds) {
            await rm(lockPath, { force: true });
            continue;
          }
        }
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code === "ENOENT") {
          continue;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

export function withLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const previous = tails.get(name) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(async () => {
    const release = await acquireFileLock(name);
    try {
      return await work();
    } finally {
      await release();
    }
  });

  if (!tails.has(name) && tails.size >= MAX_TAIL_ENTRIES) {
    evictOldestTail();
  }

  tails.set(
    name,
    current.then(
      () => undefined,
      () => undefined
    )
  );
  return current;
}
