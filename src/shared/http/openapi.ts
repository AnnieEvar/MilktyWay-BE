import { z } from "zod";

export type ApiSchema = Record<string, unknown>;

export function jsonSchema(schema: z.ZodType, io: "input" | "output" = "output") {
  const result = z.toJSONSchema(schema, { io });
  delete result.$schema;
  return result;
}

export const schemaRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });

export function dataResponse(schema: ApiSchema, paginated = false): ApiSchema {
  return {
    type: "object",
    required: paginated ? ["data", "meta"] : ["data"],
    properties: {
      data: paginated ? { type: "array", items: schema } : schema,
      ...(paginated ? { meta: schemaRef("Pagination") } : {}),
    },
  };
}

export function operation(
  tag: string,
  operationId: string,
  summary: string,
  options: {
    description?: string;
    body?: z.ZodType;
    query?: z.ZodType;
    id?: boolean;
    browser?: boolean;
    public?: boolean;
    status?: number;
    response?: ApiSchema;
    parameters?: ApiSchema[];
    security?: ApiSchema[];
  } = {},
) {
  const query = options.query ? jsonSchema(options.query, "input") : undefined;
  const parameters = [
    ...(options.id
      ? [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }]
      : []),
    ...Object.entries(query?.properties ?? {}).map(([name, schema]) => ({
      name,
      in: "query",
      required: query?.required?.includes(name) ?? false,
      schema,
    })),
    ...(options.browser ? [{ $ref: "#/components/parameters/RequestedWith" }] : []),
    ...(options.parameters ?? []),
  ];
  const status = options.status ?? 200;
  return {
    tags: [tag],
    operationId,
    summary,
    ...(options.description ? { description: options.description } : {}),
    security: options.security ?? (options.public ? [] : [{ bearerAuth: [] }]),
    ...(parameters.length ? { parameters } : {}),
    ...(options.body
      ? {
          requestBody: {
            required: true,
            content: { "application/json": { schema: jsonSchema(options.body, "input") } },
          },
        }
      : {}),
    responses: {
      [status]: {
        description: status === 204 ? "Completed without a response body." : "Successful response.",
        ...(status !== 204 && options.response
          ? { content: { "application/json": { schema: options.response } } }
          : {}),
      },
      default: { $ref: "#/components/responses/ApiError" },
    },
  };
}
