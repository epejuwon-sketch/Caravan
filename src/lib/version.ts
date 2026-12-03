import packageJson from "../../package.json";

export const APP_NAME = "CARAVAN";
export const APP_VERSION: string = packageJson.version;
export const APP_COMMIT: string = process.env.APP_COMMIT_SHA?.trim() || "unknown";

export function runtimeEnvironment(): string {
  return process.env.NODE_ENV ?? "development";
}
