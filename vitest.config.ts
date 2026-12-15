import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { AZURITE_ENV, TEST_DATABASE_URL } from "./tests/test-db";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

export default defineConfig({
  test: {
    // Design §13: 90% branch coverage for the domain rules and the AI validator (`npm run test:coverage`, run in CI).
    coverage: {
      provider: "v8",
      include: ["src/server/domain/**", "src/server/ai/validate.ts"],
      thresholds: { "src/server/domain/**": { branches: 90 }, "src/server/ai/validate.ts": { branches: 90 } },
    },
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["tests/unit/**/*.test.ts", "spikes/**/*.test.ts"] } },
      {
        resolve: { alias },
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: ["tests/integration/setup.ts"],
          setupFiles: ["tests/integration/one-query-at-a-time.ts"],
          env: {
            DATABASE_URL: TEST_DATABASE_URL,
            APP_ORIGIN: "http://localhost:3100",
            BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-00",
            DATA_ENCRYPTION_KEY: "dGVzdC1rZXktdGVzdC1rZXktdGVzdC1rZXktMzJiISE=",
            ...AZURITE_ENV,
          },
          fileParallelism: false,
          testTimeout: 15_000, // a busy CI machine is 3 to 4 times slower; a real hang still fails
        },
      },
    ],
  },
});
