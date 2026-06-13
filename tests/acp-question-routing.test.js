"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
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
  resetMessageBuffer,
  parseOptionsFromText,
  buildTextPermissionRequest,
  sessionMessageBuffers,
} = require("../bin/acp-question-routing");

function makeToolCallUpdate(name, status, rawInput, sessionId = "ses_test", toolCallId = "call_1") {
  return {
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId,
      update: {
        sessionUpdate: "tool_call_update",
        call: {
          name,
          title: name,
          toolCallId,
          status,
          rawInput,
        },
      },
    },
  };
}

test("isQuestionToolCall returns true for question tool_call_update", () => {
  const payload = makeToolCallUpdate("question", "in_progress", { questions: [] });
  assert.equal(isQuestionToolCall(payload), true);
});

test("isQuestionToolCall returns false for non-question tool", () => {
  const payload = makeToolCallUpdate("bash", "in_progress", {});
  assert.equal(isQuestionToolCall(payload), false);
});

test("isQuestionToolCall returns false for non tool_call_update", () => {
  const payload = {
    method: "session/update",
    params: {
      update: { sessionUpdate: "message_update" },
    },
  };
  assert.equal(isQuestionToolCall(payload), false);
});

test("isQuestionToolCallInProgress returns true only for in_progress", () => {
  const inProgress = makeToolCallUpdate("question", "in_progress", { questions: [] });
  const completed = makeToolCallUpdate("question", "completed", { questions: [] });
  assert.equal(isQuestionToolCallInProgress(inProgress), true);
  assert.equal(isQuestionToolCallInProgress(completed), false);
});

test("isQuestionToolCallCompleted returns true for completed and failed", () => {
  const completed = makeToolCallUpdate("question", "completed", { questions: [] });
  const failed = makeToolCallUpdate("question", "failed", { questions: [] });
  const inProgress = makeToolCallUpdate("question", "in_progress", { questions: [] });
  assert.equal(isQuestionToolCallCompleted(completed), true);
  assert.equal(isQuestionToolCallCompleted(failed), true);
  assert.equal(isQuestionToolCallCompleted(inProgress), false);
});

test("extractQuestionInfo extracts questions from rawInput", () => {
  const questions = [
    {
      question: "Which language?",
      header: "Language",
      options: [
        { label: "Python", description: "Python language" },
        { label: "Rust", description: "Rust language" },
      ],
      custom: true,
    },
  ];
  const payload = makeToolCallUpdate("question", "in_progress", { questions }, "ses_abc", "call_xyz");

  const info = extractQuestionInfo(payload);
  assert.equal(info.sessionId, "ses_abc");
  assert.equal(info.toolCallId, "call_xyz");
  assert.equal(info.questions.length, 1);
  assert.equal(info.questions[0].question, "Which language?");
  assert.equal(info.rawInput.questions.length, 1);
});

test("extractQuestionInfo returns null for missing questions", () => {
  const payload = makeToolCallUpdate("question", "in_progress", {});
  assert.equal(extractQuestionInfo(payload), null);
});

test("questionToPermissionOptions converts question options to permission options", () => {
  const question = {
    question: "Pick one",
    header: "Choice",
    options: [
      { label: "A", description: "Option A" },
      { label: "B", description: "Option B" },
    ],
    custom: true,
  };

  const options = questionToPermissionOptions(question);
  assert.equal(options.length, 3);
  assert.equal(options[0].optionId, "q_A");
  assert.equal(options[0].name, "A");
  assert.equal(options[0].kind, "allow_once");
  assert.equal(options[1].optionId, "q_B");
  assert.equal(options[2].optionId, "q_custom");
  assert.equal(options[2].name, "Type your own answer");
});

test("questionToPermissionOptions omits custom when custom=false", () => {
  const question = {
    question: "Pick one",
    header: "Choice",
    options: [{ label: "Yes", description: "Yes" }],
    custom: false,
  };

  const options = questionToPermissionOptions(question);
  assert.equal(options.length, 1);
  assert.equal(options[0].optionId, "q_Yes");
});

