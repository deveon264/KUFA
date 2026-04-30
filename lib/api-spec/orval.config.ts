import { defineConfig, InputTransformerFn } from "orval";
import path from "path";

const root = path.resolve(__dirname, "..", "..");
const apiClientReactSrc = path.resolve(root, "lib", "api-client-react", "src");
const apiZodSrc = path.resolve(root, "lib", "api-zod", "src");

// Our exports make assumptions about the title of the API being "Api" (i.e. generated output is `api.ts`).
const titleTransformer: InputTransformerFn = (config) => {
  config.info ??= {};
  config.info.title = "Api";

  return config;
};

export default defineConfig({
  "api-client-react": {
    input: {
      target: "./openapi.yaml",
      override: {
        transformer: titleTransformer,
      },
    },
    output: {
      workspace: apiClientReactSrc,
      target: "generated",
      client: "react-query",
      mode: "split",
      baseUrl: "/api",
      // `clean: false` so orval overwrites files in place rather than
      // wiping `generated/` first. `codegen-stable` and `typecheck` run as
      // independent validations in parallel against the same working tree;
      // a brief wipe window from `clean: true` was racing with `tsc --build`
      // and producing TS2307 "Cannot find module './generated/api'" errors.
      // Trade-off: if a schema/endpoint is removed from openapi.yaml, the
      // corresponding generated file becomes an orphan and must be deleted
      // manually before re-running codegen.
      clean: false,
      prettier: true,
      override: {
        fetch: {
          includeHttpResponseReturnType: false,
        },
        mutator: {
          path: path.resolve(apiClientReactSrc, "custom-fetch.ts"),
          name: "customFetch",
        },
        // Pin the React Query version so codegen output is stable. Without
        // this, orval inspects `lib/api-spec/package.json` to guess which
        // @tanstack/react-query major is in use; that file does not depend on
        // react-query, so the guess silently flips between v4 and v5 styles
        // (e.g. `Partial<UseQueryOptions<...>>` vs `UseQueryOptions<...>`),
        // which breaks every `useGet*` callsite in `artifacts/mobile`. Forcing
        // v5 here means generated hook options use `Partial<UseQueryOptions>`
        // so callers don't need to pass `queryKey` (the hook fills it in via
        // `getXxxQueryOptions`).
        query: {
          version: 5,
        },
      },
    },
  },
  zod: {
    input: {
      target: "./openapi.yaml",
      override: {
        transformer: titleTransformer,
      },
    },
    output: {
      workspace: apiZodSrc,
      client: "zod",
      target: "generated",
      schemas: { path: "generated/types", type: "typescript" },
      mode: "split",
      // See `clean: false` rationale on the api-client-react block above.
      clean: false,
      prettier: true,
      override: {
        zod: {
          coerce: {
            query: ['boolean', 'number', 'string'],
            param: ['boolean', 'number', 'string'],
          },
        },
        useDates: true,
      },
    },
  },
});
