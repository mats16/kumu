#!/usr/bin/env node
import { runEntry } from "./entry.ts";

export const main: typeof import("./dispatch.ts").main = async (...args) => (await import("./dispatch.ts")).main(...args);

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) runEntry("kumu");
