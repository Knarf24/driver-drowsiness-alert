// Look-only helpers: clock, warning lights, eye dial and the alertness record.
// Reads what app.js already writes to the page; never changes detection.
(() => {
  const $ = (id) => document.getElementById(id);
  const q = (s) => document.querySelectorAll(s);
  const two = (n) => String(n).padStart(2, "0");
  const hm = (d) => { let h = d.getHours(); const ap = h < 12 ? "AM" : "PM"; h = h % 12 || 12; return `${h}:${two(d.getMinutes())} ${ap}`; };
  const tick = () => {
    const d = new Date();
    q("[data-clock]").forEach((e) => (e.textContent = hm(d)));
    q("[data-date]").forEach((e) => (e.textContent = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })));
  };
  tick(); setInterval(tick, 10000);

  const intro = $("intro"), screen = $("screen"), bar = $("earBar");
  let wasRunning = false, lastYawn = "0", yawnUntil = 0;
  const hist = Array.isArray(window.DD_SEED) ? window.DD_SEED.slice() : [];
  const plot = document.querySelector("[data-grid] svg");

  function drawPlot() {
    if (!plot) return;
    const W = 720, step = 10, max = W / step, pts = hist.slice(-max);
    let d = "", mk = "";
    pts.forEach((s, i) => {
      const y = 20 + 40 * s, x0 = i * step, x1 = x0 + step;
      d += (i ? `L${x0} ${y}` : `M${x0} ${y}`) + `L${x1} ${y}`;
      if (s === 3) mk += `<circle cx="${x0 + 5}" cy="${y}" r="5" class="hit"/>`;
    });
    plot.innerHTML = d ? `<path d="${d}" class="ink"/>${mk}` : "";
  }
  drawPlot();

  setInterval(() => {
    const running = intro && intro.hidden;
    if (running && !wasRunning) q("[data-start]").forEach((e) => (e.textContent = hm(new Date())));
    wasRunning = running;
    document.body.classList.toggle("running", !!running);

    const w = parseFloat(bar?.style.width) || 0;
    q("[data-eye]").forEach((e) => e.style.setProperty("--eye", Math.min(100, Math.round(w / 0.77))));

    const st = $("statusText")?.textContent || "";
    const y = $("yawnVal")?.textContent || "0";
    if (y !== lastYawn) { if (+y > +lastYawn) yawnUntil = Date.now() + 4000; lastYawn = y; }
    const on = {
      eye: running && /red/.test(bar?.style.background || ""),
      head: running && (st === "Head moved" || /Head/.test($("banner")?.textContent || "")),
      yawn: Date.now() < yawnUntil,
      face: running && st === "No face found",
      alarm: screen?.classList.contains("alarm"),
    };
    q("[data-tt]").forEach((e) => e.classList.toggle("on", !!on[e.dataset.tt]));
  }, 200);

  // One mark every 10 seconds on the logbook grid (only in the look that has one).
  if (plot) setInterval(() => {
    if (!(intro && intro.hidden)) return;
    const a = parseInt($("alertness")?.textContent, 10);
    if (isNaN(a)) return;
    hist.push(screen.classList.contains("alarm") ? 3 : a < 40 ? 2 : a < 70 ? 1 : 0);
    drawPlot();
  }, 10000);
})();
