import { mkdirSync } from "node:fs";
import { join } from "node:path";

/** Keep release reports in their usual place, or isolate a local test run. */
export function reportPath(filename: string) {
  const dir = process.env.REPORT_DIR ?? "reports";
  mkdirSync(dir, { recursive: true });
  return join(dir, filename);
}
