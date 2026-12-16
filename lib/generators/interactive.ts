import JSZip from "jszip";
import { contrastTextColor } from "@/lib/color";
import { esc, manifestXml } from "@/lib/generators/scorm";
import { INTERACTIVE_LABEL, type InteractiveContent } from "@/lib/interactiveContent";

// Builds the interactive formats as genuine SCORM 1.2 packages (one self-contained index.html), exactly like the lesson generator in
// lib/generators/scorm.ts: they talk to the LMS through window.API, so they run unmodified in this app's SCORM player (progress and
// completion are tracked) and in any other SCORM 1.2 LMS.
//
// The AI supplies only text. Everything a learner's browser runs here is written by this file: the content is embedded as JSON data
// (with "<" escaped, so nothing in it can close the script tag) and put on the page with textContent, never as HTML.
//
// Completion: STORY completes when an ending is reached (score = how well the ending went), ANIMATION when the last scene has
// been seen, FLASHCARDS when every card has been marked as known (score = cards known first time), MATCHING when every pair is
// matched (score reflects mistakes) and EXPLORE when every topic has been opened.

const HEX = /^#[0-9a-f]{6}$/i;
const colour = (v: string | undefined, fallback: string) => (v && HEX.test(v) ? v : fallback);

const CSS = String.raw`
:root { --p: #0b1f3b; --pt: #fff; --a: #f59e0b; --at: #111827; --bg: #f8fafc; --ink: #1f2937; --line: #e5e7eb; }
* { box-sizing: border-box; }
body { font-family: -apple-system, Segoe UI, Roboto, sans-serif; color: var(--ink); margin: 0; background: var(--bg); }
main { max-width: 820px; margin: 0 auto; padding: 22px 18px 60px; }
h1 { font-size: 1.35rem; margin: 0 0 4px; color: var(--p); }
.sub { color: #4b5563; margin: 0 0 18px; line-height: 1.5; }
.card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 22px; }
button { font: inherit; cursor: pointer; }
.btn { background: var(--p); color: var(--pt); border: 0; border-radius: 8px; padding: 10px 18px; font-weight: 600; }
.btn.alt { background: #fff; color: var(--p); border: 1px solid var(--p); }
.btn[disabled] { opacity: .45; cursor: default; }
.btn:focus-visible, .choice:focus-visible, .tile:focus-visible, .fc:focus-visible, .m:focus-visible { outline: 3px solid var(--a); outline-offset: 2px; }
.row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 16px; }
.meta { font-size: .85rem; color: #6b7280; }
.bar { height: 6px; background: var(--line); border-radius: 3px; margin: 10px 0 16px; overflow: hidden; }
.bar > div { height: 100%; background: var(--p); width: 0; transition: width .3s; }
@keyframes up { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
@keyframes pop { 0% { opacity: 0; transform: scale(.4); } 70% { transform: scale(1.12); } 100% { opacity: 1; transform: scale(1); } }
@keyframes bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
@keyframes shake { 0%, 100% { transform: translateX(0); } 25% { transform: translateX(-6px); } 75% { transform: translateX(6px); } }
@keyframes grow { from { transform: scaleY(0); } to { transform: scaleY(1); } }
@keyframes inl { from { opacity: 0; transform: translateX(-24px); } to { opacity: 1; transform: none; } }
@keyframes inr { from { opacity: 0; transform: translateX(24px); } to { opacity: 1; transform: none; } }
.up { animation: up .5s both; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }

/* story */
.art { font-size: 3.2rem; text-align: center; padding: 18px; border-radius: 12px; margin-bottom: 14px; animation: pop .5s both; }
.mood-calm .art { background: linear-gradient(135deg, #e0f2fe, #f0f9ff); } .mood-happy .art { background: linear-gradient(135deg, #fef9c3, #fff7ed); }
.mood-tense .art { background: linear-gradient(135deg, #fde68a, #fecaca); } .mood-serious .art { background: linear-gradient(135deg, #e5e7eb, #cbd5e1); }
.mood-urgent .art { background: linear-gradient(135deg, #fecaca, #fca5a5); }
.who { display: inline-block; font-size: .8rem; font-weight: 700; background: var(--p); color: var(--pt); border-radius: 999px; padding: 3px 12px; margin-bottom: 8px; }
.story-text { font-size: 1.05rem; line-height: 1.65; margin: 0 0 16px; animation: up .6s both; }
.choice { display: block; width: 100%; text-align: left; background: #fff; border: 2px solid var(--line); border-radius: 10px; padding: 12px 14px; margin: 8px 0; animation: up .5s both; }
.choice:hover:not([disabled]) { border-color: var(--p); }
.choice.picked { border-color: var(--p); background: #eff6ff; } .choice[disabled] { cursor: default; }
.fb { background: #f0fdf4; border-left: 4px solid #16a34a; padding: 10px 14px; border-radius: 6px; margin: 12px 0; animation: up .4s both; }
.badge { display: inline-block; font-weight: 700; border-radius: 999px; padding: 4px 14px; margin-bottom: 10px; }
.b-good { background: #dcfce7; color: #166534; } .b-ok { background: #fef9c3; color: #854d0e; } .b-poor { background: #fee2e2; color: #991b1b; }

/* animation */
.stage { min-height: 300px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 18px 8px; overflow: hidden; }
.stage h2 { margin: 0; font-size: 1.15rem; color: var(--p); text-align: center; animation: up .4s both; }
.cap { text-align: center; line-height: 1.6; max-width: 620px; margin: 6px auto 0; animation: up .7s .3s both; }
.icon { font-size: 5rem; animation: pop .6s both, bob 2.4s .8s infinite; }
.steps { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; align-items: center; }
.step { background: var(--p); color: var(--pt); border-radius: 10px; padding: 10px 14px; font-weight: 600; max-width: 190px; text-align: center; animation: pop .5s both; }
.arrow { font-size: 1.4rem; color: var(--a); animation: pop .5s both; }
.cyc { position: relative; width: 280px; height: 280px; }
.cyc .node { position: absolute; width: 96px; margin: -24px 0 0 -48px; text-align: center; font-size: .78rem; font-weight: 600; background: #fff; border: 2px solid var(--p); border-radius: 10px; padding: 7px 6px; transition: background .3s, color .3s, transform .3s; animation: pop .5s both; }
.cyc .node.hot { background: var(--p); color: var(--pt); transform: scale(1.12); }
.cyc .mid { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); font-size: 2.6rem; }
.cmp { display: flex; gap: 18px; flex-wrap: wrap; justify-content: center; width: 100%; }
.col { flex: 1 1 220px; max-width: 320px; background: #fff; border: 2px solid var(--line); border-radius: 12px; padding: 12px 14px; }
.col h3 { margin: 0 0 8px; color: var(--p); font-size: .95rem; } .col.l { animation: inl .6s both; } .col.r { animation: inr .6s both; }
.col li { margin: 6px 0; animation: up .5s both; }
.num { font-size: 3.6rem; font-weight: 800; color: var(--p); } .unit { font-size: 1.1rem; color: #4b5563; margin-top: -8px; }
.tl { position: relative; padding-left: 26px; width: 100%; max-width: 460px; }
.tl::before { content: ""; position: absolute; left: 8px; top: 6px; bottom: 6px; width: 3px; background: var(--a); transform-origin: top; animation: grow 1.2s both; }
.tl .ev { position: relative; background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; margin: 8px 0; animation: pop .5s both; }
.tl .ev::before { content: ""; position: absolute; left: -26px; top: 12px; width: 13px; height: 13px; border-radius: 50%; background: var(--p); border: 3px solid #fff; box-shadow: 0 0 0 2px var(--a); }
.dots { display: flex; gap: 6px; justify-content: center; margin-top: 8px; } .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--line); border: 0; padding: 0; } .dot.on { background: var(--p); }

/* flashcards */
.fc { perspective: 900px; width: 100%; height: 230px; border: 0; background: none; padding: 0; }
.fc .in { position: relative; width: 100%; height: 100%; transition: transform .5s; transform-style: preserve-3d; }
.fc.flip .in { transform: rotateY(180deg); }
.fc .face { position: absolute; inset: 0; backface-visibility: hidden; -webkit-backface-visibility: hidden; display: flex; align-items: center; justify-content: center; text-align: center; padding: 22px; border-radius: 14px; font-size: 1.15rem; line-height: 1.5; }
.fc .front { background: var(--p); color: var(--pt); font-weight: 700; } .fc .back { background: #fff; color: var(--ink); border: 2px solid var(--p); transform: rotateY(180deg); }

/* matching */
.mt { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; } @media (max-width: 520px) { .mt { grid-template-columns: 1fr; } }
.m { text-align: left; background: #fff; border: 2px solid var(--line); border-radius: 10px; padding: 11px 13px; width: 100%; }
.m.sel { border-color: var(--p); background: #eff6ff; } .m.done { border-color: #16a34a; background: #f0fdf4; cursor: default; animation: pop .4s both; } .m.bad { animation: shake .35s; border-color: #dc2626; }

/* explore */
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.tile { text-align: left; background: #fff; border: 2px solid var(--line); border-radius: 12px; padding: 14px; animation: up .5s both; position: relative; }
.tile .e { font-size: 1.8rem; display: block; } .tile.open { border-color: var(--p); background: #eff6ff; } .tile.seen::after { content: "✓"; position: absolute; top: 8px; right: 12px; color: #16a34a; font-weight: 800; }
.panel { margin-top: 16px; background: #fff; border: 2px solid var(--p); border-radius: 12px; padding: 18px; line-height: 1.65; animation: up .4s both; } .panel h2 { margin: 0 0 8px; color: var(--p); font-size: 1.1rem; }
`;

