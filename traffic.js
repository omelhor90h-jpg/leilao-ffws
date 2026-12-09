"use strict";
const traffic = {};
const IMAGE_PATH_LIMIT = 512;
let imagePaths;
function reset() {
  imagePaths = new Map();
  Object.assign(traffic, {http:{}, socketEvents:{}, socketInBytes:0, connections:0, httpLimited:0, socketLimited:0, notModified:0});
}
reset();
function bytes(value, encoding) {
  return typeof value === "string" ? Buffer.byteLength(value, typeof encoding === "string" ? encoding : "utf8") : value?.byteLength || 0;
}
function record(map,key,n) {
  const entry = map[key] ||= {count:0,bytes:0};
  entry.count++; entry.bytes+=n;
}
function observeHttp(req,res,next) {
  const path=req.path;
  const category=/\.(webp|png|jpe?g|gif|svg)$/i.test(path) ? "images" : path==="/api/data" ? "catalog" : path==="/" || path.endsWith(".html") ? "html" : "other";
  let n=0;
  for(const method of ["write","end"]){
    const original=res[method];
    res[method]=function(chunk,encoding,...rest){
      n+=bytes(chunk,encoding);
      return original.call(this,chunk,encoding,...rest);
    };
  }
  res.once("close", () => {
    record(traffic.http, category, n);
    if (res.statusCode === 304) traffic.notModified++;
    if (category === "images" && n > 0 && /^image\//i.test(String(res.getHeader("content-type") || ""))) {
      const known = imagePaths.get(path);
      if (known) { known.count++; known.bytes += n; }
      else if (imagePaths.size < IMAGE_PATH_LIMIT && path.length <= 240) imagePaths.set(path, {count:1, bytes:n});
    }
  });
  next();
}
function observeEngine(conn) {
  traffic.connections++;
  conn.on("packet",packet=>{traffic.socketInBytes+=bytes(packet.data)});
  conn.on("packetCreate",packet=>{
    const data=packet.data;
    const match=typeof data==="string" && /^2\["([A-Za-z0-9_]{1,40})"/.exec(data.slice(0,64));
    record(traffic.socketEvents,match?match[1]:"protocol",bytes(data)+1);
  });
}
function reportTraffic(rooms,clients){
  const {rss,heapUsed}=process.memoryUsage();
  const topImages = [...imagePaths].sort((a,b) => b[1].bytes - a[1].bytes).slice(0,10)
    .map(([path, metrics]) => ({path, ...metrics}));
  console.log(JSON.stringify({event:"ffws_traffic",at:new Date().toISOString(),uptimeSec:Math.round(process.uptime()),rooms,clients,rss,heapUsed,...traffic,topImages}));
  reset();
}
module.exports={traffic,observeHttp,observeEngine,reportTraffic};
