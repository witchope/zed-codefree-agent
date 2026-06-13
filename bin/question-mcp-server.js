"use strict";

const readline = require("readline");

const TOOL_DEFINITION = {
  name: "question",
  description: "Present clickable choice buttons to the user when they need to PICK ONE option from a discrete set of choices. Use ONLY when: (1) you need the user to select from 2+ distinct alternatives (e.g. 'Which framework: React, Vue, or Angular?'), (2) you need a yes/no/other decision, or (3) you need the user to pick a specific item from a list. Do NOT use this tool for: simple follow-up questions, clarifications, open-ended questions, or when you just want more details. For those, ask directly in your text response. Example GOOD use: 'Which database should we use?' with options PostgreSQL/MySQL/MongoDB. Example BAD use: 'What specifically is the problem?' or 'Can you tell me more?' - these should be plain text.",
  inputSchema: {
    type: "object",
    properties: {
      questions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            question: {
              type: "string",
              description: "The question to ask the user",
            },
            header: {
              type: "string",
              description: "A short label for the question (max 30 chars)",
            },
            options: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  label: {
                    type: "string",
                    description: "Display text for the option (1-5 words)",
                  },
                  description: {
                    type: "string",
                    description: "Explanation of the option",
                  },
                },
                required: ["label"],
              },
              description: "Available choices",
            },
            multiple: {
              type: "boolean",
              description: "Allow selecting multiple choices",
            },
            custom: {
              type: "boolean",
              description: "Allow the user to type a custom answer",
            },
          },
          required: ["question", "header", "options"],
        },
        description: "List of questions to ask",
      },
    },
    required: ["questions"],
  },
};

let requestId = 0;

function handleMessage(request) {
  if (request.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: request.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "question-mcp", version: "1.0.0" },
      },
    };
  }

  if (request.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id: request.id,
      result: { tools: [TOOL_DEFINITION] },
    };
  }

  if (request.method === "tools/call") {
    const args = request.params?.arguments || {};
    const questions = args.questions || [];

    const formattedQuestions = questions.map((q) => {
      const options = (q.options || [])
        .map((o) => `  - ${o.label}${o.description ? `: ${o.description}` : ""}`)
        .join("\n");
      let text = `**${q.header}**\n${q.question}\n${options}`;
      if (q.custom) text += "\n  - Type your own answer";
      return text;
    }).join("\n\n");

    const text = `Question asked to user:\n${formattedQuestions}\n\nWaiting for user to select an option. The user's answer will be provided in the next message. Do not respond until you receive the user's selection.`;

    return {
      jsonrpc: "2.0",
      id: request.id,
      result: {
        content: [{ type: "text", text }],
      },
    };
  }

  if (request.method === "notifications/initialized") {
    return null;
  }

  return {
    jsonrpc: "2.0",
    id: request.id,
    error: { code: -32601, message: `Method not found: ${request.method}` },
  };
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let request;
  try {
    request = JSON.parse(trimmed);
  } catch {
    return;
  }

  const response = handleMessage(request);
  if (response) {
    process.stdout.write(JSON.stringify(response) + "\n");
  }
});

rl.on("close", () => process.exit(0));
