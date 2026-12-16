function parseRange(header, total) {
  if (!header || !header.startsWith("bytes=")) return null;
  const spec = header.slice(6).split(",")[0].trim();
  const dash = spec.indexOf("-");
  if (dash === -1) return null;
  const startRaw = spec.slice(0, dash).trim();
  const endRaw = spec.slice(dash + 1).trim();

  if (startRaw === "" && endRaw === "") return null;
  if (startRaw === "") {
    const suffix = Number.parseInt(endRaw, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    const start = Math.max(0, total - suffix);
    return { start, end: total - 1 };
  }

  const start = Number.parseInt(startRaw, 10);
  const end = endRaw === "" ? total - 1 : Number.parseInt(endRaw, 10);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
    return { invalid: true };
  }
  return { start, end: Math.min(end, total - 1) };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/video/")) {
      return env.ASSETS.fetch(request);
    }

    const upstream = await env.ASSETS.fetch(new Request(request.url, { method: "GET" }));
    if (upstream.status !== 200) {
      return upstream;
    }

    const buf = await upstream.arrayBuffer();
    const total = buf.byteLength;
    const headers = new Headers(upstream.headers);
    headers.set("Accept-Ranges", "bytes");
    headers.delete("Content-Encoding");

    if (request.method === "HEAD") {
      headers.set("Content-Length", String(total));
      return new Response(null, { status: 200, headers });
    }

    const rangeHeader = request.headers.get("Range");
    if (rangeHeader) {
      const parsed = parseRange(rangeHeader, total);
      if (parsed && parsed.invalid) {
        headers.set("Content-Range", `bytes */${total}`);
        headers.set("Content-Length", "0");
        return new Response(null, { status: 416, headers });
      }
      if (parsed) {
        const { start, end } = parsed;
        const slice = buf.slice(start, end + 1);
        headers.set("Content-Range", `bytes ${start}-${end}/${total}`);
        headers.set("Content-Length", String(slice.byteLength));
        return new Response(slice, { status: 206, headers });
      }
    }

    headers.set("Content-Length", String(total));
    return new Response(buf, { status: 200, headers });
  },
};
