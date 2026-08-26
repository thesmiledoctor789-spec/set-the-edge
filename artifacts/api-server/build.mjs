import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import esbuildPluginPino from "esbuild-plugin-pino";
import { rm, copyFile, cp } from "node:fs/promises";

// Plugins (e.g. 'esbuild-plugin-pino') may use `require` to resolve dependencies
globalThis.require = createRequire(import.meta.url);

const artifactDir = path.dirname(fileURLToPath(import.meta.url));

async function buildAll() {
  const distDir = path.resolve(artifactDir, "dist");
  await rm(distDir, { recursive: true, force: true });

  await esbuild({
    entryPoints: {
      index: path.resolve(artifactDir, "src/index.ts"),
      weeklyRefreshJob: path.resolve(
        artifactDir,
        "src/weeklyRefreshJob.ts",
      ),
    },
    platform: "node",
    bundle: true,
    format: "esm",
    outdir: distDir,
    outExtension: { ".js": ".mjs" },
    logLevel: "info",
    // Some packages may not be bundleable, so we externalize them, we can add more here as needed.
    // Some of the packages below may not be imported or installed, but we're adding them in case they are in the future.
    // Examples of unbundleable packages:
    // - uses native modules and loads them dynamically (e.g. sharp)
    // - use path traversal to read files (e.g. @google-cloud/secret-manager loads sibling .proto files)
    external: [
      "*.node",
      "sharp",
      "better-sqlite3",
      "sqlite3",
      "canvas",
      "bcrypt",
      "argon2",
      "fsevents",
      "re2",
      "farmhash",
      "xxhash-addon",
      "bufferutil",
      "utf-8-validate",
      "ssh2",
      "cpu-features",
      "dtrace-provider",
      "isolated-vm",
      "lightningcss",
      "pg-native",
      "oracledb",
      "mongodb-client-encryption",
      "nodemailer",
      "handlebars",
      "knex",
      "typeorm",
      "protobufjs",
      "onnxruntime-node",
      "@tensorflow/*",
      "@prisma/client",
      "@mikro-orm/*",
      "@grpc/*",
      "@swc/*",
      "@aws-sdk/*",
      "@azure/*",
      "@opentelemetry/*",
      "@google-cloud/*",
      "@google/*",
      "googleapis",
      "firebase-admin",
      "@parcel/watcher",
      "@sentry/profiling-node",
      "@tree-sitter/*",
      "aws-sdk",
      "classic-level",
      "dd-trace",
      "ffi-napi",
      "grpc",
      "hiredis",
      "kerberos",
      "leveldown",
      "miniflare",
      "mysql2",
      "newrelic",
      "odbc",
      "piscina",
      "realm",
      "ref-napi",
      "rocksdb",
      "sass-embedded",
      "sequelize",
      "serialport",
      "snappy",
      "tinypool",
      "usb",
      "workerd",
      "wrangler",
      "zeromq",
      "zeromq-prebuilt",
      "playwright",
      "puppeteer",
      "puppeteer-core",
      "electron",
    ],
    loader: { ".json": "json" },
    sourcemap: "linked",
    plugins: [
      // pino relies on workers to handle logging, instead of externalizing it we use a plugin to handle it
      esbuildPluginPino({ transports: ["pino-pretty"] })
    ],
    // Make sure packages that are cjs only (e.g. express) but are bundled continue to work in our esm output file
    banner: {
      js: `import { createRequire as __bannerCrReq } from 'node:module';
import __bannerPath from 'node:path';
import __bannerUrl from 'node:url';

globalThis.require = __bannerCrReq(import.meta.url);
globalThis.__filename = __bannerUrl.fileURLToPath(import.meta.url);
globalThis.__dirname = __bannerPath.dirname(globalThis.__filename);
    `,
    },
  });
}

async function copyDataFiles() {
  // Copy large JSON data files to dist/ (not bundled — too large to inline)
  const dataFiles = [
    { name: "bbmAdvanceData.json", srcDir: "src/lib" },
    { name: "bbmRealData.json", srcDir: "src/lib" },
    { name: "bbmData_BBM2.json", srcDir: "src/lib" },
    { name: "bbmData_BBM3.json", srcDir: "src/lib" },
    { name: "bbmData_BBM4.json", srcDir: "src/lib" },
    { name: "bbmData_BBM5.json", srcDir: "src/lib" },
    { name: "bbmFilterData_BBM2.json", srcDir: "src/lib" },
    { name: "bbmFilterData_BBM3.json", srcDir: "src/lib" },
    { name: "bbmFilterData_BBM4.json", srcDir: "src/lib" },
    { name: "bbmFilterData_BBM5.json", srcDir: "src/lib" },
    { name: "adp2025.json", srcDir: "src/data" },
    { name: "players2025.json", srcDir: "src/data" },
  ];

  for (const { name: file, srcDir } of dataFiles) {
    const src = path.resolve(artifactDir, srcDir, file);
    const dest = path.resolve(artifactDir, "dist", file);
    try {
      await copyFile(src, dest);
      console.log(`✓ Copied ${file} to dist/`);
    } catch {
      // File may not exist (optional data files) — skip silently
    }
  }
}

async function copyStripeMigrations() {
  // stripe-replit-sync is bundled into dist/index.mjs, so at runtime its
  // runMigrations() resolves `./migrations` relative to dist/. Without this
  // copy, migrations are silently skipped ("directory not found") and the
  // stripe schema stays empty in production.
  const require2 = createRequire(import.meta.url);
  const pkgEntry = require2.resolve("stripe-replit-sync");
  const migrationsSrc = path.resolve(path.dirname(pkgEntry), "migrations");
  const migrationsDest = path.resolve(artifactDir, "dist", "migrations");
  await cp(migrationsSrc, migrationsDest, { recursive: true });
  console.log("✓ Copied stripe-replit-sync migrations to dist/migrations");
}

buildAll().then(copyDataFiles).then(copyStripeMigrations).catch((err) => {
  console.error(err);
  process.exit(1);
});
