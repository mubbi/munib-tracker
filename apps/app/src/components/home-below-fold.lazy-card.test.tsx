import type { ComponentType } from "react";

import { isolateWithSharedReact } from "@/test-support/isolate";

type LazyFactory = () => Promise<{ default: ComponentType }>;

function LazyStub() {
  return null;
}

/**
 * Outside Jest the knowledge flash card is code-split behind `retryableLazy`
 * (so the TV home never pulls the Qur'an/hadith corpora). Under Jest the module
 * swaps in a plain `require`, so load it once with a non-test `NODE_ENV` to pin
 * the production wiring.
 */
describe("HomeBelowFold knowledge card (non-test build)", () => {
  const realNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = realNodeEnv;
  });

  it("code-splits the knowledge flash card behind retryableLazy", async () => {
    const lazyFactories: LazyFactory[] = [];
    const { cardFactories } = isolateWithSharedReact(() => {
      jest.doMock("@/lib/retryable-lazy", () => ({
        ...jest.requireActual("@/lib/retryable-lazy"),
        retryableLazy: (factory: LazyFactory) => {
          lazyFactories.push(factory);
          return LazyStub;
        },
      }));
      process.env.NODE_ENV = "production";
      require("@/components/home-below-fold");
      process.env.NODE_ENV = realNodeEnv;
      // Other lazily loaded components in the import graph register their own factories.
      const matching = lazyFactories.filter((factory) =>
        String(factory).includes("knowledge-flash-card"),
      );
      return { cardFactories: matching };
    });

    expect(cardFactories).toHaveLength(1);
    // The rewritten dynamic import resolves after the isolated registry closes, i.e. from this file's registry.
    const { KnowledgeFlashCard } =
      require("@/components/knowledge-flash-card") as typeof import("@/components/knowledge-flash-card");
    await expect(cardFactories[0]?.()).resolves.toEqual({ default: KnowledgeFlashCard });
  });
});
