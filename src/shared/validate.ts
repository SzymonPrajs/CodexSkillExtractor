import AjvModule from "ajv";
import addFormatsModule from "ajv-formats";
import type { ValidateFunction } from "ajv";
import type { TSchema } from "@sinclair/typebox";

const ajv = new AjvModule.default({ allErrors: true });
addFormatsModule.default(ajv);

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
