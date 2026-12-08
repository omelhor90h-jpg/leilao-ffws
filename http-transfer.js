const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

function responseBody(req, res, entry) {
  res.vary("Accept-Encoding");
  const encoding = req.acceptsEncodings("br", "gzip", "identity");
  if (!encoding) return res.sendStatus(406);
  if (encoding === "identity" || entry.body.length < 1024) return res.send(entry.body);
  if (!entry[encoding]) {
    entry[encoding] = encoding === "br"
      ? zlib.brotliCompressSync(entry.body, {params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4}})
      : zlib.gzipSync(entry.body);
  }
  return res.set("Content-Encoding", encoding).send(entry[encoding]);
}

function publicText(directory) {
  const cache = new Map();
  return (req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method) || req.headers.range) return next();
    const name = req.path === "/" ? "index.html" : req.path.slice(1);
    if (!/^[\w.-]+\.(html|css|js|json)$/.test(name)) return next();
    const file = path.join(directory, name);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) return next();
      let entry = cache.get(name);
      if (!entry || entry.mtime !== stat.mtimeMs || entry.size !== stat.size) {
        entry = {body:fs.readFileSync(file), mtime:stat.mtimeMs, size:stat.size};
        cache.set(name, entry);
      }
      res.type(path.extname(file)).set("Cache-Control", "no-cache");
      return responseBody(req, res, entry);
    } catch (error) {
      return error.code === "ENOENT" ? next() : next(error);
    }
  };
}

module.exports = { publicText, responseBody };
