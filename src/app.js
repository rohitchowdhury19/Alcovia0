const express = require("express");
const { createStore } = require("./store");
const { authenticateCaller, err } = require("./auth");
const { TOOL_DEFINITIONS } = require("./tools/definitions");
const { TOOL_HANDLERS } = require("./tools/handlers");

function createApp(storeOptions = {}) {
  const store = createStore(storeOptions);
  const app = express();

  app.use(express.json({ limit: "256kb" }));

  // Handle malformed JSON request bodies cleanly with the standard error envelope.
  app.use((error, _req, res, next) => {
    if (error && error.type === "entity.parse.failed") {
      return res.status(400).json(err("invalid_request", "Malformed JSON request body."));
    }
    return next(error);
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, data: { status: "ok", now: store.getState().meta.now } });
  });

  app.get("/tools", (_req, res) => {
    res.json({ tools: TOOL_DEFINITIONS });
  });

  app.post("/reset", (_req, res) => {
    store.reset();
    res.json({ ok: true, data: { reset: true } });
  });

  app.post("/tools/:toolName", (req, res) => {
    const { toolName } = req.params;
    const handler = TOOL_HANDLERS[toolName];
    if (!handler) {
      return res.status(404).json(err("not_found", `Unknown tool '${toolName}'.`));
    }

    const state = store.getState();
    const auth = authenticateCaller(state, req.body);
    if (!auth.ok) {
      return res.json(auth);
    }

    const args = req.body.args === undefined ? {} : req.body.args;
    const result = handler(state, auth.caller, args, store);
    return res.json(result);
  });

  app.use((_req, res) => {
    res.status(404).json(err("not_found", "Endpoint not found."));
  });

  app.use((error, _req, res, _next) => {
    console.error("Unhandled server error:", error);
    res.status(500).json(err("invalid_request", "Internal server error."));
  });

  return { app, store };
}

module.exports = { createApp };
