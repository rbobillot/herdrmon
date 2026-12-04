#!/usr/bin/env node
// Backward-compatible Cursor entrypoint for tools/subagents-hook.mjs.
import { runSubagentsHook } from "./subagents-hook.mjs";

await runSubagentsHook();
