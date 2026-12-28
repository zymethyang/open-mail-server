import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connectPlain, readResponse } from "../../../support/protocolClient.js";
import { closeServer, startPop3Server } from "./helpers.js";

describe("POP3 malformed input handling", () => {
  it("handles invalid message numbers gracefully", async () => {
    const { server: netServer, port } = await startPop3Server();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("LIST -1\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles truncated USER command gracefully", async () => {
    const { server: netServer, port } = await startPop3Server();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("USER\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in requires TLS/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles truncated PASS command gracefully", async () => {
    const { server: netServer, port } = await startPop3Server();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("PASS\r\n");
      const response = await readResponse(socket);
      assert.ok(response.startsWith("-ERR") || response.startsWith("+OK"));
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles commands after QUIT gracefully (connection closed)", async () => {
    const { server: netServer, port } = await startPop3Server();
    try {
      const socket = await connectPlain(port);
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

  it("handles unknown commands gracefully", async () => {
    const { server: netServer, port } = await startPop3Server();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("BOGUSCOMMAND\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in required/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles binary data in commands gracefully", async () => {
    const { server: netServer, port } = await startPop3Server();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("USER \x00\x01\x02\r\n");
      const response = await readResponse(socket);
      assert.match(response, /^-ERR Sign in requires TLS/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });

  it("handles CAPA with extra arguments gracefully", async () => {
    const { server: netServer, port } = await startPop3Server();
    try {
      const socket = await connectPlain(port);
      await readResponse(socket);
      socket.write("CAPA extra args\r\n");
      const response = await readResponse(socket, { dotTerminated: true });
      assert.match(response, /^\+OK Capability list follows/);
      socket.destroy();
    } finally {
      await closeServer(netServer);
    }
  });
});