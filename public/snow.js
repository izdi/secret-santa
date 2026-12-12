/* Snowfall on a fixed canvas. Respects prefers-reduced-motion
   (draws nothing and never animates when the user asked for less motion). */
(function () {
  'use strict';
  var canvas = document.getElementById('snow');
  if (!canvas || !canvas.getContext) return;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var ctx = canvas.getContext('2d');
  var flakes = [];
  var raf = null;
  var running = false;
  var w = 0, h = 0, dpr = 1;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var target = Math.min(160, Math.max(40, Math.floor((w * h) / 14000)));
    if (w < 576) target = Math.min(target, 28); // fewer flakes on phones
    while (flakes.length < target) flakes.push(makeFlake(true));
    flakes.length = target;
  }

  function makeFlake(anywhere) {
    var r = 1 + Math.random() * 2.6;
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -10,
      r: r,
      vy: 0.4 + r * 0.35,
      vx: (Math.random() - 0.5) * 0.4,
      drift: Math.random() * Math.PI * 2,
      alpha: 0.55 + Math.random() * 0.45
    };
  }

  var last = 0;
  function frame(ts) {
    if (!running) return;
    var dt = last ? Math.min(50, ts - last) : 16;
    last = ts;
    var k = dt / 16;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.drift += 0.01 * k;
      f.x += (f.vx + Math.sin(f.drift) * 0.3) * k;
      f.y += f.vy * k;
      if (f.y > h + 5 || f.x < -10 || f.x > w + 10) {
        flakes[i] = f = makeFlake(false);
      }
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    raf = window.requestAnimationFrame(frame);
  }

  function start() {
    if (running || reduce.matches) return;
    running = true;
    last = 0;
    raf = window.requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    if (raf) window.cancelAnimationFrame(raf);
    raf = null;
  }

  function apply() {
    if (reduce.matches) {
      stop();
      ctx.clearRect(0, 0, w, h);
      canvas.style.display = 'none';
    } else {
      canvas.style.display = '';
      resize();
      if (document.visibilityState !== 'hidden') start();
    }
  }

  window.addEventListener('resize', function () { if (!reduce.matches) resize(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') stop(); else start();
  });
  if (reduce.addEventListener) reduce.addEventListener('change', apply);
  else if (reduce.addListener) reduce.addListener(apply);
  apply();
})();
