// The day as a 24-hour dial: noon at the top, midnight at the bottom, one ring per category.
import { h, CATEGORIES, calm, clock, timeLeft, time, sameDay, dayStart, isLate } from './lib.js';

const C = 200, RINGS = Object.fromEntries(Object.keys(CATEGORIES).map((k, i) => [k, 170 - i * 20]));
const deg = (min) => 180 + (min / 1440) * 360;
const at = (r, d) => { const a = (d * Math.PI) / 180; return [C + r * Math.sin(a), C - r * Math.cos(a)]; };
function arc(r, from, to) {
  const [x1, y1] = at(r, deg(from)), [x2, y2] = at(r, deg(to));
  return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 ${to - from > 720 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function face(children, hand) {
  const ticks = [];
  for (let i = 0; i < 24; i++) {
    const [x1, y1] = at(184, i * 15), [x2, y2] = at(i % 6 ? 187 : 191, i * 15);
    ticks.push(h('line', { x1, y1, x2, y2, class: i % 6 ? 'tick' : 'tick major' }));
  }
  return h('svg', { viewBox: '-22 -22 444 444', class: 'dial-face' },
    Object.entries(RINGS).map(([k, r], i) => h('circle', { cx: C, cy: C, r, class: 'track', pathLength: 1, style: { '--i': i, '--c': CATEGORIES[k].color } })),
    ticks,
    h('text', { x: C, y: 0, class: 'hour' }, '12 PM'), h('text', { x: C, y: 410, class: 'hour' }, '12 AM'),
    h('text', { x: 414, y: C, class: 'hour', transform: `rotate(90 407 ${C})` }, '6 PM'), h('text', { x: -14, y: C, class: 'hour', transform: `rotate(-90 -7 ${C})` }, '6 AM'),
    children, hand);
}
const makeHand = () => { const [x1, y1] = [C, C - 76]; return h('g', { class: 'hand' }, h('line', { x1, y1, x2: C, y2: C - 182 }), h('circle', { cx: C, cy: C - 182, r: 4 })); };
const turn = (hand, min) => hand.setAttribute('transform', `rotate(${deg(min)} ${C} ${C})`);
const minutes = (d) => { const x = new Date(d); return x.getHours() * 60 + x.getMinutes() + x.getSeconds() / 60; };

export function dayDial(tasks, onOpen, entrance) {
  const now = new Date(), hand = makeHand();
  const big = h('strong'), small = h('span');
  let hovered = null;
  const marks = tasks.filter((t) => sameDay(t.dueAt, now)).map((t, i) => {
    const end = minutes(t.dueAt), start = Math.max(0, Math.min(end - (t.timeLimit || 20), end - 4));
    const p = h('path', { d: arc(RINGS[t.category], start, end), pathLength: 1, class: 'mark' + (t.completedAt ? ' done' : isLate(t) ? ' late' : ''), 'data-mark': t.id, style: { '--c': CATEGORIES[t.category].color, '--i': i },
      onclick: () => onOpen(t), onmouseenter: () => { hovered = t; update(); }, onmouseleave: () => { hovered = null; update(); } });
    return p;
  });
  const el = h('div', { class: 'dial' + (entrance ? ' enter' : ''), 'aria-hidden': 'true' }, face(marks, hand), h('div', { class: 'dial-center' }, big, small));
  function update() {
    const n = new Date();
    turn(hand, minutes(n));
    const timer = tasks.filter((t) => t.startedAt && t.timeLimit && !t.completedAt).sort((a, b) => timeLeft(a) - timeLeft(b)).find((t) => timeLeft(t) > 0);
    if (hovered) { big.textContent = time(hovered.dueAt); small.textContent = hovered.title; } else if (timer) { big.textContent = clock(timeLeft(timer)); small.textContent = `left for ${timer.title}`; } else { big.textContent = time(n); small.textContent = n.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); }
  }
  update();
  el.update = update;
  el.celebrate = () => { if (!calm()) el.querySelectorAll('.track').forEach((t, i) => t.animate({ stroke: [CATEGORIES[Object.keys(CATEGORIES)[i]].color, '#1c1c1c'], strokeWidth: [18, 12] }, { duration: 1100, delay: (4 - i) * 90, easing: 'ease-out', fill: 'backwards' })); };
  return el;
}

// Sign-in page: a whole day plays through in 20 seconds, and each task fills in as the hand passes it.
const DEMO = [
  ['physical', 360, 420, 'Morning run'], ['work', 540, 660, 'Finish the client report'], ['homework', 690, 780, 'Statistics exercises'], ['work', 840, 930, 'Team review'],
  ['personal', 960, 1000, 'Pay the electricity bill'], ['homework', 1020, 1110, 'Read chapter 4'], ['family', 1140, 1260, 'Dinner together'], ['personal', 1290, 1340, 'Plan tomorrow'],
];
export function demoDial() {
  const hand = makeHand(), big = h('strong'), small = h('span');
  const marks = DEMO.map(([c, a, b], i) => h('path', { d: arc(RINGS[c], a, b), pathLength: 1, class: 'mark demo', style: { '--c': CATEGORIES[c].color, '--i': i } }));
  const ghosts = DEMO.map(([c, a, b]) => h('path', { d: arc(RINGS[c], a, b), class: 'mark ghost', style: { '--c': CATEGORIES[c].color } }));
  const el = h('div', { class: 'dial enter', 'aria-hidden': 'true' }, face([ghosts, marks], hand), h('div', { class: 'dial-center' }, big, small));
  const show = (min) => {
    turn(hand, min);
    big.textContent = time(new Date(dayStart(new Date()).getTime() + Math.floor(min / 5) * 300000));
    const past = DEMO.filter((d) => d[1] <= min).at(-1);
    small.textContent = past ? past[3] : 'A new day';
    marks.forEach((m, i) => { const [, a, b] = DEMO[i], p = Math.max(0, Math.min(1, (min - a) / (b - a))); m.style.strokeDashoffset = 1 - p; m.style.opacity = p ? 1 : 0; });
  };
  if (calm()) show(1150);
  else {
    let begin;
    const frame = (t) => { if (begin && !el.isConnected) return; begin ??= t; show((330 + ((t - begin) / 20000) * 1440) % 1440); requestAnimationFrame(frame); };
    show(330); requestAnimationFrame(frame);
  }
  return el;
}
