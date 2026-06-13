"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const { autoRouteImagePayload } = require("./acp-image-routing");
const {
  YOLO_CONFIG_ID,
  isYoloEnabled,
  injectYoloConfigOption,
  handleSetConfigOption,
  shouldAutoApprove,
  buildAutoApprovalResponse,
  handleConfigOptionUpdate,
  buildSetConfigOptionResponse,
  cleanupSession,
} = require("./acp-yolo-mode");
const path = require("path");
const {
  isQuestionToolCall,
  isQuestionToolCallInProgress,
  isQuestionToolCallCompleted,
  extractQuestionInfo,
  buildRequestPermission,
  findPermissionIdByRequestId,
  handlePermissionResponse,
  cleanupSession: cleanupQuestionSession,
  collectMessageChunk,
  setMessageId,
  resetMessageBuffer,
  parseOptionsFromText,
  buildTextPermissionRequest,
  sessionMessageBuffers,
} = require("./acp-question-routing");
const {
  transformSlashCommandPrompt,
  cleanupSession: cleanupSkillSession,
} = require("./acp-skill-routing");

const QUESTION_MCP_SERVER_NAME = "question-mcp";

function resolveCodefreeCommand() {
  if (process.env.CODEFREE_COMMAND) return process.env.CODEFREE_COMMAND;
  return "codefree-o";
}

function debugLog(message) {
  const logFile = process.env.CODEFREE_ACP_DEBUG_FILE;
  if (!logFile) return;

  try {
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
  } catch {
  }
}

function createNdjsonInterceptor(writer, transformLine) {
  let buffer = "";

  return (chunk) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let output = trimmed;
      try {
        output = transformLine(trimmed);
      } catch (error) {
        debugLog(`transform-error error=${error.message}`);
      }

      if (output == null) continue;
      writer.write(output);
      writer.write("\n");
    }
  };
}

const sessionConfigCache = new Map();

function cacheSessionConfig(sessionId, configOptions) {
  if (sessionId && Array.isArray(configOptions)) {
    sessionConfigCache.set(sessionId, configOptions);
  }
}

function transformClientLine(lineText, clientWriter, childStdin) {
  let payload;
  try {
    payload = JSON.parse(lineText);
  } catch {
    return lineText;
  }

  if (payload.method) {
    debugLog(`client->server method=${payload.method} paramsKeys=${Object.keys(payload.params || {}).join(",")}`);
  }

  let clientPayloadModified = false;

  if (transformSlashCommandPrompt(payload)) {
    debugLog(`slash-command: transformed prompt to skill invocation`);
    clientPayloadModified = true;
  }

  if (payload.method === "session/new") {
    const mcpServers = payload.params?.mcpServers || [];
    const hasQuestionMcp = mcpServers.some(
      (s) => s.name === QUESTION_MCP_SERVER_NAME,
    );
    if (!hasQuestionMcp) {
      const questionMcpPath = path.join(__dirname, "question-mcp-server.js");
      mcpServers.push({
        name: QUESTION_MCP_SERVER_NAME,
        command: "node",
        args: [questionMcpPath],
        type: "stdio",
        env: [],
      });
      payload.params.mcpServers = mcpServers;
      clientPayloadModified = true;
      debugLog(`session/new: injected question MCP server`);
    }
  }

  if (payload.method === "session/set_config_option") {
    if (payload.params?.optionValue !== undefined && payload.params?.value === undefined) {
      payload.params.value = payload.params.optionValue;
      delete payload.params.optionValue;
      clientPayloadModified = true;
      debugLog(`set_config_option: renamed optionValue -> value=${payload.params.value}`);
    }
  }

  if (payload.method === "session/set_config_option" && payload.params?.configId === YOLO_CONFIG_ID) {
    handleSetConfigOption(payload);
    if (payload.id != null && clientWriter) {
      const sessionId = payload.params.sessionId;
      const cached = sessionConfigCache.get(sessionId);
      const response = buildSetConfigOptionResponse(payload.id, sessionId, cached);
      clientWriter.write(JSON.stringify(response));
      clientWriter.write("\n");
    }
    return null;
  }

  if (payload.result && payload.id != null) {
    const permissionId = findPermissionIdByRequestId(payload.id);
    if (permissionId) {
      debugLog(`question-permission-response: id=${payload.id} permissionId=${permissionId}`);
      handlePermissionResponse(payload, permissionId, childStdin).catch((err) => {
        debugLog(`question-permission-response-error: ${err.message}`);
      });
      return null;
    }
  }

  const { changed } = autoRouteImagePayload(payload);
  if (/data:image\//i.test(lineText) || /"mim?eType?"\s*:\s*"image\//i.test(lineText) || /"contentType"\s*:\s*"image\//i.test(lineText)) {
    debugLog(`image-frame changed=${changed}`);
  }
  if (changed) {
    const prompt = payload.params?.prompt;
    if (Array.isArray(prompt)) {
      const imageParts = prompt.filter(p => p.type === "image");
      imageParts.forEach((p, i) => {
        debugLog(`image-part[${i}] hasMimeType=${!!p.mimeType} mimeType=${p.mimeType || "MISSING"} dataLen=${typeof p.data === "string" ? p.data.length : 0}`);
      });
    }
    debugLog(`image-routed payload=${JSON.stringify(payload).substring(0, 500)}`);
    return JSON.stringify(payload);
  }
  if (clientPayloadModified) {
    return JSON.stringify(payload);
  }
  return lineText;
}

