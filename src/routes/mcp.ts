// The MCP address people add to their own AI app. Rules live in src/lib/mcp.server.ts.
import { createFileRoute } from "@tanstack/react-router";

import { handleMcpRequest } from "@/lib/mcp.server";

export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      ANY: ({ request }) => handleMcpRequest(request),
    },
  },
});
