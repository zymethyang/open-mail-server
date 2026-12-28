import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import tls from "node:tls";
import { describe, it } from "node:test";
import { ensureSelfSignedCertificate, describeCertificateMaterial, loadCertificate, prepareCertificateMaterial, storeCertificateMaterial } from "../../../src/components/certificate/index.js";
import { generateAuthoritySignedCertificate, generateSelfSignedCertificate, normalizedCertificateNames } from "../../../src/components/certificate/utils/selfSignedCertificate.js";
import { certificateRenewal, certificateCoversNames, selfSignedCertificateNeedsRenewal, certificateRenewalWindowDays } from "../../../src/components/certificate/utils/renewal.js";
import { createTemporaryStorage, removeTemporaryStorage } from "../../support/temporaryStorage.js";

describe("certificate name normalization edge cases", () => {
  it("always includes localhost and 127.0.0.1", () => {
    const names = normalizedCertificateNames(["example.com"]);
    assert.ok(names.includes("localhost"));
    assert.ok(names.includes("127.0.0.1"));
    assert.ok(names.includes("example.com"));
  });

  it("lowercases domain names but preserves IP addresses", () => {
    const names = normalizedCertificateNames(["EXAMPLE.COM", "192.168.1.1"]);
    assert.ok(names.includes("example.com"));
    assert.ok(names.includes("192.168.1.1"));
  });

  it("trims trailing dots from domain names", () => {
    const names = normalizedCertificateNames(["example.com."]);
    assert.ok(names.includes("example.com"));
  });

  it("skips names longer than 253 characters", () => {
    const longName = "a." + "b".repeat(252);
    const names = normalizedCertificateNames([longName]);
    assert.ok(!names.includes(longName));
  });

  it("skips blank and empty names", () => {
    const names = normalizedCertificateNames(["", "  ", null as unknown as string]);
    assert.equal(names.filter((name) => name !== "localhost" && name !== "127.0.0.1").length, 0);
  });

  it("deduplicates case-insensitively", () => {
    const names = normalizedCertificateNames(["example.com", "EXAMPLE.COM", "Example.Com"]);
    const exampleCount = names.filter((name) => name.toLowerCase() === "example.com").length;
    assert.equal(exampleCount, 1);
  });

  it("handles empty input array", () => {
    const names = normalizedCertificateNames([]);
    assert.deepEqual(names, ["localhost", "127.0.0.1"]);
  });
});

describe("certificate renewal edge cases", () => {
  it("returns zero days and renewal required for unparseable dates", () => {
    const result = certificateRenewal("not-a-date");
    assert.equal(result.daysRemaining, 0);
    assert.equal(result.renewalRequired, true);
  });

  it("flags certificates within the renewal window", () => {
    const now = Date.parse("2026-06-01T00:00:00.000Z");
    const nearExpiry = new Date(now + certificateRenewalWindowDays * 24 * 60 * 60 * 1000).toISOString();
    const result = certificateRenewal(nearExpiry, now);
    assert.equal(result.renewalRequired, true);
  });

  it("does not flag certificates well beyond the renewal window", () => {
    const now = Date.parse("2026-06-01T00:00:00.000Z");
    const farFuture = new Date(now + 365 * 24 * 60 * 60 * 1000).toISOString();
    const result = certificateRenewal(farFuture, now);
    assert.equal(result.renewalRequired, false);
    assert.ok(result.daysRemaining > certificateRenewalWindowDays);
  });

  it("selfSignedCertificateNeedsRenewal returns false for non-self-signed certs", () => {
    const authority = generateAuthoritySignedCertificate(["test.local"]);
    const result = selfSignedCertificateNeedsRenewal(authority.certificate);
    assert.equal(result, false);
  });

  it("selfSignedCertificateNeedsRenewal returns false for invalid PEM", () => {
    const result = selfSignedCertificateNeedsRenewal("not-a-certificate");
    assert.equal(result, false);
  });

  it("certificateCoversNames checks all required names including defaults", () => {
    const generated = generateSelfSignedCertificate(["acme.test"]);
    assert.equal(certificateCoversNames(generated.certificate, ["acme.test"]), true);
    assert.equal(certificateCoversNames(generated.certificate, ["localhost"]), true);
    assert.equal(certificateCoversNames(generated.certificate, ["missing.test"]), false);
  });
});

