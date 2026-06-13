"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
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
  cleanupSession,
} = require("../bin/acp-yolo-mode");

test("injectYoloConfigOption adds yolo option to session/new response", () => {
  const response = {
    id: "1",
    result: {
      sessionId: "ses_test123",
      configOptions: [
        { id: "model", name: "Model", type: "select", currentValue: "a", options: [] },
      ],
    },
  };

  const changed = injectYoloConfigOption(response);

  assert.equal(changed, true);
  assert.equal(response.result.configOptions.length, 2);
  const yoloOpt = response.result.configOptions[1];
  assert.equal(yoloOpt.id, YOLO_CONFIG_ID);
  assert.equal(yoloOpt.type, "select");
  assert.equal(yoloOpt.currentValue, "default");
  assert.equal(yoloOpt.name, "Auto Approve");
  assert.equal(yoloOpt.category, "mode");
  assert.equal(yoloOpt.options.length, 2);
  assert.equal(yoloOpt.options[0].value, "default");
  assert.equal(yoloOpt.options[1].value, "yolo");

  cleanupSession("ses_test123");
});

test("injectYoloConfigOption does not duplicate yolo option", () => {
  const response = {
    id: "1",
    result: {
      sessionId: "ses_test456",
      configOptions: [
        { id: "model", name: "Model", type: "select", currentValue: "a", options: [] },
        { id: YOLO_CONFIG_ID, name: "Auto Approve", type: "select", currentValue: "yolo" },
      ],
    },
  };

  const changed = injectYoloConfigOption(response);

  assert.equal(changed, false);
  assert.equal(response.result.configOptions.length, 2);

  cleanupSession("ses_test456");
});

test("injectYoloConfigOption skips responses without configOptions", () => {
  const response = { id: "1", result: { sessionId: "ses_test" } };
  const changed = injectYoloConfigOption(response);
  assert.equal(changed, false);
});

test("handleSetConfigOption records yolo state (yolo)", () => {
  const payload = {
    method: "session/set_config_option",
    params: {
      sessionId: "ses_yolo_test",
      configId: YOLO_CONFIG_ID,
      value: "yolo",
    },
  };

  const handled = handleSetConfigOption(payload);
  assert.equal(handled, true);
  assert.equal(isYoloEnabled("ses_yolo_test"), true);

  cleanupSession("ses_yolo_test");
});

test("handleSetConfigOption records yolo state (default)", () => {
  setYoloEnabled("ses_yolo_off", "yolo");
  const payload = {
    method: "session/set_config_option",
    params: {
      sessionId: "ses_yolo_off",
      configId: YOLO_CONFIG_ID,
      value: "default",
    },
  };

  const handled = handleSetConfigOption(payload);
  assert.equal(handled, true);
  assert.equal(isYoloEnabled("ses_yolo_off"), false);

  cleanupSession("ses_yolo_off");
});

test("handleSetConfigOption handles boolean value", () => {
  const payload = {
    method: "session/set_config_option",
    params: {
      sessionId: "ses_bool_test",
      configId: YOLO_CONFIG_ID,
      value: true,
    },
  };

  const handled = handleSetConfigOption(payload);
  assert.equal(handled, true);
  assert.equal(isYoloEnabled("ses_bool_test"), true);

  cleanupSession("ses_bool_test");
});

test("handleSetConfigOption ignores non-yolo config", () => {
  const payload = {
    method: "session/set_config_option",
    params: {
      sessionId: "ses_other",
      configId: "model",
      value: "some-model",
    },
  };

  const handled = handleSetConfigOption(payload);
  assert.equal(handled, false);
});

test("shouldAutoApprove returns true when yolo is enabled", () => {
  setYoloEnabled("ses_auto_test", "yolo");

  const payload = {
    method: "session/request_permission",
    params: { sessionId: "ses_auto_test" },
  };

  assert.equal(shouldAutoApprove(payload), true);

  cleanupSession("ses_auto_test");
});