// Shared by every format: finding the LMS, reporting progress, and a tiny DOM helper (text only, never HTML).
const COMMON_JS = String.raw`
var api = null;
(function () {
  function findAPI(win) { var n = 0; while (win && !win.API && n < 10) { if (win.parent && win.parent !== win) win = win.parent; else break; n++; } return win && win.API ? win.API : null; }
  api = findAPI(window) || (window.opener ? findAPI(window.opener) : null);
})();
function lms(k, v) { try { if (api) api.LMSSetValue(k, String(v)); } catch (e) {} }
function commit() { try { if (api) api.LMSCommit(""); } catch (e) {} }
if (api) { try { api.LMSInitialize(""); } catch (e) {} }
lms("cmi.core.lesson_status", "incomplete"); commit();
function finish(score) {
  if (typeof score === "number") { lms("cmi.core.score.min", 0); lms("cmi.core.score.max", 100); lms("cmi.core.score.raw", Math.max(0, Math.min(100, Math.round(score)))); }
  lms("cmi.core.lesson_status", "completed"); commit();
}
window.addEventListener("beforeunload", function () { try { if (api) { api.LMSCommit(""); api.LMSFinish(""); } } catch (e) {} });
var reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
function h(tag, attrs, kids) {
  var n = document.createElement(tag);
  if (attrs) for (var k in attrs) { if (k === "text") n.textContent = attrs[k]; else if (k === "class") n.className = attrs[k]; else if (k === "style") n.setAttribute("style", attrs[k]); else n.setAttribute(k, attrs[k]); }
  (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
  return n;
}
var app = document.getElementById("app");
function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
function shell(title, sub) { clear(app); app.appendChild(h("h1", { text: title })); if (sub) app.appendChild(h("p", { class: "sub", text: sub })); }
function bar() { var inner = h("div"); var b = h("div", { class: "bar" }, [inner]); b.set = function (pct) { inner.style.width = pct + "%"; }; return b; }
`;

