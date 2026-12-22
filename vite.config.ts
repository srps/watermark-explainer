import { defineConfig, type Connect, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { Readable } from "node:stream";
import { createLiveWriter } from "./server/live.ts";

// Browsers only allow the WebAssembly threads the model uses on pages served
// with these headers. vercel.json sets the same two in production.
const headers = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp"
};

/** Answers /api/write locally, as Vercel does with api/write.ts. */
function liveWriter(): Plugin {
  const serve = ({ middlewares, httpServer }: { middlewares: Connect.Server; httpServer: { once(event: "close", stop: () => void): unknown } | null }) => {
    const writer = createLiveWriter();
    httpServer?.once("close", writer.stop);
    process.once("exit", writer.stop);
    middlewares.use("/api/write", async (incoming, outgoing) => {
      const left = new AbortController();
      outgoing.once("close", () => left.abort());
      const { method = "GET" } = incoming;
      const response = await writer.handle(new Request("http://localhost/api/write", {
        method,
        headers: Object.entries(incoming.headers).flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : [])) as [string, string][],
        signal: left.signal,
        ...(method === "POST" ? { body: Readable.toWeb(incoming) as ReadableStream, duplex: "half" } : {})
      }));
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body as never).on("error", () => outgoing.destroy()).pipe(outgoing);
      else outgoing.end();
    });
  };
  return { name: "live-writer", configureServer: serve, configurePreviewServer: serve };
}

export default defineConfig({
  plugins: [tailwindcss(), preact(), liveWriter()],
  server: { headers },
  preview: { headers }
});
