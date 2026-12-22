import type { InferenceBackend, LoadedModel, ModelRegistry, ModelTier, Tensor } from "@tilawa/core";

import { PracticeError } from "../error-codes";
import type { OrtNamespace } from "./types";

type OrtSession = Awaited<ReturnType<OrtNamespace["InferenceSession"]["create"]>>;

/**
 * `@tilawa/core`'s `InferenceBackend` over an ORT session the app created itself
 * (`EnginePlatform.createSession`: the shared, warmed session from
 * `lib/speech/session-cache`, with the app's own session options). Same tensor
 * conversion as upstream `ortBackend`, which would open a second session from the
 * file instead.
 *
 * `release()` is a no-op: the engine adapter owns the session's lease and gives it
 * back in `dispose()`. (`createEngine` never releases a model it was given.)
 */
export function sessionBackend(
  ort: OrtNamespace,
  session: OrtSession,
  name: string,
): InferenceBackend {
  return {
    name,
    async run(feeds) {
      const input: Record<string, unknown> = {};
      for (const [key, t] of Object.entries(feeds))
        input[key] = new ort.Tensor(t.type, t.data, t.dims);
      const out = await session.run(input);
      const result: Record<string, Tensor> = {};
      for (const [key, t] of Object.entries(out)) {
        result[key] = {
          type: (t as { type?: string }).type === "int64" ? "int64" : "float32",
          data: t.data as Tensor["data"],
          dims: t.dims,
        };
      }
      return result;
    },
    async release() {},
  };
}

/**
 * The registry tier for `tierId`, checked against the app's pin: the model the
 * store verified must be the one this `@tilawa/core` build describes (graph inputs,
 * states, supported error classes). A mismatch means the catalog and the package
 * drifted apart — never run a model with another model's manifest.
 */
export function pinnedTier(
  registry: ModelRegistry,
  tierId: string,
  pinnedSha256: string,
): ModelTier {
  const tier = registry.tiers.find((t) => t.id === tierId);
  if (!tier || tier.sha256 !== pinnedSha256 || tier.manifest.sha256 !== pinnedSha256) {
    throw new PracticeError(
      "engine-init-failed",
      `@tilawa/core registry has no ${tierId} with the pinned sha256`,
    );
  }
  return tier;
}

export function loadedModel(tier: ModelTier, backend: InferenceBackend): LoadedModel {
  return { manifest: tier.manifest, backend, supported: tier.supported };
}