const STORY_JS = String.raw`
var scenes = {}; CFG.scenes.forEach(function (s) { scenes[s.id] = s; });
var SCORE = { good: 100, ok: 70, poor: 40 };
var LABEL = { good: "A strong outcome", ok: "A mixed outcome", poor: "This didn't go well" };
var path, steps;
function intro() {
  shell(CFG.title, CFG.intro);
  app.appendChild(h("div", { class: "row" }, [startBtn()]));
}
function startBtn() { var b = h("button", { class: "btn", type: "button", text: "Start the story" }); b.onclick = function () { path = []; steps = 0; scene(CFG.startId); }; return b; }
function scene(id) {
  var s = scenes[id]; steps++;
  shell(CFG.title);
  var card = h("div", { class: "card mood-" + s.mood });
  card.appendChild(h("div", { class: "art", "aria-hidden": "true", text: s.emoji || "📖" }));
  if (s.speaker) card.appendChild(h("div", { class: "who", text: s.speaker }));
  card.appendChild(h("p", { class: "story-text", text: s.text }));
  app.appendChild(card);
  if (s.ending) return ending(card, s);
  var live = h("div", { "aria-live": "polite" });
  s.choices.forEach(function (c, i) {
    var b = h("button", { class: "choice", type: "button", style: "animation-delay:" + (0.15 + i * 0.12) + "s", text: c.text });
    b.onclick = function () {
      Array.prototype.forEach.call(card.querySelectorAll(".choice"), function (x) { x.disabled = true; });
      b.className += " picked"; path.push(c.text);
      if (c.feedback) {
        live.appendChild(h("div", { class: "fb", text: c.feedback }));
        var go = h("button", { class: "btn", type: "button", text: "Continue" }); go.onclick = function () { scene(c.next); };
        live.appendChild(go); go.focus();
      } else scene(c.next);
    };
    card.appendChild(b);
  });
  card.appendChild(live);
  lms("cmi.core.lesson_location", id); commit();
}
function ending(card, s) {
  var o = s.ending.outcome;
  card.appendChild(h("div", { class: "badge b-" + o, text: LABEL[o] }));
  card.appendChild(h("p", { text: s.ending.summary }));
  if (path.length) {
    card.appendChild(h("p", { class: "meta", text: "Your choices:" }));
    var ol = h("ol"); path.forEach(function (t) { ol.appendChild(h("li", { text: t })); }); card.appendChild(ol);
  }
  var again = h("button", { class: "btn alt", type: "button", text: "Play again and try different choices" });
  again.onclick = function () { path = []; steps = 0; scene(CFG.startId); };
  card.appendChild(h("div", { class: "row" }, [again]));
  finish(SCORE[o]);
}
intro();
`;

