import type {
  FeatureAccessMap,
  PublicFeatureAccessMap,
} from "@workspace/access/features";

/** Hide retired products at the response boundary; preserve the internal map. */
export function publicFeatureAccess(
  features: FeatureAccessMap,
): PublicFeatureAccessMap {
  const { vegasValue: _retired, ...publicFeatures } = features;
  return publicFeatures;
}