const assert = require("assert");
const { spawn } = require("child_process");
const path = require("path");

async function main() {
  const port = process.env.TEST_PORT || "3004";
  const srv = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: port, FFWS_SANDBOX: "1", FFWS_DATA_DIR: "./var_test" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Server start timeout")), 8000);
    srv.stdout.on("data", d => {
      if (String(d).includes(port)) { clearTimeout(timer); resolve(); }
    });
    srv.stderr.on("data", d => process.stderr.write(d));
  });

  try {
    const res = await fetch(`http://localhost:${port}/api/sandbox`);
    const sb = await res.json();
    assert.strictEqual(sb.sandbox, true, "/api/sandbox must return sandbox: true");

    // Verify public/index.html & public/futury-mapstream.js are served
    const html = await (await fetch(`http://localhost:${port}/`)).text();
    assert(html.includes("sandboxBox"), "Home HTML must include sandboxBox");
    const ms = await (await fetch(`http://localhost:${port}/futury-mapstream.js`)).text();
    assert(ms.includes("teamSectorAng"), "Mapstream JS must include stabilized teamSectorAng");

    // Socket.IO v4 over native WebSocket
    const ws = new WebSocket(`ws://localhost:${port}/socket.io/?EIO=4&transport=websocket`);
    let gotPick = false;
    let livePayload = null;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Socket flow timeout")), 12000);
      ws.onmessage = ({ data }) => {
        const str = String(data);
        if (str === "2") { ws.send("3"); return; } // Engine.IO ping -> pong
        if (str.startsWith("0")) { ws.send("40"); return; } // Engine.IO open -> Socket.IO connect
        if (str.startsWith("40")) {
          ws.send('42["sandboxQuickBR",{"name":"TestCoach","theme":"globals","q":2}]');
          return;
        }
        if (str.startsWith("42")) {
          const [evName, payload] = JSON.parse(str.slice(2));
          if (evName !== "state") return;
          const s = payload;
          if (s.st === "champ" && s.ch?.mode === "br" && s.ch.pick && !gotPick) {
            gotPick = true;
            assert.strictEqual(s.teams.length, 12, "Sandbox BR must have 12 teams");
            assert.strictEqual(s.me, 0, "Player must be team 0");
            ws.send('42["drop",{"x":45,"y":45}]');
            ws.send('42["drop",{"x":52,"y":50,"kind":"rot"}]');
            ws.send('42["drop",{"kind":"ready"}]');
          } else if (s.st === "champ" && s.ch?.live && !livePayload) {
            livePayload = s.ch.live;
            clearTimeout(timer);
            resolve();
          }
        }
      };
      ws.onerror = err => { clearTimeout(timer); reject(err); };
    });

    assert(livePayload.ev.length > 0, "Live match must have events");
    assert(Array.isArray(livePayload.detours), "Live payload must include detours");
    assert(Array.isArray(livePayload.lootPicks), "Live payload must include lootPicks");
    ws.close();
    console.log(`E2E SANDBOX TEST PASSED! Events: ${livePayload.ev.length}, LootPicks: ${livePayload.lootPicks.length}, Detours: ${livePayload.detours.length}`);
  } finally {
    srv.kill();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