test("shouldAutoApprove returns false when yolo is disabled", () => {
  setYoloEnabled("ses_no_auto", "default");

  const payload = {
    method: "session/request_permission",
    params: { sessionId: "ses_no_auto" },
  };

  assert.equal(shouldAutoApprove(payload), false);

  cleanupSession("ses_no_auto");
});

test("shouldAutoApprove returns false for non-permission requests", () => {
  const payload = {
    method: "session/prompt",
    params: { sessionId: "ses_test" },
  };

  assert.equal(shouldAutoApprove(payload), false);
});

test("buildAutoApprovalResponse selects first option", () => {
  const requestPayload = {
    id: "req-123",
    method: "session/request_permission",
    params: {
      sessionId: "ses_test",
      options: [
        { optionId: "allow_once", name: "Allow Once", kind: "allow" },
        { optionId: "allow_always", name: "Allow Always", kind: "allow" },
        { optionId: "deny", name: "Deny", kind: "deny" },
      ],
    },
  };

  const response = buildAutoApprovalResponse(requestPayload);

  assert.equal(response.id, "req-123");
  assert.deepEqual(response.result.outcome, {
    outcome: "selected",
    optionId: "allow_once",
  });
});

test("buildAutoApprovalResponse cancels when no options", () => {
  const requestPayload = {
    id: "req-456",
    method: "session/request_permission",
    params: {
      sessionId: "ses_test",
      options: [],
    },
  };

  const response = buildAutoApprovalResponse(requestPayload);
  assert.equal(response.id, "req-456");
  assert.equal(response.result.outcome, "cancelled");
});

test("handleConfigOptionUpdate syncs yolo state from server notification", () => {
  const notification = {
    method: "session/update",
    params: {
      sessionId: "ses_update_test",
      update: {
        sessionUpdate: "config_option_update",
        configOptions: [
          { id: "model", type: "select", currentValue: "a" },
          { id: YOLO_CONFIG_ID, type: "select", currentValue: "yolo" },
        ],
      },
    },
  };

  const handled = handleConfigOptionUpdate(notification);
  assert.equal(handled, true);
  assert.equal(isYoloEnabled("ses_update_test"), true);

  cleanupSession("ses_update_test");
});

test("handleConfigOptionUpdate ignores non-config updates", () => {
  const notification = {
    method: "session/update",
    params: {
      sessionId: "ses_test",
      update: {
        sessionUpdate: "current_mode_update",
        currentModeId: "build",
      },
    },
  };

  const handled = handleConfigOptionUpdate(notification);
  assert.equal(handled, false);
});

test("injectYoloConfigOption reflects current yolo state", () => {
  setYoloEnabled("ses_state_test", "yolo");

  const response = {
    id: "1",
    result: {
      sessionId: "ses_state_test",
      configOptions: [
        { id: "model", name: "Model", type: "select", currentValue: "a", options: [] },
      ],
    },
  };

  injectYoloConfigOption(response);

  const yoloOpt = response.result.configOptions[1];
  assert.equal(yoloOpt.currentValue, "yolo");

  cleanupSession("ses_state_test");
});

test("cleanupSession removes yolo state", () => {
  setYoloEnabled("ses_cleanup", "yolo");
  assert.equal(isYoloEnabled("ses_cleanup"), true);

  cleanupSession("ses_cleanup");
  assert.equal(isYoloEnabled("ses_cleanup"), false);
});

test("buildConfigOptionUpdateNotification creates correct notification", () => {
  const notification = buildConfigOptionUpdateNotification("ses_notify_test", true);

  assert.equal(notification.method, "session/update");
  assert.equal(notification.params.sessionId, "ses_notify_test");
  assert.equal(notification.params.update.sessionUpdate, "config_option_update");

  const configOptions = notification.params.update.configOptions;
  assert.equal(configOptions.length, 1);
  assert.equal(configOptions[0].id, YOLO_CONFIG_ID);
  assert.equal(configOptions[0].type, "select");
  assert.equal(configOptions[0].currentValue, "yolo");
  assert.equal(configOptions[0].name, "Auto Approve");
  assert.equal(configOptions[0].options.length, 2);
});
