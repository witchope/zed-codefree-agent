"use strict";

const YOLO_CONFIG_ID = "yolo";
const YOLO_CONFIG_OPTION = {
  id: YOLO_CONFIG_ID,
  name: "Auto Approve",
  category: "mode",
  type: "select",
  currentValue: "default",
  options: [
    { value: "default", name: "Default", description: "Require permission approval for each tool call" },
    { value: "yolo", name: "YOLO", description: "Automatically approve all tool call permissions" },
  ],
};

const yoloState = new Map();

function isYoloEnabled(sessionId) {
  return yoloState.get(sessionId) === "yolo";
}

function setYoloEnabled(sessionId, enabled) {
  yoloState.set(sessionId, enabled);
}

function injectYoloConfigOption(response) {
  if (!response || !response.result) return false;
  const result = response.result;

  if (!Array.isArray(result.configOptions)) return false;

  const existing = result.configOptions.find((opt) => opt.id === YOLO_CONFIG_ID);
  if (existing) {
    existing.currentValue = isYoloEnabled(result.sessionId) ? "yolo" : (existing.currentValue ?? "default");
    return false;
  }

  const option = { ...YOLO_CONFIG_OPTION };
  option.currentValue = isYoloEnabled(result.sessionId) ? "yolo" : "default";
  result.configOptions.push(option);
  return true;
}

function handleSetConfigOption(payload) {
  if (!payload || !payload.params) return false;
  if (payload.params.configId !== YOLO_CONFIG_ID) return false;

  const sessionId = payload.params.sessionId;
  const value = payload.params.value;

  if (value === "yolo" || value === "default") {
    setYoloEnabled(sessionId, value);
    return true;
  }

  if (typeof value === "boolean") {
    setYoloEnabled(sessionId, value ? "yolo" : "default");
    return true;
  }

  return false;
}

function shouldAutoApprove(payload) {
  if (!payload || payload.method !== "session/request_permission") return false;
  if (!payload.params || !payload.params.sessionId) return false;
  return isYoloEnabled(payload.params.sessionId);
}

function buildAutoApprovalResponse(requestPayload) {
  const options = requestPayload.params?.options;
  if (!Array.isArray(options) || options.length === 0) {
    return {
      id: requestPayload.id,
      result: { outcome: "cancelled" },
    };
  }

  const firstOption = options[0];
  return {
    id: requestPayload.id,
    result: {
      outcome: { outcome: "selected", optionId: firstOption.optionId },
    },
  };
}

function handleConfigOptionUpdate(notification) {
  if (!notification || !notification.params) return false;
  const update = notification.params.update;
  if (!update || update.sessionUpdate !== "config_option_update") return false;

  const sessionId = notification.params.sessionId;
  const configOptions = update.configOptions;
  if (!Array.isArray(configOptions)) return false;

  const yoloOpt = configOptions.find((opt) => opt.id === YOLO_CONFIG_ID);
  if (yoloOpt && (yoloOpt.currentValue === "yolo" || yoloOpt.currentValue === "default")) {
    setYoloEnabled(sessionId, yoloOpt.currentValue);
    return true;
  }

  return false;
}

function buildConfigOptionUpdateNotification(sessionId, enabled) {
  return {
    method: "session/update",
    params: {
      sessionId,
      update: {
        sessionUpdate: "config_option_update",
        configOptions: [
          { ...YOLO_CONFIG_OPTION, currentValue: enabled ? "yolo" : "default" },
        ],
      },
    },
  };
}

function buildSetConfigOptionResponse(requestId, sessionId, cachedConfigOptions) {
  const configOptions = cachedConfigOptions
    ? cachedConfigOptions.map((opt) => {
        if (opt.id === YOLO_CONFIG_ID) {
          return { ...opt, currentValue: isYoloEnabled(sessionId) ? "yolo" : "default" };
        }
        return opt;
      })
    : [{ ...YOLO_CONFIG_OPTION, currentValue: isYoloEnabled(sessionId) ? "yolo" : "default" }];

  return {
    jsonrpc: "2.0",
    id: requestId,
    result: { configOptions },
  };
}

function cleanupSession(sessionId) {
  yoloState.delete(sessionId);
}

module.exports = {
  YOLO_CONFIG_ID,
  YOLO_CONFIG_OPTION,
  isYoloEnabled,
  setYoloEnabled,
  injectYoloConfigOption,
  handleSetConfigOption,
  shouldAutoApprove,
  buildAutoApprovalResponse,
  handleConfigOptionUpdate,
  buildConfigOptionUpdateNotification,
  buildSetConfigOptionResponse,
  cleanupSession,
};