describe("stored certificate material edge cases", () => {
  it("prepareCertificateMaterial rejects empty certificate", () => {
    assert.throws(() => prepareCertificateMaterial("", "key"), /Choose both/);
  });

  it("prepareCertificateMaterial rejects empty private key", () => {
    assert.throws(() => prepareCertificateMaterial("cert", ""), /Choose both/);
  });

  it("prepareCertificateMaterial rejects encrypted private keys", () => {
    const generated = generateSelfSignedCertificate(["test.local"]);
    const encrypted = generated.privateKey.replace("PRIVATE KEY", "ENCRYPTED PRIVATE KEY");
    assert.throws(() => prepareCertificateMaterial(generated.certificate, encrypted), /must not be password protected/);
  });

  it("prepareCertificateMaterial rejects oversized input", () => {
    const bigPem = "x".repeat(64 * 1024 + 1);
    assert.throws(() => prepareCertificateMaterial(bigPem, bigPem), /too large/);
  });

  it("prepareCertificateMaterial rejects private key embedded in certificate", () => {
    const generated = generateSelfSignedCertificate(["test.local"]);
    assert.throws(() => prepareCertificateMaterial(generated.privateKey, generated.privateKey), /Put the private key/);
  });

  it("describeCertificateMaterial returns a description with valid fields", () => {
    const generated = generateSelfSignedCertificate(["example.com"]);
    const description = describeCertificateMaterial(generated.certificate, generated.privateKey);
    assert.ok(description.names.includes("example.com"));
    assert.equal(description.selfSigned, true);
    assert.equal(description.intermediateCount, 0);
    assert.equal(description.acmeManaged, false);
  });
});

describe("certificate storage edge cases", () => {
  it("ensureSelfSignedCertificate creates a valid TLS context", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const result = await ensureSelfSignedCertificate(storageDirectory, ["mail.test"]);
      assert.doesNotThrow(() => tls.createSecureContext({ key: result.privateKey, cert: result.certificate }));
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("ensureSelfSignedCertificate returns stored certificate on second call", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const first = await ensureSelfSignedCertificate(storageDirectory, ["test.local"]);
      const second = await ensureSelfSignedCertificate(storageDirectory, ["other.test"]);
      assert.equal(second.certificate, first.certificate);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("loadCertificate delegates to ensureSelfSignedCertificate", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const result = await loadCertificate(storageDirectory, ["load.test"]);
      assert.ok(result.certificate.includes("BEGIN CERTIFICATE"));
      assert.ok(result.privateKey.includes("PRIVATE KEY"));
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("storeCertificateMaterial with acmeManaged flag returns correct description", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const generated = generateSelfSignedCertificate(["acme-managed.test"]);
      const description = await storeCertificateMaterial(
        storageDirectory,
        generated.certificate,
        generated.privateKey,
        "",
        { acmeManaged: true }
      );
      assert.equal(description.acmeManaged, true);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("storeCertificateMaterial clears acme flag when storing without it", async () => {
    const storageDirectory = await createTemporaryStorage();
    try {
      const generated = generateSelfSignedCertificate(["acme-test.test"]);
      await storeCertificateMaterial(storageDirectory, generated.certificate, generated.privateKey, "", { acmeManaged: true });
      const description = await storeCertificateMaterial(storageDirectory, generated.certificate, generated.privateKey);
      assert.equal(description.acmeManaged, false);
    } finally {
      await removeTemporaryStorage(storageDirectory);
    }
  });

  it("authority-signed certificate chain validates correctly", () => {
    const issued = generateAuthoritySignedCertificate(["chain.test"]);
    const root = new X509Certificate(issued.rootCertificate);
    const intermediate = new X509Certificate(issued.intermediateCertificate);
    const leaf = new X509Certificate(issued.certificate);
    assert.equal(root.ca, true);
    assert.equal(intermediate.ca, true);
    assert.equal(leaf.ca, false);
    assert.equal(leaf.verify(intermediate.publicKey), true);
    assert.equal(intermediate.verify(root.publicKey), true);
  });
});