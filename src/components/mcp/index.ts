export { handleMcpRequest } from "./protocol/mcpRequestHandler.js";
export { mcpEndpointPath } from "./constants/mcpServerConstants.js";
export { authenticateMcpRequest, parseBasicAuthorizationHeader } from "./auth/mcpBasicAuthentication.js";
export { assertNoForeignMailboxTarget } from "./isolation/mcpMailboxIsolation.js";
export { mcpToolCatalog } from "./tools/mcpToolCatalog.js";
export { scanFolderForSearch } from "./tools/mcpMailOperations.js";
export type { McpDependencies } from "./interfaces/mcpDependencies.js";