/* Marble Dash core: level data + physics. No rendering here, so it can be tested headlessly. */
(function (root) {
  'use strict';
  const R = 0.5, G = 26, JUMP = 12.5, PADJUMP = 17;
  const DIFFS = [
    { name: 'Easy', speed: 10.5, gap: 0.7, width: 1.2, lat: 8, spd: 0.7 },
    { name: 'Medium', speed: 13.5, gap: 1, width: 1, lat: 10, spd: 1 },
    { name: 'Hard', speed: 16.5, gap: 1.2, width: 0.88, lat: 12, spd: 1.3 }
  ];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function moveOff(p, t) { return p.move ? p.move.amp * Math.sin(t * p.move.spd + p.move.ph) : 0; }
  function cxBase(p, s) {
    const u = clamp((s - p.s0) / p.len, 0, 1), e = u * u * (3 - 2 * u);
    return p.par ? cxBase(p.par, s) + p.off0 + (p.off1 - p.off0) * e : p.cx0 + (p.cx1 - p.cx0) * e;
  }
  function slopeOf(p) { return p.par ? slopeOf(p.par) + (p.yo1 - p.yo0) / p.len : (p.y1 - p.y0) / p.len; }
  function cxAt(p, s, t) { return cxBase(p, s) + moveOff(p, t); }
  function yAt(p, s) {
    const u = clamp((s - p.s0) / p.len, 0, 1);
    return p.par ? yAt(p.par, s) + p.yo0 + (p.yo1 - p.yo0) * u : p.y0 + (p.y1 - p.y0) * u;
  }
  function pieceAt(L, s) {
    const a = L.pieces; let lo = 0, hi = a.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m].s0 <= s) lo = m; else hi = m - 1; }
    return a[lo];
  }
  // the marble's path through a funnel: spirals down the cone, then drops through the hole to the track below. u = 0..1
  function funnelPos(p, u) {
    const Rin = 0.8, top = p.y0 - 0.15;
    if (u < 0.8) {
      const v = u / 0.8, rho = p.R0 - (p.R0 - Rin) * Math.pow(v, 0.85), phi = Math.PI + v * 2.25 * Math.PI * 2;
      return { s: p.sc + rho * Math.cos(phi), x: p.cx + rho * Math.sin(phi), y: top - p.depth * (p.R0 - rho) / (p.R0 - Rin) + R };
    }
    const v = (u - 0.8) / 0.2, yb = top - p.depth + R;
    return { s: p.sc, x: p.cx, y: yb + (p.y1 + R - yb) * v * v };
  }
  function obX(o, t) { return o.amp ? o.bx + o.amp * Math.sin(t * o.spd + o.ph) : o.x; }

  /* ---------------- Level building blocks ----------------
     Builder: b.p(len,{dx,dy,w,rail,move}) main track piece, b.g(len,{dy}) gap, b.fork(len) empty stretch for branches,
     b.br(side,{t0,t1,y0,y1}) branch inside a fork, b.lane(side,mode,{t0,t1}) side track beside the main track,
     b.c() coins, b.o() obstacle ({d} = minimum difficulty), b.w() power-up, b.boost(t), b.jpad(t), b.hint(txt,t).
     x positions are lane fractions (-1 .. 1), t is 0..1 along the current piece. */
  const B = { // branch contents for forks: (b, side)
    safe(b, sd) { b.br(sd).c(5, 0, .15, .85); },
    coins(b, sd) { b.br(sd).c(11, 0, .08, .92); },
    boost(b, sd) { b.br(sd).boost(.1).c(10, 0, .2, .95); },
    blocks(b, sd) { b.br(sd).o('block', .3, -.5).o('block', .6, .5).o('block', .85, -.5, { d: 1 }).c(4, .5, .2, .4).c(4, -.5, .5, .7).w('magnet', .12, 0); },
    spikes(b, sd) { b.br(sd).o('spikes', .3, -.5, { hw: .7 }).o('spikes', .6, .5, { hw: .7 }).o('spikes', .85, -.5, { hw: .7, d: 1 }).c(4, .5, .2, .4).c(4, -.5, .5, .7).w('shield', .1, 0); },
    saws(b, sd) { b.br(sd).o('saw', .35, 0, { amp: .8 }).o('saw', .7, 0, { amp: .8, ph: 2 }).c(11, 0, .12, .95).w('shield', .06, 0); },
    bumpers(b, sd) { b.br(sd).o('bumper', .3, -.4).o('bumper', .55, .4).o('bumper', .8, -.4).c(4, .5, .2, .45).c(4, -.5, .5, .7).c(3, .5, .75, .95); },
    high(b, sd) {
      b.br(sd, { t1: .25, y1: 3 }).c(3); b.br(sd, { t0: .25, t1: .7, y0: 3 }).c(7).w('magnet', .5, 0); b.br(sd, { t0: .7, y0: 3, y1: 0 }).c(4);
    },
    hops(b, sd) {
      const g = (3.2 + 1.2 * b.d) / b.main.len;
      b.br(sd, { t1: .4 }).c(6).w('shield', .5, 0); b.br(sd, { t0: .4 + g }).c(7);
    }
  };
  const S = { // sections: (b, ...args)
    start(b) { b.p(16).c(5, 0, .4, .95); },
    hint(b, txt) { b.p(9).hint(txt, 0).c(2); },
    line(b, len) { len = len || 14; b.p(len).c(Math.round(len / 3)); },
    // turn (degrees, + = left) and height change spread smoothly over n pieces
    sweep(b, len, deg, dy, n, o, coins) {
      n = n || Math.max(3, Math.round(len / 7));
      const ws = []; for (let i = 0; i < n; i++) ws.push(Math.sin(Math.PI * (i + 0.5) / n) + 0.12);
      const sum = ws.reduce((a, v) => a + v, 0);
      for (let i = 0; i < n; i++) { b.p(len / n, Object.assign({ turn: deg * ws[i] / sum, dy: dy * ws[i] / sum }, o || {})); if (coins) b.c(coins, 0, 0.2, 0.8); }
    },
    // a smooth vertical curve. shape: ease (gentle-steep-gentle), in (gets steeper: a kicker ramp), out
    curve(b, len, dy, n, shape, o, coins) {
      const ws = []; for (let i = 0; i < n; i++) { const u = (i + 0.5) / n; ws.push(shape === 'in' ? u * u + 0.15 : shape === 'out' ? (1 - u) * (1 - u) + 0.15 : Math.sin(Math.PI * u) + 0.15); }
      const sum = ws.reduce((a, v) => a + v, 0);
      for (let i = 0; i < n; i++) { b.p(len / n, Object.assign({ dy: dy * ws[i] / sum }, o || {})); if (coins) b.c(coins, 0, 0.2, 0.8); }
    },
    // long swooping S-bends that rise and fall
    curves(b, n, w) { for (let i = 0; i < (n || 3); i++) S.sweep(b, 34, (i % 2 ? -1 : 1) * 80, i % 2 ? 3 : -6, 6, { w, rail: 1 }, 2); b.p(6).c(2); },
    bend(b, deg, dy, len) { S.sweep(b, len || Math.abs(deg) * 0.3 + 14, deg, dy || 0, 6, { rail: 1 }, 2); b.p(6).c(2); },
    // switchback hairpins zig-zagging down
    hairpins(b, n, drop) { b.p(6, { rail: 2 }); for (let i = 0; i < (n || 2); i++) { S.sweep(b, 34, (i % 2 ? -1 : 1) * 180, -(drop || 5), 7, { rail: 2 }, 1); b.p(8, { dy: -1.5, rail: 2 }).c(2); } },
    // corkscrew tower: round and round, down and down, inside a clear tube
    spiral(b, turns, drop, rad) {
      rad = rad || 11; turns = turns || 2; drop = Math.max(drop || 0, turns * 10); const q = Math.round(turns * 4), len = Math.PI * 2 * rad / 4, dir = b.spin = -(b.spin || 1);
      b.p(6, { rail: 2 }).c(2);
      for (let i = 0; i < q; i++) { b.p(len, { turn: 90 * dir, dy: -drop / q, rail: 2, tube: true, spiral: { rad, dir, first: i === 0 } }); b.c(2, 0, .25, .75); }
      b.p(10, { rail: 2 }).c(3);
    },
    // a big funnel: the marble swirls round the cone and drops out the bottom
    funnel(b) { b.p(12, { rail: 2 }).c(3, 0, .3, .9); b.funnel(); b.p(20, { rail: 2 }).c(4, 0, .4, .9); },
    // conveyor lift that carries the marble up a steep climb at a steady speed
    lift(b, h) {
      h = h || 10; b.p(6, { rail: 2 }).c(2);
      b.p(5, { dy: h * 0.1, lift: true, rail: 2 }); b.p(h * 1.6, { dy: h * 0.8, lift: true, rail: 2 }).c(Math.max(3, Math.round(h / 2)), 0, .1, .9); b.p(5, { dy: h * 0.1, lift: true, rail: 2 });
      b.p(8, { rail: 2 }).c(2);
    },
    // steep chute inside a clear tube
    chute(b, h) { h = h || 12; S.sweep(b, h * 2.4 + 10, 0, -h, 6, { rail: 2, tube: true }, 2); b.p(12).c(3); },
    hill(b, h) { h = h || 6; S.curve(b, h * 2.6 + 8, h, 5, 'ease', { rail: 1 }, 2); S.curve(b, h * 2.6 + 8, -h, 5, 'ease', { rail: 1 }, 2); b.p(6).c(2); },
    down(b, h) { S.bigDrop(b, h || 10); },
    bigDrop(b, h, deg) { h = h || 10; S.sweep(b, h * 3 + 14, deg || 0, -h, Math.max(6, Math.round(h / 2)), { rail: 1 }, 2); b.p(14).c(4); },
    // roll down into a deep dip, up a steep ramp, and fly off the end over a gap. Rolling off clears the gap; JUMP at the lip goes much higher.
    valleyJump(b, depth, gap, drop) {
      depth = depth || 8; gap = gap || 5; drop = drop == null ? 2 : drop;
      b.p(8, { tag: 'valley' }).c(2);
      S.curve(b, depth * 3 + 10, -depth, 6, 'ease', { rail: 1 }, 2);
      S.curve(b, depth * 1.4 + 6, depth * 0.7, 5, 'in', { rail: 2, kicker: true }, 1);
      b.g(gap * (b.d === 0 ? 0.8 : 1), { dy: -drop, raw: true }).c(5, 0, 0.1, 0.9, 0, 1.3).c(3, 0, 0.3, 0.7, 0, 6);
      b.p(64).c(6, 0, 0.3, 0.6);
    },
    // a row of big bumps
    rollers(b, n, a) { a = a || 3; for (let i = 0; i < (n || 3); i++) { S.curve(b, a * 3.4, a, 3, 'ease', { rail: 1 }); b.c(2, 0, .6, .9); S.curve(b, a * 3.4, -a, 3, 'ease', { rail: 1 }); b.c(1, 0, .5, .5); } b.p(8).c(2); },
    climb(b, h) { S.lift(b, h || 8); },
    coinField(b) { b.p(30).c(10, -.6).c(10, 0).c(10, .6); },
    zig(b) { b.p(20).c(4, -.7, .1, .45, .7).c(4, .7, .55, .9, -.7); },
    power(b, type) { b.p(10).w(type, .5, 0); },
    slalom(b, type, n, deg) {
      n = n || 3; b.p(12 * n + 4, { turn: deg || 0, rail: deg ? 1 : 0 }); const moving = type === 'saw' || type === 'slider';
      for (let i = 0; i < n; i++) {
        const t = (i + .7) / (n + .4), x = i % 2 ? .55 : -.55;
        if (moving) { b.o(type, t, 0, { amp: .8, ph: i * 2, d: i > 2 ? 1 : 0 }); b.c(3, 0, t + .08, t + .2); }
        else { b.o(type, t, x, { d: i > 2 ? 1 : 0 }); b.c(3, -x, t - .08, t + .08); }
      }
    },
    hops(b, n, len) { b.p(6); for (let i = 0; i < (n || 3); i++) { b.g(len || 3).c(3); b.p(12 * b.k).c(4); } },
    steps(b, n) { b.p(8).c(2); for (let i = 0; i < (n || 3); i++) { b.p(16 * b.k, { dy: 2.6 }).c(5); b.g(2.5).c(3); } b.p(14).c(3); },
    boostJump(b, gap, drop) {
      b.p(14).boost(.3).c(5, 0, .4, 1); b.p(12, { dy: 4, rail: 2 });
      b.g(gap || 6, { dy: -(drop || 3) }).c(5, 0, 0, 1, 0, 2.6); b.p(40).c(6, 0, .45, .9);
    },
    padJump(b, gap) { b.p(22).jpad(.85).c(4, 0, .1, .7); b.g(gap || 7).c(6, 0, 0, 1, 0, 4.8); b.p(18).c(4, 0, .45, .9); },
    movers(b, n) { b.p(6); for (let i = 0; i < (n || 2); i++) { b.g(2.5); b.p(12 * b.k, { move: [2.3, 1.2, i * 3.1], rail: 1 }); } b.g(2.5); b.p(12 * b.k).c(4); },
    narrow(b) { S.sweep(b, 30, 100, -3, 5, { w: 4.2, rail: 1 }, 2); S.sweep(b, 30, -100, -3, 5, { w: 4.2, rail: 1 }, 2); b.p(6).c(2); },
    field(b, type) { b.p(26, { w: 7 }).o(type, .25, 0).o(type, .5, -.7).o(type, .5, .7).o(type, .78, 0, { d: 1 }).c(4, -.4, .3, .45, .4).c(4, .4, .58, .72, -.4); },
    strips(b, n) { n = n || 2; b.p((12 * n + 6) * b.k); for (let i = 0; i < n; i++) { const t = (i + .8) / (n + .6); b.o('spikes', t, 0, { hw: 5, hd: .5 }).c(3, 0, t - .09, t + .09, 0, 1.8); } },
    spin(b, n) { n = n || 1; b.p((14 * n + 6) * b.k, { w: 7 }); for (let i = 0; i < n; i++) { const t = (i + .8) / (n + .6); b.o('spinner', t, 0, { spd: i % 2 ? -1.7 : 1.6 }).c(3, 0, t - .09, t + .09, 0, 1.8); } },
    smash(b) { b.p(34, { w: 8 }).w('giant', .08, 0).o('block', .3, -.8).o('block', .3, .8).o('block', .58, 0).o('block', .86, -.8).o('block', .86, .8).c(8, 0, .22, .95); },
    fork(b, l, r, len) { b.p(10, { w: 13 }).c(3, -.55, .3, .9).c(3, .55, .3, .9); b.fork((len || 40) * Math.max(1, b.k * 0.85)); B[l](b, -1); B[r](b, 1); const fp = b.main; fp.forkTypes = [l, r]; b.p(12, { w: 13 }).c(3); },
    // a bonus track beside the main one: jump across to get in, it curves back by itself
    sideLane(b, sd, type, pw) {
      b.p(14).c(3); b.lane(sd, 'run', { t0: .3 }).c(4);
      b.p(16).o(type, .3, -sd * .3).o(type, .78, sd * .2, { d: 1 }); b.lane(sd, 'run').c(6).w(pw || 'magnet', .5, 0);
      b.p(14).c(3, -sd * .5); b.lane(sd, 'out').c(4, 0, .1, .6);
    },
    // a side road that peels off and skips the jumps
    bypass(b, sd) {
      b.p(14).c(3, -sd * .4); b.lane(sd, 'in');
      for (let i = 0; i < 2; i++) { b.g(3).c(3); b.lane(sd, 'run'); b.p(12 * b.k).c(4); b.lane(sd, 'run').c(2); }
      b.g(3).c(3); b.lane(sd, 'run'); b.p(14).c(3, -sd * .4); b.lane(sd, 'out');
    }
  };
  const TH = (sky, a, b, side, floor) => ({ sky, a, b, side, floor });
  const LEVELS = [
    { name: 'First Roll', theme: TH(0x8fd3ff, 0x5ecb6b, 0x4fb85d, 0x2f7d3c, 0xf4e3c3), seq: [
      ['hint', 'Slide your finger left and right to steer!'], ['start'], ['curves', 2], ['hint', 'Down we go!'], ['bigDrop', 10], ['hint', 'Tap JUMP to hop over the gap!'], ['hops', 2, 2.5],
      ['power', 'magnet'], ['hill', 6], ['hint', 'Into the funnel!'], ['funnel'], ['hint', 'Pick a path! Left or right?'], ['fork', 'safe', 'coins'], ['hint', 'The conveyor carries you up!'], ['lift', 10],
      ['bigDrop', 14, 90], ['hint', 'Zoom down and fly off the ramp!'], ['valleyJump', 8, 4.5], ['curves', 2], ['padJump', 6]] },
    { name: 'Hop Hop', theme: TH(0x7fe0e0, 0xffd166, 0xf4b942, 0xc98a2b, 0xd7f0e8), seq: [
      ['start'], ['slalom', 'block', 3, 40], ['curves', 2], ['hops', 3], ['power', 'shield'], ['steps', 2], ['bigDrop', 12, -70], ['hint', 'Jump sideways onto the bonus track!'], ['sideLane', 1, 'block'],
      ['funnel'], ['lift', 12], ['valleyJump', 9, 5], ['fork', 'hops', 'blocks'], ['rollers', 3], ['bend', 140, -8], ['hops', 2, 3.5], ['padJump']] },
    { name: 'Bumper Park', theme: TH(0xffc6e0, 0xff8fb8, 0xff7aa8, 0xc44f7d, 0xfff0d6), seq: [
      ['start'], ['field', 'bumper'], ['curves', 3], ['hint', 'Round and round!'], ['spiral', 1.5, 11], ['hops', 2], ['power', 'magnet'], ['fork', 'boost', 'bumpers'], ['slalom', 'bumper', 3, -40],
      ['hint', 'The side road skips the jumps!'], ['bypass', -1], ['lift', 12], ['bigDrop', 16, 90], ['valleyJump', 9, 5.5], ['field', 'bumper'], ['funnel'], ['sideLane', -1, 'bumper', 'shield'], ['hill', 7], ['padJump', 7.5]] },
    { name: 'Spiky Path', theme: TH(0xffb37a, 0xb58cff, 0xa279f5, 0x6b4fb0, 0xf3e2ff), seq: [
      ['hint', 'Red spikes pop your marble. Steer around or jump!'], ['slalom', 'spikes', 3], ['power', 'shield'], ['hint', 'Jump over the spike strip!'], ['strips', 2], ['hairpins', 2, 5], ['hops', 3],
      ['fork', 'spikes', 'safe'], ['funnel'], ['lift', 14], ['valleyJump', 10, 6], ['slalom', 'spikes', 4, 45], ['sideLane', 1, 'spikes'], ['steps', 3], ['rollers', 3], ['spiral', 2, 14], ['strips', 3], ['curves', 2], ['padJump', 8]] },
    { name: 'Sky Bridges', theme: TH(0xa9c9ff, 0xffffff, 0xcfdcf5, 0x9fb3d9, 0xdde8ff), seq: [
      ['start'], ['slalom', 'slider', 2], ['hint', 'This bridge slides. Ride it across!'], ['movers', 1], ['power', 'magnet'], ['narrow'], ['fork', 'high', 'coins'], ['chute', 12], ['movers', 2],
      ['lift', 14], ['bigDrop', 18, -120], ['valleyJump', 10, 6.5, 2.5], ['bypass', 1], ['slalom', 'slider', 3], ['funnel'], ['sideLane', -1, 'block', 'shield'], ['movers', 2], ['hairpins', 2, 5], ['padJump', 8]] },
    { name: 'Spinner City', theme: TH(0x2b2f6b, 0x4dd6d0, 0x3fc2bc, 0x1f7f7b, 0x3a3f7a), seq: [
      ['start'], ['hint', 'Jump over the spinning bar!'], ['spin', 1], ['curves', 2], ['smash'], ['hops', 3], ['spiral', 2, 14], ['fork', 'high', 'blocks'], ['spin', 2], ['narrow'],
      ['lift', 14], ['valleyJump', 11, 6.5], ['power', 'shield'], ['slalom', 'slider', 3], ['funnel'], ['sideLane', 1, 'bumper'], ['spin', 2], ['movers', 1], ['rollers', 4], ['steps', 2], ['padJump', 8.5]] },
    { name: 'Saw Valley', theme: TH(0x47223a, 0xff9d4d, 0xf58a36, 0x9c4a12, 0x5a2e40), seq: [
      ['hint', 'Watch out for the rolling saws!'], ['slalom', 'saw', 2], ['bigDrop', 14, 90], ['power', 'shield'], ['hops', 3], ['fork', 'saws', 'safe'], ['hairpins', 3, 5], ['valleyJump', 11, 7, 2.5],
      ['smash'], ['movers', 2], ['lift', 16], ['chute', 14], ['bypass', -1], ['slalom', 'saw', 3, -40], ['funnel'], ['strips', 2], ['sideLane', 1, 'saw'], ['curves', 2], ['padJump', 8.5]] },
    { name: 'Candy Canyon', theme: TH(0xbff0d4, 0xff6fa5, 0xffffff, 0xb93c6e, 0xffe3ef), seq: [
      ['start'], ['field', 'bumper'], ['steps', 3], ['funnel'], ['fork', 'hops', 'boost'], ['slalom', 'spikes', 3, 40], ['power', 'magnet'], ['curves', 3, 4.6], ['spiral', 2, 14], ['valleyJump', 11, 7],
      ['spin', 1], ['bypass', 1], ['lift', 16], ['bigDrop', 20, -90], ['slalom', 'slider', 3], ['sideLane', -1, 'spikes', 'shield'], ['movers', 2], ['fork', 'bumpers', 'high'], ['rollers', 4], ['strips', 2], ['padJump', 8.5]] },
    { name: 'Frosty Peaks', theme: TH(0xd8f1ff, 0x8fd8ff, 0xffffff, 0x4d8fc4, 0xf2f9ff), seq: [
      ['start'], ['hill', 8], ['slalom', 'block', 4], ['hops', 4], ['power', 'shield'], ['fork', 'saws', 'hops'], ['narrow'], ['hairpins', 3, 6], ['steps', 3], ['funnel'], ['lift', 18], ['bigDrop', 22, 120],
      ['valleyJump', 12, 7.5, 2.5], ['spin', 2], ['sideLane', 1, 'saw'], ['movers', 3], ['strips', 3], ['bypass', -1], ['smash'], ['spiral', 2.5, 17], ['curves', 3, 4.6], ['padJump', 9]] },
    { name: 'Jungle Jump', theme: TH(0x9be8a0, 0xc98a4b, 0xb87a3d, 0x6e4520, 0xcfe8b8), seq: [
      ['start'], ['hops', 4, 3.5], ['slalom', 'saw', 3, 45], ['fork', 'high', 'spikes'], ['steps', 4], ['power', 'magnet'], ['field', 'bumper'], ['movers', 3], ['valleyJump', 11, 7], ['funnel'],
      ['sideLane', -1, 'spikes', 'giant'], ['smash'], ['lift', 18], ['chute', 16], ['narrow'], ['strips', 3], ['bypass', 1], ['spin', 2], ['rollers', 4], ['valleyJump', 12, 8, 2.5], ['fork', 'hops', 'saws'],
      ['slalom', 'slider', 4], ['hairpins', 2, 6], ['padJump', 9]] },
    { name: 'Lava Leap', theme: TH(0x3a1420, 0xff6a3d, 0xffb03d, 0x8f2a12, 0x4a1c22), seq: [
      ['start'], ['slalom', 'spikes', 4, -40], ['hops', 4, 3.5], ['power', 'shield'], ['spin', 2], ['fork', 'saws', 'bumpers'], ['movers', 3], ['steps', 3], ['spiral', 2, 14], ['valleyJump', 12, 8, 2.5],
      ['strips', 3], ['sideLane', 1, 'saw', 'giant'], ['funnel'], ['narrow'], ['lift', 18], ['bigDrop', 22, -90], ['slalom', 'saw', 4], ['bypass', -1], ['field', 'bumper'], ['fork', 'hops', 'high'], ['spin', 2],
      ['rollers', 4], ['curves', 3, 4.6], ['padJump', 9.5]] },
    { name: 'Grand Finale', theme: TH(0x14122e, 0xffe14d, 0xf7d234, 0xa8860f, 0x2a2650), seq: [
      ['start'], ['slalom', 'block', 4, 40], ['hops', 4, 3.5], ['spin', 2], ['fork', 'spikes', 'hops'], ['power', 'magnet'], ['movers', 3], ['funnel'], ['valleyJump', 12, 8, 2.5], ['smash'],
      ['sideLane', -1, 'saw', 'shield'], ['strips', 3], ['steps', 4], ['hairpins', 3, 6], ['slalom', 'saw', 4], ['fork', 'high', 'saws'], ['lift', 20], ['bigDrop', 24, 180], ['bypass', 1], ['field', 'bumper'],
      ['narrow'], ['spiral', 2.5, 17], ['slalom', 'slider', 4, -45], ['movers', 2], ['funnel'], ['valleyJump', 12, 8.5, 3], ['sideLane', 1, 'spikes', 'giant'], ['spin', 2], ['fork', 'boost', 'bumpers'], ['padJump', 10]] }
    ,
    { name: 'Coin Cave', bonus: true, theme: TH(0x1b1440, 0xffd84d, 0xffc61a, 0x9c7a00, 0x2c2260), seq: [
      ['hint', 'Bonus level! Grab all the coins!'], ['start'], ['coinField'], ['bigDrop', 12], ['curves', 2], ['funnel'], ['coinField'], ['spiral', 2, 20], ['rollers', 3],
      ['lift', 12], ['coinField'], ['valleyJump', 9, 5], ['hairpins', 2, 5], ['coinField'], ['funnel'], ['bigDrop', 16, 90], ['coinField'], ['curves', 2], ['padJump', 6]] }
  ];

  function build(idx, d, mods, noGems) {
    const def = LEVELS[idx], D = DIFFS[d];
    const L = { idx, d, D, name: def.name, theme: def.theme, pieces: [], sides: [], obs: [], items: [], pads: [], checks: [], hints: [], coinTotal: 0, finishS: 0 };
    let s = 0, cx = 0, y = 0, cur = null, wantCk = false, lastCk = 0;
    const lane = (p, xf) => xf * (p.w / 2 - 0.8);
    const at = (t, xf) => { const ss = cur.s0 + t * cur.len; return { s: ss, x: cxBase(cur, ss) + lane(cur, xf || 0), y: yAt(cur, ss) }; };
    const b = {
      d, main: null, k: D.speed / 9,
      p(len, o) {
        o = o || {};
        cur = { kind: 'p', s0: s, s1: s + len, len, cx0: cx, cx1: cx + (o.dx || 0), y0: y, y1: y + (o.dy || 0), w: (o.w || 6) * D.width, rail: d <= (o.rail || 0), move: null, sides: [] };
        cur.railL = cur.railR = cur.rail; cur.kicker = !!o.kicker; cur.lift = !!o.lift; cur.tube = !!o.tube; cur.spiral = o.spiral || null; cur.tag = o.tag || null;
        cur.turn = (o.turn || 0) * Math.PI / 180;
        if (o.move) cur.move = { amp: o.move[0] * (d === 0 ? 0.5 : 1), spd: o.move[1] * D.spd, ph: o.move[2] || 0 };
        L.pieces.push(cur); b.main = cur; s += len; cx = cur.cx1; y = cur.y1;
        if (wantCk && !o.move && !o.dy && !o.turn) { wantCk = false; lastCk = cur.s0; L.checks.push({ s: cur.s0 + 1.5, x: cur.cx0, y: cur.y0, w: cur.w, hit: false }); }
        return b;
      },
      g(len, o) {
        o = o || {}; if (!o.raw) len *= D.gap * (len < 5 ? 1.6 : 1.3);
        cur = { kind: 'gap', s0: s, s1: s + len, len, cx0: cx, cx1: cx, y0: y, y1: y + (o.dy || 0), w: b.main ? b.main.w : 6, rail: false, move: null, sides: [] };
        L.pieces.push(cur); b.main = cur; s += len; y = cur.y1; return b;
      },
      funnel() {
        const R0 = 5.6, depth = 3.6, drop = 9;
        cur = { kind: 'funnel', s0: s, s1: s + R0, len: R0, cx0: cx, cx1: cx, y0: y, y1: y - drop, w: 6, rail: false, move: null, sides: [], R0, depth, sc: s + R0, cx, turn: 0 };
        L.pieces.push(cur); b.main = cur; s += R0; y -= drop;
        for (let i = 0; i < 12; i++) { const q = funnelPos(cur, 0.1 + 0.62 * i / 11); L.items.push({ type: 'coin', s: q.s, x: q.x, y: q.y + 0.2 }); }
        return b;
      },
      fork(len) {
        cur = { kind: 'gap', void: true, s0: s, s1: s + len, len, cx0: cx, cx1: cx, y0: y, y1: y, w: 13 * D.width, rail: false, move: null, sides: [] };
        L.pieces.push(cur); b.main = cur; s += len; return b;
      },
      sp(off0, off1, o) {
        const par = b.main, t0 = o.t0 || 0, t1 = o.t1 == null ? 1 : o.t1, yo0 = o.y0 || 0;
        cur = { kind: 'p', par, s0: par.s0 + t0 * par.len, s1: par.s0 + t1 * par.len, off0, off1, yo0, yo1: o.y1 == null ? yo0 : o.y1, w: o.w, rail: d <= (o.rail || 0), move: null };
        cur.len = cur.s1 - cur.s0; cur.railL = cur.railR = cur.rail; par.sides.push(cur); L.sides.push(cur); return b;
      },
      br(sd, o) { const M = b.main.w, off = sd * (M / 4 + 0.5); return b.sp(off, off, Object.assign({ w: M / 2 - 1 }, o || {})); },
      lane(sd, mode, o) {
        const m = b.main, w = 3.8 * D.width, far = sd * (m.w / 2 + 1.3 + w / 2), near = sd * (m.w / 2 - w / 2);
        b.sp(mode === 'in' ? near : far, mode === 'out' ? near : far, Object.assign({ w }, o || {}));
        cur.wall = sd; // the outer edge always has a wall, so a sideways jump cannot overshoot
        if (sd > 0) { m.railR = false; cur.railL = false; cur.railR = true; } else { m.railL = false; cur.railR = false; cur.railL = true; }
        return b;
      },
      c(n, x, t0, t1, x1, h) {
        const gap = cur.kind === 'gap';
        x = x || 0; if (t0 == null) t0 = gap ? 0.1 : 0.15; if (t1 == null) t1 = gap ? 0.9 : 0.85; if (x1 == null) x1 = x; if (h == null) h = gap ? 2.4 : 0;
        for (let i = 0; i < n; i++) {
          const u = n === 1 ? 0.5 : i / (n - 1), pos = at(t0 + (t1 - t0) * u, x + (x1 - x) * u);
          L.items.push({ type: 'coin', s: pos.s, x: pos.x, y: pos.y + 0.75 + 4 * h * u * (1 - u) });
        }
        return b;
      },
      o(type, t, x, o) {
        o = o || {}; if ((o.d || 0) > d) return b;
        const pos = at(t, x), ob = { type, s: pos.s, x: pos.x, y: pos.y };
        if (type === 'block') { ob.hw = o.hw || 0.8; ob.hd = 0.8; ob.h = 1.1; }
        if (type === 'slider') { ob.hw = 1; ob.hd = 0.5; ob.h = 1.1; }
        if (type === 'bumper') ob.r = 0.75;
        if (type === 'saw') ob.r = 0.7;
        if (type === 'spikes') { ob.hw = Math.min(o.hw || 0.9, cur.w / 2); ob.hd = o.hd || 0.7; }
        if (type === 'spinner') { ob.len = Math.min(2.3, cur.w / 2 - 0.3); ob.spd = (o.spd || 1.6) * D.spd; ob.ph = o.ph || 0; }
        if (type === 'slider' || type === 'saw') { ob.bx = cxBase(cur, pos.s); ob.amp = lane(cur, o.amp || 0.8); ob.spd = (o.spd || 1.5) * D.spd; ob.ph = o.ph || 0; }
        L.obs.push(ob); return b;
      },
      w(type, t, x) { const pos = at(t, x); L.items.push({ type, s: pos.s, x: pos.x, y: pos.y + 0.9 }); return b; },
      boost(t) { const pos = at(t, 0); L.pads.push({ type: 'boost', s: pos.s, x: pos.x, y: pos.y, w: cur.w, slope: slopeOf(cur), last: -9 }); return b; },
      jpad(t) { const pos = at(t, 0); L.pads.push({ type: 'jpad', s: pos.s, x: pos.x, y: pos.y, w: cur.w, slope: 0, last: -9 }); return b; },
      hint(txt, t) { L.hints.push({ s: cur.s0 + (t || 0) * cur.len, txt, shown: false }); return b; },
      end() { b.p(30, { rail: 2 }); L.finishS = cur.s0 + 9; L.finishW = cur.w; L.finishX = cur.cx0; L.finishY = cur.y0; return b; }
    };
    for (const sec of def.seq) { if (s - lastCk >= 45) wantCk = true; const n0 = L.pieces.length; S[sec[0]].apply(null, [b].concat(sec.slice(1))); for (let i = n0; i < L.pieces.length; i++) L.pieces[i].sec = sec[0]; }
    b.end();
    let th = 0;
    L.pieces.forEach((p, i) => {
      p.i = i; p.turn = p.turn || 0; p.th0 = th; th += p.turn;
      if (p.kind === 'gap' && !p.void) { const a = L.pieces[i - 1], n = L.pieces[i + 1]; p.w = Math.min(a.w, n.w); p.cx1 = n.cx0; }
    });
    L.start = { s: 1.5, hit: true }; L.bonus = !!def.bonus;
    // Lucky marble: some coins become power-ups
    if (mods && mods.lucky) { let n = 0; for (const it of L.items) if (it.type === 'coin' && ++n % 36 === 0) it.type = ['magnet', 'shield', 'giant'][(n / 36) % 3]; }
    L.coinTotal = L.items.filter(i => i.type === 'coin').length;
    if (!noGems && !def.bonus) placeGems(L, idx, d);
    return L;
  }

  /* ---------------- Gems: three per level, each in a hard-to-reach place ---------------- */
  const HARD = { blocks: 1, spikes: 1, saws: 1, bumpers: 1, high: 1, hops: 1 };
  function onSide(q, back, h) { const ss = q.s1 - back; return { s: ss, x: cxBase(q, ss), y: yAt(q, ss) + (h || 1.3) }; }
  function placeGems(L, idx, d) {
    const spots = [];
    // 1. high in the sky over the first valley ramp: only reached by tapping JUMP right at the lip
    const sky = skyGemSpot(idx, d); if (sky) spots.push(sky);
    // 2. at the far end of the bonus side track (or the coins branch of a fork)
    const sl = L.sides.filter(q => q.par.sec === 'sideLane' && !q.par.void);
    const forks = L.pieces.filter(p => p.void && p.forkTypes);
    if (sl.length >= 2) spots.push(onSide(sl[1], sl[1].len * 0.12));
    else { const f = forks.find(p => p.forkTypes.includes('coins')); if (f) { const sd = f.forkTypes[1] === 'coins' ? 1 : -1; spots.push(onSide(branchEnd(f, sd), 2.5)); } }
    // 3. at the end of the harder branch of a fork (or mid-air over a hop)
    const hf = forks.find(p => HARD[p.forkTypes[0]] || HARD[p.forkTypes[1]]);
    if (hf) { const sd = HARD[hf.forkTypes[1]] ? 1 : -1; spots.push(onSide(branchEnd(hf, sd), 2.5)); }
    else { const g = L.pieces.find(p => p.sec === 'hops' && p.kind === 'gap'); if (g) { const ss = (g.s0 + g.s1) / 2; spots.push({ s: ss, x: g.cx0, y: g.y0 + R + 1.6 }); } }
    spots.forEach((p, k) => L.items.push({ type: 'gem', k, s: p.s, x: p.x, y: p.y }));
    L.gemSpots = spots.length;
  }
  function branchEnd(f, sd) { let best = null; for (const q of f.sides) if (Math.sign(q.off0) === sd && (!best || q.s1 > best.s1)) best = q; return best; }
  function skyGemSpot(idx, d) {
    const Ls = build(idx, d, null, true), lead = Ls.pieces.find(p => p.tag === 'valley'); if (!lead) return null;
    const st = newState(Ls); st.check = { s: lead.s0 + 0.5, hit: true }; place(st, Ls); st.vs = Ls.D.speed;
    // place it where a jump has carried the marble at least 3.4 units above where just rolling off would be
    let jt = null, wait = 0.42;
    for (let n = 0; n < 120 * 15; n++) {
      const jump = jt === null && st.grounded && st.gp && st.gp.kicker && !ground(Ls, st.x, st.s + 0.4, st.t, st.y - R);
      const vyRoll = jump ? slopeOf(st.gp) * st.vs : 0;
      step(st, Ls, { steer: 0, jump }, 1 / 120);
      if (jt === null && st.ev.some(e => e[0] === 'jump')) { jt = st.t; wait = Math.max(0.42, 3.4 / Math.max(1, st.vy - vyRoll)); }
      st.ev.length = 0;
      if (st.dead) return null;
      if (jt !== null && st.t - jt >= wait) return { s: st.s, x: st.x, y: st.y };
    }
    return null;
  }

  const BASE_MODS = { jump: JUMP, magnetR: 6.5, magnetT: 10, giantT: 7, startShield: 0, coinMul: 1, driftMul: 1, goldR: 0, rocket: false, ghost: false };
  function newState(L, mods) {
    const m = Object.assign({}, BASE_MODS, mods || {});
    const st = { t: 0, s: 0, x: 0, y: 0, vs: 0, vx: 0, vy: 0, grounded: false, gp: null, coyote: 0, jumpBuf: 0, boostT: 0, rocketT: 0, magnetT: 0, giantT: 0, shield: m.startShield > 0, ghost: m.ghost, phaseT: 0,
      invulnT: 0, stun: 0, dead: false, deadT: 0, done: false, coins: 0, earn: 0, streak: 0, mult: 1, lastCoin: -9, gems: [], tries: 0, check: L.start, ev: [], m };
    place(st, L); return st;
  }
  function place(st, L) {
    const c = st.check, p = pieceAt(L, c.s);
    st.s = c.s; st.x = cxAt(p, c.s, st.t); st.y = yAt(p, c.s) + R + 0.3; st.vs = 0; st.vx = 0; st.vy = 0;
    st.dead = false; st.giantT = 0; st.boostT = 0; st.stun = 0; st.grounded = false; st.gp = null;
  }
  function die(st, why) { if (st.dead || st.done) return; st.dead = true; st.deadT = 0.9; st.ev.push([why]); }

  // every platform (main track, branches, side tracks) under this spot; picks the highest one the ball can stand on
  function ground(L, x, s, t, foot) {
    const p = pieceAt(L, s); let gy = -1e9, slope = 0, gp = null;
    if (p.kind === 'p' && Math.abs(x - cxAt(p, s, t)) <= p.w / 2 + 0.2) { const yy = yAt(p, s); if (foot >= yy - 0.7) { gy = yy; slope = slopeOf(p); gp = p; } }
    for (const q of p.sides) {
      if (s < q.s0 || s > q.s1 || Math.abs(x - cxBase(q, s)) > q.w / 2 + 0.2) continue;
      const yy = yAt(q, s); if (foot >= yy - 0.7 && yy > gy) { gy = yy; slope = slopeOf(q); gp = q; }
    }
    for (const o of L.obs) {
      if (o.dead || o.type !== 'block') continue;
      if (Math.abs(o.s - s) <= o.hd + 0.25 && Math.abs(o.x - x) <= o.hw + 0.25) { const top = o.y + o.h; if (foot >= top - 0.4 && top > gy) { gy = top; slope = 0; gp = null; } }
    }
    return gy > -1e8 ? { y: gy, slope, p: gp } : null;
  }

  // lateral extents [left, right, height] of the platforms at s that the ball is not underneath
  function intervals(L, s, t, foot, merge) {
    const p = pieceAt(L, s), out = [];
    if (p.kind === 'p') { const c = cxAt(p, s, t), yy = yAt(p, s); if (foot > yy - 0.7) out.push([c - p.w / 2, c + p.w / 2, yy]); }
    for (const q of p.sides) { if (s < q.s0 || s > q.s1) continue; const c = cxBase(q, s), yy = yAt(q, s); if (foot > yy - 0.7) out.push([c - q.w / 2, c + q.w / 2, yy]); }
    out.sort((a, b) => a[0] - b[0]);
    if (!merge) return out;
    const m = [];
    for (const iv of out) { const l = m[m.length - 1]; if (l && iv[0] <= l[1] + 0.05) { l[1] = Math.max(l[1], iv[1]); l[2] = Math.min(l[2], iv[2]); } else m.push(iv.slice()); }
    return m;
  }

  function collect(st, L, dt, r) {
    for (const it of L.items) {
      if (it.got) continue; const ds = it.s - st.s; if (ds > 8 || ds < -8) continue;
      const dx = it.x - st.x, dy = it.y - st.y, dd = Math.sqrt(dx * dx + dy * dy + ds * ds);
      if (it.type === 'coin') {
        const magR = st.magnetT > 0 ? st.m.magnetR : st.m.goldR;
        if (magR && dd < magR && dd > 0.01) { const m = Math.min(dd, (12 + magR) * dt) / dd; it.x -= dx * m; it.y -= dy * m; it.s -= ds * m; }
        if (dd < r + 0.8) {
          it.got = true; st.coins++;
          // coin streak: keep grabbing coins without a break for x2, then x3
          st.streak = st.t - st.lastCoin < 0.9 ? st.streak + 1 : 1; st.lastCoin = st.t;
          const mult = st.streak >= 25 ? 3 : st.streak >= 10 ? 2 : 1; if (mult > st.mult) st.ev.push(['streak', mult]); st.mult = mult;
          st.earn += st.m.coinMul * mult; st.ev.push(['coin', it]);
        }
      } else if (it.type === 'gem') {
        if (dd < r + 1.6) { it.got = true; st.gems.push(it.k); st.ev.push(['gem', it]); }
      } else if (dd < r + 0.9) {
        it.got = true;
        if (it.type === 'magnet') st.magnetT = st.m.magnetT;
        if (it.type === 'shield') st.shield = true;
        if (it.type === 'giant') { if (st.giantT <= 0) st.y += 0.5; st.giantT = st.m.giantT; }
        st.ev.push(['power', it]);
      }
    }
  }

  function stepFunnel(st, L, dt) {
    const F = st.fun, p = F.p, T = 2.6; F.t += dt;
    const u = Math.min(1, F.t / T), q = funnelPos(p, u);
    st.s = q.s; st.x = q.x; st.y = q.y; st.vy = 0; st.vs = L.D.speed * 0.9;
    collect(st, L, dt, R);
    if (u >= 1) { st.fun = null; st.s = p.sc + 0.3; st.x = p.cx; st.y = p.y1 + R + 0.02; st.vy = -2; st.vx = 0; st.ev.push(['funnelOut']); }
  }

  // sideways pull in a bend: towards the outside of the turn, stronger in tighter turns and at higher speed
  function drift(L, st) {
    const p = pieceAt(L, st.s); if (!p.turn || p.kind !== 'p') return 0;
    const lim = 0.75 * L.D.lat; return clamp(p.turn / p.len * Math.max(0, st.vs) * 5, -lim, lim);
  }
  // scraping along a wall slows the marble a little
  function scrape(st, dt) { st.vs *= 1 - 0.5 * dt; st.scrapeT = (st.scrapeT || 0) + dt; if (st.scrapeT > 0.35) { st.scrapeT = 0; st.ev.push(['scrape']); } }

  function step(st, L, inp, dt) {
    const D = L.D; st.t += dt; const t = st.t;
    if (st.dead) { st.deadT -= dt; if (st.deadT <= 0) { place(st, L); st.vs = L.D.speed * 0.6; st.invulnT = 2; st.tries++; if (st.m.startShield >= 2) st.shield = true; st.ghost = st.m.ghost; st.ev.push(['respawn']); } return; }
    if (st.fun) { stepFunnel(st, L, dt); return; }
    const r = st.giantT > 0 ? 1 : R;
    if (st.boostT > 0) st.boostT -= dt;
    if (st.rocketT > 0) st.rocketT -= dt;
    if (st.phaseT > 0) st.phaseT -= dt;
    if (st.mult > 1 && st.t - st.lastCoin > 0.9) st.mult = 1;
    if (st.magnetT > 0) st.magnetT -= dt;
    // Rocket marble: a free boost on every big downhill
    if (st.m.rocket && st.grounded && st.gp && slopeOf(st.gp) < -0.12 && st.gp.sec !== 'valleyJump') { if (st.rocketT <= 0) st.ev.push(['rocket']); st.rocketT = 0.5; }
    if (st.giantT > 0) { st.giantT -= dt; if (st.giantT <= 0) st.ev.push(['shrink']); }
    if (st.invulnT > 0) st.invulnT -= dt;
    if (st.stun > 0) st.stun -= dt;

    // Speed follows the hill: faster rolling downhill, a little slower uphill (never below 80% of normal), momentum carries.
    const vBase = D.speed * (st.boostT > 0 ? 1.8 : st.rocketT > 0 ? 1.3 : 1), gs = st.grounded && st.gp ? slopeOf(st.gp) : 0;
    let target = st.done ? 0 : vBase * clamp(1 - gs * 2.4, 0.8, 1.7), up, down;
    if (st.done) { up = 0; down = 10; }
    else if (!st.grounded) { target = Math.max(target, vBase); up = 8; down = 0; }
    else if (st.gp && st.gp.lift) { target = Math.max(D.speed, Math.min(st.vs, vBase * 1.2)); up = 14; down = 6; }
    else if (gs < -0.02) { up = Math.max(6, -gs * 32); down = 0.4; }
    else if (st.gp && st.gp.kicker) { up = 14; down = 0.5; }
    else if (gs > 0.02) { up = 14; down = 1 + gs * 4; }
    else { up = 14; down = 2.5; }
    st.vs += clamp(target - st.vs, -down * dt, up * dt);
    const k = st.stun > 0 ? 1.5 : (st.grounded ? 12 : 7);
    st.drift = st.done ? 0 : drift(L, st) * st.m.driftMul;
    st.vx += ((st.done ? 0 : inp.steer) * D.lat + st.drift - st.vx) * Math.min(1, k * dt);
    if (inp.jump) st.jumpBuf = 0.15; else if (st.jumpBuf > 0) st.jumpBuf -= dt;
    let jumped = false;
    if (st.jumpBuf > 0 && st.coyote > 0 && !st.done) {
      jumped = true; st.vy = Math.min(24, st.m.jump + Math.max(0, st.vy)); st.grounded = false; st.coyote = 0; st.jumpBuf = 0; st.ev.push(['jump']);
    }
    if (st.grounded && st.gp && st.gp.move) st.x += moveOff(st.gp, t) - moveOff(st.gp, t - dt);
    st.s += st.vs * dt; st.x += st.vx * dt; st.vy -= G * dt; st.y += st.vy * dt;
    if (st.s < 0.6) { st.s = 0.6; st.vs = Math.max(0, st.vs); }
    const pf = pieceAt(L, st.s);
    if (pf.kind === 'funnel' && !st.done) { st.fun = { p: pf, t: 0 }; st.vx = 0; st.grounded = false; st.gp = null; st.ev.push(['funnel']); stepFunnel(st, L, 0); return; }

    let foot = st.y - r;
    const g = ground(L, st.x, st.s, t, foot), was = st.grounded;
    if (g && foot <= g.y + 0.02 && foot >= g.y - 0.7 && st.vy <= g.slope * st.vs + 0.01) {
      if (!was && st.vy < -7) st.ev.push(['land']);
      st.y = g.y + r; st.vy = g.slope * st.vs; st.grounded = true; st.gp = g.p; st.coyote = 0.12; foot = g.y;
    } else if (was && !jumped && g && foot - g.y < 0.25 + st.vs * 0.03 && st.vy < 3) {
      // stay glued to the track over the top of a gentle hill instead of floating off
      st.y = g.y + r; st.vy = g.slope * st.vs; st.grounded = true; st.gp = g.p; st.coyote = 0.12; foot = g.y;
    } else { st.grounded = false; st.gp = null; st.coyote -= dt; }

    const p = pieceAt(L, st.s);
    let base = p.kind === 'p' ? yAt(p, st.s) : 1e9;
    for (const q of p.sides) if (st.s >= q.s0 && st.s <= q.s1) base = Math.min(base, yAt(q, st.s));
    if (base > 1e8) base = yAt(p, st.s);
    if (L.d === 0) {
      // Easy: invisible walls. The ball is kept over the nearest platform unless it is jumping towards a neighbouring one.
      const iv = intervals(L, st.s, t, foot, true); let a, b2, ok = true;
      if (iv.length) {
        let near = iv[0], nd = 1e9;
        for (const v of iv) { const dd = st.x < v[0] ? v[0] - st.x : st.x > v[1] ? st.x - v[1] : 0; if (dd < nd) { nd = dd; near = v; } }
        a = near[0]; b2 = near[1];
        if (foot > near[2] + 1 && Math.abs(inp.steer) > 0.3) for (const v of iv) { if (v === near) continue; if (inp.steer > 0 ? (v[0] > b2 - 0.01 && v[0] - b2 < 4.5) : (v[1] < a + 0.01 && a - v[1] < 4.5)) ok = false; }
      } else if (!p.void && foot > base - 0.7) { const c = cxAt(p, st.s, t); a = c - p.w / 2; b2 = c + p.w / 2; } else ok = false;
      if (ok) {
        const lo = a + r + 0.15, hi = Math.max(lo, b2 - r - 0.15), m = 12 * dt;
        if (st.x > hi) { st.x = Math.max(hi, st.x - Math.max(m, st.x - hi - 1.5)); if (st.vx > 0) { if (st.drift > 0.5) scrape(st, dt); st.vx = 0; } }
        if (st.x < lo) { st.x = Math.min(lo, st.x + Math.max(m, lo - st.x - 1.5)); if (st.vx < 0) { if (st.drift < -0.5) scrape(st, dt); st.vx = 0; } }
      }
    } else if (st.grounded && st.gp && st.gp.rail) {
      const q = st.gp, c = cxAt(q, st.s, t), lim = Math.max(0.1, q.w / 2 - r - 0.15);
      if (q.railR && st.x > c + lim) { st.x = c + lim; if (st.vx > 0) { if (st.drift > 0.5) scrape(st, dt); st.vx = 0; } }
      if (q.railL && st.x < c - lim) { st.x = c - lim; if (st.vx < 0) { if (st.drift < -0.5) scrape(st, dt); st.vx = 0; } }
    }
    for (const q of p.sides) {
      if (!q.wall || st.s < q.s0 || st.s > q.s1) continue;
      const yy = yAt(q, st.s); if (foot < yy - 0.7 || foot > yy + 4.5) continue;
      const c = cxBase(q, st.s), lim = q.w / 2 - r - 0.15, rel = (st.x - c) * q.wall;
      if (rel > lim && rel < lim + 2.5) { st.x = c + q.wall * lim; if (st.vx * q.wall > 0) st.vx = 0; }
    }
    if (st.y < base - 8) { die(st, 'fall'); return; }

    // obstacles
    for (const o of L.obs) {
      if (o.dead || st.phaseT > 0) continue; const ds0 = o.s - st.s; if (ds0 > 6 || ds0 < -6) continue;
      const ox = obX(o, t); let lethal = false;
      if (o.type === 'block' || o.type === 'slider') {
        if (foot >= o.y + o.h - 0.4) continue;
        let dx = st.x - clamp(st.x, ox - o.hw, ox + o.hw), ds = st.s - clamp(st.s, o.s - o.hd, o.s + o.hd);
        const d2 = dx * dx + ds * ds; if (d2 >= r * r) continue;
        if (st.giantT > 0) { o.dead = true; st.ev.push(['smash', o]); continue; }
        if (st.ghost) { st.ghost = false; st.phaseT = 1.2; st.ev.push(['ghost']); continue; }
        if (d2 < 1e-6) { st.s = o.s - o.hd - r; st.vs = -2; }
        else { const dd = Math.sqrt(d2), nx = dx / dd, ns = ds / dd, pen = r - dd; st.x += nx * pen; st.s += ns * pen;
          if (ns < -0.5) { if (st.vs > 2) st.ev.push(['bonk']); st.vs = Math.min(st.vs, -2.5); }
          else if (Math.abs(nx) > 0.5) st.vx = nx * Math.max(1.5, Math.abs(st.vx) * 0.3); }
      } else if (o.type === 'bumper') {
        if (foot >= o.y + 1.1) continue;
        const dx = st.x - ox, ds = st.s - o.s, dd = Math.hypot(dx, ds); if (dd >= r + o.r) continue;
        if (st.giantT > 0) { o.dead = true; st.ev.push(['smash', o]); continue; }
        if (st.ghost) { st.ghost = false; st.phaseT = 1.2; st.ev.push(['ghost']); continue; }
        const nx = dd > 1e-3 ? dx / dd : 0, ns = dd > 1e-3 ? ds / dd : -1;
        st.x = ox + nx * (r + o.r); st.s = o.s + ns * (r + o.r); st.vx = nx * 9; st.vs = ns * 8; st.vy = Math.max(st.vy, 3); st.stun = 0.3; o.pulse = 1; st.ev.push(['bump']);
      } else if (o.type === 'spinner') {
        if (foot >= o.y + 0.85) continue;
        const a = o.ph + t * o.spd, ux = Math.cos(a), us = Math.sin(a);
        const px = st.x - o.x, ps = st.s - o.s, tt = clamp(px * ux + ps * us, -o.len, o.len);
        const dx = px - ux * tt, ds = ps - us * tt, dd = Math.hypot(dx, ds); if (dd >= r + 0.22) continue;
        if (st.giantT > 0) { o.dead = true; st.ev.push(['smash', o]); continue; }
        if (st.ghost) { st.ghost = false; st.phaseT = 1.2; st.ev.push(['ghost']); continue; }
        const nx = dd > 1e-3 ? dx / dd : -us, ns = dd > 1e-3 ? ds / dd : ux, pen = r + 0.22 - dd;
        st.x += nx * pen; st.s += ns * pen; st.vx = nx * 8; st.vs = ns * 7; st.vy = Math.max(st.vy, 3); st.stun = 0.35; st.ev.push(['bump']);
      } else if (o.type === 'spikes') {
        lethal = Math.abs(st.x - o.x) < o.hw + r * 0.4 && Math.abs(st.s - o.s) < o.hd + r * 0.4 && foot < o.y + 0.45;
      } else if (o.type === 'saw') {
        lethal = Math.hypot(st.x - ox, st.s - o.s) < r + o.r - 0.15 && foot < o.y + 1.3;
      }
      if (lethal) {
        if (st.giantT > 0) { o.dead = true; st.ev.push(['smash', o]); }
        else if (st.invulnT > 0) { /* safe */ }
        else if (st.ghost) { st.ghost = false; st.phaseT = 1.2; st.ev.push(['ghost']); }
        else if (st.shield) { st.shield = false; st.invulnT = 1.5; st.ev.push(['shieldbreak']); }
        else { die(st, 'hit'); return; }
      }
    }

    collect(st, L, dt, r);
    // pads
    if (st.grounded) for (const pd of L.pads) {
      if (t - pd.last < 1) continue;
      if (Math.abs(st.x - pd.x) > pd.w / 2 + 0.3 || Math.abs(foot - pd.y) > 0.8) continue;
      if (pd.type === 'boost' && Math.abs(st.s - pd.s) < 1.2) { pd.last = t; st.boostT = 2.6; st.ev.push(['boost']); }
      if (pd.type === 'jpad' && Math.abs(st.s - pd.s) < 0.8) { pd.last = t; st.vy = PADJUMP; st.boostT = Math.max(st.boostT, 1.2); st.grounded = false; st.coyote = 0; st.ev.push(['pad']); }
    }
    for (const c of L.checks) if (!c.hit && st.s >= c.s) { c.hit = true; st.check = c; st.ev.push(['check', c]); }
    for (const h of L.hints) if (!h.shown && st.s >= h.s) { h.shown = true; st.ev.push(['hint', h.txt]); }
    if (!st.done && st.s >= L.finishS) { st.done = true; st.ev.push(['finish']); }
  }

  const api = { R, BASE_MODS, DIFFS, LEVELS, funnelPos, drift, build, newState, step, ground, intervals, slopeOf, pieceAt, cxAt, cxBase, yAt, moveOff, obX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MarbleCore = api;
})(typeof self !== 'undefined' ? self : this);
