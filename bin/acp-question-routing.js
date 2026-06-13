"use strict";

const http = require("http");

const QUESTION_TOOL_NAME = "question";
const QUESTION_MCP_TOOL_NAME = "question-mcp_question";
const HTTP_API_BASE = "http://localhost:4096";

const pendingQuestions = new Map();
const requestIdToPermissionId = new Map();
const pendingQuestionToolCallIds = new Set();
const sessionMessageBuffers = new Map();

function debugLog(message) {
  const logFile = process.env.CODEFREE_ACP_DEBUG_FILE;
  if (!logFile) return;
  try {
    require("fs").appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
  } catch {}
}

const NUMBERED_LIST_REGEX = /(?:^|\n)\s*(\d+)\.\s+(.+?)(?=\n\s*\d+\.\s|\n\n|$)/g;
const LETTER_LIST_REGEX = /(?:^|\n)\s*([A-D])\.\s+(.+?)(?=\n\s*[A-D]\.\s|\n\n|$)/gi;
const QUESTION_MARKERS = /[?？]\s*$/;

function collectMessageChunk(sessionId, text) {
  if (!sessionMessageBuffers.has(sessionId)) {
    sessionMessageBuffers.set(sessionId, { text: "", messageId: null });
  }
  const buf = sessionMessageBuffers.get(sessionId);
  buf.text += text;
  return buf;
}

function setMessageId(sessionId, messageId) {
  if (!sessionMessageBuffers.has(sessionId)) {
    sessionMessageBuffers.set(sessionId, { text: "", messageId: null });
  }
  sessionMessageBuffers.get(sessionId).messageId = messageId;
}

function resetMessageBuffer(sessionId) {
  sessionMessageBuffers.delete(sessionId);
}

function parseOptionsFromText(text) {
  const lines = text.split("\n");
  const optionGroups = [];
  let currentQuestion = null;
  let currentOptions = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    
    const numberedMatch = line.match(/^(\d+)\.\s+(.+)$/);
    const letterMatch = line.match(/^([A-D])\.\s+(.+)$/i);
    const dashMatch = line.match(/^[-•]\s+(.+)$/);

    if (numberedMatch) {
      if (!currentQuestion && i > 0) {
        const prevLines = [];
        for (let j = i - 1; j >= 0; j--) {
          const pl = lines[j].trim();
          if (pl.match(/^\d+\.\s+/)) break;
          prevLines.unshift(pl);
        }
        const questionText = prevLines.join(" ").trim();
        if (questionText && (questionText.match(/[?？]/) || questionText.length < 80)) {
          currentQuestion = questionText;
        }
      }
      currentOptions.push({
        label: numberedMatch[2].split(/[：:]/)[0].split(/[，,；;]/)[0].trim(),
        description: "",
      });
    } else if (letterMatch) {
      if (!currentQuestion && i > 0) {
        const prevLines = [];
        for (let j = i - 1; j >= 0; j--) {
          const pl = lines[j].trim();
          if (pl.match(/^[A-D]\.\s+/i)) break;
          prevLines.unshift(pl);
        }
        const questionText = prevLines.join(" ").trim();
        if (questionText && (questionText.match(/[?？]/) || questionText.length < 80)) {
          currentQuestion = questionText;
        }
      }
      currentOptions.push({
        label: letterMatch[2].split(/[：:]/)[0].split(/[，,；;]/)[0].trim(),
        description: "",
      });
    } else if (dashMatch && currentOptions.length > 0) {
      currentOptions.push({
        label: dashMatch[1].split(/[：:]/)[0].split(/[，,；;]/)[0].trim(),
        description: "",
      });
    } else {
      if (currentOptions.length >= 2 && currentQuestion) {
        optionGroups.push({ question: currentQuestion, options: currentOptions });
      }
      currentQuestion = null;
      currentOptions = [];
    }
  }

  if (currentOptions.length >= 2 && currentQuestion) {
    optionGroups.push({ question: currentQuestion, options: currentOptions });
  }

  return optionGroups.length > 0 ? optionGroups[0] : null;
}

