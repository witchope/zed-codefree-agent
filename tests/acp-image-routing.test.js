"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  SUBAGENT_MENTION,
  autoRouteImagePayload,
} = require("../bin/acp-image-routing");
const {
  createNdjsonInterceptor,
  transformClientLine,
} = require("../bin/run-codefree-acp");

test("prepends the subagent mention for text plus image parts", () => {
  const payload = {
    params: {
      parts: [
        { type: "text", text: "分析这张图" },
        { type: "file", mime: "image/png", url: "file:///tmp/example.png" },
      ],
    },
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.params.parts[0].text, `${SUBAGENT_MENTION} 分析这张图`);
  assert.equal(payload.params.parts[1].type, "file");
  assert.equal(payload.params.parts[1].mime, "image/png");
});

test("inserts a text part when the payload only has an image", () => {
  const payload = {
    params: {
      parts: [{ type: "file", mime: "image/png", url: "file:///tmp/example.png" }],
    },
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.params.parts[0].type, "text");
  assert.equal(payload.params.parts[0].text, SUBAGENT_MENTION);
  assert.equal(payload.params.parts[1].type, "file");
  assert.equal(payload.params.parts[1].mime, "image/png");
});

test("prepends the subagent mention for attachment plus prompt payloads", () => {
  const payload = {
    params: {
      prompt: "总结图片内容",
      attachments: [{ mime: "image/jpeg", filename: "screen.jpg" }],
    },
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.params.prompt, `${SUBAGENT_MENTION} 总结图片内容`);
});

test("does not touch payloads without images", () => {
  const payload = {
    params: {
      prompt: "只看文字",
      attachments: [{ mime: "text/plain", filename: "note.txt" }],
    },
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, false);
  assert.equal(payload.params.prompt, "只看文字");
});

test("does not duplicate the mention when it is already present", () => {
  const payload = {
    params: {
      text: `${SUBAGENT_MENTION} 分析这张图`,
      attachments: [{ mime: "image/png", filename: "screen.png" }],
    },
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, false);
  assert.equal(payload.params.text, `${SUBAGENT_MENTION} 分析这张图`);
});

test("ignores historical image messages when the latest message has no image", () => {
  const payload = {
    messages: [
      {
        parts: [
          { type: "text", text: "旧图片消息" },
          { type: "file", mime: "image/png", url: "file:///tmp/old.png" },
        ],
      },
      {
        parts: [{ type: "text", text: "当前只有文字" }],
      },
    ],
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, false);
  assert.equal(payload.messages[0].parts[0].text, "旧图片消息");
  assert.equal(payload.messages[1].parts[0].text, "当前只有文字");
});

test("rewrites an NDJSON line containing an image", () => {
  const payload = {
    params: {
      parts: [
        { type: "text", text: "分析这张图" },
        { type: "file", mime: "image/png", url: "file:///tmp/example.png" },
      ],
    },
  };
  const line = JSON.stringify(payload);

  const written = [];
  const writer = {
    write(chunk) {
      written.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8"));
    },
  };

  const intercept = createNdjsonInterceptor(writer, transformClientLine);
  intercept(Buffer.from(line + "\n", "utf8"));

  const combined = Buffer.concat(written);
  const output = combined.toString("utf8").trim();
  const nextPayload = JSON.parse(output);

  assert.equal(nextPayload.params.parts[0].text, `${SUBAGENT_MENTION} 分析这张图`);
  assert.equal(nextPayload.params.parts[1].type, "file");
  assert.equal(nextPayload.params.parts[1].mime, "image/png");
});

test("treats data image urls as images", () => {
  const payload = {
    parts: [{ type: "file", url: "data:image/png;base64,AAAA" }],
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.parts[0].type, "text");
  assert.equal(payload.parts[0].text, SUBAGENT_MENTION);
  assert.equal(payload.parts[1].type, "file");
  assert.ok(payload.parts[1].url.startsWith("data:image/"));
});

test("rewrites an NDJSON line with data image url", () => {
  const payload = {
    params: {
      parts: [{ type: "file", url: "data:image/png;base64,AAAA" }],
    },
  };
  const line = JSON.stringify(payload);

  const written = [];
  const writer = {
    write(chunk) {
      written.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8"));
    },
  };

  const intercept = createNdjsonInterceptor(writer, transformClientLine);
  intercept(Buffer.from(line + "\n", "utf8"));

  const combined = Buffer.concat(written);
  const output = combined.toString("utf8").trim();
  const nextPayload = JSON.parse(output);

  assert.equal(nextPayload.params.parts[0].type, "text");
  assert.equal(nextPayload.params.parts[0].text, SUBAGENT_MENTION);
  assert.equal(nextPayload.params.parts[1].type, "file");
  assert.ok(nextPayload.params.parts[1].url.startsWith("data:image/"));
});

