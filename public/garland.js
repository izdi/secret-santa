/* Garland strip: fir branch (SVG drawn here) + hanging baubles.
   Baubles sway gently and "bounce" on hover, like the original
   .b-ball_bounce behaviour: add .bounce, .bounce1, .bounce2, .bounce3 at
   ~100ms intervals, then remove them all. Pure DOM, no user content. */
(function () {
  'use strict';
  var root = document.getElementById('garland');
  if (!root) return;

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var COLORS = [
    { base: '#b8242e', dark: '#7d161e', light: '#f08a92' }, // red
    { base: '#1f6f3f', dark: '#12482a', light: '#7fcf9c' }, // green
    { base: '#e6a825', dark: '#9c6d0e', light: '#ffe8a8' }, // gold
    { base: '#2f6fb3', dark: '#1a4675', light: '#9cc3ee' }  // blue
  ];

  // Deterministic pseudo random so the garland looks the same on every load.
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function svgEl(name, attrs) {
    var el = document.createElementNS(SVG_NS, name);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, String(attrs[k]));
    return el;
  }

  function buildFir(width) {
    var h = 70;
    var svg = svgEl('svg', { class: 'garland__fir', viewBox: '0 0 ' + width + ' ' + h, preserveAspectRatio: 'none', focusable: 'false' });
    var rand = rng(20251224);
    var needles = svgEl('g', { stroke: '#1f6f3f', 'stroke-width': 2.2, 'stroke-linecap': 'round' });
    var needlesDark = svgEl('g', { stroke: '#143f26', 'stroke-width': 2, 'stroke-linecap': 'round' });
    var x = 0;
    while (x < width) {
      var len = 14 + rand() * 18;
      var angle = (Math.PI / 2) + (rand() - 0.5) * 1.6; // mostly downwards
      var y0 = 4 + rand() * 10;
      var x1 = x + Math.cos(angle) * len;
      var y1 = y0 + Math.sin(angle) * len;
      var line = svgEl('line', { x1: x, y1: y0, x2: x1, y2: y1 });
      (rand() < 0.6 ? needles : needlesDark).appendChild(line);
      x += 3 + rand() * 4;
    }
    // Main branch across the top
    var branch = svgEl('path', {
      d: 'M0 6 Q ' + (width / 4) + ' 0, ' + (width / 2) + ' 6 T ' + width + ' 6',
      stroke: '#4a2f12', 'stroke-width': 5, fill: 'none', 'stroke-linecap': 'round'
    });
    svg.appendChild(needlesDark);
    svg.appendChild(needles);
    svg.appendChild(branch);
    return svg;
  }

  function buildBauble(color, small, seedOffset) {
    var wrap = document.createElement('div');
    wrap.className = 'bauble' + (small ? ' bauble--small' : '');
    wrap.style.animationDelay = (-(seedOffset % 7) * 0.55) + 's';
    wrap.style.animationDuration = (3.6 + (seedOffset % 4) * 0.4) + 's';

    var inner = document.createElement('div');
    inner.className = 'bauble__inner';
    wrap.appendChild(inner);

    var string = document.createElement('div');
    string.className = 'bauble__string';
    // Shorter strings on phones so the strip stays compact (see style.css).
    var narrow = window.innerWidth < 576;
    var stringHeight = 18 + (seedOffset * 13) % 30;
    if (narrow) stringHeight = 14 + (seedOffset * 13) % 11; // 14..24px
    string.style.height = stringHeight + 'px';
    inner.appendChild(string);

    var svg = svgEl('svg', { class: 'bauble__svg', viewBox: '0 0 44 56', focusable: 'false' });
    var gradId = 'bauble-grad-' + seedOffset;
    var defs = svgEl('defs', {});
    var grad = svgEl('radialGradient', { id: gradId, cx: '35%', cy: '30%', r: '70%' });
    grad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': color.light }));
    grad.appendChild(svgEl('stop', { offset: '55%', 'stop-color': color.base }));
    grad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': color.dark }));
    defs.appendChild(grad);
    svg.appendChild(defs);
    // cap
    svg.appendChild(svgEl('rect', { x: 17, y: 2, width: 10, height: 9, rx: 2, fill: '#c9a35a', stroke: '#6f5520', 'stroke-width': 1.2 }));
    svg.appendChild(svgEl('path', { d: 'M22 0 v3', stroke: '#6f5520', 'stroke-width': 1.5 }));
    // ball
    svg.appendChild(svgEl('circle', { cx: 22, cy: 32, r: 21, fill: 'url(#' + gradId + ')', stroke: color.dark, 'stroke-width': 1.5 }));
    // highlight
    svg.appendChild(svgEl('ellipse', { cx: 14, cy: 23, rx: 5, ry: 3.2, fill: '#fff', opacity: 0.7, transform: 'rotate(-30 14 23)' }));
    // sketchy decorative band
    svg.appendChild(svgEl('path', { d: 'M3 36 Q 12 30, 22 36 T 41 36', stroke: '#fff', 'stroke-width': 1.6, fill: 'none', opacity: 0.55, 'stroke-dasharray': '3 2' }));
    inner.appendChild(svg);

    wrap.addEventListener('mouseenter', bounce);
    wrap.addEventListener('touchstart', bounce, { passive: true });
    return wrap;
  }

  var bounceTimers = new WeakMap();
  function bounce(e) {
    var el = e.currentTarget;
    var prev = bounceTimers.get(el);
    if (prev) prev.forEach(clearTimeout);
    var steps = ['bounce', 'bounce1', 'bounce2', 'bounce3'];
    el.classList.remove.apply(el.classList, steps);
    var timers = steps.map(function (cls, i) {
      return setTimeout(function () {
        el.classList.remove.apply(el.classList, steps);
        el.classList.add(cls);
      }, i * 100);
    });
    timers.push(setTimeout(function () {
      el.classList.remove.apply(el.classList, steps);
    }, steps.length * 100 + 60));
    bounceTimers.set(el, timers);
  }

  function build() {
    var width = Math.max(320, root.clientWidth || window.innerWidth);
    root.textContent = '';
    root.appendChild(buildFir(width));

    var baubles = document.createElement('div');
    baubles.className = 'garland__baubles';
    var count = Math.max(5, Math.min(14, Math.round(width / 110)));
    if (width < 576) count = Math.min(count, 6);
    for (var i = 0; i < count; i++) {
      baubles.appendChild(buildBauble(COLORS[i % COLORS.length], i % 3 === 1, i + 1));
    }
    root.appendChild(baubles);
  }

  build();
  var resizeTimer = null;
  var lastWidth = root.clientWidth;
  window.addEventListener('resize', function () {
    if (Math.abs(root.clientWidth - lastWidth) < 80) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { lastWidth = root.clientWidth; build(); }, 200);
  });
})();
