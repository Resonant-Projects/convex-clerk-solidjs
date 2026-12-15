import { appendFileSync } from "node:fs";
import manifest from "../package.json";

export function releaseChannel(tag: string, version: string) {
  if (tag !== `v${version}`) {
    throw new Error(`Tag ${tag} does not match package version ${version}`);
  }
  const match = /^(\d+)\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.exec(version);
  if (!match) throw new Error(`Invalid release version: ${version}`);

  const prerelease = Boolean(match[2]);
  const maintenance = match[1] === "1" && version !== "1.0.0";
  return {
    distTag: prerelease ? "next" : maintenance ? "v1-latest" : "latest",
    prerelease,
    makeLatest: !prerelease && !maintenance,
  };
}

if (import.meta.main) {
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error("GITHUB_OUTPUT is required");
  const channel = releaseChannel(
    process.env.GITHUB_REF_NAME ?? "",
    manifest.version,
  );
  if (channel.distTag !== "latest") {
    const response = await fetch(
      `https://registry.npmjs.org/${manifest.name}/latest`,
    );
    const stable = response.ok ? (await response.json()).version : undefined;
    if (typeof stable !== "string" || !/^\d+\.\d+\.\d+$/.test(stable)) {
      throw new Error("Publish a stable version to npm latest first");
    }
  }
  for (const [key, value] of Object.entries(channel)) {
    appendFileSync(output, `${key}=${value}\n`);
  }
}
