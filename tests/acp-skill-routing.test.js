"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  isSlashCommand,
  buildSkillPromptText,
  transformSlashCommandPrompt,
  loadSkillList,
  loadSkillDescription,
  SKILLS_DIR,
} = require("../bin/acp-skill-routing");

test("isSlashCommand detects /skillname", () => {
  const result = isSlashCommand("/brainstorming");
  assert.deepEqual(result, { command: "brainstorming", args: "" });
});

test("isSlashCommand detects /skillname with args", () => {
  const result = isSlashCommand("/brainstorming plan a new feature");
  assert.deepEqual(result, { command: "brainstorming", args: "plan a new feature" });
});

test("isSlashCommand detects /skills", () => {
  const result = isSlashCommand("/skills");
  assert.deepEqual(result, { command: "skills", args: "" });
});

test("isSlashCommand returns null for plain text", () => {
  assert.equal(isSlashCommand("hello world"), null);
});

test("isSlashCommand returns null for empty string", () => {
  assert.equal(isSlashCommand(""), null);
});

test("isSlashCommand returns null for text starting without /", () => {
  assert.equal(isSlashCommand("use /brainstorming"), null);
});

test("isSlashCommand handles trailing slash only", () => {
  const result = isSlashCommand("/");
  assert.deepEqual(result, { command: "", args: "" });
});

test("buildSkillPromptText for /skills lists available skills", () => {
  const skills = ["brainstorming", "writing-plans", "systematic-debugging"];
  const text = buildSkillPromptText("skills", "", skills);
  assert.ok(text.includes("brainstorming"));
  assert.ok(text.includes("writing-plans"));
  assert.ok(text.includes("Available skills"));
});

test("buildSkillPromptText for known skill generates invocation prompt", () => {
  const skills = ["brainstorming", "writing-plans"];
  const text = buildSkillPromptText("brainstorming", "", skills);
  assert.ok(text.includes("skill"));
  assert.ok(text.includes("brainstorming"));
});

test("buildSkillPromptText for known skill with args", () => {
  const skills = ["brainstorming"];
  const text = buildSkillPromptText("brainstorming", "plan a feature", skills);
  assert.ok(text.includes("skill"));
  assert.ok(text.includes("plan a feature"));
});

test("buildSkillPromptText for unknown skill suggests fuzzy matches", () => {
  const skills = ["brainstorming", "writing-plans"];
  const text = buildSkillPromptText("brain", "", skills);
  assert.ok(text.includes("brainstorming"));
  assert.ok(text.includes("Unknown skill"));
});

test("buildSkillPromptText for unknown skill with no match", () => {
  const skills = ["brainstorming"];
  const text = buildSkillPromptText("xyznonexistent", "", skills);
  assert.ok(text.includes("Unknown skill"));
  assert.ok(text.includes("/skills"));
});

test("transformSlashCommandPrompt transforms /skillname prompt", () => {
  const payload = {
    method: "session/prompt",
    params: {
      sessionId: "ses_test1",
      prompt: [{ type: "text", text: "/brainstorming" }],
    },
  };
  const changed = transformSlashCommandPrompt(payload);
  assert.equal(changed, true);
  assert.ok(payload.params.prompt[0].text.includes("skill"));
});

test("transformSlashCommandPrompt does not modify non-slash prompt", () => {
  const payload = {
    method: "session/prompt",
    params: {
      sessionId: "ses_test2",
      prompt: [{ type: "text", text: "hello world" }],
    },
  };
  const changed = transformSlashCommandPrompt(payload);
  assert.equal(changed, false);
  assert.equal(payload.params.prompt[0].text, "hello world");
});

test("transformSlashCommandPrompt does not modify non-prompt method", () => {
  const payload = {
    method: "session/new",
    params: {},
  };
  const changed = transformSlashCommandPrompt(payload);
  assert.equal(changed, false);
});

test("loadSkillList returns array", () => {
  const skills = loadSkillList();
  assert.ok(Array.isArray(skills));
  if (skills.length > 0) {
    assert.ok(typeof skills[0] === "string");
  }
});

test("loadSkillDescription returns string for existing skill", () => {
  const skills = loadSkillList();
  if (skills.length > 0) {
    const desc = loadSkillDescription(skills[0]);
    assert.ok(typeof desc === "string");
  }
});

test("loadSkillDescription returns empty for non-existent skill", () => {
  const desc = loadSkillDescription("nonexistent-skill-xyz");
  assert.equal(desc, "");
});
