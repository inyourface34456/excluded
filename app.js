(function () {
  'use strict';
  const { notes, links } = window.SITE;
  const root = document.documentElement;
  const $ = id => document.getElementById(id);
  const save = (key, value) => { try { localStorage.setItem(key, value); } catch (e) { /* private mode */ } };
  const redraws = [];

  // ---------- sidebar, theme, history ----------
  const small = matchMedia('(max-width: 700px)');
  $('toggle').onclick = () => {
    if (small.matches) return void root.classList.toggle('sidebar-open');
    save('sidebar', root.classList.toggle('sidebar-closed') ? 'closed' : 'open');
  };
  $('theme').onclick = () => {
    const dark = !root.classList.contains('theme-dark');
    root.classList.toggle('theme-dark', dark);
    root.classList.toggle('theme-light', !dark);
    save('theme', dark ? 'dark' : 'light');
    redraws.forEach(draw => draw());
  };
  $('back').onclick = () => history.back();
  $('forward').onclick = () => history.forward();

  // Keep the file list where it was when moving between pages.
  const nav = document.querySelector('.left nav');
  try { nav.scrollTop = Number(sessionStorage.getItem('nav')) || 0; } catch (e) { /* ignore */ }
  const current = document.querySelector('.nav-file.is-active');
  if (current) current.scrollIntoView({ block: 'nearest' });
  addEventListener('pagehide', () => { try { sessionStorage.setItem('nav', nav.scrollTop); } catch (e) { /* ignore */ } });

  // ---------- search ----------
  const input = $('search'), results = $('results'), files = $('files');
  const marked = (parent, text, query) => {
    let at = 0;
    const low = text.toLowerCase();
    for (let i; (i = low.indexOf(query, at)) >= 0; at = i + query.length) {
      parent.append(text.slice(at, i));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(i, i + query.length);
      parent.append(mark);
    }
    parent.append(text.slice(at));
  };
  input.oninput = () => {
    const query = input.value.trim().toLowerCase();
    files.hidden = !!query;
    results.hidden = !query;
    results.textContent = '';
    if (!query) return;
    const found = notes
      .map(n => ({ n, title: n.t.toLowerCase().includes(query), at: n.x.toLowerCase().indexOf(query), id: n.i.includes(query) }))
      .filter(r => r.title || r.at >= 0 || r.id)
      .sort((a, b) => b.title - a.title);
    for (const { n, at } of found) {
      const link = document.createElement('a');
      link.className = 'result';
      link.href = n.u;
      const title = document.createElement('strong');
      marked(title, n.t, query);
      link.append(title);
      if (at >= 0) {
        const line = document.createElement('span');
        const from = Math.max(0, at - 40), to = at + query.length + 60;
        marked(line, (from ? '…' : '') + n.x.slice(from, to).replace(/\n/g, ' ') + (to < n.x.length ? '…' : ''), query);
        link.append(line);
      }
      results.append(link);
    }
    if (!found.length) results.innerHTML = '<p class="empty">No matches found.</p>';
  };
  input.onkeydown = event => {
    if (event.key === 'Escape') { input.value = ''; input.oninput(); }
    if (event.key === 'Enter' && results.firstElementChild && results.firstElementChild.href) location.href = results.firstElementChild.href;
  };
  if (input.value) input.oninput(); // browsers may restore the text after going back

  // ---------- graph ----------
  const canvas = $('graph');
  if (canvas) drawGraph(canvas, canvas.dataset.focus);

  function drawGraph(canvas, focusName) {
    const focus = focusName ? notes.findIndex(n => n.t === focusName) : -1;
    const local = focus >= 0;
    let edges = local ? links.filter(([a, b]) => a === focus || b === focus) : links;
    const shown = local ? [...new Set([focus, ...edges.flat()])] : notes.map((_, i) => i);
    const nodes = shown.map((id, i) => {
      const angle = i * 2.4, r = 14 * Math.sqrt(i);
      return { id, x: r * Math.cos(angle), y: r * Math.sin(angle), vx: 0, vy: 0, near: new Set() };
    });
    const at = new Map(nodes.map(n => [n.id, n]));
    edges = edges.map(([a, b]) => ({ a: at.get(a), b: at.get(b) }));
    for (const { a, b } of edges) { a.near.add(b); b.near.add(a); }
    for (const n of nodes) n.r = local ? (n.id === focus ? 6 : 4) : 3.5 + 1.5 * Math.sqrt(n.near.size);

    const push = local ? 1100 : 6000, rest = local ? 70 : 110;
    function tick(heat) {
      for (let i = 0; i < nodes.length; i++) {
        const p = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const q = nodes[j];
          const dx = p.x - q.x || .1, dy = p.y - q.y || .1, d2 = Math.max(dx * dx + dy * dy, 60);
          const f = push * heat / d2 / Math.sqrt(d2);
          p.vx += dx * f; p.vy += dy * f; q.vx -= dx * f; q.vy -= dy * f;
        }
        p.vx -= p.x * .012 * heat; p.vy -= p.y * .012 * heat;
      }
      for (const { a, b } of edges) {
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        const f = (d - rest) / d * .35 * heat / Math.sqrt(Math.min(a.near.size, b.near.size));
        // Notes with many links move less; otherwise their pulls add up and the layout flies apart.
        const share = b.near.size / (a.near.size + b.near.size) * 2;
        a.vx += dx * f * share; a.vy += dy * f * share;
        b.vx -= dx * f * (2 - share); b.vy -= dy * f * (2 - share);
      }
      for (const n of nodes) {
        if (n !== held) { n.x += n.vx; n.y += n.vy; }
        n.vx *= .6; n.vy *= .6;
      }
    }

    let held = null, hovered = null, view = { x: 0, y: 0, k: 1 }, width = 0, height = 0, moved = false, touchedView = false;
    for (let i = 0; i < 500; i++) tick(1 - i / 520); // settle before the first paint

    function fit() {
      const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y), pad = local ? 34 : 60;
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      view.k = Math.min((width - pad * 2) / (x1 - x0 || 1), (height - pad * 2) / (y1 - y0 || 1), local ? 1.1 : 1.8);
      view.k = Math.max(view.k, .1);
      view.x = width / 2 - view.k * (x0 + x1) / 2;
      view.y = height / 2 - view.k * (y0 + y1) / 2;
    }

    const probe = document.body.appendChild(document.createElement('i'));
    probe.hidden = true;
    const color = name => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };

    function draw() {
      const c = canvas.getContext('2d'), ratio = devicePixelRatio || 1;
      const line = color('--graph-line'), dot = color('--text-muted'), text = color('--text-normal'), accent = color('--text-accent');
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      c.clearRect(0, 0, width, height);
      const X = n => view.x + n.x * view.k, Y = n => view.y + n.y * view.k;
      const size = n => n.r * Math.max(.6, Math.min(1.6, Math.sqrt(view.k)));
      const lit = n => !hovered || n === hovered || hovered.near.has(n);
      for (const { a, b } of edges) {
        const on = hovered && (a === hovered || b === hovered);
        const x1 = X(a), y1 = Y(a), angle = Math.atan2(Y(b) - y1, X(b) - x1);
        const x2 = X(b) - Math.cos(angle) * (size(b) + 1), y2 = Y(b) - Math.sin(angle) * (size(b) + 1);
        c.globalAlpha = hovered && !on ? .2 : 1;
        c.strokeStyle = c.fillStyle = on ? accent : line;
        c.lineWidth = 1;
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        c.beginPath(); c.moveTo(x2, y2);
        c.lineTo(x2 - 6 * Math.cos(angle - .4), y2 - 6 * Math.sin(angle - .4));
        c.lineTo(x2 - 6 * Math.cos(angle + .4), y2 - 6 * Math.sin(angle + .4));
        c.fill();
      }
      c.font = `${local ? 11 : 12}px ${getComputedStyle(document.body).fontFamily}`;
      c.textAlign = 'center'; c.textBaseline = 'top';
      for (const n of nodes) {
        c.globalAlpha = lit(n) ? 1 : .2;
        c.fillStyle = n.id === focus || n === hovered ? accent : dot;
        c.beginPath(); c.arc(X(n), Y(n), size(n), 0, 7); c.fill();
      }
      const fade = local ? 1 : Math.max(0, Math.min(1, (view.k - .35) / .3)); // names fade when zoomed out
      for (const n of nodes) {
        c.globalAlpha = n === hovered ? 1 : lit(n) ? (hovered ? 1 : fade) : .1;
        c.fillStyle = text;
        const name = notes[n.id].t, short = local && n !== hovered && name.length > 18 ? name.slice(0, 16) + '…' : name;
        const half = c.measureText(short).width / 2 + 4;
        const x = local ? Math.max(half, Math.min(width - half, X(n))) : X(n); // keep names inside the small graph
        c.fillText(short, x, Y(n) + size(n) + 3);
      }
      c.globalAlpha = 1;
    }
    redraws.push(draw);

    function resize() {
      if (canvas.clientWidth === width && canvas.clientHeight === height) return;
      width = canvas.clientWidth; height = canvas.clientHeight;
      const ratio = devicePixelRatio || 1;
      canvas.width = width * ratio; canvas.height = height * ratio;
      if (!touchedView) fit();
      draw();
    }
    resize();
    new ResizeObserver(resize).observe(canvas);

    const point = event => { const box = canvas.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
    function under([x, y]) {
      let best = null, nearest = 14;
      for (const n of nodes) {
        const d = Math.hypot(view.x + n.x * view.k - x, view.y + n.y * view.k - y);
        if (d < Math.max(nearest, n.r + 4) && (!best || d < nearest)) { best = n; nearest = d; }
      }
      return best;
    }

    let start = null, heat = 0;
    function settle() { // only runs while and just after dragging a note
      if (heat < .02) { heat = 0; return; }
      tick(heat);
      heat = held ? .4 : heat * .94;
      draw();
      requestAnimationFrame(settle);
    }
    canvas.onpointerdown = event => {
      start = point(event); moved = false; held = under(start);
      canvas.setPointerCapture(event.pointerId);
    };
    canvas.onpointermove = event => {
      const p = point(event);
      if (!start) {
        const n = under(p);
        if (n !== hovered) { hovered = n; canvas.style.cursor = n ? 'pointer' : ''; draw(); }
        return;
      }
      if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) < 4) return;
      moved = touchedView = true;
      if (held) {
        held.x = (p[0] - view.x) / view.k; held.y = (p[1] - view.y) / view.k;
        if (!heat) { heat = .4; requestAnimationFrame(settle); }
      } else {
        view.x += p[0] - start[0]; view.y += p[1] - start[1];
        start = p;
        draw();
      }
    };
    canvas.onpointerup = () => {
      if (held && !moved) location.href = notes[held.id].u;
      start = held = null;
    };
    canvas.onpointercancel = () => { start = held = null; };
    canvas.onpointerleave = () => { if (!start && hovered) { hovered = null; draw(); } };
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const [x, y] = point(event), k = Math.max(.1, Math.min(5, view.k * Math.exp(-event.deltaY * (event.deltaMode ? .05 : .0015))));
      view.x = x - (x - view.x) * k / view.k; view.y = y - (y - view.y) * k / view.k; view.k = k;
      touchedView = true;
      draw();
    }, { passive: false });
  }
})();