test("buildRequestPermission creates valid request_permission message", () => {
  const questions = [
    {
      question: "Which color?",
      header: "Color",
      options: [
        { label: "Red", description: "Red color" },
        { label: "Blue", description: "Blue color" },
      ],
      custom: true,
    },
  ];
  const payload = makeToolCallUpdate("question", "in_progress", { questions }, "ses_color", "call_color1");
  payload.id = 42;

  const info = extractQuestionInfo(payload);
  const permission = buildRequestPermission(payload, info);

  assert.equal(permission.jsonrpc, "2.0");
  assert.equal(permission.id, 42);
  assert.equal(permission.method, "session/request_permission");
  assert.equal(permission.params.sessionId, "ses_color");
  assert.equal(permission.params.toolCall.toolCallId, "call_color1");
  assert.equal(permission.params.toolCall.title, "Color");
  assert.equal(permission.params.toolCall.kind, "other");
  assert.equal(permission.params.options.length, 3);

  cleanupSession("ses_color");
});

test("findPermissionIdByRequestId maps request id to permission id", () => {
  const questions = [
    { question: "Q?", header: "H", options: [{ label: "X", description: "X" }], custom: false },
  ];
  const payload = makeToolCallUpdate("question", "in_progress", { questions }, "ses_map", "call_map1");
  payload.id = 99;

  const info = extractQuestionInfo(payload);
  buildRequestPermission(payload, info);

  const permissionId = findPermissionIdByRequestId(99);
  assert.equal(permissionId, "question_call_map1");

  cleanupSession("ses_map");
});

test("findPendingQuestionByPermissionId returns stored question info", () => {
  const questions = [
    { question: "Q?", header: "H", options: [{ label: "Y", description: "Y" }], custom: false },
  ];
  const payload = makeToolCallUpdate("question", "in_progress", { questions }, "ses_pend", "call_pend1");
  payload.id = 100;

  const info = extractQuestionInfo(payload);
  buildRequestPermission(payload, info);

  const pending = findPendingQuestionByPermissionId("question_call_pend1");
  assert.equal(pending.sessionId, "ses_pend");
  assert.equal(pending.toolCallId, "call_pend1");
  assert.equal(pending.questions.length, 1);

  cleanupSession("ses_pend");
});

test("handlePermissionResponse with selected option extracts label", async () => {
  const questions = [
    { question: "Pick", header: "Pick", options: [{ label: "Alpha", description: "A" }], custom: false },
  ];
  const payload = makeToolCallUpdate("question", "in_progress", { questions }, "ses_sel", "call_sel1");
  payload.id = 200;

  const info = extractQuestionInfo(payload);
  buildRequestPermission(payload, info);

  const response = {
    jsonrpc: "2.0",
    id: 200,
    result: {
      outcome: { outcome: "selected", optionId: "q_Alpha" },
    },
  };

  const result = await handlePermissionResponse(response, "question_call_sel1");
  assert.equal(result, true);

  assert.equal(findPermissionIdByRequestId(200), null);
  assert.equal(findPendingQuestionByPermissionId("question_call_sel1"), null);
});

test("handlePermissionResponse with cancelled outcome", async () => {
  const questions = [
    { question: "Q?", header: "H", options: [{ label: "Z", description: "Z" }], custom: false },
  ];
  const payload = makeToolCallUpdate("question", "in_progress", { questions }, "ses_cancel", "call_cancel1");
  payload.id = 300;

  const info = extractQuestionInfo(payload);
  buildRequestPermission(payload, info);

  const response = {
    jsonrpc: "2.0",
    id: 300,
    result: {
      outcome: { outcome: "cancelled" },
    },
  };

  const result = await handlePermissionResponse(response, "question_call_cancel1");
  assert.equal(result, true);

  assert.equal(findPermissionIdByRequestId(300), null);
});

test("handlePermissionResponse with custom option", async () => {
  const questions = [
    { question: "Custom?", header: "Custom", options: [{ label: "A", description: "A" }], custom: true },
  ];
  const payload = makeToolCallUpdate("question", "in_progress", { questions }, "ses_custom", "call_custom1");
  payload.id = 400;

  const info = extractQuestionInfo(payload);
  buildRequestPermission(payload, info);

  const response = {
    jsonrpc: "2.0",
    id: 400,
    result: {
      outcome: { outcome: "selected", optionId: "q_custom" },
    },
  };

  const result = await handlePermissionResponse(response, "question_call_custom1");
  assert.equal(result, true);

  cleanupSession("ses_custom");
});

test("handlePermissionResponse returns false for unknown permission", async () => {
  const response = {
    jsonrpc: "2.0",
    id: 999,
    result: {
      outcome: { outcome: "selected", optionId: "q_X" },
    },
  };

  const result = await handlePermissionResponse(response, "question_unknown");
  assert.equal(result, false);
});

