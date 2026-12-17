// Generated from coach-figure.ts with node scripts/android/coach-figures.mjs
enum CoachFigureEngine {
    static let source = #"""
"use strict";
var CoachCharts = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/core/android-study/coach-figure.ts
  var coach_figure_exports = {};
  __export(coach_figure_exports, {
    drawCoachFigure: () => drawCoachFigure,
    figure: () => figure
  });

  // src/core/android-study/graph-formula.ts
  var graphFunctions = /* @__PURE__ */ new Map([
    ["sqrt", Math.sqrt],
    ["abs", Math.abs],
    ["sin", Math.sin],
    ["cos", Math.cos],
    ["tan", (x) => Math.abs(Math.cos(x)) < 1e-14 ? NaN : Math.tan(x)],
    ["asin", Math.asin],
    ["acos", Math.acos],
    ["atan", Math.atan],
    ["exp", Math.exp],
    ["ln", Math.log],
    ["log", Math.log10],
    ["log10", Math.log10],
    ["floor", Math.floor],
    ["ceil", Math.ceil]
  ]);
  function compileFormula(input) {
    const invalid = () => new Error("Use a short expression in x, with parentheses around function arguments.");
    if (typeof input !== "string" || input.length > 256) throw invalid();
    const source = input.toLowerCase().replace(/−/g, "-").replace(/[×·⋅]/g, "*").replace(/÷/g, "/").replace(/π/g, " pi ").replace(/²/g, "^2").replace(/³/g, "^3");
    const token = /\s+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z]+\d*|[()+*/^-]/y;
    const tokens = [];
    while (token.lastIndex < source.length) {
      const match = token.exec(source);
      if (!match || tokens.length >= 96) throw invalid();
      if (match[0].trim()) tokens.push(match[0]);
    }
    let i = 0;
    function take(s) {
      if (tokens[i] !== s) return false;
      i++;
      return true;
    }
    function unary(fn2, value) {
      return (x) => {
        const n = value(x);
        return Number.isFinite(n) ? fn2(n) : NaN;
      };
    }
    function binary(a, op, b) {
      return (x) => {
        const left = a(x), right = b(x);
        if (!Number.isFinite(left) || !Number.isFinite(right)) return NaN;
        switch (op) {
          case "+":
            return left + right;
          case "-":
            return left - right;
          case "*":
            return left * right;
          case "/":
            return left / right;
          default:
            return Math.pow(left, right);
        }
      };
    }
    function grouped() {
      if (!take("(")) throw invalid();
      const value = sum();
      if (!take(")")) throw invalid();
      return value;
    }
    function atom() {
      if (tokens[i] === "(") return grouped();
      const name = tokens[i++];
      if (!name) throw invalid();
      if (name === "x") return (x) => x;
      if (name === "pi") return () => Math.PI;
      if (name === "e") return () => Math.E;
      const fn2 = graphFunctions.get(name);
      if (fn2) return unary(fn2, grouped());
      const n = Number(name);
      if (!Number.isFinite(n)) throw invalid();
      return () => n;
    }
    function signed() {
      if (take("-")) return unary((n) => -n, signed());
      if (take("+")) return signed();
      const base = atom();
      return take("^") ? binary(base, "^", signed()) : base;
    }
    function product() {
      let value = signed();
      while (i < tokens.length) {
        const next = tokens[i];
        if (next === "*" || next === "/") i++;
        else if (!/^[a-z(]/.test(next)) break;
        value = binary(value, next === "/" ? "/" : "*", signed());
      }
      return value;
    }
    function sum() {
      let value = product();
      while (tokens[i] === "+" || tokens[i] === "-") value = binary(value, tokens[i++], product());
      return value;
    }
    const fn = sum();
    if (i !== tokens.length) throw invalid();
    return (x) => {
      const y = fn(x);
      return Number.isFinite(y) ? y : NaN;
    };
  }
  function sampleFormula(fn, xMin, xMax, yMin, yMax) {
    var _a, _b, _c, _d;
    const width = xMax - xMin, height = yMax - yMin;
    if (![width, height].every((n) => Number.isFinite(n) && n > 0)) throw new Error("Invalid plot range.");
    const points = [];
    const paths = [];
    let current = [];
    function end() {
      if (current.length > 1) paths.push(current);
      current = [];
    }
    const steps = 300;
    let budget = 900;
    function sample(x) {
      const b = [x, fn(x)], a = points[points.length - 1];
      if (a && Number.isFinite(a[1]) !== Number.isFinite(b[1])) {
        let good = Number.isFinite(a[1]) ? a : b;
        let bad2 = good === a ? b : a;
        for (let i = 0; i < 12 && budget > 0; i++) {
          const mid = good[0] + (bad2[0] - good[0]) / 2;
          if (mid === good[0] || mid === bad2[0]) break;
          const point = [mid, fn(mid)];
          budget--;
          if (Number.isFinite(point[1])) good = point;
          else bad2 = point;
        }
        if (good !== a && good !== b) points.push(good);
      }
      points.push(b);
    }
    for (let i = 0; i <= steps; i++) {
      const x = i === steps ? xMax : xMin + width * (i / steps);
      if (x > 0 && points.length && points[points.length - 1][0] < 0) sample(0);
      sample(x);
    }
    function join(a, b, depth, step = false) {
      const dy = Math.abs(b[1] - a[1]);
      if (depth === 0 || budget <= 0 || !Number.isFinite(dy)) {
        if (!step && dy < height / 1e3) {
          current.push(b);
          return;
        }
        end();
        current.push(b);
        return;
      }
      const x = a[0] + (b[0] - a[0]) / 2;
      const m = [x, fn(x)];
      budget--;
      const bend = Math.abs(m[1] - (a[1] + b[1]) / 2);
      if (!Number.isFinite(bend)) {
        end();
        current.push(b);
      } else if (bend <= dy * 0.12 || bend < dy / 2 && dy < height / 1e3) {
        current.push(b);
      } else {
        if (m[1] === a[1]) current.push(m);
        else join(a, m, depth - 1, m[1] === b[1]);
        if (m[1] === b[1]) current.push(b);
        else join(m, b, depth - 1, m[1] === a[1]);
      }
    }
    for (let i = 0; i < points.length; i++) {
      const b = points[i];
      if (!Number.isFinite(b[1])) {
        end();
        continue;
      }
      const a = current[current.length - 1];
      if (!a) {
        current.push(b);
        continue;
      }
      const dy = Math.abs(b[1] - a[1]);
      const before = Math.abs(a[1] - ((_b = (_a = points[i - 2]) == null ? void 0 : _a[1]) != null ? _b : a[1]));
      const after = Math.abs(((_d = (_c = points[i + 1]) == null ? void 0 : _c[1]) != null ? _d : b[1]) - b[1]);
      if (dy > height / 15 || dy > 2 * Math.max(before, after)) join(a, b, 10);
      else current.push(b);
    }
    end();
    return paths;
  }

