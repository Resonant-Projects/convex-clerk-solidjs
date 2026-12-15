import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import manifest from "../package.json";

const root = resolve(import.meta.dir, "..");
const scratch = await mkdtemp(join(tmpdir(), "convex-solidjs-consumer-"));
const tarball = process.argv[2]
  ? resolve(process.argv[2])
  : join(scratch, "convex-solidjs.tgz");

function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(args, {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (!result.success) throw new Error(`Failed: ${args.join(" ")}`);
}

try {
  if (!process.argv[2]) {
    run(root, "bun", "pm", "pack", "--ignore-scripts", "--filename", tarball);
  }

  const clerk = process.env.CLERK_SOLIDJS_PACKAGE;
  const cases = [
    { fixture: "core", optional: [] },
    {
      fixture: "adapters",
      optional: ["@solidjs/router", "@workos-inc/authkit-js"] as const,
    },
  ];
  for (const { fixture, optional } of cases) {
    const cwd = join(scratch, fixture);
    await mkdir(cwd);
    await copyFile(
      join(import.meta.dir, "packed-consumer", `${fixture}.tsx`),
      join(cwd, "app.test.tsx"),
    );
    await writeFile(
      join(cwd, "package.json"),
      JSON.stringify({
        type: "module",
        dependencies: {
          [manifest.name]: `file:${tarball}`,
          convex: manifest.devDependencies.convex,
          "solid-js": manifest.devDependencies["solid-js"],
          "@solidjs/web": manifest.devDependencies["@solidjs/web"],
          ...(fixture === "adapters"
            ? {
                "@resonant-projects/clerk-solidjs": clerk
                  ? `file:${resolve(clerk)}`
                  : manifest.peerDependencies[
                      "@resonant-projects/clerk-solidjs"
                    ],
              }
            : {}),
          ...Object.fromEntries(
            optional.map(name => [name, manifest.devDependencies[name]]),
          ),
          "@happy-dom/global-registrator": "21.0.4",
        },
      }),
    );
    await writeFile(
      join(cwd, "dom.ts"),
      "import '@happy-dom/global-registrator/register.js';\n",
    );
    run(cwd, "bun", "install", "--ignore-scripts");
    run(
      cwd,
      join(root, "node_modules/.bin/tsc"),
      "--noEmit",
      "--strict",
      "--skipLibCheck",
      "--target",
      "esnext",
      "--module",
      "esnext",
      "--moduleResolution",
      "bundler",
      "--jsx",
      "preserve",
      "--jsxImportSource",
      "@solidjs/web",
      "--types",
      "bun",
      "--typeRoots",
      join(root, "node_modules/@types"),
      "app.test.tsx",
    );

    for (const extension of ["js", "jsx"]) {
      run(
        cwd,
        "env",
        `PACKED_ENTRY_EXTENSION=${extension}`,
        "bun",
        "test",
        "--conditions",
        "browser",
        "--conditions",
        "development",
        ...(extension === "jsx" ? ["--conditions", "solid"] : []),
        "--preload",
        "./dom.ts",
        "--preload",
        join(root, "tests/setup/solid-jsx.ts"),
        "app.test.tsx",
      );
    }
    console.log(
      `Packed ${fixture} consumer passed types, compiled JavaScript and JSX.`,
    );
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
