import { invoke } from "@tauri-apps/api/core";
import type { BuiltInAsset, BuiltInContent } from "../shared/builtInAssets";

export function listBuiltInAssets(): Promise<BuiltInAsset[]> {
  return invoke("list_built_in_assets");
}
export function readBuiltInAsset(key: string): Promise<BuiltInContent> {
  return invoke("read_built_in_asset", { key });
}
