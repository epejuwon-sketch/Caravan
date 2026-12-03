import packageJson from "../../package.json";
import { getEnv } from "@/modules/config/env";

export const APP_NAME = "CARAVAN";
export const APP_VERSION: string = packageJson.version;
export const APP_COMMIT: string = getEnv("APP_COMMIT_SHA")?.trim() || "unknown";

export function runtimeEnvironment(): string {
  return getEnv("NODE_ENV") ?? "development";
}
