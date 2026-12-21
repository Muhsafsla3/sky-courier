// Sky Courier — a parcel-delivery flight game.
// Fly a small propeller courier plane across 8 floating sky-islands, land gently
// on each island's runway to drop a parcel, mind the wind, fuel and hull.
// Plain Canvas 2D, no external assets, no network requests. Stdlib-free browser code.
(function () {
  'use strict';

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var W = 1280, H = 720;
  var PANEL_TOP = 624;          // instrument panel starts here
  var PLAY_BOTTOM = 624;        // play area bottom (screen y)
  var TOP_BAR = 44;             // top HUD bar height

  var params = new URLSearchParams(location.search);
  var SEED = parseInt(params.get('seed') || '7', 10) || 7;
  var SHOT = params.get('shot') || '';
  var SELFTEST = params.get('selftest') === '1';

  // ---- deterministic RNG (mulberry32) ----
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rng = mulberry32(SEED);
  function rr(a, b) { return a + rng() * (b - a); }

  // ---- world: home runway + 8 islands, gaps grow, gusts grow ----
  var HOME = { x0: 150, x1: 650 }; // home airfield runway on the ground
  var islands = [];
  (function buildIslands() {
    var x = 1500;
    var tops = [380, 470, 340, 520, 400, 560, 430, 480];
    var names = ['PELICAN', 'HERON', 'KESTREL', 'OSPREY', 'MERLIN', 'FALCON', 'HARRIER', 'DEPOT'];
    for (var i = 0; i < 8; i++) {
      var w = 460 + i * 10;
      islands.push({
        i: i, name: names[i], cx: x, w: w,
        padTop: tops[i], padW: 280,
        wind: (i % 2 === 0 ? 1 : -1) * (22 + i * 9), // base wind px/s, stronger later
        delivered: false,
        trees: [], houses: []
      });
      x += 1350 + i * 170 + w / 2 + 230;
    }
  })();
  var FINAL_X = islands[7].cx;

  // fuel cans floating between islands
  var cans = [];
  (function buildCans() {
    for (var i = 0; i < 8; i++) {
      var ax = i === 0 ? (HOME.x1 + islands[0].cx) / 2 : (islands[i - 1].cx + islands[i].cx) / 2;
      var ay = (i === 0 ? 330 : islands[i - 1].padTop) + 130;
      cans.push({ x: ax, y: ay, taken: false, phase: rng() * 6.28 });
      if (i % 2 === 1) cans.push({ x: ax + 260, y: ay - 90, taken: false, phase: rng() * 6.28 });
    }
  })();

  // ground scenery: hills, trees, houses, river — deterministic from seed
  var hills = [];
  for (var h = 0; h < 60; h++) hills.push({ x: h * 320 + rr(-60, 60), h: rr(28, 110), c: h % 3 });
  var trees = [];
  for (var t = 0; t < 220; t++) trees.push({ x: rr(0, FINAL_X + 1200), s: rr(0.7, 1.5), c: t % 4 });
  var houses = [];
  for (var hs = 0; hs < 26; hs++) houses.push({ x: rr(700, FINAL_X + 800), w: rr(34, 58), h: rr(24, 40), lit: hs % 3 === 0 });
  var clouds = [];
  for (var c = 0; c < 46; c++) clouds.push({ x: rr(0, FINAL_X + 2000), y: rr(60, 560), s: rr(0.6, 1.9), layer: c % 3, v: rr(4, 14) });

  // ---- game state ----
  var state = 'title'; // title | playing | paused | gameover | win
  var plane = { x: 400, y: 16, vx: 0, vy: 0, angle: 0 };
  var camX = 0, camY = 0;
  var fuel = 100, hull = 3, parcels = 0, score = 0;
  var elapsed = 0, legTime = 0, best = 0;
  var windNow = 0, windTarget = 0, gustTimer = 0;
  var toast = '', toastT = 0, flashT = 0, shakeT = 0;
  var muted = false, pausedFrozen = false;
  var errors = [];
  var deliveredAt = 0;
  try { best = parseInt(localStorage.getItem('skyCourierBest') || '0', 10) || 0; } catch (e) { best = 0; }

  window.addEventListener('error', function (ev) { errors.push(String(ev.message || ev.error)); });

  function nextTarget() {
    for (var i = 0; i < islands.length; i++) if (!islands[i].delivered) return islands[i];
    return null;
  }
  function progress() { return Math.max(0, Math.min(1, plane.x / FINAL_X)); }

  function resetRun() {
    plane = { x: 400, y: 16, vx: 0, vy: 0, angle: 0 };
    camX = 0; camY = 0;
    fuel = 100; hull = 3; parcels = 0; score = 0;
    elapsed = 0; legTime = 0; windNow = 0; windTarget = 0; gustTimer = 0;
    toast = ''; toastT = 0; flashT = 0; shakeT = 0;
    for (var i = 0; i < islands.length; i++) islands[i].delivered = false;
    for (var j = 0; j < cans.length; j++) cans[j].taken = false;
  }
  function startRun() {
    resetRun();
    state = 'playing';
    showToast('DELIVER PARCEL 1 — PELICAN ISLAND');
    initAudio();
  }
  function showToast(t) { toast = t; toastT = 3.2; }
  function damage(amount, why) {
    hull -= amount;
    flashT = 0.35; shakeT = 0.3;
    if (hull <= 0) { hull = 0; crash(why); }
    else showToast('HULL HIT! ' + hull + '/3 LEFT');
  }
  function crash(why) {
    if (state !== 'playing') return;
    state = 'gameover';
    crashSound();
    saveBest();
    window.__skyCourierCrash = why;
  }
  function winRun() {
    state = 'win';
    var fuelBonus = Math.round(fuel);
    var timeBonus = Math.max(0, Math.round(600 - elapsed));
    score += fuelBonus + timeBonus;
    winSound();
    saveBest();
    window.__skyCourierWin = { fuelBonus: fuelBonus, timeBonus: timeBonus };
  }
  function saveBest() {
    if (score > best) {
      best = score;
      try { localStorage.setItem('skyCourierBest', String(best)); } catch (e) {}
    }
  }

  // ---- input ----
  var keys = {};
  var touch = { up: false, down: false, left: false, right: false, brake: false };
  function input() {
    return {
      up: !!(keys['ArrowUp'] || keys['KeyW'] || touch.up),
      down: !!(keys['ArrowDown'] || keys['KeyS'] || touch.down),
      left: !!(keys['ArrowLeft'] || keys['KeyA'] || touch.left),
      right: !!(keys['ArrowRight'] || keys['KeyD'] || touch.right),
      brake: !!(keys['Space'] || touch.brake)
    };
  }
  window.addEventListener('keydown', function (ev) {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].indexOf(ev.code) >= 0) ev.preventDefault();
    keys[ev.code] = true;
    if (ev.code === 'KeyM') { muted = !muted; }
    if (ev.code === 'KeyP' && state === 'playing') { state = 'paused'; }
    else if (ev.code === 'KeyP' && state === 'paused') { state = 'playing'; }
    if (ev.code === 'KeyR' && (state === 'playing' || state === 'gameover' || state === 'win' || state === 'paused')) startRun();
    if ((ev.code === 'Enter' || ev.code === 'Space') && state === 'title') startRun();
    else if ((ev.code === 'Enter' || ev.code === 'Space') && (state === 'gameover' || state === 'win')) startRun();
    if (ev.code !== 'F12') initAudio();
  });
  window.addEventListener('keyup', function (ev) { keys[ev.code] = false; });
  canvas.addEventListener('click', function (ev) {
    initAudio();
    if (state === 'title' || state === 'gameover' || state === 'win') { startRun(); return; }
    var r = canvas.getBoundingClientRect();
    var mx = (ev.clientX - r.left) * (W / r.width);
    var my = (ev.clientY - r.top) * (H / r.height);
    if (state === 'playing' && mx > W - 190 && my < 60) { state = 'paused'; }
    else if (state === 'paused' && mx > W / 2 - 110 && mx < W / 2 + 110 && my > 380 && my < 440) { state = 'playing'; }
  });
  function bindTouch(id, name) {
    var el = document.getElementById(id);
    if (!el) return;
    var on = function (ev) { ev.preventDefault(); touch[name] = true; initAudio(); };
    var off = function (ev) { ev.preventDefault(); touch[name] = false; };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointerleave', off);
    el.addEventListener('pointercancel', off);
  }
  bindTouch('t-up', 'up'); bindTouch('t-down', 'down');
  bindTouch('t-left', 'left'); bindTouch('t-right', 'right'); bindTouch('t-brake', 'brake');

  // ---- audio: synthesized engine hum + chimes, no assets ----
  var AC = null, engineOsc = null, engineOsc2 = null, engineGain = null;
  function initAudio() {
    if (AC || SHOT || SELFTEST) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      AC = new Ctx();
      engineGain = AC.createGain(); engineGain.gain.value = 0;
      engineGain.connect(AC.destination);
      engineOsc = AC.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 52;
      engineOsc2 = AC.createOscillator(); engineOsc2.type = 'triangle'; engineOsc2.frequency.value = 104;
      var g2 = AC.createGain(); g2.gain.value = 0.5;
      engineOsc.connect(engineGain); engineOsc2.connect(g2); g2.connect(engineGain);
      engineOsc.start(); engineOsc2.start();
    } catch (e) { AC = null; }
  }
  function engineUpdate(throttle) {
    if (!AC || !engineGain) return;
    var target = (muted || state !== 'playing') ? 0 : (0.03 + throttle * 0.05);
    engineGain.gain.setTargetAtTime(target, AC.currentTime, 0.1);
    if (engineOsc) engineOsc.frequency.setTargetAtTime(46 + throttle * 46 + plane.vx * 0.08, AC.currentTime, 0.1);
  }
  function chime() {
    if (!AC || muted) return;
    try {
      [523.25, 659.25, 783.99].forEach(function (f, i) {
        var o = AC.createOscillator(), g = AC.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, AC.currentTime + i * 0.09);
        g.gain.exponentialRampToValueAtTime(0.16, AC.currentTime + i * 0.09 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + i * 0.09 + 0.5);
        o.connect(g); g.connect(AC.destination);
        o.start(AC.currentTime + i * 0.09); o.stop(AC.currentTime + i * 0.09 + 0.55);
      });
    } catch (e) {}
  }
  function crashSound() {
    if (!AC || muted) return;
    try {
      var o = AC.createOscillator(), g = AC.createGain();
      o.type = 'square'; o.frequency.setValueAtTime(120, AC.currentTime);
      o.frequency.exponentialRampToValueAtTime(28, AC.currentTime + 0.5);
      g.gain.setValueAtTime(0.2, AC.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + 0.55);
      o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + 0.6);
    } catch (e) {}
  }
  function winSound() {
    if (!AC || muted) return;
    try {
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
        var o = AC.createOscillator(), g = AC.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, AC.currentTime + i * 0.12);
        g.gain.exponentialRampToValueAtTime(0.14, AC.currentTime + i * 0.12 + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + i * 0.12 + 0.7);
        o.connect(g); g.connect(AC.destination);
        o.start(AC.currentTime + i * 0.12); o.stop(AC.currentTime + i * 0.12 + 0.75);
      });
    } catch (e) {}
  }

  // ---- autopilot (smoke-test driver, also powers ?selftest=1) ----
  var autopilot = SELFTEST;
  function autopilotInput() {
    var t = nextTarget();
    var out = { up: false, down: false, left: false, right: false, brake: false };
    if (!t) return out;
    var padX = t.cx, padY = t.padTop;
    var dx = padX - plane.x;
    var approachAlt = padY + 300;
    var wantVx = Math.abs(dx) > 700 ? 210 : (Math.abs(dx) > 260 ? 120 : 55);
    if (Math.abs(dx) < 120) wantVx = 30;
    if (plane.vx < wantVx - 12) out.right = true;
    if (plane.vx > wantVx + 12) out.left = true;
    // altitude control: climb toward approach altitude, then descend onto the pad
    var wantY = Math.abs(dx) > 260 ? approachAlt : padY + 26;
    var vyWant = (wantY - plane.y) * 0.9;
    vyWant = Math.max(-150, Math.min(150, vyWant));
    if (plane.vy < vyWant - 25) out.up = true;
    if (plane.vy > vyWant + 25) out.down = true;
    if (Math.abs(dx) < 200 && Math.abs(plane.vy) > 120) out.brake = true;
    if (Math.abs(dx) < 90 && plane.y - padY < 90) out.brake = true;
    return out;
  }

  // ---- physics + rules ----
  function update(dt) {
    if (state !== 'playing') return;
    elapsed += dt; legTime += dt;
    if (toastT > 0) toastT -= dt;
    if (flashT > 0) flashT -= dt;
    if (shakeT > 0) shakeT -= dt;

    // wind: gusts change every few seconds, stronger near later islands
    var tgt = nextTarget();
    var baseWind = tgt ? tgt.wind : 0;
    gustTimer -= dt;
    if (gustTimer <= 0) {
      gustTimer = rr(2.2, 4.2);
      windTarget = baseWind + rr(-38, 38);
    }
    windNow += (windTarget - windNow) * Math.min(1, dt * 0.9);

    var inp = autopilot ? autopilotInput() : input();
    var throttling = inp.up && fuel > 0;

    var lift = throttling ? 560 : 0;
    plane.vy += (lift - 300) * dt;
    if (inp.down) plane.vy -= 280 * dt;
    plane.vy = Math.max(-340, Math.min(390, plane.vy));
    if (inp.right) plane.vx += 300 * dt;
    if (inp.left) plane.vx -= 300 * dt;
    if (!inp.right && !inp.left) plane.vx += (150 - plane.vx) * Math.min(1, dt * 0.8);
    plane.vx = Math.max(25, Math.min(340, plane.vx));
    if (inp.brake) {
      plane.vx *= Math.max(0, 1 - 2.1 * dt);
      plane.vy *= Math.max(0, 1 - 1.3 * dt);
    }
    plane.vx += windNow * dt * 0.55;
    var prevY = plane.y;
    plane.x += plane.vx * dt;
    plane.y += plane.vy * dt;
    plane.angle = Math.max(-0.32, Math.min(0.32, plane.vy * 0.0009 + (plane.vx - 150) * 0.0004));

    if (throttling) fuel -= 2.2 * dt;
    else fuel -= 0.5 * dt;
    if (inp.brake) fuel -= 0.5 * dt;
    if (fuel <= 0) { fuel = 0; }

    // fuel cans
    for (var ci = 0; ci < cans.length; ci++) {
      var can = cans[ci];
      if (can.taken) continue;
      var cy = can.y + Math.sin(performance.now() / 700 + can.phase) * 14;
      var dx = plane.x - can.x, dy = plane.y - cy;
      if (dx * dx + dy * dy < 48 * 48) {
        can.taken = true;
        fuel = Math.min(100, fuel + 25);
        score += 10;
        showToast('FUEL +25');
        chime();
      }
    }

    // ground: a gentle touchdown anywhere on the meadow is a field landing
    // (the plane can take off again); a hard impact is a crash.
    if (plane.y <= 16) {
      if (Math.abs(plane.vy) < 150 && Math.abs(plane.vx) < 190) {
        plane.y = 16; plane.vy = 0; plane.vx *= 0.94;
      } else {
        plane.y = 16;
        crash('ground');
        return;
      }
    }
    if (plane.x < 40) { plane.x = 40; plane.vx = Math.abs(plane.vx); }

    // islands: land on the pad, or hit the rock. A landing only counts when the
    // plane crosses the pad level from above while descending onto it.
    for (var ii = 0; ii < islands.length; ii++) {
      var isl = islands[ii];
      var halfW = isl.w / 2, halfPad = isl.padW / 2;
      if (Math.abs(plane.x - isl.cx) > halfW + 30) continue;
      var crossed = prevY > isl.padTop + 14 && plane.y <= isl.padTop + 14;
      if (crossed) {
        if (Math.abs(plane.x - isl.cx) <= halfPad) {
          if (Math.abs(plane.vy) <= 150 && Math.abs(plane.vx) <= 175) {
            plane.y = isl.padTop + 14; plane.vy = 0; plane.vx *= 0.9;
            if (!isl.delivered) deliver(isl);
          } else if (plane.vy < -150) {
            plane.y = isl.padTop + 14; plane.vy = 190;
            damage(1, 'hard landing on ' + isl.name);
          }
        } else {
          plane.y = isl.padTop + 16; plane.vy = 210;
          damage(1, 'clipped ' + isl.name + ' rock');
        }
      } else if (plane.y < isl.padTop - 6 && plane.y > isl.padTop - 220) {
        // flew into the island's side below pad level: bounce out, take a hit
        plane.y = isl.padTop + 16; plane.vy = 210;
        damage(1, 'clipped ' + isl.name + ' rock');
      } else if (plane.y <= isl.padTop + 14 && Math.abs(plane.x - isl.cx) <= halfPad && !isl.delivered
          && Math.abs(plane.vy) <= 150 && Math.abs(plane.vx) <= 175 && plane.vy <= 0) {
        // resting/rolling on the pad after a soft touchdown
        plane.y = isl.padTop + 14; plane.vy = 0; plane.vx *= 0.9;
        deliver(isl);
      }
    }

    // out of fuel with no landing in sight: glide only; crash handled by ground/island
    engineUpdate(throttling ? 1 : 0.25);
  }

  function deliver(isl) {
    isl.delivered = true;
    parcels++;
    var bonus = Math.max(0, Math.round(90 - legTime));
    score += 100 + bonus;
    legTime = 0;
    deliveredAt = elapsed;
    showToast('PARCEL DELIVERED  +' + (100 + bonus) + '  —  ' + isl.name);
    chime();
    if (parcels >= 8) winRun();
    else {
      var nt = nextTarget();
      if (nt) setTimeout(function () { if (state === 'playing') showToast('NEXT: ' + nt.name + ' ISLAND'); }, 2600);
    }
  }

  // ---- rendering ----
  var animT = 0;
  function sx(wx) { return wx - camX; }
  function sy(wy) { return PLAY_BOTTOM - (wy - camY); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function mixColor(c1, c2, t) {
    return 'rgb(' + Math.round(lerp(c1[0], c2[0], t)) + ',' + Math.round(lerp(c1[1], c2[1], t)) + ',' + Math.round(lerp(c1[2], c2[2], t)) + ')';
  }
  function skyColors(p) {
    // dawn -> day -> dusk -> night
    var stops = [
      [0.00, [43, 58, 103], [232, 144, 124], [255, 217, 160]],
      [0.25, [47, 127, 201], [121, 181, 224], [207, 238, 247]],
      [0.60, [47, 127, 201], [121, 181, 224], [207, 238, 247]],
      [0.85, [58, 45, 94], [198, 95, 122], [255, 179, 107]],
      [1.00, [10, 16, 48], [28, 42, 82], [58, 74, 122]]
    ];
    for (var i = 0; i < stops.length - 1; i++) {
      if (p >= stops[i][0] && p <= stops[i + 1][0]) {
        var t = (p - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
        return [mixColor(stops[i][1], stops[i + 1][1], t), mixColor(stops[i][2], stops[i + 1][2], t), mixColor(stops[i][3], stops[i + 1][3], t)];
      }
    }
    return [mixColor(stops[0][1], stops[0][1], 0), mixColor(stops[0][2], stops[0][2], 0), mixColor(stops[0][3], stops[0][3], 0)];
  }

  function drawSky() {
    var p = progress();
    var cols = skyColors(p);
    var g = ctx.createLinearGradient(0, 0, 0, PLAY_BOTTOM);
    g.addColorStop(0, cols[0]); g.addColorStop(0.55, cols[1]); g.addColorStop(1, cols[2]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, PLAY_BOTTOM);
    // stars late in the route
    if (p > 0.7) {
      ctx.fillStyle = 'rgba(255,255,255,' + Math.min(0.9, (p - 0.7) * 3) + ')';
      for (var s = 0; s < 70; s++) {
        var sxp = (s * 173.3) % W, syp = (s * 97.7) % 300;
        ctx.fillRect(sxp, syp, 2, 2);
      }
    }
    // sun arcs across the sky, moon takes over near the depot
    var sunX = 150 + p * 950, sunY = 150 - Math.sin(p * Math.PI) * 70;
    if (p < 0.85) {
      ctx.fillStyle = '#ffd76e';
      ctx.beginPath(); ctx.arc(sunX, sunY, 42, 0, 6.29); ctx.fill();
      ctx.fillStyle = 'rgba(255,215,110,0.25)';
      ctx.beginPath(); ctx.arc(sunX, sunY, 62, 0, 6.29); ctx.fill();
    }
    if (p > 0.8) {
      ctx.fillStyle = '#e8ecf5';
      ctx.beginPath(); ctx.arc(1080, 110, 34, 0, 6.29); ctx.fill();
      ctx.fillStyle = 'rgba(10,16,48,0.35)';
      ctx.beginPath(); ctx.arc(1068, 102, 30, 0, 6.29); ctx.fill();
    }
  }

  function drawMountains() {
    ctx.fillStyle = 'rgba(70,90,140,0.45)';
    ctx.beginPath(); ctx.moveTo(0, PLAY_BOTTOM);
    for (var x = -100; x <= W + 100; x += 40) {
      var wx = x + camX * 0.25;
      var h = 60 + Math.sin(wx * 0.004) * 46 + Math.sin(wx * 0.011 + 2) * 26;
      ctx.lineTo(x, PLAY_BOTTOM - 40 - h);
    }
    ctx.lineTo(W, PLAY_BOTTOM); ctx.closePath(); ctx.fill();
  }

  function drawClouds() {
    for (var i = 0; i < clouds.length; i++) {
      var c = clouds[i];
      var par = [0.3, 0.55, 0.8][c.layer];
      var span = W + 500;
      var cxp = (((c.x + animT * c.v - camX * par) % span) + span) % span - 250;
      var cyp = c.y - camY * par * 0.4;
      if (cyp < -40 || cyp > PLAY_BOTTOM + 40) continue;
      ctx.fillStyle = 'rgba(255,255,255,' + (0.55 + c.layer * 0.14) + ')';
      ctx.beginPath();
      ctx.ellipse(cxp, cyp, 70 * c.s, 22 * c.s, 0, 0, 6.29);
      ctx.ellipse(cxp - 40 * c.s, cyp + 8 * c.s, 44 * c.s, 16 * c.s, 0, 0, 6.29);
      ctx.ellipse(cxp + 42 * c.s, cyp + 7 * c.s, 46 * c.s, 17 * c.s, 0, 0, 6.29);
      ctx.fill();
    }
  }

  function drawGround() {
    var gy = sy(0);
    if (gy > PLAY_BOTTOM + 200) return;
    // meadow
    var g = ctx.createLinearGradient(0, gy - 130, 0, PLAY_BOTTOM);
    g.addColorStop(0, '#7cc24f'); g.addColorStop(1, '#3f7d2c');
    ctx.fillStyle = g;
    ctx.fillRect(0, Math.max(gy, 0), W, PLAY_BOTTOM - Math.max(gy, 0));
    // rolling hills
    for (var i = 0; i < hills.length; i++) {
      var hl = hills[i];
      var hx = sx(hl.x);
      if (hx < -220 || hx > W + 220) continue;
      ctx.fillStyle = ['#69aa44', '#5d9c3c', '#74b456'][hl.c];
      ctx.beginPath(); ctx.ellipse(hx, gy + 26, 190, hl.h, 0, Math.PI, 0); ctx.fill();
    }
    // river
    var rx0 = sx(6100), rx1 = sx(6450);
    if (rx1 > 0 && rx0 < W) {
      ctx.fillStyle = '#4fa8dd';
      ctx.fillRect(Math.max(0, rx0), gy, Math.min(W, rx1) - Math.max(0, rx0), PLAY_BOTTOM - gy);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(Math.max(0, rx0) + 8, gy + 10, 4, PLAY_BOTTOM - gy - 10);
    }
    // houses
    for (var j = 0; j < houses.length; j++) {
      var ho = houses[j];
      var hx2 = sx(ho.x);
      if (hx2 < -80 || hx2 > W + 80) continue;
      var hy = gy;
      ctx.fillStyle = '#f2e3c2'; ctx.fillRect(hx2, hy - ho.h, ho.w, ho.h);
      ctx.fillStyle = '#b4503c';
      ctx.beginPath(); ctx.moveTo(hx2 - 4, hy - ho.h); ctx.lineTo(hx2 + ho.w / 2, hy - ho.h - 18); ctx.lineTo(hx2 + ho.w + 4, hy - ho.h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = ho.lit ? '#ffd76e' : '#33415e';
      ctx.fillRect(hx2 + 6, hy - ho.h + 8, 10, 12);
      ctx.fillRect(hx2 + ho.w - 16, hy - ho.h + 8, 10, 12);
    }
    // trees
    for (var k = 0; k < trees.length; k++) {
      var tr = trees[k];
      var tx = sx(tr.x);
      if (tx < -40 || tx > W + 40) continue;
      var th = 34 * tr.s;
      ctx.fillStyle = '#6b4423'; ctx.fillRect(tx - 2, gy - th * 0.4, 4, th * 0.4);
      ctx.fillStyle = ['#2f7d32', '#388e3c', '#43a047', '#2e7d32'][tr.c];
      ctx.beginPath(); ctx.moveTo(tx, gy - th); ctx.lineTo(tx - th * 0.45, gy - th * 0.35); ctx.lineTo(tx + th * 0.45, gy - th * 0.35); ctx.closePath(); ctx.fill();
    }
    // home airfield runway
    var r0 = sx(HOME.x0), r1 = sx(HOME.x1);
    if (r1 > 0 && r0 < W) {
      ctx.fillStyle = '#3a3f4a'; ctx.fillRect(r0, gy - 12, r1 - r0, 12);
      ctx.fillStyle = '#f5f5f5';
      for (var d = r0 + 14; d < r1 - 10; d += 44) ctx.fillRect(d, gy - 8, 24, 4);
      ctx.fillStyle = '#ffcf4d';
      ctx.font = 'bold 15px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('SKY COURIER FIELD', (r0 + r1) / 2, gy - 22);
      // windsock
      var wxp = sx(HOME.x1 + 60);
      ctx.strokeStyle = '#888'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(wxp, gy); ctx.lineTo(wxp, gy - 52); ctx.stroke();
      ctx.fillStyle = '#ff7a3c';
      ctx.beginPath(); ctx.moveTo(wxp, gy - 52);
      ctx.lineTo(wxp + (windNow >= 0 ? 30 : -30), gy - 46);
      ctx.lineTo(wxp, gy - 40); ctx.closePath(); ctx.fill();
      // hangar
      ctx.fillStyle = '#8d99ae'; ctx.fillRect(sx(HOME.x0 - 130), gy - 64, 110, 64);
      ctx.fillStyle = '#5c677d';
      ctx.beginPath(); ctx.moveTo(sx(HOME.x0 - 130), gy - 64); ctx.lineTo(sx(HOME.x0 - 75), gy - 92); ctx.lineTo(sx(HOME.x0 - 20), gy - 64); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#2b2f3a'; ctx.fillRect(sx(HOME.x0 - 108), gy - 40, 66, 40);
    }
  }

  function drawIslands() {
    var blink = Math.floor(animT * 2) % 2 === 0;
    for (var i = 0; i < islands.length; i++) {
      var isl = islands[i];
      var cxp = sx(isl.cx), top = sy(isl.padTop);
      if (cxp < -isl.w || cxp > W + isl.w) continue;
      var halfW = isl.w / 2;
      // rock body
      ctx.fillStyle = '#7a6a58';
      ctx.beginPath();
      ctx.moveTo(cxp - halfW, top);
      ctx.lineTo(cxp - halfW * 0.72, top + 150);
      ctx.lineTo(cxp - halfW * 0.3, top + 196);
      ctx.lineTo(cxp + halfW * 0.18, top + 168);
      ctx.lineTo(cxp + halfW * 0.55, top + 198);
      ctx.lineTo(cxp + halfW * 0.85, top + 132);
      ctx.lineTo(cxp + halfW, top);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath();
      ctx.moveTo(cxp - halfW * 0.72, top + 150); ctx.lineTo(cxp - halfW * 0.3, top + 196);
      ctx.lineTo(cxp + halfW * 0.18, top + 168); ctx.lineTo(cxp + halfW * 0.3, top + 60);
      ctx.lineTo(cxp - halfW * 0.3, top + 60); ctx.closePath(); ctx.fill();
      // grass top
      ctx.fillStyle = isl.delivered ? '#69b455' : '#79c25a';
      ctx.beginPath(); ctx.ellipse(cxp, top + 2, halfW, 14, 0, Math.PI, 0); ctx.fill();
      ctx.fillRect(cxp - halfW, top - 2, isl.w, 6);
      // runway pad
      var pw = isl.padW / 2;
      ctx.fillStyle = '#33373f'; ctx.fillRect(cxp - pw, top - 12, isl.padW, 12);
      ctx.fillStyle = '#f5f5f5';
      for (var d = cxp - pw + 12; d < cxp + pw - 8; d += 34) ctx.fillRect(d, top - 8, 18, 3);
      // edge lights
      ctx.fillStyle = blink ? '#ffb52e' : '#c98a1b';
      ctx.beginPath(); ctx.arc(cxp - pw + 6, top - 14, 4, 0, 6.29); ctx.arc(cxp + pw - 6, top - 14, 4, 0, 6.29); ctx.fill();
      // island name + number (hidden under the end screens so text never collides)
      if (state !== 'win' && state !== 'gameover') {
        ctx.fillStyle = '#ffffff'; ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(isl.name + '  ·  PAD ' + (i + 1), cxp, top - 26);
      }
      if (isl.delivered) {
        if (state !== 'win' && state !== 'gameover') {
          ctx.fillStyle = '#37d67a'; ctx.font = 'bold 15px sans-serif';
          ctx.fillText('✓ DELIVERED', cxp, top - 46);
        }
        // parcel box left on the pad
        ctx.fillStyle = '#b07a3e'; ctx.fillRect(cxp + pw - 52, top - 34, 26, 22);
        ctx.fillStyle = '#8a5c28'; ctx.fillRect(cxp + pw - 40, top - 34, 3, 22);
      }
      // windsock on the island
      var wxp = cxp + halfW - 26;
      ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(wxp, top - 2); ctx.lineTo(wxp, top - 44); ctx.stroke();
      ctx.fillStyle = '#ff7a3c';
      ctx.beginPath(); ctx.moveTo(wxp, top - 44);
      ctx.lineTo(wxp + (isl.wind >= 0 ? 24 : -24), top - 39);
      ctx.lineTo(wxp, top - 34); ctx.closePath(); ctx.fill();
      // depot extras on the final island
      if (i === 7) {
        ctx.fillStyle = '#8d99ae'; ctx.fillRect(cxp - halfW + 18, top - 62, 96, 60);
        ctx.fillStyle = '#5c677d';
        ctx.beginPath(); ctx.moveTo(cxp - halfW + 18, top - 62); ctx.lineTo(cxp - halfW + 66, top - 88); ctx.lineTo(cxp - halfW + 114, top - 62); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#2b2f3a'; ctx.fillRect(cxp - halfW + 38, top - 38, 56, 36);
        if (state !== 'win' && state !== 'gameover') {
          ctx.fillStyle = '#ffcf4d'; ctx.font = 'bold 17px sans-serif';
          ctx.fillText('★ FINAL DEPOT ★', cxp, top - 96);
        }
      }
    }
  }

  function drawCans() {
    for (var i = 0; i < cans.length; i++) {
      var can = cans[i];
      if (can.taken) continue;
      var cxp = sx(can.x);
      if (cxp < -40 || cxp > W + 40) continue;
      var cyp = sy(can.y + Math.sin(animT * 1.6 + can.phase) * 14);
      ctx.fillStyle = 'rgba(255,80,60,0.25)';
      ctx.beginPath(); ctx.arc(cxp, cyp, 26 + Math.sin(animT * 3) * 2, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#d23b2e';
      ctx.beginPath(); ctx.roundRect(cxp - 13, cyp - 16, 26, 32, 5); ctx.fill();
      ctx.fillStyle = '#f5f5f5'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('FUEL', cxp, cyp + 4);
      ctx.fillStyle = '#ffd76e'; ctx.fillRect(cxp - 13, cyp - 20, 26, 4);
    }
  }

  function drawWindParticles() {
    var n = 26;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2;
    for (var i = 0; i < n; i++) {
      var px = ((i * 197.3 + animT * (90 + windNow * 2.2)) % (W + 120)) - 60;
      var py = (i * 89.7) % (PLAY_BOTTOM - 60) + 50;
      var len = 14 + Math.abs(windNow) * 0.35;
      var dir = windNow >= 0 ? 1 : -1;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + len * dir, py + len * 0.12 * dir); ctx.stroke();
    }
  }

  function drawPlane() {
    var px = sx(plane.x), py = sy(plane.y);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(plane.angle);
    // shadow on the ground far below is skipped; draw a soft drop shadow under the plane
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.beginPath(); ctx.ellipse(0, 26, 52, 7, 0, 0, 6.29); ctx.fill();
    // tail
    ctx.fillStyle = '#e8641f';
    ctx.beginPath(); ctx.moveTo(-42, -4); ctx.lineTo(-58, -26); ctx.lineTo(-48, -26); ctx.lineTo(-34, -6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c24e12';
    ctx.beginPath(); ctx.moveTo(-44, 2); ctx.lineTo(-62, 8); ctx.lineTo(-44, 10); ctx.closePath(); ctx.fill();
    // fuselage
    var fg = ctx.createLinearGradient(0, -16, 0, 16);
    fg.addColorStop(0, '#ffb35c'); fg.addColorStop(0.55, '#f07f2e'); fg.addColorStop(1, '#c85a17');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(-48, -2);
    ctx.quadraticCurveTo(-30, -18, 6, -16);
    ctx.quadraticCurveTo(40, -14, 52, -2);
    ctx.quadraticCurveTo(40, 10, 6, 12);
    ctx.quadraticCurveTo(-30, 12, -48, -2);
    ctx.closePath(); ctx.fill();
    // courier stripe
    ctx.fillStyle = '#0f7d8c';
    ctx.fillRect(-34, 2, 76, 5);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('SKY COURIER', 4, 0);
    // cockpit window, lit
    ctx.fillStyle = '#bfe9ff';
    ctx.beginPath(); ctx.moveTo(16, -14); ctx.quadraticCurveTo(30, -14, 36, -4); ctx.lineTo(16, -4); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.moveTo(22, -12); ctx.lineTo(28, -12); ctx.lineTo(24, -5); ctx.lineTo(19, -5); ctx.closePath(); ctx.fill();
    // wing
    ctx.fillStyle = '#f7f3e8';
    ctx.beginPath(); ctx.moveTo(-14, -12); ctx.lineTo(10, -12); ctx.lineTo(16, 2); ctx.lineTo(-20, 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#0f7d8c'; ctx.fillRect(-14, -12, 24, 3);
    // parcel crate slung below
    ctx.fillStyle = '#b07a3e'; ctx.fillRect(-8, 12, 24, 18);
    ctx.fillStyle = '#8a5c28'; ctx.fillRect(2, 12, 3, 18);
    ctx.fillStyle = '#e8c98f'; ctx.fillRect(-8, 19, 24, 3);
    // landing gear
    ctx.strokeStyle = '#333'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-28, 10); ctx.lineTo(-28, 22); ctx.moveTo(22, 10); ctx.lineTo(22, 22); ctx.stroke();
    ctx.fillStyle = '#222';
    ctx.beginPath(); ctx.arc(-28, 25, 6, 0, 6.29); ctx.arc(22, 25, 6, 0, 6.29); ctx.fill();
    // propeller, spinning
    var pr = animT * 28;
    ctx.strokeStyle = 'rgba(40,40,40,0.85)'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(52 + Math.cos(pr) * 26, -2 + Math.sin(pr) * 26);
    ctx.lineTo(52 - Math.cos(pr) * 26, -2 - Math.sin(pr) * 26);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(52 + Math.cos(pr + 1.57) * 26, -2 + Math.sin(pr + 1.57) * 26);
    ctx.lineTo(52 - Math.cos(pr + 1.57) * 26, -2 - Math.sin(pr + 1.57) * 26);
    ctx.stroke();
    ctx.fillStyle = '#333';
    ctx.beginPath(); ctx.arc(52, -2, 6, 0, 6.29); ctx.fill();
    // nav lights, blinking
    var blink = Math.floor(animT * 2.4) % 2 === 0;
    if (blink) {
      ctx.fillStyle = '#ff2e2e'; ctx.beginPath(); ctx.arc(-48, -2, 3.5, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#2eff5e'; ctx.beginPath(); ctx.arc(50, 8, 3.5, 0, 6.29); ctx.fill();
    }
    ctx.restore();
  }

  // ---- HUD + instrument panel ----
  function fmtTime(s) {
    var m = Math.floor(s / 60), ss = Math.floor(s % 60);
    return (m < 10 ? '0' : '') + m + ':' + (ss < 10 ? '0' : '') + ss;
  }
  function drawHUD() {
    ctx.fillStyle = 'rgba(8,18,36,0.72)'; ctx.fillRect(0, 0, W, TOP_BAR);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('▣ PARCELS ' + parcels + '/8', 16, 23);
    ctx.fillText('SCORE ' + score, 190, 23);
    ctx.fillText('⏱ ' + fmtTime(elapsed), 330, 23);
    // wind, centre
    var wdir = windNow >= 0 ? '→' : '←';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd76e';
    ctx.fillText('WIND ' + Math.abs(Math.round(windNow)) + ' ' + wdir, 640, 23);
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(560, 30, 160, 5);
    ctx.fillStyle = '#ffd76e';
    var wf = Math.min(1, Math.abs(windNow) / 120);
    ctx.fillRect(windNow >= 0 ? 640 : 640 - 80 * wf, 30, 80 * wf, 5);
    // hull hearts + fuel mini-bar + best, right
    ctx.textAlign = 'right';
    var hearts = '';
    for (var i = 0; i < 3; i++) hearts += i < hull ? '♥' : '♡';
    ctx.fillStyle = hull === 1 ? '#ff5b5b' : '#ff8fa3';
    ctx.fillText(hearts, 1080, 23);
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(1096, 15, 90, 12);
    ctx.fillStyle = fuel > 25 ? '#37d67a' : '#ff5b5b';
    ctx.fillRect(1096, 15, 90 * (fuel / 100), 12);
    ctx.fillStyle = '#fff'; ctx.fillText('BEST ' + best, 1264, 23);
    ctx.textBaseline = 'alphabetic';
    // beacon: point at the next pad when it is off-screen
    if (state === 'playing') {
      var t = nextTarget();
      if (t) {
        var tx = sx(t.cx), ty = sy(t.padTop);
        if (tx > W - 60 || tx < 60 || ty < TOP_BAR + 30 || ty > PLAY_BOTTOM - 30) {
          var bx = Math.max(70, Math.min(W - 70, tx));
          var by = Math.max(TOP_BAR + 40, Math.min(PLAY_BOTTOM - 40, ty));
          ctx.fillStyle = '#37d67a';
          ctx.beginPath(); ctx.moveTo(bx, by - 14); ctx.lineTo(bx + 12, by + 8); ctx.lineTo(bx - 12, by + 8); ctx.closePath(); ctx.fill();
          ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
          var btxt = 'NEXT: ' + t.name + '  ' + Math.max(0, Math.round((t.cx - plane.x) / 100) / 10) + 'km';
          ctx.fillText(btxt, Math.max(90, Math.min(W - 90, bx)), by + 28);
        }
      }
    }
    // toast
    if (toastT > 0 && toast) {
      ctx.globalAlpha = Math.min(1, toastT);
      ctx.fillStyle = 'rgba(8,18,36,0.8)';
      ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'center';
      var tw = ctx.measureText(toast).width + 36;
      ctx.fillRect(W / 2 - tw / 2, 56, tw, 34);
      ctx.fillStyle = '#ffd76e';
      ctx.fillText(toast, W / 2, 79);
      ctx.globalAlpha = 1;
    }
    // damage flash
    if (flashT > 0) {
      ctx.fillStyle = 'rgba(255,40,40,' + (flashT * 0.7) + ')';
      ctx.fillRect(0, 0, W, PLAY_BOTTOM);
    }
  }

  function gauge(x, y, r, value, max, label, unit) {
    // lit round gauge
    var glow = ctx.createRadialGradient(x, y, 4, x, y, r + 6);
    glow.addColorStop(0, 'rgba(255,210,122,0.28)'); glow.addColorStop(1, 'rgba(255,210,122,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, r + 6, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#101a2e'; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.29); ctx.fill();
    ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.29); ctx.stroke();
    ctx.fillStyle = '#e8ecf5'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
    for (var i = 0; i <= 10; i++) {
      var a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
      var x1 = x + Math.cos(a) * (r - 5), y1 = y + Math.sin(a) * (r - 5);
      var x2 = x + Math.cos(a) * (r - 11), y2 = y + Math.sin(a) * (r - 11);
      ctx.strokeStyle = '#8fa3c8'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    var na = Math.PI * 0.75 + (Math.max(0, Math.min(1, value / max))) * Math.PI * 1.5;
    ctx.strokeStyle = '#ffcf4d'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(na) * (r - 12), y + Math.sin(na) * (r - 12)); ctx.stroke();
    ctx.fillStyle = '#ffcf4d'; ctx.beginPath(); ctx.arc(x, y, 4, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px sans-serif';
    ctx.fillText(Math.round(value) + ' ' + unit, x, y + r - 12);
    ctx.fillStyle = '#9fb2d8'; ctx.font = '11px sans-serif';
    ctx.fillText(label, x, y + r + 14);
  }

  function drawPanel() {
    ctx.fillStyle = '#0d1526'; ctx.fillRect(0, PANEL_TOP, W, H - PANEL_TOP);
    ctx.fillStyle = '#ffd27a'; ctx.fillRect(0, PANEL_TOP, W, 2);
    var altFt = Math.max(0, Math.round(plane.y * 3.2));
    var spdKts = Math.round(plane.vx * 0.9 + Math.abs(plane.vy) * 0.25);
    var hdg = plane.vx >= 0 ? 90 : 270;
    gauge(90, 664, 36, spdKts, 220, 'AIRSPEED', 'kt');
    gauge(250, 664, 36, altFt, 2200, 'ALTIMETER', 'ft');
    // compass tape
    ctx.fillStyle = '#101a2e'; ctx.fillRect(360, 640, 560, 56);
    ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.strokeRect(360, 640, 560, 56);
    ctx.fillStyle = '#e8ecf5'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
    for (var d = -120; d <= 120; d += 30) {
      var hx = 640 + d * 2.1;
      var deg = ((hdg + d) % 360 + 360) % 360;
      ctx.fillStyle = d === 0 ? '#ffcf4d' : '#9fb2d8';
      ctx.fillText(String(deg).padStart(3, '0') + '°', hx, 662);
      ctx.fillRect(hx, 672, 2, d % 90 === 0 ? 12 : 7);
    }
    ctx.fillStyle = '#ffcf4d';
    ctx.beginPath(); ctx.moveTo(640, 640); ctx.lineTo(632, 630); ctx.lineTo(648, 630); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#9fb2d8'; ctx.font = '11px sans-serif';
    ctx.fillText('HEADING  ' + (hdg === 90 ? 'E — EASTBOUND' : 'W — WESTBOUND'), 640, 690);
    // fuel gauge
    ctx.fillStyle = '#101a2e'; ctx.fillRect(960, 640, 150, 56);
    ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.strokeRect(960, 640, 150, 56);
    ctx.fillStyle = fuel > 25 ? '#37d67a' : '#ff5b5b';
    ctx.fillRect(966, 646, 138 * (fuel / 100), 22);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('FUEL ' + Math.round(fuel) + '%', 1035, 663);
    ctx.fillStyle = '#9fb2d8'; ctx.font = '11px sans-serif';
    ctx.fillText(fuel <= 0 ? 'EMPTY — GLIDE ONLY' : 'FULL THROTTLE 2.2/s', 1035, 686);
    // wind dial
    ctx.fillStyle = '#101a2e'; ctx.fillRect(1130, 640, 130, 56);
    ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.strokeRect(1130, 640, 130, 56);
    ctx.fillStyle = '#ffd76e'; ctx.font = 'bold 20px sans-serif';
    ctx.fillText((windNow >= 0 ? '→' : '←') + ' ' + Math.abs(Math.round(windNow)), 1195, 668);
    ctx.fillStyle = '#9fb2d8'; ctx.font = '11px sans-serif';
    ctx.fillText('WIND', 1195, 686);
  }

  // ---- screens ----
  function panel(title, lines, accent) {
    ctx.fillStyle = 'rgba(6,12,26,0.78)'; ctx.fillRect(0, 0, W, PLAY_BOTTOM);
    ctx.fillStyle = accent; ctx.font = 'bold 64px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(title, W / 2, 210);
    ctx.fillStyle = '#fff'; ctx.font = '20px sans-serif';
    for (var i = 0; i < lines.length; i++) ctx.fillText(lines[i], W / 2, 268 + i * 32);
  }
  function drawTitle() {
    panel('SKY COURIER', [
      'Fly the mail plane across 8 sky-islands — land soft on each runway to drop the parcel.',
      '↑ / W throttle   ↓ / S descend   ← → steer   SPACE air brake   P pause   M mute',
      'Mind the wind, watch the fuel, guard the hull: 3 hard hits and the run is over.',
      '',
      'CLICK OR PRESS ENTER TO FLY'
    ], '#ffd76e');
    ctx.fillStyle = '#9fb2d8'; ctx.font = '16px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('BEST SCORE  ' + best, W / 2, 470);
    ctx.fillStyle = '#37d67a'; ctx.font = 'bold 18px sans-serif';
    ctx.fillText('▶  START FLYING', W / 2, 520);
  }
  function drawPaused() {
    panel('PAUSED', ['Press P or click RESUME to keep flying.', ''], '#9fb2d8');
    ctx.fillStyle = '#37d67a'; ctx.font = 'bold 20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('▶  RESUME', W / 2, 410);
  }
  function drawGameOver() {
    panel('CRASHED!', [
      'The courier went down' + (window.__skyCourierCrash ? ' — ' + window.__skyCourierCrash : '') + '.',
      'Parcels delivered: ' + parcels + '/8     Score: ' + score,
      'Best score: ' + best,
      '',
      'Press R or click to fly again'
    ], '#ff5b5b');
  }
  function drawWin() {
    var w = window.__skyCourierWin || { fuelBonus: 0, timeBonus: 0 };
    panel('ALL PARCELS DELIVERED!', [
      '8/8 islands served — the sky-mail run is complete.',
      'Parcels 800  +  fuel bonus ' + w.fuelBonus + '  +  time bonus ' + w.timeBonus,
      'TOTAL SCORE  ' + score + '     Best score: ' + best,
      '',
      'Press R or click to fly again'
    ], '#37d67a');
  }

  // ---- camera + main loop ----
  function updateCamera(dt) {
    var tx = Math.max(0, plane.x - 430);
    var ty = Math.max(0, plane.y - 250);
    var k = Math.min(1, dt * 4);
    camX += (tx - camX) * k;
    camY += (ty - camY) * k;
    if (state === 'title') { camX = 0; camY = 0; }
  }

  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.033, (now - last) / 1000 || 0.016);
    last = now;
    animT += dt;
    if (!pausedFrozen) update(dt);
    updateCamera(dt);
    ctx.save();
    if (shakeT > 0) ctx.translate(rr(-1, 1) * shakeT * 30, rr(-1, 1) * shakeT * 30);
    drawSky();
    drawMountains();
    drawClouds();
    drawGround();
    drawIslands();
    drawCans();
    drawWindParticles();
    drawPlane();
    ctx.restore();
    drawHUD();
    drawPanel();
    if (state === 'title') drawTitle();
    else if (state === 'paused') drawPaused();
    else if (state === 'gameover') drawGameOver();
    else if (state === 'win') drawWin();
    window.__skyCourier = {
      state: state, parcels: parcels, score: score, fuel: Math.round(fuel),
      hull: hull, x: Math.round(plane.x), y: Math.round(plane.y),
      vx: Math.round(plane.vx), vy: Math.round(plane.vy),
      elapsed: Math.round(elapsed), errors: errors
    };
    if (SELFTEST) selftestTick();
    requestAnimationFrame(frame);
  }

  // ---- shot modes: deterministic states for screenshots ----
  function applyShot() {
    if (!SHOT) return;
    pausedFrozen = true;
    if (SHOT === 'start') {
      state = 'title';
      plane = { x: 400, y: 16, vx: 0, vy: 0, angle: 0 };
    } else if (SHOT === 'play') {
      islands[0].delivered = true; islands[1].delivered = true;
      parcels = 2; score = 215; fuel = 78; hull = 3;
      plane = { x: 4200, y: 520, vx: 190, vy: 12, angle: 0.04 };
      windNow = 46; windTarget = 46;
      elapsed = 96; state = 'playing';
      toast = 'PARCEL DELIVERED  +100  —  HERON'; toastT = 99;
    } else if (SHOT === 'landing') {
      islands[0].delivered = true;
      parcels = 1; score = 105; fuel = 88; hull = 3;
      plane = { x: islands[1].cx, y: islands[1].padTop + 62, vx: 72, vy: -58, angle: -0.06 };
      windNow = -24; windTarget = -24;
      elapsed = 41; state = 'playing';
      toast = 'EASE HER DOWN — HERON PAD AHEAD'; toastT = 99;
    } else if (SHOT === 'win') {
      for (var i = 0; i < islands.length; i++) islands[i].delivered = true;
      parcels = 8; score = 1240; fuel = 64; hull = 3;
      plane = { x: islands[7].cx, y: islands[7].padTop + 14, vx: 0, vy: 0, angle: 0 };
      elapsed = 238; state = 'win';
      window.__skyCourierWin = { fuelBonus: 64, timeBonus: 362 };
    }
    camX = Math.max(0, plane.x - 430);
    camY = Math.max(0, plane.y - 250);
    if (SHOT === 'win') camY = Math.max(0, plane.y - 330); // keep the depot below the win text
  }

  // ---- self-test: autopilot smoke test, results into #selftest ----
  var selftestDone = false, selftestEl = document.getElementById('selftest');
  function selftestTick() {
    if (selftestDone) return;
    var done = parcels >= 3 || state === 'gameover' || state === 'win' || elapsed > 90;
    if (!done) {
      selftestEl.textContent = JSON.stringify({ running: true, parcels: parcels, score: score, fuel: Math.round(fuel), hull: hull, x: Math.round(plane.x), state: state });
      return;
    }
    selftestDone = true;
    var result = {
      done: true, parcels: parcels, score: score, fuel: Math.round(fuel), hull: hull,
      state: state, elapsed: Math.round(elapsed), x: Math.round(plane.x), y: Math.round(plane.y),
      crash: window.__skyCourierCrash || null, errors: errors
    };
    selftestEl.textContent = JSON.stringify(result);
    document.title = 'SELFTEST ' + JSON.stringify(result);
  }

  applyShot();
  if (SELFTEST) { startRun(); autopilot = true; }
  requestAnimationFrame(frame);
})();
