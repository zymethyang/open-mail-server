import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connectPlain, readResponse } from "../../../support/protocolClient.js";
import { closeServer, startSmtpServer } from "./helpers.js";

describe("SMTP malformed input handling", () => {
  it("handles MAIL command without FROM: prefix gracefully", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL sender@example.test\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^501 5\.5\.4 MAIL FROM is required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles RCPT command without TO: prefix gracefully", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL FROM:<sender@example.test>\r\n");
      await readResponse(socket);
      socket.write("RCPT recipient@example.test\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^501 5\.5\.4 RCPT TO is required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles binary data in text commands gracefully", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL FROM:<\x00\x01\x02@example.test>\r\n");
      const response = await readResponse(socket);
      assert.ok(response.startsWith("250") || response.startsWith("501"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles invalid base64 in AUTH PLAIN gracefully", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("AUTH PLAIN !!!invalid!!!\r\n");
      const response = await readResponse(socket);
      assert.ok(response.startsWith("454") || response.startsWith("530") || response.startsWith("535"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles oversized line gracefully", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      const oversizedLine = "EHLO " + "x".repeat(2 * 1024 * 1024) + "\r\n";
      socket.write(oversizedLine);
      const closePromise = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2000);
        socket.once("close", () => { clearTimeout(timer); resolve(); });
        socket.once("error", () => { clearTimeout(timer); resolve(); });
      });
      await closePromise;
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles commands in wrong order: DATA before MAIL", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("DATA\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^503 5\.5\.1 Say MAIL first/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles empty MAIL FROM gracefully", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("MAIL FROM:\r\n");
      const response = await readResponse(socket);
      assert.ok(response.startsWith("250") || response.startsWith("501"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles multiple RSET commands gracefully", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("RSET\r\n");
      const response1 = await readResponse(socket);
      assert.match(response1, /^250 2\.0\.0 Reset/);
      socket.write("RSET\r\n");
      const response2 = await readResponse(socket);
      assert.match(response2, /^250 2\.0\.0 Reset/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles QUIT then more commands (connection closed)", async () => {
    const { server: netServer, port } = await startSmtpServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("EHLO client.example.test\r\n");
      await readResponse(socket);
      socket.write("QUIT\r\n");
      await readResponse(socket);
      const closePromise = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2000);
        socket.once("close", () => { clearTimeout(timer); resolve(); });
        socket.once("error", () => { clearTimeout(timer); resolve(); });
      });
      await closePromise;
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });
});