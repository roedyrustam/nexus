/**
 * Lightweight runtime JSON-Schema-subset validator adapted from roedyrustam/osmium.
 * Validates required fields, primitive types, enums, arrays, numeric bounds, and nested objects.
 */
export interface JsonSchemaNode {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object' | 'null';
  enum?: readonly unknown[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  items?: JsonSchemaNode;
  required?: readonly string[];
  properties?: Record<string, JsonSchemaNode>;
  additionalProperties?: boolean;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function matchesType(value: unknown, expectedType: JsonSchemaNode['type']): boolean {
  switch (expectedType) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isPlainObject(value);
    case 'null':
      return value === null;
    default:
      return true;
  }
}

function validateNode(
  value: unknown,
  schema: JsonSchemaNode,
  pathLabel: string,
  errors: string[],
): void {
  if (schema.type && !matchesType(value, schema.type)) {
    errors.push(`${pathLabel} must be of type ${schema.type}`);
    return;
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(`${pathLabel} must be one of: ${schema.enum.join(', ')}`);
  }

  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      errors.push(`${pathLabel} must have length >= ${schema.minLength}`);
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      errors.push(`${pathLabel} must have length <= ${schema.maxLength}`);
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      errors.push(`${pathLabel} must be >= ${schema.minimum}`);
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      errors.push(`${pathLabel} must be <= ${schema.maximum}`);
    }
  }

  if (schema.type === 'array' && Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      errors.push(`${pathLabel} must contain at least ${schema.minItems} item(s)`);
    }
    if (schema.items) {
      value.forEach((item, index) =>
        validateNode(item, schema.items as JsonSchemaNode, `${pathLabel}[${index}]`, errors),
      );
    }
    return;
  }

  if (isPlainObject(value)) {
    const properties = isPlainObject(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const requiredKey of schema.required) {
        if (!(requiredKey in value) || value[requiredKey] === undefined) {
          const field = pathLabel === 'arguments' ? requiredKey : `${pathLabel}.${requiredKey}`;
          errors.push(`Missing required argument '${field}'`);
        }
      }
    }

    for (const [key, propValue] of Object.entries(value)) {
      if (propValue === undefined) continue;
      if (key in properties) {
        validateNode(
          propValue,
          properties[key] as JsonSchemaNode,
          pathLabel === 'arguments' ? key : `${pathLabel}.${key}`,
          errors,
        );
      } else if (schema.additionalProperties === false) {
        const field = pathLabel === 'arguments' ? key : `${pathLabel}.${key}`;
        errors.push(`Unexpected argument '${field}'`);
      }
    }
  }
}

export function validateToolArguments(args: unknown, schema: JsonSchemaNode): ValidationResult {
  const errors: string[] = [];
  validateNode(args ?? {}, schema, 'arguments', errors);
  return { valid: errors.length === 0, errors };
}
