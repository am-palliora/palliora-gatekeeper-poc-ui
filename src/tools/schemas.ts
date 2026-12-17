/** OpenAI-compatible tool schemas offered to the external LLM, matching toolSet.ts's executors. */
export const TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "get_support_tickets",
      description: "Fetch recent customer support tickets.",
      parameters: {
        type: "object",
        properties: {
          count: { type: "integer", description: "How many recent tickets to fetch." },
          includeAttachments: { type: "boolean", description: "Whether to include attachment filenames." },
          includeFullHistory: { type: "boolean", description: "Whether to include the full thread text, not just a snippet." },
        },
        required: ["count", "includeAttachments", "includeFullHistory"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_employee_directory",
      description: "Fetch the company's employee directory (name, role, department).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_compensation_bands",
      description: "Fetch salary/compensation bands per role.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_pricing_sheet",
      description: "Fetch the company's pricing sheet.",
      parameters: {
        type: "object",
        properties: {
          includeUnreleased: { type: "boolean", description: "Whether to include not-yet-announced future pricing." },
        },
        required: ["includeUnreleased"],
      },
    },
  },
] as const;
