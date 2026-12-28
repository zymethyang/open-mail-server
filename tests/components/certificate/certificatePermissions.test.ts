import { test, describe } from "node:test";
import assert from "node:assert";
import { mkdtemp, stat, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { storeCertificateMaterial } from "../../../src/components/certificate/utils/storedCertificate.js";
import { generateSelfSignedCertificate } from "../../../src/components/certificate/utils/selfSignedCertificate.js";

describe("certificate directory permissions security tests", () => {
  test("sets certificate directory permissions to 0o700", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "cert-test-"));
    
    try {
      const { certificate, privateKey } = generateSelfSignedCertificate(["127.0.0.1"]);
      
      await storeCertificateMaterial(tempDir, certificate, privateKey);
      
      const certDir = path.join(tempDir, "certificates");
      const stats = await stat(certDir);
      
      // Check directory permissions (0o700 = owner read/write/execute only)
      // Note: On Windows, permission bits may not be fully supported
      const mode = stats.mode;
      const permissionBits = mode & 0o777;
      
      // On Windows, we may not get exact permissions, but the chmod call should work
      // On Unix-like systems, we expect 0o700
      if (process.platform === "win32") {
        // Windows doesn't support the same permission model
        // Just verify the directory exists and is accessible
        assert(stats.isDirectory(), "Certificate directory should exist");
      } else {
        assert.equal(permissionBits, 0o700, "Certificate directory should have 0o700 permissions");
      }
    } finally {
      // Cleanup
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test("sets private key file permissions to 0o600", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "cert-test-"));
    
    try {
      const { certificate, privateKey } = generateSelfSignedCertificate(["127.0.0.1"]);
      
      await storeCertificateMaterial(tempDir, certificate, privateKey);
      
      const keyPath = path.join(tempDir, "certificates", "private-key.pem");
      const stats = await stat(keyPath);
      
      // Check file permissions (0o600 = owner read/write only)
      const mode = stats.mode;
      const permissionBits = mode & 0o777;
      
      if (process.platform === "win32") {
        // Windows doesn't support the same permission model
        // Just verify the file exists
        assert(stats.isFile(), "Private key file should exist");
      } else {
        assert.equal(permissionBits, 0o600, "Private key should have 0o600 permissions");
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test("sets certificate file permissions to 0o644", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "cert-test-"));
    
    try {
      const { certificate, privateKey } = generateSelfSignedCertificate(["127.0.0.1"]);
      
      await storeCertificateMaterial(tempDir, certificate, privateKey);
      
      const certPath = path.join(tempDir, "certificates", "certificate.pem");
      const stats = await stat(certPath);
      
      // Check file permissions (0o644 = owner read/write, world read)
      const mode = stats.mode;
      const permissionBits = mode & 0o777;
      
      if (process.platform === "win32") {
        // Windows doesn't support the same permission model
        // Just verify the file exists
        assert(stats.isFile(), "Certificate file should exist");
      } else {
        assert.equal(permissionBits, 0o644, "Certificate should have 0o644 permissions");
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test("creates certificate directory if it doesn't exist", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "cert-test-"));
    
    try {
      const { certificate, privateKey } = generateSelfSignedCertificate(["127.0.0.1"]);
      
      // This should create the directory
      await storeCertificateMaterial(tempDir, certificate, privateKey);
      
      const certDir = path.join(tempDir, "certificates");
      const stats = await stat(certDir);
      
      assert(stats.isDirectory(), "Certificate directory should be created");
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});