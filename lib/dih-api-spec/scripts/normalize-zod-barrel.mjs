import { writeFile } from "node:fs/promises";

// Orval appends a wildcard types export to this barrel, which collides with
// GetCreatorParams: a path validator and a query type share that generated
// name. Export only domain input types here; frontend types have their own lib.
await writeFile(new URL("../../api-zod/src/index.ts", import.meta.url),
  'export * from "./generated/api";\nexport type { BetInput, BetUpdate, CreatorInput, LegInput, AuthUser, LivePickInput } from "./generated/types";\n');
