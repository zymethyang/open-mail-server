import dns from "node:dns/promises";
import { ServerPort } from "../configuration/enums/serverPort.js";
import type { MailExchange, MailExchangeResolver } from "./interfaces/mailExchange.js";

const LOOKUP_TIMEOUT_MS = 3_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Object.assign(new Error("The name lookup timed out"), { code: "ETIMEOUT" }));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export class DnsMailExchangeResolver implements MailExchangeResolver {
  async resolve(domain: string): Promise<MailExchange[]> {
    try {
      const records = await withTimeout(dns.resolveMx(domain), LOOKUP_TIMEOUT_MS);
      const usable = records
        .filter((record) => record.exchange)
        .sort((left, right) => left.priority - right.priority)
        .map((record) => ({ host: record.exchange.replace(/\.$/, ""), port: 25 }));
      if (usable.length) {
        return usable;
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENODATA" && code !== "ENOTFOUND" && code !== "ESERVFAIL" && code !== "ETIMEOUT") {
        throw error;
      }
    }
    return [{ host: domain, port: ServerPort.Smtp }];
  }
}
