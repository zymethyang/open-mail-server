import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { startupBanner } from "../../../src/components/emailServer/utils/startupBanner.js";
import { serviceNames, ServiceName } from "../../../src/components/emailServer/serviceNames.js";
import { WorkerMessageKind } from "../../../src/components/emailServer/enums/workerMessageKind.js";
import { ServerPort } from "../../../src/components/configuration/enums/serverPort.js";
import type { ListenerStatus } from "../../../src/components/web/interfaces/listenerStatus.js";
import { generateSelfSignedCertificate, generateAuthoritySignedCertificate } from "../../../src/components/certificate/utils/selfSignedCertificate.js";
import { certificateCoversNames } from "../../../src/components/certificate/utils/renewal.js";
import { normalizedCertificateNames } from "../../../src/components/certificate/utils/selfSignedCertificate.js";

describe("startup banner edge cases", () => {
  const baseListeners: ListenerStatus[] = [
    { name: "Web", port: 443, security: "HTTPS", purpose: "Administrator and mailbox", started: true, detail: "" }
  ];

  it("formats HTTPS web listener with https scheme", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "mail.test",
      listeners: baseListeners,
      networkAddresses: [],
      publishNetworkAddresses: false,
      dnsGuide: null
    });
    assert.match(text, /https:\/\/mail\.test:443/);
  });

  it("formats HTTP web listener with http scheme", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "localhost",
      listeners: [{ name: "Web", port: 80, security: "HTTP", purpose: "Web", started: true, detail: "" }],
      networkAddresses: [],
      publishNetworkAddresses: false,
      dnsGuide: null
    });
    assert.match(text, /http:\/\/localhost:80/);
  });

  it("shows unavailable state for stopped listeners", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "localhost",
      listeners: [{ name: "SMTP", port: 25, security: "Plain", purpose: "Mail", started: false, detail: "port in use" }],
      networkAddresses: [],
      publishNetworkAddresses: false,
      dnsGuide: null
    });
    assert.match(text, /unavailable \(port in use\)/);
  });

  it("publishes network addresses when enabled", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "localhost",
      listeners: baseListeners,
      networkAddresses: ["192.168.1.10", "10.0.0.5"],
      publishNetworkAddresses: true,
      dnsGuide: null
    });
    assert.match(text, /Other computers on this network can open https:\/\/192\.168\.1\.10:443/);
    assert.match(text, /Other computers on this network can open https:\/\/10\.0\.0\.5:443/);
  });

  it("does not publish network addresses when disabled", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "localhost",
      listeners: baseListeners,
      networkAddresses: ["192.168.1.10"],
      publishNetworkAddresses: false,
      dnsGuide: null
    });
    assert.equal(text.includes("Other computers on this network"), false);
  });

  it("does not publish network addresses when web listener is stopped", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "localhost",
      listeners: [{ name: "Web", port: 443, security: "HTTPS", purpose: "Web", started: false, detail: "error" }],
      networkAddresses: ["192.168.1.10"],
      publishNetworkAddresses: true,
      dnsGuide: null
    });
    assert.equal(text.includes("Other computers on this network"), false);
  });

  it("shows DNS guide when provided", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "localhost",
      listeners: baseListeners,
      networkAddresses: [],
      publishNetworkAddresses: false,
      dnsGuide: { domain: "acme.test", zoneFile: "acme.test. 300 IN A 1.2.3.4" }
    });
    assert.match(text, /DNS records for acme\.test/);
    assert.equal(text.includes("Open the web console and create the company"), false);
  });

  it("shows setup prompt when no DNS guide", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "localhost",
      listeners: baseListeners,
      networkAddresses: [],
      publishNetworkAddresses: false,
      dnsGuide: null
    });
    assert.match(text, /Open the web console and create the company/);
    assert.equal(text.includes("DNS records for"), false);
  });

  it("includes storage directory path", () => {
    const text = startupBanner({
      storageDirectory: "C:\\Users\\test\\mail-data",
      connectionHost: "localhost",
      listeners: baseListeners,
      networkAddresses: [],
      publishNetworkAddresses: false,
      dnsGuide: null
    });
    assert.match(text, /Storage  C:\\Users\\test\\mail-data/);
  });

  it("includes standard footer messages", () => {
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "localhost",
      listeners: baseListeners,
      networkAddresses: [],
      publishNetworkAddresses: false,
      dnsGuide: null
    });
    assert.match(text, /The public name and relay are changed in Settings/);
    assert.match(text, /Messages are encrypted in the storage directory/);
  });

  it("handles multiple listeners", () => {
    const multiListeners: ListenerStatus[] = [
      { name: "Web", port: 443, security: "HTTPS", purpose: "Admin", started: true, detail: "" },
      { name: "SMTP", port: 25, security: "Plain", purpose: "Mail receive", started: true, detail: "" },
      { name: "IMAP", port: 993, security: "TLS", purpose: "Mail access", started: false, detail: "certificate error" }
    ];
    const text = startupBanner({
      storageDirectory: "/data",
      connectionHost: "mail.test",
      listeners: multiListeners,
      networkAddresses: [],
      publishNetworkAddresses: false,
      dnsGuide: null
    });
    assert.match(text, /https:\/\/mail\.test:443/);
    assert.match(text, /mail\.test:25/);
    assert.match(text, /unavailable \(certificate error\)/);
  });
});

