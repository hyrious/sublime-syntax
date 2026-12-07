import { execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

export const PACKAGES_CACHE_DIR = resolve(".cache/sublimehq-packages");

export function ensurePackagesCache(refresh = false): string {
  if (refresh && existsSync(PACKAGES_CACHE_DIR)) {
    rmSync(PACKAGES_CACHE_DIR, { recursive: true, force: true });
  }
  if (existsSync(join(PACKAGES_CACHE_DIR, "Go/Go.sublime-syntax"))) {
    console.log(`Using cached sublimehq/Packages at ${PACKAGES_CACHE_DIR}`);
    return PACKAGES_CACHE_DIR;
  }

  mkdirSync(PACKAGES_CACHE_DIR, { recursive: true });
  console.log("Fetching sublimehq/Packages (shallow tarball) into .cache/sublimehq-packages...");
  const t0 = performance.now();
  try {
    execSync(
      `curl -fsSL https://codeload.github.com/sublimehq/Packages/tar.gz/refs/heads/master | tar -xz --strip-components=1 -C "${PACKAGES_CACHE_DIR}"`,
      { stdio: "inherit" },
    );
  } catch {
    console.log("Tarball download failed, falling back to git clone --depth=1...");
    rmSync(PACKAGES_CACHE_DIR, { recursive: true, force: true });
    execSync(
      `git clone --depth=1 https://github.com/sublimehq/Packages.git "${PACKAGES_CACHE_DIR}"`,
      { stdio: "inherit" },
    );
  }
  console.log(`Fetched sublimehq/Packages in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  return PACKAGES_CACHE_DIR;
}
