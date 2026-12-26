const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const A = require('../beta/drawing-analysis.js');

function fixture(w, h, boxes, color = 1) {
  const pixels = new Uint8Array(w * h);
  for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) pixels[y * w + x] = color;
  return pixels;
}
test('extracts an L-shaped fill without turning the missing corner into floor', () => {
  const mask = fixture(80, 80, [[10, 10, 60, 30], [10, 30, 30, 60]]);
  const result = A.extract(mask, 80, 80, 1, 15, 15, 'fill');
  assert.equal(Math.abs(A.area(result.polygon)), 1600);
  assert.equal(result.holes.length, 0);
  assert.equal(A.isSimple(result.polygon), true);
});
test('preserves the inner boundary of an excluded column', () => {
  const mask = fixture(80, 80, [[10, 10, 70, 70]]);
  for (let y = 30; y < 40; y++) for (let x = 30; x < 40; x++) mask[y * 80 + x] = 0;
  const result = A.extract(mask, 80, 80, 1, 15, 15, 'fill');
  assert.equal(result.holes.length, 1);
  assert.equal(Math.abs(A.area(result.holes[0])), 100);
  assert.equal(result.count, 3500);
});
test('closed colored outline yields its interior; open outline is rejected', () => {
  const mask = fixture(80, 80, [[10, 10, 70, 12], [10, 68, 70, 70], [10, 10, 12, 70], [68, 10, 70, 70]]);
  assert.equal(A.extract(mask, 80, 80, 1, 40, 40, 'outline').count, 56 * 56);
  for (let x = 30; x < 45; x++) { mask[10 * 80 + x] = 0; mask[11 * 80 + x] = 0; }
  assert.throws(() => A.extract(mask, 80, 80, 1, 40, 40, 'outline'), /端/);
});
test('separate same-color rooms are not merged and the selected color is respected', () => {
  const mask = fixture(80, 80, [[10, 10, 30, 30], [40, 40, 70, 70]], 4);
  assert.equal(A.extract(mask, 80, 80, 4, 15, 15, 'fill').count, 400);
  assert.throws(() => A.extract(mask, 80, 80, 1, 15, 15, 'fill'), /タップ/);
});
test('pastel colors are detected but black and white are ignored', () => {
  assert.equal(A.colorId(230, 196, 213), 1);
  assert.equal(A.colorId(204, 233, 243), 4);
  assert.equal(A.colorId(212, 255, 200), 3);
  assert.equal(A.colorId(90, 90, 90), 0);
  assert.equal(A.colorId(255, 255, 255), 0);
});
test('crossing polygons and repeated nonadjacent vertices are rejected', () => {
  assert.equal(A.isSimple([{x:0,y:0},{x:10,y:10},{x:0,y:10},{x:10,y:0}]), false);
});
test('standard cleanup removes shallow raster teeth while retaining the room corners', () => {
  const points = [{x:0,y:0}];
  for (let x=5; x<100; x+=5) points.push({x,y:x%10===0?0:1});
  points.push({x:100,y:0},{x:100,y:80},{x:0,y:80});
  const result = A.cleanContour(points,4);
  assert.equal(result.length,4);
  assert.equal(Math.abs(A.area(result)),8000);
  assert.equal(A.isSimple(result),true);
});
test('cleanup preserves a deep recess and a narrow passage', () => {
  const points = [{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:70,y:100},{x:70,y:30},{x:60,y:30},{x:60,y:100},{x:0,y:100}];
  const result = A.cleanContour(points,4);
  assert.deepEqual(result,points);
});
test('changing cleanup strength derives from the untouched original contour', () => {
  const points = [{x:0,y:0},{x:30,y:0},{x:32,y:2},{x:34,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}];
  const original = structuredClone(points), fine = A.cleanContour(points,1);
  const strong = A.cleanContour(points,8);
  assert.ok(strong.length<fine.length);
  assert.deepEqual(points,original);
  assert.deepEqual(A.cleanContour(points,1),fine);
});
test('deleting a selected middle vertex is non-mutating and keeps remaining coordinates', () => {
  const points=[{x:0,y:0},{x:50,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}];
  const next=A.deleteVertex(points,1);
  assert.deepEqual(next,[points[0],points[2],points[3],points[4]]);
  assert.equal(points.length,5);
});
test('deletion rejects fewer than three vertices, invalid selection and collapsed area', () => {
  const triangle=[{x:0,y:0},{x:100,y:0},{x:0,y:100}];
  assert.throws(()=>A.deleteVertex(triangle,0),/3点/);
  assert.throws(()=>A.deleteVertex(triangle,-1),/選んで/);
  assert.throws(()=>A.deleteVertex([{x:0,y:0},{x:50,y:0},{x:100,y:0},{x:50,y:100}],3),/つぶれ/);
});

// Run the real beta geometry functions against cases missed by corner-only checks.
const html = fs.readFileSync(require.resolve('../beta/index.html'), 'utf8');
function body(name) {
  const start = html.indexOf('function ' + name + '(');
  let end = start, level = 0, began = false;
  for (; end < html.length; end++) {
    if (html[end] === '{') { level++; began = true; }
    if (html[end] === '}' && --level === 0 && began) return html.slice(start, end + 1);
  }
  throw new Error(name);
}
function context(poly, scale = 1) {
  const inputs = { tileWidthInput: {value:'100'}, tileHeightInput: {value:'100'}, dangerMmInput: {value:'30'} };
  const c = { document: { getElementById:id=>inputs[id] }, mmPerLocalPx: 1, GRID_MARGIN_TILES:0, GRID_MAX_CELLS:80000, dangerOn:true,
    photoGroup: {scaleX:()=>scale,scaleY:()=>scale}, stagePxToMmX:x=>x/scale,stagePxToMmY:y=>y/scale,
    getPolyStagePointsFlat:()=>poly };
  vm.createContext(c);
  for (const f of ['clipPolygonToRect','getBBoxOfPoints','polygonAreaFromPointObjects','isPointInPoly','getPolyBounds','scoreGridAtPosition','calcSafeBEstimateFromGrid']) vm.runInContext(body(f),c);
  return c;
}
test('optimizer counts a floor strip even when no tile corner is inside it', () => {
  const c = context([10,40,90,40,90,60,10,60]);
  const score = c.scoreGridAtPosition(0,0);
  assert.equal(score.partialCount,1);
  assert.equal(score.dangerCount,1);
});
test('a concave notch is counted as a cut tile, not a full tile', () => {
  const c = context([]);
  const poly = [0,0,100,0,100,100,60,100,60,40,40,40,40,100,0,100];
  const result = c.calcSafeBEstimateFromGrid(poly,0,0,100,100,100,100,0);
  assert.equal(result.fullCount,0);
  assert.equal(result.partialCount,1);
});
test('reuse estimate is invariant under canvas display scaling', () => {
  const compute = s => context([],s).calcSafeBEstimateFromGrid([0,0,100*s,0,100*s,40*s,0,40*s],0,0,100*s,100*s,100,100,0);
  const a=compute(1), b=compute(3);
  assert.equal(a.reuseCandidateCount,1);
  assert.equal(b.reuseCandidateCount,1);
});