function buildTextPermissionRequest(sessionId, parsedQuestion) {
  const header = parsedQuestion.question.substring(0, 30);
  const options = parsedQuestion.options.map((o) => ({
    optionId: `q_${o.label}`,
    name: o.label,
    kind: "allow_once",
    description: o.description || "",
  }));
  options.push({
    optionId: "q_custom",
    name: "Type your own answer",
    kind: "allow_once",
    description: "Provide a custom answer",
  });

  const toolCallId = `text_${Date.now()}`;
  const permissionId = `question_${toolCallId}`;
  const requestId = Date.now();

  pendingQuestions.set(permissionId, {
    sessionId: sessionId,
    toolCallId: toolCallId,
    questions: [{ ...parsedQuestion, header, custom: true }],
    rawInput: { questions: [{ ...parsedQuestion, header, custom: true }] },
    requestId: requestId,
    fromText: true,
  });

  requestIdToPermissionId.set(requestId, permissionId);

  return {
    jsonrpc: "2.0",
    id: requestId,
    method: "session/request_permission",
    params: {
      sessionId: sessionId,
      toolCall: {
        toolCallId: toolCallId,
        status: "pending",
        title: header,
        rawInput: { questions: [{ ...parsedQuestion, header, custom: true }] },
        kind: "other",
        locations: [],
      },
      options: options,
    },
  };
}

function isQuestionToolCall(payload) {
  if (!payload || payload.method !== "session/update") return false;
  const update = payload.params?.update;
  if (!update) return false;
  const su = update.sessionUpdate;
  if (su !== "tool_call" && su !== "tool_call_update") return false;
  const title = update.title || update.call?.title || "";
  const name = update.call?.name || "";
  const toolCallId = update.toolCallId || update.call?.toolCallId || "";
  const isQuestionByName =
    title === QUESTION_TOOL_NAME ||
    title === QUESTION_MCP_TOOL_NAME ||
    name === QUESTION_TOOL_NAME ||
    name === QUESTION_MCP_TOOL_NAME;
  if (isQuestionByName) {
    if (toolCallId && (su === "tool_call" || update.status === "in_progress")) {
      pendingQuestionToolCallIds.add(toolCallId);
    }
    return true;
  }
  if (toolCallId && pendingQuestionToolCallIds.has(toolCallId)) {
    if (update.status === "completed" || update.status === "failed") {
      pendingQuestionToolCallIds.delete(toolCallId);
    }
    return true;
  }
  return false;
}

function isQuestionToolCallInProgress(payload) {
  if (!isQuestionToolCall(payload)) return false;
  const update = payload.params.update;
  const status = update.status || update.call?.status;
  return status === "in_progress";
}

function isQuestionToolCallCompleted(payload) {
  if (!isQuestionToolCall(payload)) return false;
  const update = payload.params.update;
  const status = update.status || update.call?.status;
  return status === "completed" || status === "failed";
}

function extractQuestionInfo(payload) {
  const update = payload.params.update;
  const toolCallId = update.toolCallId || update.call?.toolCallId;
  const rawInput = update.rawInput || update.call?.rawInput;
  if (!rawInput || !Array.isArray(rawInput.questions)) return null;

  return {
    sessionId: payload.params.sessionId,
    toolCallId: toolCallId,
    questions: rawInput.questions,
    rawInput: rawInput,
  };
}

function questionToPermissionOptions(question) {
  const options = [];
  if (Array.isArray(question.options)) {
    for (const opt of question.options) {
      options.push({
        optionId: `q_${opt.label}`,
        name: opt.label,
        kind: "allow_once",
        description: opt.description || "",
      });
    }
  }
  if (question.custom !== false) {
    options.push({
      optionId: "q_custom",
      name: "Type your own answer",
      kind: "allow_once",
      description: "Provide a custom answer",
    });
  }
  return options;
}

