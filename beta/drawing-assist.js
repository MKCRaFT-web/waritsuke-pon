/* Drawing import UI and on-device draft storage. No files are uploaded. */
(function () {
  'use strict';
  const A = window.DrawingAnalysis, bridge = window.WaritsukeBridge;
  const dialog = document.createElement('dialog');
  dialog.className = 'assist-dialog';
  dialog.setAttribute('aria-labelledby', 'assistTitle');
  dialog.innerHTML = `
    <header><div><h2 id="assistTitle">図面からはじめる</h2><p>読込 → 範囲の候補 → 確認して割付</p></div><button id="assistClose" aria-label="閉じる">閉じる</button></header>
    <div class="assist-body">
      <div class="assist-controls"><button id="assistChoose" class="primary">図面を選ぶ</button><button id="assistHistory">続きから</button><span id="assistFileName"></span></div>
      <div id="assistDrafts" hidden></div>
      <div class="assist-controls"><label id="assistPageLabel" hidden>ページ <select id="assistPage"></select></label><span id="assistType"></span></div>
      <div id="assistWork" hidden>
        <div class="assist-controls"><label>拾い方 <select id="assistMethod"><option value="fill">塗りつぶし</option><option value="outline">色線の囲み</option></select></label><label>線の隙間を補う <select id="assistGap"><option value="0">なし</option><option value="1">小さく</option><option value="2">少し広く</option></select></label></div>
        <div class="assist-controls"><label>点の整理 <select id="assistCleanup"><option value="1">細かく残す</option><option value="4" selected>標準</option><option value="8">強めに整理</option></select></label><span id="assistPointCount" aria-live="polite"></span></div>
        <div id="assistPalette" class="assist-toolbar assist-palette" aria-label="図面の色"></div>
        <p id="assistHint" class="assist-note">色を選び、施工する部分をタップしてください。</p>
        <div class="assist-controls"><button id="assistZoomOut" aria-label="図面を縮小">−</button><button id="assistZoomIn" aria-label="図面を拡大">＋</button><button id="assistZoomFit">全体</button></div>
        <div class="assist-preview"><canvas id="assistCanvas" aria-label="範囲候補を選ぶ図面"></canvas></div>
        <p id="assistResult" class="assist-note" role="status" aria-live="polite">色と拾い方を選んでください。</p>
        <div class="assist-confirm">
          <label>この範囲の用途 <select id="assistMaterial"><option value="">選択してください</option><option value="tile">床タイル</option><option value="sheet">長尺シート</option><option value="skirting">巾木</option></select></label>
          <label id="assistHolesLabel" hidden><input id="assistHoles" type="checkbox">赤い抜け部分も床に含める（柱・吹抜けなどの除外部分ではないことを確認）</label>
          <label><input id="assistChecked" type="checkbox">壁際・出入口・材料の範囲を確認した</label>
        </div>
        <p class="assist-note">候補は画像から拾った概形です。寸法は未確定です。色と材料は自動で結び付けません。写真の折れ・遠近の歪みはこの試作では補正しません。</p>
        <div class="assist-actions"><button id="assistManual">このページを手動で指定</button><button id="assistApply" class="primary" disabled>候補を取り込む</button></div>
      </div>
      <div id="assistEmpty" class="assist-empty">PDF・写真を選んでください。<br>作業はこの端末に自動保存します。ブラウザのデータを消すと保存内容も消えます。</div>
    </div>`;
  document.body.append(dialog);
  const $ = id => document.getElementById(id);
  const status = document.createElement('div'); status.id = 'assistStatus'; status.setAttribute('role', 'status'); document.body.append(status);
  const canvas = $('assistCanvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  let source = null, labels = null, candidate = null, color = null, pdf = null;
  let previewFile = null, previewPage = 1, previewDraft = null, active = null;
  let renderToken = 0, busy = false, zoom = 1, lastSignature = '', dbPromise = null, saveQueue = Promise.resolve();
  const notice = (text, error = false) => { $('assistResult').textContent = text; $('assistResult').className = 'assist-note' + (error ? ' assist-error' : ''); };
  function database() {
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('waritsuke-pon-beta-drafts', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('drafts', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function drafts() {
    const db = await database();
    return new Promise((resolve, reject) => { const q = db.transaction('drafts').objectStore('drafts').getAll(); q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error); });
  }
  function save(force = false) {
    if (!active) return saveQueue;
    active.states[active.page] = bridge.snapshot();
    const signature = JSON.stringify({ id: active.id, page: active.page, states: active.states });
    if (!force && signature === lastSignature) return saveQueue;
    lastSignature = signature;
    const record = structuredClone({ ...active, updated: Date.now() });
    status.textContent = '保存中…';
    saveQueue = saveQueue.catch(() => {}).then(async () => {
      try {
        const db = await database();
        await new Promise((resolve, reject) => {
          const tx = db.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put(record);
          tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
        });
        status.textContent = 'この端末に保存済み · ' + record.page + 'ページ';
      } catch (e) {
        lastSignature = ''; status.textContent = '保存できませんでした。容量・ブラウザ設定を確認してください。';
      }
    });
    return saveQueue;
  }
  function invalidate() {
    $('assistPointCount').textContent = '';
    candidate = null; $('assistChecked').checked = false; $('assistHoles').checked = false; $('assistHolesLabel').hidden = true; updateApply(); draw();
  }
  function updateApply() {
    $('assistApply').disabled = busy || !candidate || !$('assistChecked').checked || $('assistMaterial').value !== 'tile' || (candidate.holes.length > 0 && !$('assistHoles').checked);
    $('assistManual').disabled = busy || !source;
  }
  function setBusy(value) {
    busy = value;
    for (const id of ['assistPage', 'assistMethod', 'assistGap', 'assistCleanup', 'assistChoose', 'assistHistory']) $(id).disabled = value;
    updateApply();
  }
  function draw() {
    if (!source) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    if (!candidate) return;
    const path = points => { ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); };
    path(candidate.polygon); ctx.fillStyle = '#00867844'; ctx.strokeStyle = '#007564'; ctx.lineWidth = 2; ctx.fill(); ctx.stroke();
    for (const hole of candidate.holes) { path(hole); ctx.fillStyle = '#ee353566'; ctx.strokeStyle = '#c71d1d'; ctx.fill(); ctx.stroke(); }
  }
  function hint() {
    $('assistHint').textContent = $('assistMethod').value === 'fill' ? '① 色を選ぶ → ② その色で塗られた施工範囲をタップ。家具・文字で分断される場合は手動で直します。' : '① 囲み線の色を選ぶ → ② 線の内側をタップ。線の位置からの候補なので、取り込み後に壁際へ修正してください。';
  }
  async function renderPage(pageNumber) {
    const token = ++renderToken;
    setBusy(true); invalidate(); source = null; $('assistWork').hidden = true; $('assistEmpty').hidden = false; $('assistEmpty').textContent = '図面を読み込んでいます…';
    try {
      let nextSource, kind;
      if (pdf) {
        const page = await pdf.getPage(pageNumber);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2.5, 2400 / Math.max(base.width, base.height)) });
        nextSource = document.createElement('canvas'); nextSource.width = Math.ceil(viewport.width); nextSource.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: nextSource.getContext('2d'), viewport }).promise;
        const text = await page.getTextContent();
        kind = text.items.some(item => item.str?.trim()) ? '文字情報を含むPDF' : '画像中心のPDF';
      } else {
        const url = URL.createObjectURL(previewFile);
        try {
          const img = new Image(); img.src = url; await img.decode();
          const ratio = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
          nextSource = document.createElement('canvas'); nextSource.width = Math.round(img.naturalWidth * ratio); nextSource.height = Math.round(img.naturalHeight * ratio);
          nextSource.getContext('2d').drawImage(img, 0, 0, nextSource.width, nextSource.height);
        } finally { URL.revokeObjectURL(url); }
        kind = '写真・画像';
      }
      if (token !== renderToken) return;
      source = nextSource; previewPage = pageNumber;
      const ratio = Math.min(1, 1200 / Math.max(source.width, source.height));
      canvas.width = Math.round(source.width * ratio); canvas.height = Math.round(source.height * ratio);
      zoom = 1; canvas.style.width = '100%'; draw();
      const analysis = A.classify(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      labels = analysis.labels; color = analysis.colors[0]?.id ?? null;
      $('assistPalette').replaceChildren();
      for (const c of analysis.colors) {
        const button = document.createElement('button'); button.type = 'button'; button.setAttribute('aria-pressed', String(c.id === color));
        const swatch = document.createElement('span'); swatch.className = 'assist-swatch'; swatch.style.background = c.swatch; button.append(swatch, c.name);
        button.onclick = () => { color = c.id; for (const el of $('assistPalette').children) el.setAttribute('aria-pressed', String(el === button)); invalidate(); notice('施工する部分をタップしてください。'); };
        $('assistPalette').append(button);
      }
      $('assistFileName').textContent = previewFile.name; $('assistType').textContent = kind;
      $('assistWork').hidden = false; $('assistEmpty').hidden = true; $('assistMaterial').value = '';
      notice(color ? '色を手掛かりに範囲の候補を作れます。材料・寸法はまだ確定していません。' : '色分けを検出できませんでした。「このページを手動で指定」で進めます。');
      hint();
    } catch (e) {
      if (token !== renderToken) return;
      source = null; labels = null;
      $('assistEmpty').textContent = '読み込めませんでした。破損・パスワード・対応形式を確認して、図面を選び直してください。';
    } finally { if (token === renderToken) setBusy(false); }
  }
  async function loadFile(file, draft = null) {
    const token = ++renderToken;
    setBusy(true); source = null; invalidate(); $('assistWork').hidden = true; $('assistDrafts').hidden = true; $('assistEmpty').hidden = false; $('assistEmpty').textContent = '図面を開いています…';
    const previousPdf = pdf; pdf = null;
    if (previousPdf) await previousPdf.destroy();
    previewFile = file; previewDraft = draft;
    try {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        const opened = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
        if (token !== renderToken) { await opened.destroy(); return; }
        pdf = opened;
      } else if (!file.type.startsWith('image/')) throw new Error('unsupported');
      $('assistPage').replaceChildren();
      for (let n = 1; n <= (pdf?.numPages || 1); n++) $('assistPage').add(new Option(`${n} / ${pdf?.numPages || 1}`, String(n)));
      $('assistPageLabel').hidden = !pdf;
      const n = Math.min(draft?.page || 1, pdf?.numPages || 1); $('assistPage').value = String(n);
      await renderPage(n);
      if (pdf) bridge.trackPdf(source ? 'success' : 'error');
    } catch (e) {
      source = null; labels = null; $('assistPageLabel').hidden = true;
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) bridge.trackPdf('error');
      $('assistEmpty').textContent = '読み込めませんでした。PDF・画像を選び直してください。';
      setBusy(false);
    }
  }
  async function commit(useCandidate) {
    if (!source || busy) return;
    setBusy(true);
    await save(true);
    const next = previewDraft ? structuredClone(previewDraft) : { id: crypto.randomUUID(), file: previewFile, states: {}, page: previewPage };
    // Reopening the active file must use its latest saved state, not the preview copy.
    if (active && next.id === active.id) next.states = structuredClone(active.states);
    next.page = previewPage;
    bridge.load(source);
    if (next.states[previewPage]) bridge.restore(next.states[previewPage]);
    if (useCandidate) {
      const points = candidate.polygon.map(p => ({ x: p.x * source.width / canvas.width, y: p.y * source.height / canvas.height }));
      bridge.applyCandidate(points);
    }
    active = next; lastSignature = ''; await save(true);
    dialog.close(); setBusy(false);
  }
  async function showHistory() {
    await save(); $('assistDrafts').hidden = false; $('assistDrafts').replaceChildren();
    try {
      const records = (await drafts()).sort((a, b) => b.updated - a.updated);
      if (!records.length) $('assistDrafts').textContent = '保存された作業はありません。';
      for (const record of records) {
        const row = document.createElement('div'); row.className = 'assist-toolbar';
        const button = document.createElement('button'); button.textContent = `${record.file.name} · ${record.page}ページ · ${new Date(record.updated).toLocaleString('ja-JP')}`;
        button.onclick = () => loadFile(record.file, record);
        row.append(button); $('assistDrafts').append(row);
      }
    } catch (e) { $('assistDrafts').textContent = '端末の保存領域を開けませんでした。'; }
  }
  canvas.addEventListener('click', async event => {
    if (!source || !labels || !color || busy) return;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * canvas.width / rect.width, y = (event.clientY - rect.top) * canvas.height / rect.height;
    invalidate(); setBusy(true); notice('範囲の候補を確認しています…');
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
    try {
      const found = A.extract(labels, canvas.width, canvas.height, color, x, y, $('assistMethod').value, Number($('assistGap').value));
      found.polygon = A.cleanContour(found.rawPolygon, Number($('assistCleanup').value));
      if (found.polygon.length > 600 || !A.isSimple(found.polygon)) throw new Error('輪郭が複雑または交差しています。手動で範囲を指定してください。');
      candidate = found;
      showPointCount();
      $('assistHolesLabel').hidden = !candidate.holes.length;
      notice(`範囲候補を表示しました。${candidate.holes.length ? '赤い抜け部分があります。柱や吹抜けならこの候補は取り込まず、手動で範囲を分けてください。' : '壁際・出入口・施工対象を確認してください。'} 線を補った場合や写真は特に境界を確認してください。`);
      draw();
    } catch (e) { notice(e.message, true); }
    finally { setBusy(false); }
  });
  $('assistPage').onchange = () => renderPage(Number($('assistPage').value));
  $('assistMethod').onchange = () => { invalidate(); hint(); notice('施工する部分をもう一度タップしてください。'); };
  $('assistGap').onchange = () => { invalidate(); notice('隙間の補正量を変えました。施工する部分をもう一度タップしてください。'); };
  function showPointCount() {
    const fine = A.cleanContour(candidate.rawPolygon, 1).length;
    $('assistPointCount').textContent = `細かな輪郭 ${fine}点 → 候補 ${candidate.polygon.length}点`;
  }
  $('assistCleanup').onchange = () => {
    if (!candidate) return;
    const next = A.cleanContour(candidate.rawPolygon, Number($('assistCleanup').value));
    if (next.length > 600 || !A.isSimple(next)) { invalidate(); notice('細かな輪郭が複雑なため、取り込めません。整理量を変えて再度タップしてください。', true); return; }
    candidate.polygon = next;
    $('assistChecked').checked = false; $('assistHoles').checked = false;
    showPointCount(); draw(); updateApply();
    notice('細かな凹凸を整理しました。強めにすると小さな出入りも省略されます。重要な角・出入口が残っているか確認してください。');
  };
  $('assistChecked').onchange = updateApply; $('assistHoles').onchange = updateApply;
  $('assistMaterial').onchange = () => {
    updateApply();
    if (['sheet', 'skirting'].includes($('assistMaterial').value)) notice('この試作の割付は床タイル用です。長尺シートの継ぎ目・必要長さと巾木延長は未対応です。', true);
  };
  $('assistApply').onclick = () => commit(true); $('assistManual').onclick = () => commit(false);
  $('assistChoose').onclick = () => $('fileInput').click(); $('assistHistory').onclick = showHistory;
  $('assistClose').onclick = () => dialog.close();
  $('assistZoomIn').onclick = () => { zoom = Math.min(4, zoom + 0.5); canvas.style.width = `${zoom * 100}%`; };
  $('assistZoomOut').onclick = () => { zoom = Math.max(1, zoom - 0.5); canvas.style.width = `${zoom * 100}%`; };
  $('assistZoomFit').onclick = () => { zoom = 1; canvas.style.width = '100%'; };
  $('fileInput').onchange = event => { const file = event.target.files[0]; event.target.value = ''; if (file) { if (!dialog.open) dialog.showModal(); loadFile(file); } };
  function open() { $('menuSheet').style.display = 'none'; if (!dialog.open) dialog.showModal(); if (active && !source) loadFile(active.file, active); }
  $('drawingAssistBtn').onclick = () => { open(); if (active) loadFile(active.file, active); };
  $('draftsBtn').onclick = () => { open(); showHistory(); };
  // Persist edits after interactions and periodically; unchanged state is not rewritten.
  let timer;
  const scheduleSave = () => { clearTimeout(timer); timer = setTimeout(() => save(), 400); };
  document.addEventListener('pointerup', scheduleSave); document.addEventListener('change', () => save()); document.addEventListener('input', scheduleSave); document.addEventListener('keyup', scheduleSave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  setInterval(() => save(), 3000);
  open();
})();
