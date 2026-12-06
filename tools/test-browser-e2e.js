const assert = require("assert");
const { spawn } = require("child_process");
const path = require("path");
const os = require("os");
const fs = require("fs");

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function cdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(String(data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const myId = ++id;
    pending.set(myId, { res, rej });
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result?.value;
  };
  return { ws, send, evalJs, events };
}

async function main() {
  const srv = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: "3002", FFWS_SANDBOX: "1", FFWS_DATA_DIR: "./var_test" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Server timeout")), 8000);
    srv.stdout.on("data", d => { if (String(d).includes("3002")) { clearTimeout(t); resolve(); } });
    srv.stderr.on("data", d => process.stderr.write(d));
  });

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ffws-edge-"));
  const edge = spawn(EDGE, [
    "--headless=new",
    "--no-sandbox",
    "--remote-debugging-port=9229",
    `--user-data-dir=${userDataDir}`,
    "about:blank"
  ], { stdio: "ignore" });

  try {
    let pages = null;
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch("http://127.0.0.1:9229/json/list");
        const list = await r.json();
        pages = list.filter(p => p.type === "page");
        if (pages.length) break;
      } catch {}
      await new Promise(r => setTimeout(r, 200));
    }
    assert(pages && pages.length, "Edge CDP did not start");
    const cdp = await cdpClient(pages[0].webSocketDebuggerUrl);
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Page.bringToFront");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.navigate", { url: "http://localhost:3002/" });
    await new Promise(r => setTimeout(r, 1500));

    const sbVisible = await cdp.evalJs(`(() => {
      const box = document.getElementById("sandboxBox");
      return box && !box.hidden;
    })()`);
    assert.strictEqual(sbVisible, true, "#sandboxBox must be visible in sandbox mode");

    await cdp.evalJs(`document.getElementById("sbPlay").click()`);
    await new Promise(r => setTimeout(r, 1200));

    const planCheck = await cdp.evalJs(`(() => {
      const ms = document.getElementById("mapstream") || document.querySelector(".ms-map");
      const head = document.querySelector(".ms-head")?.textContent || "";
      const bags = [...document.querySelectorAll(".ms-loot")];
      const bagTitles = bags.map(b => b.getAttribute("title") || "");
      const hasBagTip = !!document.querySelector(".ms-bag-tip");
      return { hasMap: !!ms, head, lootCount: bags.length, hasBagTip, withStats: bagTitles.filter(t => t.includes("WR")).length };
    })()`);
    console.log("Plan state:", planCheck);
    assert(planCheck.hasMap, "Mapstream must render in plan mode");
    assert(planCheck.lootCount > 0, "Random-weapon backpacks must render on map");
    assert.strictEqual(planCheck.hasBagTip, false, "Backpack loot preview tooltip must be removed");
    assert.strictEqual(planCheck.withStats, 0, "Backpacks must not spoil weapon contents on hover");

    // Click drop & rotation on the map, then click Pronto
    await cdp.evalJs(`(() => {
      const map = document.querySelector(".ms-map");
      const r = map.getBoundingClientRect();
      map.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: r.left + r.width * 0.45, clientY: r.top + r.height * 0.45 }));
      map.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: r.left + r.width * 0.52, clientY: r.top + r.height * 0.50 }));
    })()`);
    await new Promise(r => setTimeout(r, 400));
    await cdp.evalJs(`(() => {
      const btn = document.querySelector('[data-pick="ready"]');
      if (btn) btn.click();
    })()`);
    await new Promise(r => setTimeout(r, 1500));

    const liveCheck = await cdp.evalJs(`(() => {
      const head = document.querySelector(".ms-head")?.textContent || "";
      const dots = [...document.querySelectorAll(".ms-p")].map(el => ({
        x: parseFloat(el.dataset.x),
        y: parseFloat(el.dataset.y),
      }));
      const badDots = dots.filter(d => !Number.isFinite(d.x) || !Number.isFinite(d.y) || d.x < 0 || d.x > 100 || d.y < 0 || d.y > 100);
      const teams = document.querySelectorAll(".ms-team").length;
      const weps = document.querySelectorAll(".ms-pl .wep").length;
      const perf = !!document.getElementById("champPerf");
      const boostBtn = !!document.getElementById("btnBoost");
      const goalSel = !!document.getElementById("selGoal");
      const killPills = document.querySelectorAll("[data-my-kills]").length;
      const subBtns = document.querySelectorAll(".sub-btn").length;
      // Measure gap between player name and weapon in EQUIPES
      const gaps = [...document.querySelectorAll(".ms-pl")].slice(0, 12).map(row => {
        const nm = row.querySelector(".pl-nm")?.getBoundingClientRect();
        const wp = row.querySelector(".wep")?.getBoundingClientRect();
        return nm && wp ? +(wp.left - nm.right).toFixed(1) : null;
      }).filter(v => v != null);
      const maxNameWepGap = gaps.length ? Math.max(...gaps) : 999;
      // Verify Paint 3-column desktop layout geometry
      const leftR = document.querySelector(".br-left")?.getBoundingClientRect();
      const mapR = document.querySelector(".ms-map")?.getBoundingClientRect();
      const dockR = document.querySelector(".br-dock")?.getBoundingClientRect();
      const rightR = document.querySelector(".br-right")?.getBoundingClientRect();
      return {
        head, dots: dots.length, badDots: badDots.length, teams, weps,
        perf, boostBtn, goalSel, killPills, subBtns, maxNameWepGap,
        desktopOverflow: document.documentElement.scrollWidth - window.innerWidth,
        layout: leftR && mapR && dockR && rightR ? {
          leftBeforeMap: leftR.right <= mapR.left + 2,
          rightAfterMap: rightR.left >= mapR.right - 2,
          dockBelowMap: dockR.top >= mapR.bottom - 2,
          mapSquare: Math.abs(mapR.width - mapR.height) <= 4,
          mapW: Math.round(mapR.width), mapH: Math.round(mapR.height)
        } : null
      };
    })()`);
    console.log("Live state:", liveCheck);
    assert(liveCheck.dots > 0, "Player dots must render on live map");
    assert.strictEqual(liveCheck.badDots, 0, "All player dots must have valid finite coordinates in [0, 100]");
    assert.strictEqual(liveCheck.teams, 12, "12 teams must render in sidebar");
    assert(liveCheck.weps > 0, "Equipped weapons must render in sidebar");
    assert.strictEqual(liveCheck.perf, false, "#champPerf (Rendimento da Equipe) must be removed");
    assert.strictEqual(liveCheck.boostBtn, false, "#btnBoost (Boost Tático) must be removed");
    assert.strictEqual(liveCheck.goalSel, false, "#selGoal (/goal) must be removed");
    assert.strictEqual(liveCheck.killPills, 5, "Per-player kill counts must render for all 5 team players");
    assert(liveCheck.subBtns >= 4, "Quick sub buttons must render for starters");
    assert(liveCheck.maxNameWepGap <= 16, `Gap between name and weapon must be tight (<=16px), got ${liveCheck.maxNameWepGap}px`);
    assert(liveCheck.layout && liveCheck.layout.leftBeforeMap && liveCheck.layout.rightAfterMap && liveCheck.layout.dockBelowMap && liveCheck.layout.mapSquare, "Desktop layout must match Paint 3-column wireframe: " + JSON.stringify(liveCheck.layout));
    assert(liveCheck.desktopOverflow <= 1, `Desktop must have no horizontal overflow, got ${liveCheck.desktopOverflow}px`);

    // Measure live requestAnimationFrame FPS & JS frame compute cost + quick-sub action
    await cdp.evalJs(`document.querySelector(".sub-btn").click()`);
    const fpsStats = await cdp.evalJs(`new Promise(resolve => {
      const times = [];
      let prev = performance.now();
      const start = prev;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        const avg = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
        const fps = times.length ? 1000 / Math.max(1, avg) : 0;
        resolve({ frames: times.length, fps: +fps.toFixed(1), avgMs: +avg.toFixed(2), jsPerf: window.__msPerf });
      };
      setTimeout(finish, 1400);
      function step(now) {
        if (done) return;
        times.push(now - prev);
        prev = now;
        if (now - start < 950) requestAnimationFrame(step);
        else finish();
      }
      requestAnimationFrame(step);
    })`);
    console.log("Live rAF FPS stats:", fpsStats);
    assert(fpsStats.fps >= 55, `Expected ~60 FPS rendering (>=55 FPS), got ${fpsStats.fps} FPS`);
    assert(fpsStats.jsPerf && fpsStats.jsPerf.avgJsMs <= 6, `Expected fast JS frame budget (<=6ms), got ${fpsStats.jsPerf?.avgJsMs}ms`);

    // Check mobile viewport (390x844) for zero horizontal overflow
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await new Promise(r => setTimeout(r, 350));
    const mobileCheck = await cdp.evalJs(`(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      mapW: Math.round(document.querySelector(".ms-map")?.getBoundingClientRect()?.width || 0),
      killPills: document.querySelectorAll("[data-my-kills]").length
    }))()`);
    console.log("Mobile 390x844 check:", mobileCheck);
    assert(mobileCheck.overflow <= 1, `Mobile layout must have no horizontal overflow, got ${mobileCheck.overflow}px`);
    assert(mobileCheck.mapW > 300, "Map must fill mobile width cleanly");

    // Check for any uncaught runtime exceptions
    const exceptions = cdp.events.filter(e => e.method === "Runtime.exceptionThrown");
    assert.strictEqual(exceptions.length, 0, "No JS exceptions allowed: " + JSON.stringify(exceptions));
    console.log("HEADLESS EDGE BROWSER E2E PASSED!");
    cdp.ws.close();
  } finally {
    edge.kill();
    srv.kill();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(err => { console.error(err); process.exit(1); });
