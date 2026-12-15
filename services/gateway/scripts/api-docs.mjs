// Builds docs/API.md and docs/openapi.json from the gateway's route files, so the docs list exactly
// the endpoints the code serves, with who may call them.
//   node scripts/api-docs.mjs          write the files
//   node scripts/api-docs.mjs --check  fail if they are out of date (CI)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const docsDir = path.join(root, "..", "..", "docs");
const app = fs.readFileSync(path.join(root, "src", "app.ts"), "utf8");

// app.use("/api/x", xRouter(deps)) -> mount path per router function; health is mounted at the root.
const mounts = new Map([["healthRouter", ""]]);
for (const m of app.matchAll(/app\.use\("([^"]+)",\s*(\w+)\(deps\)\)/g))
  mounts.set(m[2], m[1]);

const TITLES = {
  "": "Health",
  "/api/auth": "Auth",
  "/api/users": "Users and profile",
  "/api/areas": "Areas",
  "/api/scans": "Sorting Assistant (scans)",
  "/api/addresses": "Addresses",
  "/api/pickups": "Pickups and recurring schedules",
  "/api/routes": "Routes (planning and collection)",
  "/api/vehicles": "Vehicles",
  "/api/hubs": "Recycling hubs",
  "/api/rewards": "Rewards, wallet, leaderboard, challenges",
  "/api/admin/rewards": "Rewards administration",
  "/api/community": "Community: dumping reports and drives",
  "/api/notifications": "Notifications",
  "/api/dashboard": "Dashboards",
  "/api/analytics": "Analytics (admin)",
  "/api/files": "Files",
};

const roleText = (roles) =>
  roles === null ? "public" : roles.length ? roles.join(", ") : "signed in";

function parseRouter(file) {
  const src = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const fn = [...src.matchAll(/export function (\w+Router)\(/g)]
    .map((m) => m[1])
    .find((n) => mounts.has(n));
  // Router-wide guards: router.use(requireAuth(...), requireRole("a", ...))
  let base = null;
  const use = src.match(/router\.use\(([^;]*)\);/);
  if (use && /requireAuth/.test(use[1]))
    base = [
      ...(use[1].match(/requireRole\(([^)]*)\)/)?.[1].matchAll(/"(\w+)"/g) ??
        []),
    ].map((x) => x[1]);
  // Local guard arrays: const admin = [auth, requireRole("admin")]
  const aliases = new Map();
  for (const m of src.matchAll(
    /const (\w+) = (requireAuth\([^)]*\)|\[[^\]]*\]);/g,
  )) {
    aliases.set(
      m[1],
      /requireAuth|auth\b/.test(m[2])
        ? [...m[2].matchAll(/"(\w+)"/g)].map((x) => x[1])
        : null,
    );
  }
  const lines = src.split(/\r?\n/);
  const endpoints = [];
  lines.forEach((line, i) => {
    const m = line.match(
      /router\.(get|post|patch|put|delete)\("([^"]+)",?\s*(.*)$/,
    );
    if (!m) return;
    const args = m[3];
    let roles = base;
    for (const [name, r] of aliases)
      if (new RegExp(`(\\.\\.\\.)?\\b${name}\\b`).test(args))
        roles = r ?? roles;
    const inline = args.match(/requireRole\(([^)]*)\)/);
    if (inline) roles = [...inline[1].matchAll(/"(\w+)"/g)].map((x) => x[1]);
    if (roles === null && /\bauth\b|requireAuth\(/.test(args)) roles = [];
    // The JSDoc / line comment right above the handler, if any.
    let doc = "";
    for (let j = i - 1; j >= 0 && /^\s*(\/\*\*|\*|\/\/)/.test(lines[j]); j--) {
      doc =
        lines[j]
          .replace(/^\s*(\/\*\*|\*\/|\*|\/\/)\s?/, "")
          .replace(/\*\/\s*$/, "")
          .trim() +
        " " +
        doc;
    }
    endpoints.push({
      method: m[1].toUpperCase(),
      path: m[2],
      roles,
      doc: doc.trim().replace(/\s+/g, " "),
    });
  });
  return { fn, endpoints };
}

