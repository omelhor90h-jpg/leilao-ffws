const zones = { timeZone: "America/Sao_Paulo", hourCycle: "h23" };
const clock = new Intl.DateTimeFormat("pt-BR", { ...zones, hour: "2-digit", minute: "2-digit" });
const numbers = new Intl.NumberFormat("pt-BR");
const metrics = [
  { key: "online", label: "Conectados ao site", color: "#5b39b6" },
  { key: "playing", label: "Técnicos em salas", color: "#007769" },
  { key: "rooms", label: "Salas abertas", color: "#a04809" }
];

function minuteOfDay(at) {
  const [hour, minute] = clock.format(at).split(":").map(Number);
  return hour * 60 + minute;
}

export function drawDailyInsights(canvas, { day, peaks, samples, generatedAt }) {
  canvas.width = 1440;
  canvas.height = 1030;
  const ctx = canvas.getContext("2d");
  const text = (value, x, y, size, color = "#19233a", bold = false, align = "left") => {
    ctx.font = `${bold ? "700 " : ""}${size}px Arial, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
  };
  const line = (x, y, endX, endY, color) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
    ctx.stroke();
  };
  ctx.fillStyle = "#f3f5fa";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#19233a";
  ctx.fillRect(0, 0, canvas.width, 140);
  text("Leilão FFWS", 48, 50, 23, "#c6d1eb", true);
  text("Insights do dia", 48, 105, 43, "#fff", true);
  text(`${day.split("-").reverse().join("/")} · horário de Brasília`, 1392, 104, 23, "#c6d1eb", false, "right");

  const left = 125, right = 1360;
  const x = minute => left + (right - left) * minute / 1440;
  const points = samples.map(([at, ...values]) => ({ at, minute: minuteOfDay(at), values }));

  metrics.forEach(({ key, label, color }, index) => {
    const top = 158 + index * 260;
    const graphTop = top + 85, bottom = top + 204;
    const peak = peaks[key] ?? 0, peakAt = peaks[key + "At"];
    const step = Math.max(1, Math.ceil(peak / 3));
    const y = value => bottom - (bottom - graphTop) * value / (step * 3);
    ctx.fillStyle = "#fff";
    ctx.fillRect(48, top, 1344, 240);
    text(label, 76, top + 49, 27, color, true);
    text(`Pico de ${numbers.format(peak)}${peakAt ? ` às ${clock.format(peakAt)}` : ""}`, right, top + 49, 22, color, true, "right");
    for (let n = 0; n <= 3; n++) {
      const value = n * step;
      line(left, y(value), right, y(value), "#e0e6f0");
      text(numbers.format(value), left - 10, y(value) + 5, 15, "#4c5a71", false, "right");
    }
    for (let hour = 0; hour <= 24; hour += 3) {
      const px = x(hour * 60);
      line(px, graphTop, px, bottom, "#e0e6f0");
      text(`${String(hour).padStart(2, "0")}:00`, px, bottom + 23, 15, "#4c5a71", false, "center");
    }
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    points.forEach(({ at, minute, values }, i) => {
      const px = x(minute), py = y(values[index]);
      if (i > 0 && at - points[i - 1].at === 300_000) ctx.lineTo(px, py);
      else { ctx.moveTo(px + 2, py); ctx.arc(px, py, 2, 0, Math.PI * 2); ctx.moveTo(px, py); }
    });
    ctx.stroke();
    if (peakAt) {
      ctx.beginPath();
      ctx.arc(x(minuteOfDay(peakAt)), y(peak), 5, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  text("Série com o maior valor observado em cada intervalo de 5 minutos. Espaços em branco indicam períodos sem coleta.", 48, 970, 20, "#4c5a71");
  text(`Gerado às ${clock.format(generatedAt)} · Conectados são sessões abertas, incluindo espectadores.`, 48, 1000, 18, "#4c5a71");
}

export async function downloadDailyInsights(report) {
  const canvas = document.createElement("canvas");
  drawDailyInsights(canvas, report);
  const image = await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG")), "image/png"));
  const url = URL.createObjectURL(image);
  const link = document.createElement("a");
  link.href = url;
  link.download = `leilao-ffws-insights-${report.day}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