  // src/core/android-study/coach-figure.ts
  var colors = ["#69e2c7", "#ffbd7f", "#a1baff", "#f198b8", "#dec0fa"];
  var ink = "#eaf5fa";
  var muted = "#a7bfc9";
  var bad = () => new Error("Unsupported figure");
  var round = (n) => Math.round(n * 100) / 100;
  var clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  function num(s) {
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) throw bad();
    const n = Number(s);
    if (!Number.isFinite(n) || Math.abs(n) > 1e7) throw bad();
    return n;
  }
  function ticks(a, b) {
    const raw = (b - a) / 5, power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find((n) => n >= raw / power) * power;
    const out = [];
    for (let i = Math.ceil(a / step - 1e-9); i <= Math.floor(b / step + 1e-9) && out.length < 8; i++)
      out.push(Number((i * step).toPrecision(11)));
    return out;
  }
  var measure = (s, size) => Array.from(s).reduce((w, c) => w + size * (/[^\u0000-\u2fff]/u.test(c) ? 1.03 : /[il. ,]/.test(c) ? 0.34 : 0.64), 0);
  function clip(points, lo, hi) {
    const result = [];
    let current = [];
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1], [bx, by] = points[i];
      if (Math.min(ay, by) > hi || Math.max(ay, by) < lo || !Number.isFinite(by - ay)) continue;
      const at = (x, y) => {
        const y1 = clamp(y, lo, hi);
        return [y1 === y ? x : ax + (bx - ax) * ((y1 - ay) / (by - ay)), y1];
      };
      if (!current.length || ay < lo || ay > hi) {
        current = [at(ax, ay)];
        result.push(current);
      }
      current.push(at(bx, by));
    }
    return result;
  }
  function figure(body) {
    var _a, _b, _c, _d, _e;
    try {
      if (body.length > 2400 || /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(body)) return null;
      const lines = body.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const header = /^(graph|diagram)\b[\s:|]*(.*)$/i.exec((_a = lines.shift()) != null ? _a : "");
      if (!header || !lines.length || lines.length > 32) return null;
      const graph = header[1].toLowerCase() === "graph";
      const title = header[2] || (graph ? "Graph" : "Diagram");
      if (title.length > 96) return null;
      let [xmin, xmax, ymin, ymax] = graph ? [-5, 5, -5, 5] : [0, 10, 0, 7];
      const commands = lines.map((line) => {
        var _a2;
        const m = /^([a-z]+)\s+(.+)$/i.exec(line);
        if (!m) throw bad();
        const [args, label, ...other] = m[2].split("|").map((t) => t.trim());
        if (!args || other.length || ((_a2 = label == null ? void 0 : label.length) != null ? _a2 : 0) > 42) throw bad();
        return { op: m[1].toLowerCase(), args, label: label != null ? label : "" };
      });
      const ranges = commands.filter((c) => c.op === "range");
      if (ranges.length > 1) throw bad();
      if (ranges[0]) {
        const v = ranges[0].args.replace(/−/g, "-").split(/[\s,]+/).map(num);
        if (v.length !== 4) throw bad();
        [xmin, xmax, ymin, ymax] = v;
      }
      const w = xmax - xmin, h = ymax - ymin;
      if (!(w >= 1e-5 && h >= 1e-5) || Math.max(Math.abs(xmin) / w, Math.abs(ymin) / h) > 1e5) throw bad();
      const axes = commands.filter((c) => c.op === "axes");
      if (axes.length > 1) throw bad();
      const showAxes = graph || axes.length > 0;
      const xName = (_c = (_b = axes[0]) == null ? void 0 : _b.args) != null ? _c : "x", yName = ((_d = axes[0]) == null ? void 0 : _d.label) || "y";
      if (xName.length > 20 || yName.length > 20) throw bad();
      const width = 360, left = showAxes ? 48 : 22, right = showAxes ? 334 : 338, top = showAxes ? 32 : 20, bottom = showAxes ? 224 : 240;
      const kw = (right - left) / w, kh = (bottom - top) / h;
      const sx = graph ? kw : Math.min(kw, kh), sy = graph ? kh : Math.min(kw, kh);
      const X = (x) => round((left + right) / 2 + (x - (xmin + xmax) / 2) * sx);
      const Y = (y) => round((bottom + top) / 2 - (y - (ymin + ymax) / 2) * sy);
      const project = ([x, y]) => [X(x), Y(y)];
      const items = [], under = [], labels = [];
      const alt = [title], legends = [];
      const path = (points, stroke, width2 = 2.2, fill = "none", closed = false, dashed = false) => ({ kind: "path", points, stroke, width: width2, fill, closed, dashed });
      const text = (x, y, text2, size, color, align = "middle", bold = false) => ({ kind: "text", x: round(x), y: round(y), text: text2, size, color, align, bold });
      const badge = (p, label, color, fixed = false) => {
        if (!label) return;
        const size = Math.min(15, 190 / measure(label, 1));
        if (size < 10) throw bad();
        const half = measure(label, size) / 2 + 3;
        const occupied = labels.filter((m) => m.kind === "text");
        const [x, y] = p;
        const tries = fixed ? [p] : [[x + half + 5, y - 14], [x - half - 5, y - 14], [x + half + 5, y + 14], [x - half - 5, y + 14], [x, y - 19], [x, y + 19]];
        function score([cx, cy]) {
          let cost = 0;
          if (cx - half < 3 || cx + half > width - 3 || cy < 11 || cy > bottom + 10) cost += 100;
          for (const label2 of occupied) if (Math.abs(label2.x - cx) < half + measure(label2.text, label2.size) / 2 && Math.abs(label2.y - cy) < 20) cost += 30;
          for (const item of items) {
            if (item.kind !== "path") continue;
            for (let i = 1; i < item.points.length; i++) {
              const [x1, y1] = item.points[i - 1], [x2, y2] = item.points[i];
              const dx = (x2 - x1) / half, dy = (y2 - y1) / 10;
              const t = clamp(((cx - x1) / half * dx + (cy - y1) / 10 * dy) / (dx * dx + dy * dy || 1), 0, 1);
              if (Math.abs(cx - x1 - t * (x2 - x1)) < half && Math.abs(cy - y1 - t * (y2 - y1)) < 10) {
                cost += 5;
                break;
              }
            }
          }
          return cost;
        }
        const best = tries.map((p2) => ({ p: p2, cost: score(p2) })).sort((a, b) => a.cost - b.cost)[0].p;
        labels.push(text(clamp(best[0], half + 3, width - half - 3), clamp(best[1], 11, bottom + 10), label, size, color, "middle", true));
      };
      if (showAxes) {
        alt.push(xName + " from " + xmin + " to " + xmax + ", " + yName + " from " + ymin + " to " + ymax);
        const tlabel = (v) => {
          const s = String(v);
          if (s.length > 8) throw bad();
          return s.replace(/^-/, "−");
        };
        for (const x of ticks(xmin, xmax)) {
          const s = tlabel(x);
          under.push(path([[X(x), Y(ymin)], [X(x), Y(ymax)]], "#27414b", 1));
          labels.push(text(X(x), Y(ymin) + 15, s, Math.min(13, 43 / measure(s, 1)), muted));
        }
        for (const y of ticks(ymin, ymax)) {
          const s = tlabel(y);
          under.push(path([[X(xmin), Y(y)], [X(xmax), Y(y)]], "#27414b", 1));
          labels.push(text(X(xmin) - 8, Y(y), s, Math.min(13, 38 / measure(s, 1)), muted, "end"));
        }
        const x0 = X(clamp(0, xmin, xmax)), y0 = Y(clamp(0, ymin, ymax));
        under.push(
          path([[X(xmin), y0], [X(xmax), y0]], "#6c8895", 1.4),
          path([[x0, Y(ymin)], [x0, Y(ymax)]], "#6c8895", 1.4)
        );
        labels.push(text(left, 12, yName, 14, ink, "start", true), text(right, bottom + 34, xName, 14, ink, "end", true));
      }
      let plotCount = 0, arrows = 0, marks = 0, shadeCount = 0;
      let last;
      const inside = (x, y) => x >= xmin && x <= xmax && y >= ymin && y <= ymax;
      const pending = [];
      for (const { op, args, label } of commands) {
        if (op === "range" || op === "axes") continue;
        alt.push(op + " " + args + (label ? ", " + label : ""));
        if (op === "plot") {
          if (++plotCount > 4) throw bad();
          const expr = args.replace(/^y\s*=\s*/i, ""), fn = compileFormula(expr);
          const color2 = colors[plotCount - 1];
          const curves = sampleFormula(fn, xmin, xmax, ymin, ymax).flatMap((p) => clip(p, ymin, ymax));
          if (!curves.length || curves.length > 80) throw bad();
          for (const curve of curves) items.push(path(curve.map(project), color2, 2.75));
          legends.push({ label: label || "y = " + expr, color: color2 });
          last = { fn, color: color2 };
          continue;
        }
        const a = args.replace(/−/g, "-").split(/[\s,]+/).map(num);
        if (op === "shade") {
          if (!last || ++shadeCount > 3 || a.length !== 2 || a[0] >= a[1] || a[0] < xmin || a[1] > xmax || ymin > 0 || ymax < 0) throw bad();
          const parts = sampleFormula(last.fn, a[0], a[1], ymin, ymax);
          if (parts.length !== 1 || parts[0][0][0] !== a[0] || parts[0].at(-1)[0] !== a[1] || parts[0].some(([, y2]) => y2 < ymin || y2 > ymax)) throw bad();
          under.push(path([[X(a[0]), Y(0)], ...parts[0].map(project), [X(a[1]), Y(0)]], "none", 0, last.color + "40", true));
          continue;
        }
        if (a.length < 2 || a.length > 80) throw bad();
        const points = [];
        for (let i = 0; i + 1 < a.length; i += 2) {
          if (!inside(a[i], a[i + 1])) throw bad();
          points.push([X(a[i]), Y(a[i + 1])]);
        }
        const [x, y] = points[0], [u, v] = (_e = points[1]) != null ? _e : points[0];
        let at = [x, y], color = ink;
        switch (op) {
          case "text":
            if (a.length !== 2 || !label) throw bad();
            break;
          case "point":
            if (a.length !== 2) throw bad();
            labels.push({ kind: "circle", x, y, r: 5, fill: "#ffffff", stroke: "#12242b", width: 2 });
            break;
          case "circle": {
            if (a.length !== 3 || a[2] <= 0) throw bad();
            const r = a[2];
            if (!inside(a[0] - r, a[1] - r) || !inside(a[0] + r, a[1] + r)) throw bad();
            const ring = Array.from({ length: 96 }, (_, i) => [round(x + r * sx * Math.cos(i * Math.PI / 48)), round(y + r * sy * Math.sin(i * Math.PI / 48))]);
            items.push(path(ring, colors[0], 2, "#69e2c717", true));
            break;
          }
          case "box":
          case "poly":
          case "path": {
            if (a.length % 2 || (op === "box" ? a.length !== 4 : points.length < (op === "path" ? 2 : 3))) throw bad();
            const outline = op === "box" ? [[x, y], [u, y], [u, v], [x, v]] : points;
            const closed = op !== "path";
            items.push(path(outline, colors[0], 2.25, closed ? "#69e2c71c" : "none", closed));
            at = [outline.reduce((n, p) => n + p[0], 0) / outline.length, outline.reduce((n, p) => n + p[1], 0) / outline.length];
            break;
          }
          case "line":
          case "dash":
          case "arrow": {
            if (a.length !== 4 || x === u && y === v) throw bad();
            color = op === "arrow" ? colors[arrows++ % colors.length] : op === "dash" ? muted : "#cee5eb";
            at = [(x + u) / 2, (y + v) / 2];
            if (op === "arrow") {
              const length = Math.hypot(u - x, v - y), dx = (u - x) / length, dy = (v - y) / length, k = Math.min(11, length * 0.4);
              items.push(
                path([[x, y], [u - dx * k * 0.75, v - dy * k * 0.75]], color, 2.65),
                path([[u, v], [u - dx * k + dy * k * 0.43, v - dy * k - dx * k * 0.43], [u - dx * k - dy * k * 0.43, v - dy * k + dx * k * 0.43]], color, 1, color, true)
              );
              at = [u, v];
            } else items.push(path(points, color, op === "dash" ? 1.6 : 2.1, "none", false, op === "dash"));
            break;
          }
          default:
            throw bad();
        }
        marks++;
        pending.push({ at, label, color, fixed: ["text", "box", "poly", "circle"].includes(op) });
      }
      if (!marks && !plotCount) return null;
      for (const p of pending) badge(p.at, p.label, p.color, p.fixed);
      let height = showAxes ? bottom + 49 : bottom + 20;
      let pos = 14;
      for (const { label, color } of legends) {
        const size = Math.min(14, 290 / measure(label, 1));
        if (size < 10) return null;
        const space = measure(label, size) + 51;
        if (pos + space > width && pos > 14) {
          pos = 14;
          height += 24;
        }
        labels.push(path([[pos, height + 7], [pos + 19, height + 7]], color, 3), text(pos + 27, height + 7, label, size, ink, "start"));
        pos += space;
      }
      if (legends.length) height += 27;
      return { title, alt: alt.join(". "), width, height, items: [...under, ...items, ...labels] };
    } catch {
      return null;
    }
  }
  function drawCoachFigure(body) {
    return JSON.stringify(figure(body));
  }
  return __toCommonJS(coach_figure_exports);
})();
function drawCoachFigure(body){return CoachCharts.drawCoachFigure(body)}
"""#
}
