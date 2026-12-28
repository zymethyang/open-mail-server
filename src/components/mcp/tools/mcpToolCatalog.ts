import type { McpToolDefinition } from "../interfaces/mcpTypes.js";
import { McpToolName } from "../enums/mcpToolName.js";

const stringSchema = { type: "string" } as const;

const folderArgument = {
  folder: { type: "string", description: "Folder name (for example INBOX, Sent, Drafts, Trash) or a custom folder name." }
} as const;

const attachmentArgument = {
  attachments: {
    type: "array",
    description: "Optional list of attachments.",
    items: {
      type: "object",
      properties: {
        fileName: stringSchema,
        contentType: stringSchema,
        contentEncoded: { type: "string", description: "Base64-encoded attachment content." }
      },
      required: ["fileName", "contentEncoded"]
    }
  }
} as const;

// The tool catalog is the MCP-facing surface. No schema accepts a mailbox address:
// the mailbox is always resolved from the authenticated identity, which is what
// enforces per-user isolation for every tool.
export const mcpToolCatalog: McpToolDefinition[] = [
  {
    name: McpToolName.ListFolders,
    description: "List the folders of the authenticated mailbox with message and unseen counts.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: McpToolName.ListMessages,
    description: "List message summaries in a folder of the authenticated mailbox, newest first.",
    inputSchema: {
      type: "object",
      properties: { ...folderArgument, limit: { type: "integer", description: "Maximum number of messages to return (1-200, default 50)." } },
      required: ["folder"],
      additionalProperties: false
    }
  },
  {
    name: McpToolName.ReadMessage,
    description: "Read one message of the authenticated mailbox: headers, text and HTML body, and attachment metadata (base64 content included for attachments up to 256 KB). Reading does not change the message read state.",
    inputSchema: {
      type: "object",
      properties: { ...folderArgument, identifier: { type: "string", description: "Message identifier returned by list_messages." } },
      required: ["folder", "identifier"],
      additionalProperties: false
    }
  },
  {
    name: McpToolName.SendMessage,
    description: "Send an email as the authenticated mailbox address.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Comma or semicolon separated recipient addresses." },
        copy: { type: "string", description: "Comma or semicolon separated CC addresses." },
        bcc: { type: "string", description: "Comma or semicolon separated BCC addresses." },
        subject: stringSchema,
        text: stringSchema,
        html: stringSchema,
        ...attachmentArgument
      },
      required: ["to"],
      additionalProperties: false
    }
  },
  {
    name: McpToolName.SearchMessages,
    description: "Search messages of the authenticated mailbox by text in headers, snippets, or body. Searches every folder unless a folder is given. At most the newest 500 messages per folder are scanned; when the scan or the result limit truncates, the result reports partial: true.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Case-insensitive search text." },
        folder: { type: "string", description: "Optional folder to restrict the search to." },
        limit: { type: "integer", description: "Maximum number of matches to return (1-200, default 50)." }
      },
      required: ["query"],
      additionalProperties: false
    }
  },
  {
    name: McpToolName.CreateDraft,
    description: "Create a draft message in the Drafts folder of the authenticated mailbox.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Comma or semicolon separated recipient addresses." },
        copy: { type: "string", description: "Comma or semicolon separated CC addresses." },
        subject: stringSchema,
        text: stringSchema,
        html: stringSchema,
        ...attachmentArgument
      },
      additionalProperties: false
    }
  },
  {
    name: McpToolName.ListDrafts,
    description: "List draft messages in the Drafts folder of the authenticated mailbox, newest first.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", description: "Maximum number of drafts to return (1-200, default 50)." } },
      additionalProperties: false
    }
  },
  {
    name: McpToolName.CreateFolder,
    description: "Create a custom folder in the authenticated mailbox.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Folder display name." } },
      required: ["name"],
      additionalProperties: false
    }
  },
  {
    name: McpToolName.DeleteFolder,
    description: "Delete a custom folder and its messages from the authenticated mailbox. Permanent folders cannot be deleted.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Folder display name." } },
      required: ["name"],
      additionalProperties: false
    }
  },
  {
    name: McpToolName.MarkMessages,
    description: "Mark messages read/unread or flagged/unflagged in a folder of the authenticated mailbox.",
    inputSchema: {
      type: "object",
      properties: {
        ...folderArgument,
        identifiers: { type: "array", items: stringSchema, description: "Message identifiers to update (at most 100)." },
        seen: { type: "boolean", description: "Set the read state." },
        flagged: { type: "boolean", description: "Set the flagged state." }
      },
      required: ["folder", "identifiers"],
      additionalProperties: false
    }
  }
];