test("cleanupSession removes all pending questions for a session", () => {
  const q1 = [{ question: "Q1?", header: "H1", options: [{ label: "A", description: "A" }], custom: false }];
  const q2 = [{ question: "Q2?", header: "H2", options: [{ label: "B", description: "B" }], custom: false }];

  const p1 = makeToolCallUpdate("question", "in_progress", { questions: q1 }, "ses_clean", "call_clean1");
  p1.id = 500;
  const p2 = makeToolCallUpdate("question", "in_progress", { questions: q2 }, "ses_clean", "call_clean2");
  p2.id = 501;

  buildRequestPermission(p1, extractQuestionInfo(p1));
  buildRequestPermission(p2, extractQuestionInfo(p2));

  assert.ok(findPermissionIdByRequestId(500));
  assert.ok(findPermissionIdByRequestId(501));

  cleanupSession("ses_clean");

  assert.equal(findPermissionIdByRequestId(500), null);
  assert.equal(findPermissionIdByRequestId(501), null);
});

test("questionToPermissionOptions handles empty options array", () => {
  const question = {
    question: "No options?",
    header: "Empty",
    options: [],
    custom: true,
  };

  const options = questionToPermissionOptions(question);
  assert.equal(options.length, 1);
  assert.equal(options[0].optionId, "q_custom");
});

test("buildRequestPermission uses header as title and question as description", () => {
  const questions = [
    {
      question: "What is your name?",
      header: "Name",
      options: [{ label: "John", description: "John" }],
      custom: true,
    },
  ];
  const payload = makeToolCallUpdate("question", "in_progress", { questions }, "ses_title", "call_title1");
  payload.id = 600;

  const info = extractQuestionInfo(payload);
  const permission = buildRequestPermission(payload, info);

  assert.equal(permission.params.toolCall.title, "Name");
  assert.equal(permission.params.toolCall.rawInput.questions[0].question, "What is your name?");

  cleanupSession("ses_title");
});

test("parseOptionsFromText detects numbered list with question", () => {
  const text = "你想用哪种前端框架？\n1. React\n2. Vue\n3. Angular";
  const parsed = parseOptionsFromText(text);
  assert.ok(parsed);
  assert.equal(parsed.options.length, 3);
  assert.equal(parsed.options[0].label, "React");
  assert.equal(parsed.options[1].label, "Vue");
  assert.equal(parsed.options[2].label, "Angular");
});

test("parseOptionsFromText detects numbered list with question mark", () => {
  const text = "Which language do you prefer?\n1. Python\n2. JavaScript\n3. Rust\n4. Go";
  const parsed = parseOptionsFromText(text);
  assert.ok(parsed);
  assert.equal(parsed.options.length, 4);
  assert.equal(parsed.options[0].label, "Python");
});

test("parseOptionsFromText returns null for plain text without options", () => {
  const parsed = parseOptionsFromText("This is just a regular message with no options.");
  assert.equal(parsed, null);
});

test("parseOptionsFromText returns null for single item list", () => {
  const text = "Here is one option:\n1. Only choice";
  const parsed = parseOptionsFromText(text);
  assert.equal(parsed, null);
});

test("buildTextPermissionRequest creates valid request_permission", () => {
  const parsed = { question: "Choose a color?", options: [{ label: "Red" }, { label: "Blue" }] };
  const permission = buildTextPermissionRequest("ses_text1", parsed);
  assert.equal(permission.method, "session/request_permission");
  assert.equal(permission.params.sessionId, "ses_text1");
  assert.ok(permission.params.toolCall.toolCallId.startsWith("text_"));
  assert.equal(permission.params.toolCall.title, "Choose a color?");
  assert.equal(permission.params.options.length, 3);
  assert.equal(permission.params.options[0].name, "Red");
  assert.equal(permission.params.options[1].name, "Blue");
  assert.equal(permission.params.options[2].name, "Type your own answer");
});

test("collectMessageChunk accumulates text", () => {
  collectMessageChunk("ses_buf1", "Hello ");
  collectMessageChunk("ses_buf1", "World");
  const buf = sessionMessageBuffers.get("ses_buf1");
  assert.equal(buf.text, "Hello World");
  resetMessageBuffer("ses_buf1");
});

test("parseOptionsFromText detects Chinese numbered list", () => {
  const text = "你偏好哪种编程语言？\n1. Python：简洁易用\n2. JavaScript：灵活动态\n3. Rust：安全高性能";
  const parsed = parseOptionsFromText(text);
  assert.ok(parsed);
  assert.equal(parsed.options.length, 3);
  assert.equal(parsed.options[0].label, "Python");
});
