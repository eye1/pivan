/** Logical compiled-asset identities never confer filesystem access. */
export interface BuiltInAsset {
  key: string;
  category: "skill" | "prompt";
  relativePath: string;
}
export interface BuiltInContent {
  asset: BuiltInAsset;
  content: string;
}