function buildRequestPermission(payload, questionInfo) {
  const firstQuestion = questionInfo.questions[0];
  const header = firstQuestion?.header || "Question";
  const questionText = firstQuestion?.question || "";

  const options = questionToPermissionOptions(firstQuestion);

  const permissionId = `question_${questionInfo.toolCallId}`;
  const requestId = payload.id || Date.now();

  pendingQuestions.set(permissionId, {
    sessionId: questionInfo.sessionId,
    toolCallId: questionInfo.toolCallId,
    questions: questionInfo.questions,
    rawInput: questionInfo.rawInput,
    requestId: requestId,
  });

  requestIdToPermissionId.set(requestId, permissionId);

  return {
    jsonrpc: "2.0",
    id: requestId,
    method: "session/request_permission",
    params: {
      sessionId: questionInfo.sessionId,
      toolCall: {
        toolCallId: questionInfo.toolCallId,
        status: "pending",
        title: header,
        rawInput: questionInfo.rawInput,
        kind: "other",
        locations: [],
      },
      options: options,
    },
  };
}

function findPermissionIdByRequestId(requestId) {
  return requestIdToPermissionId.get(requestId) || null;
}

function findPendingQuestionByPermissionId(permissionId) {
  return pendingQuestions.get(permissionId) || null;
}

function httpGet(path) {
  return new Promise((resolve) => {
    http.get(`${HTTP_API_BASE}${path}`, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try { resolve(JSON.parse(data)); } catch { resolve([]); }
      });
    }).on("error", () => resolve([]));
  });
}

function httpPost(path, body) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify(body);
    const req = http.request(`${HTTP_API_BASE}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(postData),
      },
    }, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });
    req.on("error", (err) => {
      debugLog(`question-reply-http-error: ${err.message}`);
      reject(err);
    });
    req.write(postData);
    req.end();
  });
}

async function handlePermissionResponse(payload, permissionId, childStdin) {
  const pending = findPendingQuestionByPermissionId(permissionId);
  if (!pending) {
    debugLog(`question-permission-response: no pending question for ${permissionId}`);
    return false;
  }

  const outcome = payload.result.outcome;
  if (!outcome) {
    debugLog(`question-permission-response: no outcome in payload`);
    return false;
  }

  if (outcome.outcome === "cancelled") {
    debugLog(`question-cancelled: ${permissionId}`);
    cleanupPermission(permissionId);
    return true;
  }

  if (outcome.outcome === "selected") {
    const selectedOptionId = outcome.optionId;
    debugLog(`question-selected: ${permissionId} optionId=${selectedOptionId}`);

    let answerText;
    if (selectedOptionId === "q_custom") {
      answerText = "custom";
    } else {
      answerText = selectedOptionId.startsWith("q_") ? selectedOptionId.substring(2) : selectedOptionId;
    }

    const firstQuestion = pending.questions[0];
    const header = firstQuestion?.header || "Question";
    const promptText = `[User selected: ${answerText}]`;

    debugLog(`question-prompt-inject: sessionId=${pending.sessionId} answer=${answerText}`);

    if (childStdin) {
      childStdin.write(JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "session/prompt",
        params: {
          sessionId: pending.sessionId,
          prompt: [{
            type: "text",
            text: promptText,
          }],
        },
      }) + "\n");
    }

    cleanupPermission(permissionId);
    return true;
  }

  return false;
}

function cleanupPermission(permissionId) {
  const pending = pendingQuestions.get(permissionId);
  if (pending?.requestId) {
    requestIdToPermissionId.delete(pending.requestId);
  }
  if (pending?.toolCallId) {
    pendingQuestionToolCallIds.delete(pending.toolCallId);
  }
  pendingQuestions.delete(permissionId);
}

function cleanupSession(sessionId) {
  for (const [key, value] of pendingQuestions) {
    if (value.sessionId === sessionId) {
      cleanupPermission(key);
    }
  }
}

module.exports = {
  QUESTION_TOOL_NAME,
  isQuestionToolCall,
  isQuestionToolCallInProgress,
  isQuestionToolCallCompleted,
  extractQuestionInfo,
  buildRequestPermission,
  findPermissionIdByRequestId,
  findPendingQuestionByPermissionId,
  handlePermissionResponse,
  questionToPermissionOptions,
  cleanupSession,
  collectMessageChunk,
  setMessageId,
  resetMessageBuffer,
  parseOptionsFromText,
  buildTextPermissionRequest,
  sessionMessageBuffers,
};