const ANIMATION_JS = String.raw`
var timers = [], cur = 0, playing = !reduce, seen = {}, tAuto = null;
function stop() { timers.forEach(function (t) { clearTimeout(t); clearInterval(t); }); timers = []; }
function d(i, step) { return "animation-delay:" + (reduce ? 0 : (0.3 + i * (step || 0.55))) + "s"; }
function visual(s) {
  var box = h("div");
  if (s.visual === "icon") box.appendChild(h("div", { class: "icon", "aria-hidden": "true", text: s.emoji || "💡" }));
  if (s.visual === "steps") {
    var w = h("div", { class: "steps" });
    s.items.forEach(function (t, i) { if (i) w.appendChild(h("span", { class: "arrow", "aria-hidden": "true", style: d(i * 2 - 1, 0.3), text: "→" })); w.appendChild(h("div", { class: "step", style: d(i * 2, 0.3), text: t })); });
    box.appendChild(w);
  }
  if (s.visual === "cycle") {
    var c = h("div", { class: "cyc" }); var n = s.items.length, nodes = [];
    c.appendChild(h("div", { class: "mid", "aria-hidden": "true", text: s.emoji || "🔄" }));
    s.items.forEach(function (t, i) {
      var a = (i / n) * Math.PI * 2 - Math.PI / 2;
      var nd = h("div", { class: "node", style: "left:" + (50 + 38 * Math.cos(a)) + "%;top:" + (50 + 38 * Math.sin(a)) + "%;" + d(i, 0.25), text: t });
      nodes.push(nd); c.appendChild(nd);
    });
    var hot = 0; function lite() { nodes.forEach(function (x, i) { x.className = "node" + (i === hot ? " hot" : ""); }); hot = (hot + 1) % n; }
    if (!reduce) { lite(); timers.push(setInterval(lite, 1100)); } else nodes[0].className = "node hot";
    box.appendChild(c);
  }
  if (s.visual === "compare") {
    var cmp = h("div", { class: "cmp" });
    [[s.leftLabel, s.items, "l"], [s.rightLabel, s.items2, "r"]].forEach(function (p, k) {
      var ul = h("ul"); p[1].forEach(function (t, i) { ul.appendChild(h("li", { style: d(i + 1, 0.4), text: t })); });
      cmp.appendChild(h("div", { class: "col " + p[2] }, [h("h3", { text: p[0] || (k ? "After" : "Before") }), ul]));
    });
    box.appendChild(cmp);
  }
  if (s.visual === "counter") {
    var num = h("div", { class: "num", "aria-label": String(s.value) + " " + s.unit, text: "0" });
    var t0 = null, end = s.value, dur = reduce ? 1 : 1400;
    function tick(ts) { if (t0 === null) t0 = ts; var f = Math.min(1, (ts - t0) / dur); var v = Math.round(end * (1 - Math.pow(1 - f, 3))); num.textContent = v.toLocaleString(); if (f < 1) requestAnimationFrame(tick); }
    requestAnimationFrame(tick);
    if (s.emoji) box.appendChild(h("div", { class: "icon", style: "font-size:2.6rem", "aria-hidden": "true", text: s.emoji }));
    box.appendChild(num); if (s.unit) box.appendChild(h("div", { class: "unit", text: s.unit }));
  }
  if (s.visual === "timeline") {
    var tl = h("div", { class: "tl" });
    s.items.forEach(function (t, i) { tl.appendChild(h("div", { class: "ev", style: d(i, 0.5), text: t })); });
    box.appendChild(tl);
  }
  return box;
}
function render(i) {
  stop(); cur = Math.max(0, Math.min(CFG.scenes.length - 1, i)); seen[cur] = true;
  var s = CFG.scenes[cur];
  shell(CFG.title);
  var b = bar(); b.set(((cur + 1) / CFG.scenes.length) * 100); app.appendChild(b);
  var st = h("div", { class: "card stage", "aria-live": "polite" }, [h("h2", { text: s.title }), visual(s), h("p", { class: "cap", text: s.caption })]);
  app.appendChild(st);
  var dots = h("div", { class: "dots" });
  CFG.scenes.forEach(function (x, k) { var dt = h("button", { class: "dot" + (k === cur ? " on" : ""), type: "button", "aria-label": "Scene " + (k + 1) + ": " + x.title }); dt.onclick = function () { playing = false; render(k); }; dots.appendChild(dt); });
  app.appendChild(dots);
  var prev = h("button", { class: "btn alt", type: "button", text: "Back" }); prev.disabled = cur === 0; prev.onclick = function () { playing = false; render(cur - 1); };
  var play = h("button", { class: "btn alt", type: "button", text: playing ? "Pause" : "Play" }); play.onclick = function () { playing = !playing; render(cur); };
  var nxt = h("button", { class: "btn", type: "button", text: cur === CFG.scenes.length - 1 ? "Replay" : "Next" });
  nxt.onclick = function () { if (cur === CFG.scenes.length - 1) { playing = false; render(0); } else { playing = false; render(cur + 1); } };
  app.appendChild(h("div", { class: "row" }, [prev, play, nxt]));
  lms("cmi.core.lesson_location", cur); commit();
  if (cur === CFG.scenes.length - 1) finish(null);
  if (playing && cur < CFG.scenes.length - 1) timers.push(setTimeout(function () { render(cur + 1); }, Math.min(11000, 4500 + s.caption.length * 35)));
}
render(0);
`;

