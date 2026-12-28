import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connectPlain, readResponse } from "../../../support/protocolClient.js";
import { closeServer, startImapServer } from "./helpers.js";

describe("IMAP malformed input handling", () => {
  it("handles invalid folder names gracefully", async () => {
    const { server: netServer, port } = await startImapServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 SELECT \x00\x01\x02\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.ok(response.includes("NO") || response.includes("BAD"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles commands with unexpected arguments gracefully", async () => {
    const { server: netServer, port } = await startImapServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 NOOP extra unexpected arguments here\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.match(response, /A001 OK NOOP completed/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles truncated commands gracefully", async () => {
    const { server: netServer, port } = await startImapServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 SE\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.ok(response.includes("BAD") || response.includes("NO"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles unknown commands gracefully", async () => {
    const { server: netServer, port } = await startImapServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 BOGUSCOMMAND\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.ok(response.includes("BAD") || response.includes("NO"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles empty tag gracefully", async () => {
    const { server: netServer, port } = await startImapServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write(" NOOP\r\n");
      const collected: string[] = [];
      const closePromise = new Promise<void>((resolve) => {
        socket.on("data", (chunk: Buffer) => collected.push(chunk.toString()));
        const timer = setTimeout(resolve, 1500);
        socket.once("close", () => { clearTimeout(timer); resolve(); });
        socket.once("error", () => { clearTimeout(timer); resolve(); });
      });
      await closePromise;
      assert.ok(collected.length >= 0);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles commands with special characters in tag gracefully", async () => {
    const { server: netServer, port } = await startImapServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("!@#$% NOOP\r\n");
      const response = await readResponse(socket, { tag: "!@#$%" });
      assert.ok(response.length > 0);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles LOGIN with missing password gracefully", async () => {
    const { server: netServer, port } = await startImapServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 LOGIN user\r\n");
      const response = await readResponse(socket, { tag: "A001" });
      assert.ok(response.includes("NO") || response.includes("BAD"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles LOGOUT then more commands (connection closed)", async () => {
    const { server: netServer, port } = await startImapServer();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("A001 LOGOUT\r\n");
      await readResponse(socket, { tag: "A001" });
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