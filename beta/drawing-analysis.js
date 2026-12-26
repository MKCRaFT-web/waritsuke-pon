/* Pixel-based drawing assistance. No dimensions or material meanings are inferred. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DrawingAnalysis = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const colors = [
    { id: 1, name: 'ピンク・赤', swatch: '#e14c8b' },
    { id: 2, name: '茶・オレンジ・黄', swatch: '#bc842f' },
    { id: 3, name: '緑', swatch: '#62ac69' },
    { id: 4, name: '水色・青', swatch: '#438ecd' },
    { id: 5, name: '紫', swatch: '#8061b3' }
  ];
  function colorId(r, g, b, alpha = 255) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
    if (alpha < 128 || delta < 19 || max < 45 || delta / max < 0.09) return 0;
    let hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    hue = (hue * 60 + 360) % 360;
    return hue < 15 || hue >= 290 ? 1 : hue < 65 ? 2 : hue < 170 ? 3 : hue < 245 ? 4 : 5;
  }
  function classify(data, width, height) {
    if (data.length !== width * height * 4) throw new Error('画像サイズが一致しません');
    const labels = new Uint8Array(width * height), counts = new Uint32Array(6);
    for (let i = 0; i < labels.length; i++) {
      const p = i * 4;
      labels[i] = colorId(data[p], data[p + 1], data[p + 2], data[p + 3]);
      counts[labels[i]]++;
    }
    return { labels, colors: colors.filter(c => counts[c.id] >= 20).map(c => ({ ...c, pixels: counts[c.id] })) };
  }
  // Square closing connects only explicitly selected, small pixel gaps.
  function closeMask(mask, w, h, radius) {
    if (!radius) return mask;
    function pass(src, dilate) {
      const dst = new Uint8Array(src.length);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let value = dilate ? 0 : 1;
        scan: for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx, ny = y + dy;
          const v = nx < 0 || ny < 0 || nx >= w || ny >= h ? 0 : src[ny * w + nx];
          if (dilate ? v : !v) { value = dilate ? 1 : 0; break scan; }
        }
        dst[y * w + x] = value;
      }
      return dst;
    }
    return pass(pass(mask, true), false);
  }
  function flood(mask, w, h, sx, sy, target) {
    const selected = new Uint8Array(mask.length), queue = new Int32Array(mask.length);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h || mask[sy * w + sx] !== target) return { selected, count: 0, touchesEdge: false };
    let head = 0, tail = 1, touchesEdge = false;
    queue[0] = sy * w + sx; selected[queue[0]] = 1;
    while (head < tail) {
      const p = queue[head++], x = p % w, y = Math.floor(p / w);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesEdge = true;
      for (const n of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (n >= 0 && !selected[n] && mask[n] === target) { selected[n] = 1; queue[tail++] = n; }
      }
    }
    return { selected, count: tail, touchesEdge };
  }
  function area(points) {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length]; sum += a.x * b.y - b.x * a.y;
    }
    return sum / 2;
  }
  // Trace grid-cell edges, preserving concavity and separate inner boundaries.
  function contours(mask, w, h) {
    const stride = w + 1, edges = new Map();
    const add = (a, b) => { if (!edges.has(a)) edges.set(a, []); edges.get(a).push(b); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const a = y * stride + x;
      if (y === 0 || !mask[(y - 1) * w + x]) add(a, a + 1);
      if (x === w - 1 || !mask[y * w + x + 1]) add(a + 1, a + stride + 1);
      if (y === h - 1 || !mask[(y + 1) * w + x]) add(a + stride + 1, a + stride);
      if (x === 0 || !mask[y * w + x - 1]) add(a + stride, a);
    }
    const loops = [];
    while (edges.size) {
      const start = edges.keys().next().value, points = [];
      let current = start, guard = 0;
      do {
        points.push({ x: current % stride, y: Math.floor(current / stride) });
        const next = edges.get(current);
        if (!next?.length) throw new Error('輪郭が閉じません。手動で範囲を指定してください。');
        const n = next.pop(); if (!next.length) edges.delete(current);
        current = n;
        if (++guard > w * h * 4) throw new Error('輪郭が複雑すぎます');
      } while (current !== start);
      // Remove only exactly collinear points: no hidden dimension simplification.
      const simple = points.filter((p, i) => {
        const a = points[(i + points.length - 1) % points.length], b = points[(i + 1) % points.length];
        return (p.x - a.x) * (b.y - p.y) !== (p.y - a.y) * (b.x - p.x);
      });
      if (simple.length >= 3) loops.push(simple);
    }
    return loops.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  }
  function extract(labels, w, h, id, x, y, mode, gap = 0) {
    if (!colors.some(c => c.id === id) || !['fill', 'outline'].includes(mode)) throw new Error('色と抽出方法を選んでください');
    const mask = closeMask(Uint8Array.from(labels, value => value === id ? 1 : 0), w, h, Math.min(2, Math.max(0, gap)));
    const target = mode === 'fill' ? 1 : 0;
    const result = flood(mask, w, h, Math.floor(x), Math.floor(y), target);
    if (result.count < 30) throw new Error(mode === 'fill' ? '選んだ色の塗りつぶし部分をタップしてください。' : '色線の内側をタップしてください。');
    if (result.touchesEdge || result.count > w * h * 0.9) throw new Error('範囲が画像の端まで広がりました。囲みが開いている可能性があります。手動で指定してください。');
    const loops = contours(result.selected, w, h);
    if (!loops.length) throw new Error('輪郭を取得できませんでした');
    return { polygon: cleanContour(loops[0], 4), rawPolygon: loops[0], holes: loops.slice(1), count: result.count, width: w, height: h, mode, gap };
  }
  function simplify(points, tolerance) {
    function chain(pts) {
      const keep = new Set([0, pts.length - 1]), stack = [[0, pts.length - 1]];
      while (stack.length) {
        const [lo, hi] = stack.pop(), a = pts[lo], b = pts[hi];
        const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
        let far = -1, max = tolerance * tolerance;
        for (let i = lo + 1; i < hi; i++) {
          const p = pts[i], t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
          const d = (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
          if (d > max) { max = d; far = i; }
        }
        if (far >= 0) { keep.add(far); stack.push([lo, far], [far, hi]); }
      }
      return [...keep].sort((a, b) => a - b).map(i => pts[i]);
    }
    if (points.length < 5) return points;
    let split = 1, max = 0;
    points.forEach((p, i) => { const d = (p.x - points[0].x) ** 2 + (p.y - points[0].y) ** 2; if (d > max) { max = d; split = i; } });
    const reduced = [...chain(points.slice(0, split + 1)).slice(0, -1), ...chain([...points.slice(split), points[0]]).slice(0, -1)];
    return reduced.length >= 3 && Math.abs(area(reduced) - area(points)) <= Math.abs(area(points)) * 0.02 ? reduced : points;
  }
  function isSimple(points) {
    const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const within = (a, b, p) => p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
    for (let i = 0; i < points.length; i++) for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      const a = points[i], b = points[(i + 1) % points.length], c = points[j], d = points[(j + 1) % points.length];
      const p = cross(a, b, c), q = cross(a, b, d), r = cross(c, d, a), s = cross(c, d, b);
      if ((p * q < 0 && r * s < 0) || (p === 0 && within(a, b, c)) || (q === 0 && within(a, b, d)) || (r === 0 && within(c, d, a)) || (s === 0 && within(c, d, b))) return false;
    }
    return true;
  }
  // Always derive from the original contour, never from an already reduced result.
  // Fall back to a finer tolerance if reduction would introduce an intersection.
  function cleanContour(points, tolerance = 4) {
    for (let t = Math.max(0, tolerance); t >= 0.5; t /= 2) {
      const reduced = simplify(points, t);
      if (reduced.length <= 600 && isSimple(reduced) && Math.sign(area(reduced)) === Math.sign(area(points))) return reduced;
    }
    return points.map(p => ({...p}));
  }
  function deleteVertex(points, index) {
    if (!Number.isInteger(index) || index < 0 || index >= points.length) throw new Error('削除する点を選んでください。');
    if (points.length <= 3) throw new Error('施工範囲には最低3点が必要です。');
    const next = points.filter((_, i) => i !== index).map(p => ({...p}));
    if (Math.abs(area(next)) < 1e-6 || Math.sign(area(next)) !== Math.sign(area(points)) || !isSimple(next)) throw new Error('この点を削除すると輪郭が交差するか、範囲がつぶれます。点の位置を調整してください。');
    return next;
  }
  return { colors, colorId, classify, extract, contours, area, closeMask, simplify, isSimple, cleanContour, deleteVertex };
});