describe("service contract edge cases", () => {
  it("serviceNames contains exactly 5 entries", () => {
    assert.equal(serviceNames.length, 5);
  });

  it("serviceNames has no duplicates", () => {
    assert.equal(new Set(serviceNames).size, serviceNames.length);
  });

  it("ServiceName enum values are correct", () => {
    assert.equal(ServiceName.Smtp, "smtp");
    assert.equal(ServiceName.Imap, "imap");
    assert.equal(ServiceName.Pop3, "pop3");
    assert.equal(ServiceName.Web, "web");
    assert.equal(ServiceName.Queue, "queue");
  });

  it("WorkerMessageKind enum has all expected values", () => {
    const kinds = Object.values(WorkerMessageKind);
    assert.equal(kinds.length, 11);
    assert.ok(kinds.includes(WorkerMessageKind.ResolveMailExchange));
    assert.ok(kinds.includes(WorkerMessageKind.Stop));
    assert.ok(kinds.includes(WorkerMessageKind.ShutdownRequested));
  });

  it("WorkerMessageKind values are unique", () => {
    assert.equal(new Set(Object.values(WorkerMessageKind)).size, Object.values(WorkerMessageKind).length);
  });
});

describe("server port constants", () => {
  it("has correct standard mail ports", () => {
    assert.equal(ServerPort.Smtp, 25);
    assert.equal(ServerPort.SmtpSecure, 465);
    assert.equal(ServerPort.SmtpSubmission, 587);
    assert.equal(ServerPort.Imap, 143);
    assert.equal(ServerPort.ImapSecure, 993);
    assert.equal(ServerPort.Pop3, 110);
    assert.equal(ServerPort.Pop3Secure, 995);
  });

  it("has correct web ports", () => {
    assert.equal(ServerPort.Http, 80);
    assert.equal(ServerPort.Web, 443);
  });

  it("all ports are positive integers", () => {
    for (const port of Object.values(ServerPort)) {
      if (typeof port === "number") {
        assert.ok(port > 0);
        assert.ok(Number.isInteger(port));
      }
    }
  });
});

describe("certificate integration for email server", () => {
  it("self-signed certificate covers standard email names", () => {
    const generated = generateSelfSignedCertificate(["mail.acme.test"]);
    assert.equal(certificateCoversNames(generated.certificate, ["mail.acme.test"]), true);
    assert.equal(certificateCoversNames(generated.certificate, ["localhost"]), true);
    assert.equal(certificateCoversNames(generated.certificate, ["127.0.0.1"]), true);
  });

  it("authority-signed certificate chain can be built for email", () => {
    const issued = generateAuthoritySignedCertificate(["smtp.acme.test", "imap.acme.test"]);
    assert.ok(issued.rootCertificate.includes("BEGIN CERTIFICATE"));
    assert.ok(issued.intermediateCertificate.includes("BEGIN CERTIFICATE"));
    assert.ok(issued.certificate.includes("BEGIN CERTIFICATE"));
    assert.ok(issued.privateKey.includes("PRIVATE KEY"));
  });

  it("normalizedCertificateNames includes required defaults for email", () => {
    const names = normalizedCertificateNames(["mail.test", "192.168.1.50"]);
    assert.ok(names.includes("localhost"));
    assert.ok(names.includes("127.0.0.1"));
    assert.ok(names.includes("mail.test"));
    assert.ok(names.includes("192.168.1.50"));
  });
});