function transformServerLine(childStdin) {
  return function transform(lineText) {
    let payload;
    try {
      payload = JSON.parse(lineText);
    } catch {
      return lineText;
    }

    if (payload.method === "session/request_permission" && shouldAutoApprove(payload)) {
      debugLog(`yolo-auto-approve sessionId=${payload.params?.sessionId}`);
      const response = buildAutoApprovalResponse(payload);
      childStdin.write(JSON.stringify(response));
      childStdin.write("\n");
      return null;
    }

    if (payload.method === "session/update" && payload.params) {
      handleConfigOptionUpdate(payload);

      if (isQuestionToolCall(payload)) {
        const update = payload.params.update;
        const status = update.status || update.call?.status;
        const su = update.sessionUpdate;

        if (su === "tool_call" && status === "pending") {
          debugLog(`question-tool-call-pending: suppressing tool_call for question`);
          return null;
        }

        if (status === "in_progress") {
          const questionInfo = extractQuestionInfo(payload);
          if (questionInfo) {
            debugLog(`question-tool-call: sessionId=${questionInfo.sessionId} toolCallId=${questionInfo.toolCallId} questions=${questionInfo.questions.length}`);
            const permissionRequest = buildRequestPermission(payload, questionInfo);
            debugLog(`question->request_permission: ${JSON.stringify(permissionRequest).substring(0, 1000)}`);
            return JSON.stringify(permissionRequest);
          }
        }

        if (status === "completed" || status === "failed") {
          debugLog(`question-tool-call-completed: suppressing tool_call_update for question`);
          return null;
        }
      }

      const update = payload.params.update;
      if (update?.sessionUpdate === "agent_message_chunk") {
        const text = update.content?.text;
        if (text) {
          collectMessageChunk(payload.params.sessionId, text);
        }
        if (update.messageId) {
          setMessageId(payload.params.sessionId, update.messageId);
        }
      }

      if (update?.sessionUpdate === "agent_message_end" || (update?.sessionUpdate === "usage_update" && sessionMessageBuffers?.has(payload.params.sessionId))) {
        const sessionId = payload.params.sessionId;
        const buf = sessionMessageBuffers?.get(sessionId);
        if (buf && buf.text.length > 0) {
          const parsed = parseOptionsFromText(buf.text);
          if (parsed) {
            debugLog(`text-options-detected: sessionId=${sessionId} question="${parsed.question}" options=${parsed.options.length}`);
            const permissionRequest = buildTextPermissionRequest(sessionId, parsed);
            debugLog(`text->request_permission: ${JSON.stringify(permissionRequest).substring(0, 1000)}`);
            resetMessageBuffer(sessionId);
            return JSON.stringify(permissionRequest);
          }
          resetMessageBuffer(sessionId);
        }
      }
    }

    if (payload.id != null && payload.result) {
      const result = payload.result;
      if (Array.isArray(result.configOptions)) {
        injectYoloConfigOption(payload);
        cacheSessionConfig(result.sessionId, result.configOptions);
      }
    }

    return JSON.stringify(payload);
  };
}

function main() {
  const command = resolveCodefreeCommand();
  const child = spawn(command, ["acp", ...process.argv.slice(2)], {
    stdio: ["pipe", "pipe", "inherit"],
    env: process.env,
  });

  child.on("error", (error) => {
    console.error(error.message);
    process.exit(1);
  });

  const interceptClient = createNdjsonInterceptor(
    child.stdin,
    (lineText) => transformClientLine(lineText, process.stdout, child.stdin),
  );
  const interceptServer = createNdjsonInterceptor(
    {
      write(chunk) {
        process.stdout.write(chunk);
      },
    },
    transformServerLine(child.stdin),
  );

  process.stdin.on("data", interceptClient);
  process.stdin.on("end", () => child.stdin.end());
  process.stdin.on("error", () => child.stdin.end());

  child.stdout.on("data", interceptServer);
  child.stdout.on("end", () => process.stdout.end());

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });
}

if (require.main === module) {
  main();
}

module.exports = {
  createNdjsonInterceptor,
  transformClientLine,
};
