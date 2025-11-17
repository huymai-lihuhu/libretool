#!/usr/bin/env node
import { config } from 'dotenv';
config();
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, } from "@modelcontextprotocol/sdk/types.js";
// Environment variables
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.error("Missing required environment variables:");
    console.error("- SUPABASE_URL");
    console.error("- SUPABASE_ANON_KEY");
    process.exit(1);
}
// Create MCP server
const server = new Server({
    name: "supabase-edge-functions",
    version: "1.0.0",
}, {
    capabilities: {
        tools: {},
    },
});
// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: "search_tickets_semantic",
                description: "Semantic search for tickets using natural language query. Best for conceptual searches like 'payment issues', 'crash problems', 'ad related bugs'. Uses OpenAI embeddings for accurate results.",
                inputSchema: {
                    type: "object",
                    properties: {
                        query: {
                            type: "string",
                            description: "Natural language search query in English or Vietnamese (e.g., 'tickets about payment failures', 'vấn đề thanh toán')",
                        },
                        limit: {
                            type: "number",
                            description: "Maximum number of results to return (default: 20, max: 50)",
                            default: 20,
                        },
                        threshold: {
                            type: "number",
                            description: "Similarity threshold 0-1 (default: 0.7). Higher = more strict matching",
                            default: 0.7,
                        },
                    },
                    required: ["query"],
                },
            },
            {
                name: "find_similar_tickets",
                description: "Find tickets similar to a given ticket ID. Useful for finding patterns, duplicates, or related issues.",
                inputSchema: {
                    type: "object",
                    properties: {
                        ticket_id: {
                            type: "number",
                            description: "The reference ticket ID to find similar tickets for",
                        },
                        limit: {
                            type: "number",
                            description: "Maximum number of similar tickets to return (default: 10)",
                            default: 10,
                        },
                        threshold: {
                            type: "number",
                            description: "Similarity threshold 0-1 (default: 0.7)",
                            default: 0.7,
                        },
                    },
                    required: ["ticket_id"],
                },
            },
        ],
    };
});
// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
        switch (name) {
            case "search_tickets_semantic": {
                const { query, limit = 20, threshold = 0.7 } = args;
                // Validate
                if (!query || query.trim().length === 0) {
                    throw new Error("Query cannot be empty");
                }
                // Call Edge Function
                const response = await fetch(`${SUPABASE_URL}/functions/v1/search-tickets`, {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        query: query.trim(),
                        limit: Math.min(limit, 50),
                        threshold,
                    }),
                });
                if (!response.ok) {
                    const errorText = await response.text();
                    throw new Error(`Edge Function error (${response.status}): ${errorText}`);
                }
                const data = await response.json();
                // Format results
                const results = data.results || [];
                const formattedResults = results
                    .map((ticket, index) => {
                    return `${index + 1}. [HS-${ticket.id}](https://lihuhugames.helpshift.com/admin/issue/${ticket.id})
   Title: ${ticket.title}
   Category: ${ticket.category}
   Status: ${ticket.status}
   Created: ${ticket.created_date}
   Similarity: ${(ticket.similarity * 100).toFixed(1)}%`;
                })
                    .join("\n\n");
                return {
                    content: [
                        {
                            type: "text",
                            text: `Found ${results.length} tickets matching "${query}":\n\n${formattedResults}`,
                        },
                    ],
                };
            }
            case "find_similar_tickets": {
                const { ticket_id, limit = 10, threshold = 0.7 } = args;
                // Validate
                if (!ticket_id || ticket_id <= 0) {
                    throw new Error("Invalid ticket_id");
                }
                // Call Edge Function
                const response = await fetch(`${SUPABASE_URL}/functions/v1/find-similar-tickets`, {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        ticket_id,
                        limit: Math.min(limit, 20),
                        threshold,
                    }),
                });
                if (!response.ok) {
                    const errorText = await response.text();
                    throw new Error(`Edge Function error (${response.status}): ${errorText}`);
                }
                const data = await response.json();
                // Format results
                const results = data.similar_tickets || [];
                const formattedResults = results
                    .map((ticket, index) => {
                    return `${index + 1}. [HS-${ticket.id}](https://lihuhugames.helpshift.com/admin/issue/${ticket.id})
   Title: ${ticket.title}
   Similarity: ${(ticket.similarity * 100).toFixed(1)}%`;
                })
                    .join("\n\n");
                return {
                    content: [
                        {
                            type: "text",
                            text: `Found ${results.length} tickets similar to HS-${ticket_id}:\n\n${formattedResults}`,
                        },
                    ],
                };
            }
            default:
                throw new Error(`Unknown tool: ${name}`);
        }
    }
    catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        return {
            content: [
                {
                    type: "text",
                    text: `Error: ${errorMessage}`,
                },
            ],
            isError: true,
        };
    }
});
// Start server
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("Supabase Edge Functions MCP Server running on stdio");
}
main().catch((error) => {
    console.error("Fatal error:", error);
    process.exit(1);
});