const FLASHCARDS_JS = String.raw`
var total = CFG.cards.length, queue, firstTime, firstTry;
function start() { queue = CFG.cards.map(function (c, i) { return i; }); firstTime = 0; firstTry = {}; show(); }
function show() {
  shell(CFG.title, CFG.intro);
  var known = total - new Set(queue).size;
  var b = bar(); b.set((known / total) * 100); app.appendChild(b);
  if (!queue.length) return done();
  var i = queue[0], c = CFG.cards[i];
  var card = h("button", { class: "fc", type: "button", "aria-label": "Flashcard. Press to flip." }, [h("div", { class: "in" }, [h("div", { class: "face front", text: c.front }), h("div", { class: "face back", text: c.back })])]);
  var rate = h("div", { class: "row" });
  card.onclick = function () {
    card.classList.toggle("flip");
    if (card.classList.contains("flip") && !rate.firstChild) {
      var got = h("button", { class: "btn", type: "button", text: "Got it" });
      var again = h("button", { class: "btn alt", type: "button", text: "Practise again" });
      got.onclick = function () { if (firstTry[i] === undefined) { firstTry[i] = true; firstTime++; } queue.shift(); show(); };
      again.onclick = function () { if (firstTry[i] === undefined) firstTry[i] = false; queue.push(queue.shift()); show(); };
      rate.appendChild(got); rate.appendChild(again); got.focus();
    }
  };
  app.appendChild(card); app.appendChild(rate);
  app.appendChild(h("p", { class: "meta", text: "Card " + (known + 1) + " of " + total + " · " + known + " known" }));
  card.focus();
}
function done() {
  var pct = (firstTime / total) * 100;
  var box = h("div", { class: "card" }, [h("h2", { text: "All cards learned" }), h("p", { text: "You knew " + firstTime + " of " + total + " cards the first time." })]);
  var again = h("button", { class: "btn alt", type: "button", text: "Go through them again" }); again.onclick = start;
  box.appendChild(h("div", { class: "row" }, [again])); app.appendChild(box);
  finish(pct);
}
start();
`;