test("detects Zed image parts with type:image and mimeType", () => {
  const payload = {
    params: {
      parts: [
        { type: "text", text: "分析这张图" },
        { type: "image", mimeType: "image/png", uri: "zed:///agent/pasted-image?name=Image" },
      ],
    },
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.params.parts[0].text, `${SUBAGENT_MENTION} 分析这张图`);
  assert.equal(payload.params.parts[1].type, "image");
  assert.equal(payload.params.parts[1].mimeType, "image/png");
});

test("detects Zed image part with only type:image (no mimeType) and adds mimeType", () => {
  const payload = {
    params: {
      parts: [
        { type: "image", uri: "zed:///agent/pasted-image?name=Image" },
      ],
    },
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.params.parts[0].type, "text");
  assert.equal(payload.params.parts[0].text, SUBAGENT_MENTION);
  assert.equal(payload.params.parts[1].type, "image");
  assert.equal(payload.params.parts[1].uri, "zed:///agent/pasted-image?name=Image");
  assert.equal(payload.params.parts[1].mimeType, "image/png");
});

test("routes Zed session/prompt with image in prompt array", () => {
  const payload = {
    method: "session/prompt",
    params: {
      sessionId: "ses_test",
      prompt: [
        { type: "text", text: "分析这个图片" },
        { type: "image", data: "iVBORw0KGgoAAAANSUhEUg", mimeType: "image/png" },
      ],
    },
    id: "test-123",
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  const text = payload.params.prompt[0].text;
  assert.ok(text.startsWith(SUBAGENT_MENTION));
  assert.ok(text.includes("图片文件路径:"));
  assert.ok(text.includes("分析这个图片"));
  assert.equal(payload.params.prompt[1].type, "image");
  assert.equal(payload.params.prompt[1].data, "iVBORw0KGgoAAAANSUhEUg");
  assert.equal(payload.params.prompt[1].mimeType, "image/png");
});

test("adds mimeType to image part missing it (PNG detected from base64 header)", () => {
  const payload = {
    method: "session/prompt",
    params: {
      sessionId: "ses_test",
      prompt: [
        { type: "text", text: "看图" },
        { type: "image", data: "iVBORw0KGgoAAAANSUhEUg" },
      ],
    },
    id: "test-mime-1",
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.params.prompt[1].mimeType, "image/png");
});

test("adds mimeType to image part missing it (JPEG detected from base64 header)", () => {
  const payload = {
    method: "session/prompt",
    params: {
      sessionId: "ses_test",
      prompt: [
        { type: "text", text: "看图" },
        { type: "image", data: "/9j/4AAQSkZJRgABAQ" },
      ],
    },
    id: "test-mime-2",
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.params.prompt[1].mimeType, "image/jpeg");
});

test("does not overwrite existing mimeType", () => {
  const payload = {
    method: "session/prompt",
    params: {
      sessionId: "ses_test",
      prompt: [
        { type: "text", text: "看图" },
        { type: "image", data: "iVBORw0KGgoAAAANSUhEUg", mimeType: "image/jpeg" },
      ],
    },
    id: "test-mime-3",
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(payload.params.prompt[1].mimeType, "image/jpeg");
});

test("routes Zed session/prompt with image-only prompt array", () => {
  const payload = {
    method: "session/prompt",
    params: {
      sessionId: "ses_test",
      prompt: [
        { type: "image", data: "iVBORw0KGgoAAAANSUhEUg", mimeType: "image/png" },
      ],
    },
    id: "test-456",
  };

  const result = autoRouteImagePayload(payload);

  assert.equal(result.changed, true);
  assert.equal(payload.params.prompt[0].type, "text");
  assert.ok(payload.params.prompt[0].text.startsWith(SUBAGENT_MENTION));
  assert.ok(payload.params.prompt[0].text.includes("图片文件路径:"));
  assert.equal(payload.params.prompt[1].type, "image");
  assert.equal(payload.params.prompt[1].data, "iVBORw0KGgoAAAANSUhEUg");
  assert.equal(payload.params.prompt[1].mimeType, "image/png");
});
