import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { generateAuthoritySignedCertificate, generateSelfSignedCertificate } from "../../../src/components/certificate/utils/selfSignedCertificate.js";

const BASIC_CONSTRAINTS_OID = Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x13]);
const KEY_USAGE_OID = Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x0f]);
const EXTENDED_KEY_USAGE_OID = Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x25]);
const SERVER_AUTHENTICATION_OID = Buffer.from([0x06, 0x08, 0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01]);
const CLIENT_AUTHENTICATION_OID = Buffer.from([0x06, 0x08, 0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x02]);
const CERTIFICATE_SIGN_OID = Buffer.from([0x06, 0x03, 0x55, 0x04, 0x11]);
const CRL_SIGN_OID = Buffer.from([0x06, 0x03, 0x55, 0x04, 0x12]);
const DATA_ENCIPHERMENT_OID = Buffer.from([0x06, 0x03, 0x55, 0x04, 0x0a]);

function certificateRaw(certificate: crypto.X509Certificate): Buffer {
  return Buffer.from(certificate.raw);
}

function extensionRegion(certificate: crypto.X509Certificate, oid: Buffer): Buffer | null {
  const raw = certificateRaw(certificate);
  const position = raw.indexOf(oid);
  if (position < 0) {
    return null;
  }
  return raw.subarray(position, position + oid.length + 32);
}

function keyUsageOctet(certificate: crypto.X509Certificate): number {
  const raw = certificateRaw(certificate);
  const position = raw.indexOf(KEY_USAGE_OID);
  if (position < 0) {
    return -1;
  }
  let index = position + KEY_USAGE_OID.length;
  if (raw[index] === 0x01) {
    index += 3;
  }
  if (raw[index] !== 0x04) {
    return -1;
  }
  index += 1;
  const lengthByte = raw[index] ?? 0;
  index += 1;
  const valueLength = lengthByte & 0x7f;
  const value = raw.subarray(index, index + valueLength);
  if (value.length < 4 || value[0] !== 0x03) {
    return -1;
  }
  const unusedBits = value[1] ?? 0;
  const contentOffset = 3 + Math.ceil(unusedBits / 8) - 1;
  if (contentOffset >= value.length) {
    return -1;
  }
  return value[contentOffset] ?? 0;
}

function extendedKeyUsageRegion(certificate: crypto.X509Certificate): Buffer | null {
  return extensionRegion(certificate, EXTENDED_KEY_USAGE_OID);
}

describe("self-signed web-server fallback certificate is a proper leaf", () => {
  it("is not marked as a certificate authority", () => {
    const generated = generateSelfSignedCertificate(["acme.test", "192.168.1.20"]);
    const parsed = new crypto.X509Certificate(generated.certificate);
    assert.equal(parsed.ca, false);
    const region = extensionRegion(parsed, BASIC_CONSTRAINTS_OID);
    assert.ok(region, "missing basicConstraints extension");
    assert.ok(!region.includes(Buffer.from([0x01, 0x01, 0x01])), "basicConstraints must not mark the certificate a CA");
  });

  it("carries leaf-appropriate key usage without keyCertSign or caSign", () => {
    const generated = generateSelfSignedCertificate(["acme.test", "192.168.1.20"]);
    const parsed = new crypto.X509Certificate(generated.certificate);
    const octet = keyUsageOctet(parsed);
    assert.equal(octet & 0x80, 0x80, "keyUsage must include digitalSignature (bit 0)");
    assert.equal(octet & 0x20, 0x20, "keyUsage must include keyEncipherment (bit 2)");
    assert.equal(octet & 0x04, 0x00, "keyUsage must not include keyCertSign (bit 5)");
    assert.equal(octet & 0x02, 0x00, "keyUsage must not include cRLSign (bit 6)");
    assert.equal(octet & 0x10, 0x00, "keyUsage must not include dataEncipherment (bit 3)");
    assert.equal(octet & 0x40, 0x00, "keyUsage must not include nonRepudiation (bit 1)");
  });

  it("marks key usage critical", () => {
    const generated = generateSelfSignedCertificate(["acme.test"]);
    const parsed = new crypto.X509Certificate(generated.certificate);
    const region = extensionRegion(parsed, KEY_USAGE_OID);
    assert.ok(region, "missing keyUsage extension");
    assert.ok(region.includes(Buffer.from([0x01, 0x01, 0xff])), "keyUsage must be critical");
  });

  it("requests server authentication only", () => {
    const generated = generateSelfSignedCertificate(["acme.test"]);
    const parsed = new crypto.X509Certificate(generated.certificate);
    const region = extendedKeyUsageRegion(parsed);
    assert.ok(region, "missing extendedKeyUsage extension");
    assert.ok(region.includes(SERVER_AUTHENTICATION_OID), "missing serverAuth extended key usage");
    assert.ok(!region.includes(CLIENT_AUTHENTICATION_OID), "unexpected clientAuth extended key usage");
    assert.ok(!region.includes(CERTIFICATE_SIGN_OID), "EKU must not include certificateSign");
    assert.ok(!region.includes(CRL_SIGN_OID), "EKU must not include cRLSign");
    assert.ok(!region.includes(DATA_ENCIPHERMENT_OID), "EKU must not include dataEncipherment");
  });

  it("keeps the domain and address subject alternative names", () => {
    const generated = generateSelfSignedCertificate(["acme.test", "192.168.1.20"]);
    const parsed = new crypto.X509Certificate(generated.certificate);
    assert.match(parsed.subjectAltName || "", /DNS:acme\.test/);
    assert.match(parsed.subjectAltName || "", /DNS:localhost/);
    assert.match(parsed.subjectAltName || "", /IP Address:192\.168\.1\.20/);
    assert.match(parsed.subjectAltName || "", /IP Address:127\.0\.0\.1/);
  });

  it("matches its private key", () => {
    const generated = generateSelfSignedCertificate(["acme.test"]);
    const parsed = new crypto.X509Certificate(generated.certificate);
    assert.equal(parsed.checkPrivateKey(crypto.createPrivateKey(generated.privateKey)), true);
  });

  it("leaves the authority-signed chain leaf and intermediates unchanged", () => {
    const issued = generateAuthoritySignedCertificate(["mail.acme.test"]);
    const root = new crypto.X509Certificate(issued.rootCertificate);
    const intermediate = new crypto.X509Certificate(issued.intermediateCertificate);
    const leaf = new crypto.X509Certificate(issued.certificate);
    assert.equal(root.ca, true);
    assert.equal(intermediate.ca, true);
    assert.equal(leaf.ca, false);
    const leafRegion = extensionRegion(leaf, KEY_USAGE_OID);
    assert.ok(leafRegion, "authority leaf must have keyUsage");
    assert.ok(!(leafRegion.includes(Buffer.from([0x01, 0x01, 0xff])) && leafRegion.includes(Buffer.from([0x03, 0x02, 0x00, 0x06]))), "authority leaf must not carry keyCertSign");
    const leafEku = extendedKeyUsageRegion(leaf);
    assert.ok(leafEku, "authority leaf must have extendedKeyUsage");
    assert.ok(leafEku.includes(SERVER_AUTHENTICATION_OID), "authority leaf must include serverAuth");
    assert.ok(leafEku.includes(CLIENT_AUTHENTICATION_OID), "authority leaf must include clientAuth");
  });
});