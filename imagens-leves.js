"use strict";

const fs = require("node:fs");
const path = require("node:path");

function imagensLeves(publicDir, cacheControl) {
  const root = path.join(publicDir, "_leve");
  const available = new Set();

  function indexImages(dir, prefix = "") {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix + item.name;
      if (item.isDirectory()) indexImages(path.join(dir, item.name), relative + "/");
      else if (item.isFile() && item.name.endsWith(".webp")) available.add(relative);
    }
  }
  if (fs.existsSync(root)) indexImages(root);

  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();

    let original;
    try { original = decodeURIComponent(req.path.slice(1)); }
    catch { return next(); }

    const variant = original + ".webp";
    if (!available.has(variant)) return next();

    res.vary("Accept");
    if (!/\bimage\/webp\b/i.test(req.get("Accept") || "") || !req.accepts("image/webp")) return next();

    res.type("image/webp").set("Cache-Control", cacheControl(original));
    return res.sendFile(variant, { root, cacheControl: false });
  };
}

module.exports = { imagensLeves };
