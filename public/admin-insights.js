const clock = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
const numbers = new Intl.NumberFormat("pt-BR");
const metrics = [
  { key: "online", label: "Conectados ao site" },
  { key: "playing", label: "Técnicos em salas" },
  { key: "rooms", label: "Salas abertas" }
];
const colors = { gold: "#f7c61a", ink: "#14110d", panel: "#201b14", border: "#3a3226", text: "#f6f1e4", muted: "#bfb49c" };

function minuteOfDay(at) {
  const [hour, minute] = clock.format(at).split(":").map(Number);
  return hour * 60 + minute;
}

function clockLabel(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}

export function drawDailyInsights(canvas, { day, peaks, samples, generatedAt, lastObservedAt = generatedAt, now, archived }, logo) {
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  function text(value, x, y, size, color = colors.text, weight = 400, align = "left") {
    ctx.font = weight + " " + size + "px GFF, Arial, sans-serif";
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
  }
  function line(x1, y1, x2, y2, color, width = 1) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  function dot(cx, cy, radius, color) {
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = colors.ink;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const glow = ctx.createRadialGradient(925, 85, 10, 925, 85, 490);
  glow.addColorStop(0, "#39246b");
  glow.addColorStop(1, colors.ink);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, canvas.width, 320);
  ctx.fillStyle = colors.gold;
  ctx.fillRect(60, 306, 960, 4);
  const brandX = logo?.naturalWidth ? 157 : 60;
  if (logo?.naturalWidth) ctx.drawImage(logo, 60, 51, 80, 80);
  text("LEILÃO FFWS ONLINE", brandX, 103, 34, colors.text, 900);
  text("RELATÓRIO DIÁRIO", 60, 220, 76, colors.gold, 900);
  text(day.split("-").reverse().join("/") + "  ·  Horário de Brasília", 64, 270, 30, colors.text, 700);

  const latest = minuteOfDay(lastObservedAt);
  const left = 154, right = 962;
  const points = samples.map(([at, ...values]) => ({ at, minute: minuteOfDay(at), values })).sort((a, b) => a.at - b.at);
  const recordedPeaks = metrics.map(({ key }) => peaks[key + "At"]).filter(Boolean).map(minuteOfDay);
  const first = Math.min(latest, ...points.map(point => point.minute), ...recordedPeaks);
  const span = latest - first;
  const tick = [5, 10, 15, 30, 60, 120, 180, 240, 360].find(interval => span / interval <= 4);
  const start = Math.max(0, Math.floor((first - 2) / tick) * tick);
  const end = Math.min(1440, Math.max(start + tick * 2, (Math.floor(latest / tick) + 1) * tick));
  const x = minute => left + (right - left) * (minute - start) / (end - start);
  const ticks = [];
  for (let minute = start; minute <= end; minute += tick) ticks.push(minute);

  metrics.forEach(({ key, label }, index) => {
    const top = 337 + index * 449, graphTop = top + 187, bottom = top + 358;
    const peak = peaks[key] ?? 0, peakAt = peaks[key + "At"];
    const scale = Math.max(peak, ...points.map(point => point.values[index]));
    const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, scale / 3)));
    const step = [1, 2, 5, 10].find(n => n * magnitude * 3 >= scale) * magnitude;
    const y = value => bottom - (bottom - graphTop) * value / (step * 3);

    ctx.beginPath();
    ctx.roundRect(60, top, 960, 417, 18);
    ctx.fillStyle = colors.panel;
    ctx.fill();
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 2;
    ctx.stroke();

    text(label, 96, top + 53, 36, colors.text, 900);
    text("PICO DO DIA", 96, top + 99, 23, colors.muted, 700);
    text(numbers.format(peak), 96, top + 156, 60, colors.gold, 900);
    const peakWidth = ctx.measureText(numbers.format(peak)).width;
    if (peakAt) text("às " + clock.format(peakAt), 115 + peakWidth, top + 153, 27, colors.text, 700);
    text(archived ? "ÚLTIMA LEITURA" : "AGORA", right, top + 99, 23, colors.muted, 700, "right");
    text(now ? numbers.format(now[key]) : "—", right, top + 153, 48, colors.text, 700, "right");

    ctx.fillStyle = "#17130f";
    ctx.fillRect(left, graphTop, right - left, bottom - graphTop);
    for (let n = 0; n <= 3; n++) {
      const value = n * step;
      line(left, y(value), right, y(value), colors.border);
      text(numbers.format(value), left - 13, y(value) + 7, 21, colors.muted, 400, "right");
    }
    for (const minute of ticks) {
      const px = x(minute);
      line(px, graphTop, px, bottom, colors.border);
      text(clockLabel(minute), px, bottom + 32, 22, colors.muted, 400, "center");
    }
    points.forEach(({ at, minute, values }, i) => {
      const px = x(minute), py = y(values[index]), previous = points[i - 1];
      if (previous && at - previous.at === 300_000) {
        line(x(previous.minute), y(previous.values[index]), px, py, colors.gold, 4);
      }
      if (!previous || at - previous.at !== 300_000 || i === points.length - 1) dot(px, py, 4, colors.gold);
    });
    if (peakAt) {
      dot(x(minuteOfDay(peakAt)), y(peak), 9, colors.ink);
      dot(x(minuteOfDay(peakAt)), y(peak), 6, colors.gold);
    }
  });

  line(60, 1662, 1020, 1662, colors.border, 2);
  text("Picos observados em intervalos de 5 minutos.", 64, 1714, 26, colors.text, 700);
  text("Lacunas indicam períodos sem coleta.", 64, 1752, 25, colors.muted);
  text("Conectados incluem espectadores · Última coleta às " + clock.format(lastObservedAt), 64, 1791, 24, colors.muted);
}

export async function downloadDailyInsights(report) {
  const canvas = document.createElement("canvas");
  const logo = new Image();
  logo.src = "/img/brand/leilao-ffws-logo-192.png";
  await Promise.all([document.fonts.load("900 76px GFF"), document.fonts.load("700 30px GFF"),
    document.fonts.load("400 24px GFF"), logo.decode().catch(() => {})]);
  drawDailyInsights(canvas, report, logo);
  const image = await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG")), "image/png"));
  const url = URL.createObjectURL(image);
  const link = document.createElement("a");
  link.href = url;
  link.download = "leilao-ffws-insights-" + report.day + ".png";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