const MATCHING_JS = String.raw`
var n = CFG.pairs.length, selL = -1, selR = -1, matched = {}, mistakes = 0, order, lBtns = [], rBtns = [], msg;
function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function start() { selL = -1; selR = -1; matched = {}; mistakes = 0; order = shuffle(CFG.pairs.map(function (p, i) { return i; })); draw(); }
function draw() {
  shell(CFG.title, CFG.intro);
  var count = Object.keys(matched).length;
  var b = bar(); b.set((count / n) * 100); app.appendChild(b);
  var grid = h("div", { class: "mt" }); lBtns = []; rBtns = [];
  var lcol = h("div"), rcol = h("div");
  CFG.pairs.forEach(function (p, i) { var x = mk(p.left, "L", i); lBtns[i] = x; lcol.appendChild(x); });
  order.forEach(function (i) { var x = mk(CFG.pairs[i].right, "R", i); rBtns[i] = x; rcol.appendChild(x); });
  grid.appendChild(lcol); grid.appendChild(rcol); app.appendChild(grid);
  msg = h("p", { class: "meta", "aria-live": "polite", text: count + " of " + n + " matched · " + mistakes + " mistake" + (mistakes === 1 ? "" : "s") }); app.appendChild(msg);
  if (count === n) { var pct = (n / (n + mistakes)) * 100; msg.textContent = "All matched with " + mistakes + " mistake" + (mistakes === 1 ? "" : "s") + ". Well done!"; var r = h("button", { class: "btn alt", type: "button", text: "Play again" }); r.onclick = start; app.appendChild(h("div", { class: "row" }, [r])); finish(pct); }
}
function mk(text, side, i) {
  var b = h("button", { class: "m" + (matched[i] ? " done" : ""), type: "button", style: "margin-bottom:10px", text: text, "aria-pressed": "false" });
  if (matched[i]) { b.disabled = true; return b; }
  b.onclick = function () {
    if (side === "L") selL = (selL === i ? -1 : i); else selR = (selR === i ? -1 : i);
    if (selL >= 0 && selR >= 0) {
      if (selL === selR) { matched[selL] = true; selL = selR = -1; draw(); return; }
      mistakes++; var a = lBtns[selL], c = rBtns[selR]; a.className = "m bad"; c.className = "m bad";
      setTimeout(function () { selL = selR = -1; draw(); }, 420); msg.textContent = "Not quite — try again."; return;
    }
    lBtns.forEach(function (x, k) { x.className = "m" + (matched[k] ? " done" : "") + (selL === k ? " sel" : ""); });
    rBtns.forEach(function (x, k) { x.className = "m" + (matched[k] ? " done" : "") + (selR === k ? " sel" : ""); });
  };
  return b;
}
start();
`;

