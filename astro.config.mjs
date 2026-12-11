import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import react from "@astrojs/react";

const base = process.env.BASE_PATH ?? "/";
// /catalog/ repeats the homepage and canonicalizes to /. Keep it crawlable, but
// out of the sitemap, including when BASE_PATH hosts the site under a prefix.
const catalogPath = `${base.replace(/\/$/, "")}/catalog/`;

// On Vercel, api/datasets.ts runs as a function behind a rewrite in
// vercel.json. `astro dev` has no functions, so mount the same handler there.
// Astro moves its trailing-slash guard to the front of the dev middleware
// stack once its setup finishes, which would 404 these slashless API paths,
// so a post-ordered Vite hook puts the handler in front after that. Builds
// are unaffected: the static output has no API.
function datasetsApiDev() {
  const mount = (server) => async (req, res, next) => {
    try {
      const { GET } = await server.ssrLoadModule("/api/datasets.ts");
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (name.startsWith(":") || value === undefined) continue;
        for (const item of [value].flat()) headers.append(name, item);
      }
      const aborted = new AbortController();
      res.on("close", () => {
        if (!res.writableFinished) aborted.abort();
      });
      const response = await GET(
        new Request(new URL(req.originalUrl ?? req.url, "http://localhost"), {
          method: req.method,
          headers,
          signal: aborted.signal,
        }),
      );
      res.statusCode = response.status;
      response.headers.forEach((value, name) => res.setHeader(name, value));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      next(error);
    }
  };
  return {
    name: "openattacks:datasets-api-dev",
    hooks: {
      "astro:config:setup": ({ command, updateConfig }) => {
        if (command !== "dev") return;
        updateConfig({
          vite: {
            plugins: [
              {
                name: "openattacks:datasets-api-dev",
                configureServer: {
                  order: "post",
                  handler: (server) => () => {
                    server.middlewares.stack.unshift({
                      route: "/api/datasets",
                      handle: mount(server),
                    });
                  },
                },
              },
            ],
          },
        });
      },
    },
  };
}

export default defineConfig({
  // Keep canonical, sitemap and export links on the public domain, including previews.
  // SITE_URL remains available for an explicitly configured alternate deployment.
  site: process.env.SITE_URL || "https://openattacks.ai",
  base,
  output: "static",
  trailingSlash: "always",
  integrations: [
    sitemap({
      filter: (page) => new URL(page).pathname !== catalogPath,
    }),
    react(),
    datasetsApiDev(),
  ],
  devToolbar: { enabled: false },
});
