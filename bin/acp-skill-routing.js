"use strict";

const fs = require("fs");
const path = require("path");

const SKILLS_DIR = path.join(
  process.env.HOME || process.env.USERPROFILE || process.env.HOMEPATH || "C:\\",
  ".agents",
  "skills",
);

const sessionSkillCache = new Map();

function loadSkillList() {
  try {
    const entries = fs.readdirSync(SKILLS_DIR, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

function loadSkillDescription(skillName) {
  const skillMd = path.join(SKILLS_DIR, skillName, "SKILL.md");
  try {
    const content = fs.readFileSync(skillMd, "utf8");
    const firstLine = content.split("\n").find((l) => l.trim().length > 0);
    return firstLine ? firstLine.replace(/^#+\s*/, "").trim() : "";
  } catch {
    return "";
  }
}

function isSlashCommand(text) {
  if (!text || typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;

  const match = trimmed.match(/^\/(\S+)(?:\s+(.*))?$/s);
  if (!match) return { command: "", args: "" };

  return { command: match[1].toLowerCase(), args: match[2] || "" };
}

function buildSkillPromptText(command, args, availableSkills) {
  if (command === "skills" || command === "list") {
    const lines = ["Available skills:\n"];
    for (const name of availableSkills) {
      const desc = loadSkillDescription(name);
      lines.push(`- **${name}**: ${desc}`);
    }
    lines.push(
      "\nTo use a skill, type `/<skill-name>` (e.g., `/brainstorming`). You can also ask me to use a specific skill by name.",
    );
    return lines.join("\n");
  }

  if (availableSkills.includes(command)) {
    const desc = loadSkillDescription(command);
    const skillArgs = args.trim();
    if (skillArgs) {
      return `Please use the "skill" tool to load the "${command}" skill, then apply it to the following request: ${skillArgs}`;
    }
    return `Please use the "skill" tool to load the "${command}" skill. ${desc ? `Description: ${desc}` : ""}`;
  }

  const fuzzy = availableSkills.filter((s) =>
    s.toLowerCase().includes(command),
  );
  if (fuzzy.length > 0) {
    return `Unknown skill "/${command}". Did you mean one of these?\n${fuzzy.map((s) => `- /${s}`).join("\n")}\n\nType /skills to see all available skills.`;
  }

  return `Unknown skill "/${command}". Type /skills to see all available skills.`;
}

function transformSlashCommandPrompt(payload) {
  if (payload.method !== "session/prompt") return false;
  if (!payload.params?.prompt) return false;

  const prompt = payload.params.prompt;
  if (!Array.isArray(prompt)) return false;

  const textPart = prompt.find((p) => p.type === "text");
  if (!textPart) return false;

  const slash = isSlashCommand(textPart.text);
  if (!slash) return false;

  const availableSkills = loadSkillList();
  const newText = buildSkillPromptText(
    slash.command,
    slash.args,
    availableSkills,
  );
  textPart.text = newText;

  return true;
}

function cacheSessionSkills(sessionId) {
  if (!sessionId) return;
  sessionSkillCache.set(sessionId, loadSkillList());
}

function cleanupSession(sessionId) {
  if (sessionId) sessionSkillCache.delete(sessionId);
}

module.exports = {
  isSlashCommand,
  buildSkillPromptText,
  transformSlashCommandPrompt,
  loadSkillList,
  loadSkillDescription,
  cacheSessionSkills,
  cleanupSession,
  SKILLS_DIR,
};