const EXPLORE_JS = String.raw`
var opened = {}, current = -1;
function draw() {
  shell(CFG.title, CFG.intro);
  var count = Object.keys(opened).length;
  var b = bar(); b.set((count / CFG.topics.length) * 100); app.appendChild(b);
  var grid = h("div", { class: "grid" });
  CFG.topics.forEach(function (t, i) {
    var tile = h("button", { class: "tile" + (opened[i] ? " seen" : "") + (current === i ? " open" : ""), type: "button", style: "animation-delay:" + (i * 0.08) + "s", "aria-expanded": String(current === i) }, [h("span", { class: "e", "aria-hidden": "true", text: t.emoji || "🔹" }), h("strong", { text: t.title })]);
    tile.onclick = function () { current = i; opened[i] = true; draw(); var p = document.getElementById("panel"); if (p) p.focus(); };
    grid.appendChild(tile);
  });
  app.appendChild(grid);
  if (current >= 0) { var t = CFG.topics[current]; var p = h("div", { class: "panel", id: "panel", tabindex: "-1", "aria-live": "polite" }, [h("h2", { text: t.title }), h("p", { text: t.body })]); app.appendChild(p); }
  app.appendChild(h("p", { class: "meta", text: count + " of " + CFG.topics.length + " explored" }));
  lms("cmi.core.lesson_location", String(count)); commit();
  if (count === CFG.topics.length) finish(100);
}
draw();
`;

const SCRIPTS = { STORY: STORY_JS, ANIMATION: ANIMATION_JS, FLASHCARDS: FLASHCARDS_JS, MATCHING: MATCHING_JS, EXPLORE: EXPLORE_JS } as const;

export function interactiveHtml(item: InteractiveContent, theme: { primary?: string; accent?: string } = {}): string {
  const primary = colour(theme.primary, "#0B1F3B");
  const accent = colour(theme.accent, "#F59E0B");
  const title = item.content.title;
  // "<" is escaped so nothing in the data can close the script tag; U+2028/2029 would break older parsers.
  const data = JSON.stringify(item.content).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}
:root { --p: ${primary}; --pt: ${contrastTextColor(primary)}; --a: ${accent}; --at: ${contrastTextColor(accent)}; }</style>
</head>
<body>
<main id="app" data-format="${item.format}"><noscript>This activity needs JavaScript.</noscript></main>
<script>
(function () {
var CFG = ${data};
${COMMON_JS}
${SCRIPTS[item.format]}
})();
</script>
</body>
</html>
`;
}

/** The finished package as a zip Buffer. `identifier` just needs to be unique and XML-safe (callers pass a fresh uuid). */
export async function buildInteractiveZip(item: InteractiveContent, identifier: string, theme: { primary?: string; accent?: string } = {}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("imsmanifest.xml", manifestXml(`${item.content.title}`, `MANIFEST-${identifier}`));
  zip.file("index.html", interactiveHtml(item, theme));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

export { INTERACTIVE_LABEL };