const groups = [];
for (const f of fs.readdirSync(path.join(root, "src", "routes")).sort()) {
  if (!f.endsWith(".ts")) continue;
  const { fn, endpoints } = parseRouter(path.join(root, "src", "routes", f));
  if (!fn || !mounts.has(fn) || !endpoints.length) continue;
  const mount = mounts.get(fn);
  groups.push({
    mount,
    title: TITLES[mount] ?? mount,
    file: `services/gateway/src/routes/${f}`,
    endpoints,
  });
}
groups.sort(
  (a, b) =>
    [...mounts.values()].indexOf(a.mount) -
    [...mounts.values()].indexOf(b.mount),
);

const total = groups.reduce((n, g) => n + g.endpoints.length, 0);
const full = (g, e) =>
  (g.mount + (e.path === "/" && g.mount ? "" : e.path)).replace(
    /\/\/+/g,
    "/",
  ) || "/";

let md = `# WasteWise gateway API

Generated from the route files by \`services/gateway/scripts/api-docs.mjs\` (do not edit by hand; CI fails if it is out of date).
Machine-readable version: [openapi.json](openapi.json). ${total} endpoints.

- Base URL: \`http://localhost:4000\` locally (or \`/api\` through the web app's proxy), the gateway's Render URL in production.
- Auth: \`Authorization: Bearer <token>\` from \`POST /api/auth/login\` or \`/register\`. "Who" is the role required; "signed in" means any role.
- Errors: \`{ "error": "message", "code"?: "machine_code" }\`; validation errors (400) add \`issues: [{ path, message }]\`.
- Limits: 300 requests a minute per IP on \`/api\`; sign-in and registration 20 per 15 minutes per IP. Uploads up to 5 MB (JPEG, PNG, WebP).
- Images stored on local disk (development) are served by \`GET /api/files/{key}?exp=&sig=\`: short-lived signed links that the API returns. In production they are Supabase Storage signed URLs.
- The classifier (\`POST /predict\`, \`GET /model-info\`) and route optimizer (\`POST /optimize\`) are internal services called only by the gateway, with the \`X-Service-Token\` header when \`SERVICE_TOKEN\` is set; see docs/ARCHITECTURE.md.
`;
for (const g of groups) {
  md += `\n## ${g.title}\n\nSource: \`${g.file}\`\n\n| Method | Path | Who | What it does |\n|---|---|---|---|\n`;
  for (const e of g.endpoints)
    md += `| ${e.method} | \`${full(g, e)}\` | ${roleText(e.roles)} | ${e.doc.replace(/\|/g, "\\|")} |\n`;
}

const openapi = {
  openapi: "3.1.0",
  info: {
    title: "WasteWise gateway API",
    version: "1.0.0",
    description:
      "Generated from the route files. Request and response bodies are validated with zod in the code; see docs/API.md.",
  },
  servers: [{ url: "http://localhost:4000" }],
  components: {
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
  },
  tags: groups.map((g) => ({ name: g.title })),
  paths: {},
};
for (const g of groups) {
  for (const e of g.endpoints) {
    const p = full(g, e).replace(/:(\w+)(\([^)]*\))?/g, "{$1}");
    const params = [...p.matchAll(/\{(\w+)\}/g)].map((x) => ({
      name: x[1],
      in: "path",
      required: true,
      schema: { type: "string" },
    }));
    (openapi.paths[p] ??= {})[e.method.toLowerCase()] = {
      tags: [g.title],
      summary: e.doc || `${e.method} ${p}`,
      ...(params.length ? { parameters: params } : {}),
      ...(e.roles === null
        ? {}
        : {
            security: [{ bearer: [] }],
            "x-roles": e.roles.length ? e.roles : ["any signed-in user"],
          }),
      responses: {
        200: { description: "OK" },
        400: { description: "Invalid request" },
        ...(e.roles === null
          ? {}
          : {
              401: { description: "Not signed in" },
              403: { description: "Role not allowed" },
            }),
      },
    };
  }
}

const outputs = [
  [path.join(docsDir, "API.md"), md],
  [path.join(docsDir, "openapi.json"), JSON.stringify(openapi, null, 2) + "\n"],
];
if (process.argv.includes("--check")) {
  const stale = outputs.filter(
    ([f, c]) =>
      !fs.existsSync(f) ||
      fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n") !== c,
  );
  if (stale.length) {
    console.error(
      `Out of date: ${stale.map(([f]) => path.relative(process.cwd(), f)).join(", ")}. Run: npm run docs:api`,
    );
    process.exit(1);
  }
  console.log(`API docs up to date (${total} endpoints).`);
} else {
  for (const [f, c] of outputs) fs.writeFileSync(f, c);
  console.log(`Wrote docs/API.md and docs/openapi.json (${total} endpoints).`);
}
