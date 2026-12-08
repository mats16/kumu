#!/usr/bin/env node
import { KumuError } from "@kumu/core/errors";
import { ApiError } from "@kumu/google";
import { main } from "./docs.ts";
main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
  console.error(error instanceof KumuError || error instanceof ApiError ? error.message : error);
  process.exitCode = 2;
});
