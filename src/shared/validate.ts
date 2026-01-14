import { createRequire } from "node:module";
import type { ValidateFunction } from "ajv";
import { TSchema } from "@sinclair/typebox";

const require = createRequire(import.meta.url);
const Ajv = require("ajv");
const addFormats = require("ajv-formats");

const ajv = new Ajv({ allErrors: true });
addFormats(ajv);

export function getValidator(schema: TSchema): ValidateFunction {
  return ajv.compile(schema);
}

export function validateOrThrow(schema: TSchema, data: unknown, label: string): void {
  const validate = ajv.compile(schema);
  if (!validate(data)) {
    const message = ajv.errorsText(validate.errors);
    throw new Error(`${label} failed schema validation: ${message}`);
  }
}
