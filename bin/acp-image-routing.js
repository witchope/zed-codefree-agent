"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const SUBAGENT_MENTION = "@ui-screenshot-analyzer";
const HISTORY_KEYS = new Set(["history", "messages", "conversation"]);
const IMAGE_TMP_DIR = path.join(os.tmpdir(), "codefree-images");

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isImageMime(mime) {
  return typeof mime === "string" && mime.toLowerCase().startsWith("image/");
}

function looksLikeImageDataUrl(value) {
  return typeof value === "string" && /^data:image\//i.test(value);
}

function looksLikeImagePath(value) {
  return typeof value === "string" && /\.(apng|avif|gif|jpe?g|png|svg|webp)$/i.test(value);
}

function guessImageMime(data) {
  if (typeof data !== "string") return "image/png";
  if (data.startsWith("iVBOR")) return "image/png";
  if (data.startsWith("/9j/")) return "image/jpeg";
  if (data.startsWith("R0lGOD")) return "image/gif";
  if (data.startsWith("UklGR")) return "image/webp";
  return "image/png";
}

function isImagePart(value) {
  if (!isPlainObject(value)) return false;
  if (isImageMime(value.mime) || isImageMime(value.contentType) || isImageMime(value.mimeType)) return true;
  if (typeof value.type === "string" && /^image(?:_|-|\b)/i.test(value.type)) return true;
  if (looksLikeImageDataUrl(value.url) || looksLikeImageDataUrl(value.path)) return true;
  if (looksLikeImagePath(value.filename) || looksLikeImagePath(value.url) || looksLikeImagePath(value.path)) {
    return true;
  }
  if (
    isPlainObject(value.image_url) &&
    (looksLikeImagePath(value.image_url.url) || looksLikeImageDataUrl(value.image_url.url))
  ) {
    return true;
  }
  return false;
}

function ensureMimeType(node, memo = new WeakMap()) {
  if (!node || typeof node !== "object") return;
  if (memo.has(node)) return;
  memo.set(node, true);

  if (Array.isArray(node)) {
    for (const item of node) ensureMimeType(item, memo);
    return;
  }
  if (!isPlainObject(node)) return;

  if (isImagePart(node) && !isImageMime(node.mimeType) && !isImageMime(node.mime) && !isImageMime(node.contentType)) {
    node.mimeType = guessImageMime(node.data);
  }

  for (const value of Object.values(node)) {
    ensureMimeType(value, memo);
  }
}

function mimeToExt(mime) {
  if (typeof mime !== "string") return "png";
  const lower = mime.toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("svg")) return "svg";
  if (lower.includes("avif")) return "avif";
  return "png";
}

function saveImageParts(parts) {
  if (!Array.isArray(parts)) return [];
  const savedPaths = [];
  for (const part of parts) {
    if (!isPlainObject(part) || !isImagePart(part)) continue;
    if (typeof part.data !== "string" || !part.data.trim()) continue;
    try {
      if (!fs.existsSync(IMAGE_TMP_DIR)) fs.mkdirSync(IMAGE_TMP_DIR, { recursive: true });
      const mime = part.mimeType || part.mime || part.contentType || guessImageMime(part.data);
      const ext = mimeToExt(mime);
      const hash = crypto.createHash("sha256").update(part.data).digest("hex").substring(0, 16);
      const filePath = path.join(IMAGE_TMP_DIR, `img_${hash}.${ext}`);
      if (!fs.existsSync(filePath)) {
        const buf = Buffer.from(part.data, "base64");
        fs.writeFileSync(filePath, buf);
      }
      savedPaths.push(filePath);
    } catch {}
  }
  return savedPaths;
}

function containsImage(node, memo = new WeakMap()) {
  if (!node || typeof node !== "object") return false;
  if (memo.has(node)) return memo.get(node);
  if (isImagePart(node)) {
    memo.set(node, true);
    return true;
  }

  memo.set(node, false);
  const values = Array.isArray(node) ? node : Object.values(node);
  for (const value of values) {
    if (containsImage(value, memo)) {
      memo.set(node, true);
      return true;
    }
  }
  return false;
}

function hasMention(text) {
  return typeof text === "string" && new RegExp(`^\\s*${SUBAGENT_MENTION}\\b`).test(text);
}

function injectMention(text) {
  if (hasMention(text)) return text;
  return text.trimStart() ? `${SUBAGENT_MENTION} ${text}` : SUBAGENT_MENTION;
}

function injectIntoTextPartArray(parts) {
  if (!Array.isArray(parts) || !parts.some((part) => containsImage(part))) return false;

  const savedPaths = saveImageParts(parts);
  const pathHint = savedPaths.length > 0
    ? `${SUBAGENT_MENTION} 图片文件路径: ${savedPaths.join(", ")}`
    : SUBAGENT_MENTION;

  let mentionInjected = false;
  for (const part of parts) {
    if (!isPlainObject(part)) continue;
    if (typeof part.text === "string" && !isImagePart(part)) {
      if (hasMention(part.text)) {
        mentionInjected = true;
        break;
      }
      if (savedPaths.length > 0) {
        part.text = `${pathHint} ${part.text.trimStart()}`;
      } else {
        part.text = injectMention(part.text);
      }
      mentionInjected = true;
      break;
    }
  }

  if (!mentionInjected) {
    parts.unshift({ type: "text", text: pathHint });
  }

  return true;
}

function injectIntoObject(node) {
  if (!isPlainObject(node)) return false;

  if (injectIntoTextPartArray(node.parts)) return true;
  if (injectIntoTextPartArray(node.content)) return true;
  if (injectIntoTextPartArray(node.prompt)) return true;

  const localImage =
    (Array.isArray(node.attachments) && node.attachments.some((item) => containsImage(item))) ||
    (Array.isArray(node.files) && node.files.some((item) => containsImage(item)));

  if (!localImage) return false;

  for (const key of ["prompt", "text", "message", "content", "arguments"]) {
    if (typeof node[key] !== "string") continue;
    const updated = injectMention(node[key]);
    if (updated === node[key]) return false;
    node[key] = updated;
    return true;
  }

  return false;
}

function routeImageMessage(node, parentKey = "", memo = new WeakMap()) {
  if (!node || typeof node !== "object") return false;
  if (!containsImage(node, memo)) return false;
  if (injectIntoObject(node)) return true;

  if (Array.isArray(node)) {
    if (HISTORY_KEYS.has(parentKey)) {
      const last = node[node.length - 1];
      return routeImageMessage(last, parentKey, memo);
    }

    for (let index = node.length - 1; index >= 0; index -= 1) {
      if (routeImageMessage(node[index], parentKey, memo)) return true;
    }
    return false;
  }

  for (const [key, value] of Object.entries(node)) {
    if (routeImageMessage(value, key, memo)) return true;
  }
  return false;
}

function autoRouteImagePayload(payload) {
  ensureMimeType(payload);
  const changed = routeImageMessage(payload);
  return { changed, payload };
}

module.exports = {
  SUBAGENT_MENTION,
  autoRouteImagePayload,
  containsImage,
  injectMention,
};
