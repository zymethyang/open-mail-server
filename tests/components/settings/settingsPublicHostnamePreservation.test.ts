import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SettingsRepository } from "../../../src/components/settings/index.js";
import { RelaySecurity } from "../../../src/components/settings/enums/relaySecurity.js";
import { createTemporaryStorage, removeTemporaryStorage } from "../../support/temporaryStorage.js";
import { statusCodeOf } from "../../support/statusCode.js";

describe("settings public hostname preservation", () => {
  it("keeps the stored public hostname when an update omits it, sets it when provided, and rejects invalid values", async () => {
    const storageDirectory = await createTemporaryStorage();
    const repository = new SettingsRepository(storageDirectory);
    const relay = { enabled: false, host: "10.1.2.3", port: 587, username: "", password: "", security: RelaySecurity.StartTls };
    try {
      await repository.update({ publicHostname: "Mail.Acme.Test.", relay: { ...relay, host: "smtp.example.test", port: 465, security: RelaySecurity.Tls } });
      assert.equal((await repository.read()).publicHostname, "mail.acme.test");

      const omitted = await repository.update({ relay });
      assert.equal(omitted.publicHostname, "mail.acme.test");
      assert.equal((await repository.read()).publicHostname, "mail.acme.test");

      const provided = await repository.update({ publicHostname: "new.acme.test", relay });
      assert.equal(provided.publicHostname, "new.acme.test");
      assert.equal((await repository.read()).publicHostname, "new.acme.test");

      await assert.rejects(
        () => repository.update({ publicHostname: "bad host", relay }),
        (error: unknown) => statusCodeOf(error) === 400
      );
      assert.equal((await repository.read()).publicHostname, "new.acme.test");
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });
});