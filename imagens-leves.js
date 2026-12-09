"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

function imagensLeves(publicDir, cacheControl) {
  const root = path.join(publicDir, "_leve");
  const available = new Map();

  function indexImages(dir, prefix = "") {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix + item.name;
      if (item.isDirectory()) indexImages(path.join(dir, item.name), relative + "/");
      else if (item.isFile() && item.name.endsWith(".webp")) {
        const version = createHash("sha256").update(fs.readFileSync(path.join(dir, item.name))).digest("hex").slice(0, 12);
        const url = relative.split("/").map(encodeURIComponent).join("/");
        available.set(relative, `/_leve/${url}?v=${version}`);
      }
    }
  }
  if (fs.existsSync(root)) indexImages(root);

  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();

    let original;
    try { original = decodeURIComponent(req.path.slice(1)); }
    catch { return next(); }

    const variantURL = available.get(original + ".webp");
    if (!variantURL) return next();

    res.vary("Accept");
    // O CDN usa a URL como chave. Só a URL exclusiva do WebP pode entrar no cache público.
    if (/\bimage\/webp\b/i.test(req.get("Accept") || "") && req.accepts("image/webp")) {
      return res.set("Cache-Control", "private, max-age=3600").redirect(302, variantURL);
    }

    const policy = cacheControl(original) || "public, no-cache";
    res.set("Cache-Control", policy.replace(/^public\b/, "private"));
    return res.sendFile(original, { root: publicDir, cacheControl: false });
  };
}

module.exports = { imagensLeves };
