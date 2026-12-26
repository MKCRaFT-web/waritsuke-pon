"""Synthetic browser regression checks. Never uses or publishes customer drawings.

Requires playwright, PyMuPDF and a Chromium executable. Set CHROMIUM_EXECUTABLE
if Playwright's default browser is unavailable. Optional WARITSUKE_TEST_VENDOR
points to locally cached konva.min.js, pdf.min.js and pdf.worker.min.js.
"""
import os
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import fitz
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def wait_ready(page):
    page.wait_for_function("!document.getElementById('assistWork').hidden && !document.getElementById('assistChoose').disabled")


def tap_canvas(page, x, y):
    canvas = page.locator('#assistCanvas')
    canvas.scroll_into_view_if_needed()
    box = canvas.bounding_box()
    page.mouse.click(box['x'] + x * box['width'], box['y'] + y * box['height'])
    page.wait_for_function("!document.getElementById('assistChoose').disabled")


def main():
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(ROOT)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory() as temp, sync_playwright() as p:
            temp = Path(temp)
            drawing = fitz.open()
            for n in range(3):
                sheet = drawing.new_page(width=600, height=400)
                sheet.insert_text((30, 30), f'TEST PAGE {n + 1}')
                sheet.draw_rect(fitz.Rect(80, 60, 500, 300), color=None, fill=(0.9, 0.7, 0.8))
                if n == 1:
                    sheet.draw_rect(fitz.Rect(180, 150, 210, 180), color=None, fill=(1, 1, 1))
            pdf = temp / 'test-plan.pdf'
            drawing.save(pdf)
            image = temp / 'test-image.png'
            drawing[0].get_pixmap().save(image)
            broken = temp / 'broken.pdf'
            broken.write_bytes(b'%PDF-invalid')
            args = {'headless': True, 'args': ['--no-sandbox']}
            if os.environ.get('CHROMIUM_EXECUTABLE'):
                args['executable_path'] = os.environ['CHROMIUM_EXECUTABLE']
            browser = p.chromium.launch(**args)
            context = browser.new_context(viewport={'width': 1100, 'height': 1000}, has_touch=True)
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            vendor = os.environ.get('WARITSUKE_TEST_VENDOR')
            if vendor:
                vendor = Path(vendor)
                page.route('https://unpkg.com/konva@9/konva.min.js', lambda r: r.fulfill(path=str(vendor / 'konva.min.js'), content_type='application/javascript'))
                page.route('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/*', lambda r: r.fulfill(path=str(vendor / r.request.url.rsplit('/', 1)[-1]), content_type='application/javascript'))
            # Existing analytics is not part of this test and receives no test events.
            page.route('**/analytics.js', lambda r: r.fulfill(body='', content_type='application/javascript'))
            page.goto(f'http://127.0.0.1:{server.server_port}/beta/')
            assert page.locator('dialog').is_visible()
            assert not page.locator('#assistPageLabel').is_visible()
            page.locator('#fileInput').set_input_files(pdf)
            wait_ready(page)
            assert page.locator('#assistPage option').count() == 3
            page.select_option('#assistPage', '2')
            wait_ready(page)
            tap_canvas(page, .2, .25)
            assert '範囲候補を表示' in page.locator('#assistResult').inner_text()
            assert page.locator('#assistApply').is_disabled()
            page.select_option('#assistMaterial', 'tile')
            page.locator('#assistChecked').check()
            assert page.locator('#assistHoles').is_visible()
            assert page.locator('#assistApply').is_disabled()
            page.locator('#assistHoles').check()
            assert page.locator('#assistApply').is_enabled()
            page.select_option('#assistCleanup', '8')
            assert not page.locator('#assistChecked').is_checked()
            assert page.locator('#assistApply').is_disabled()
            page.locator('#assistChecked').check()
            page.locator('#assistHoles').check()
            page.select_option('#assistMaterial', 'sheet')
            assert page.locator('#assistApply').is_disabled()
            page.select_option('#assistMaterial', 'tile')
            page.locator('#assistApply').click()
            page.wait_for_function("!document.querySelector('dialog').open")
            assert page.evaluate('WaritsukeBridge.snapshot().model.polyPoints.length') == 4
            # Use a known synthetic scale, then exercise the actual grid controls.
            page.evaluate("""() => {
                const saved = WaritsukeBridge.snapshot(); saved.mmPerLocalPx = 1;
                saved.inputs.tileWidthInput = '457'; saved.inputs.tileHeightInput = '300';
                WaritsukeBridge.restore(saved);
                document.getElementById('showGridBtn').click();
                document.getElementById('confirmGridBtn').click();
                document.getElementById('tileWidthInput').dispatchEvent(new Event('change', {bubbles:true}));
            }""")
            page.wait_for_function("""async () => {
                const db=await new Promise(r=>{const q=indexedDB.open('waritsuke-pon-beta-drafts',1);q.onsuccess=()=>r(q.result)});
                const rows=await new Promise(r=>{const q=db.transaction('drafts').objectStore('drafts').getAll();q.onsuccess=()=>r(q.result)});
                return rows.some(x=>x.states[2]?.inputs.tileWidthInput==='457' && x.states[2]?.grid.confirmed);
            }""")
            before = page.evaluate('WaritsukeBridge.snapshot()')
            page.reload()
            page.locator('#assistHistory').click()
            page.locator('#assistDrafts button').first.click()
            wait_ready(page)
            assert page.locator('#assistPage').input_value() == '2'
            page.locator('#assistManual').click()
            page.wait_for_function("!document.querySelector('dialog').open")
            after = page.evaluate('WaritsukeBridge.snapshot()')
            assert before['model'] == after['model']
            assert before['inputs'] == after['inputs']
            assert after['grid']['confirmed'] and after['grid']['visible']
            assert after['mmPerLocalPx'] == 1
            # Add a synthetic redundant point, select it by a real touch, delete,
            # delete again down to a triangle, and undo both deletions.
            page.set_viewport_size({'width':390,'height':844})
            page.evaluate("""() => {
                const saved=WaritsukeBridge.snapshot(), pts=saved.model.polyPoints;
                pts.splice(1,0,{x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2});
                saved.section='poly'; WaritsukeBridge.restore(saved);
            }""")
            original = page.evaluate('WaritsukeBridge.snapshot().model.polyPoints')
            page.locator('#polyEditBtn').click()
            point = page.evaluate('photoLocalToStage(model.polyPoints[1])')
            page.touchscreen.tap(point['x'],point['y'])
            page.wait_for_function("document.getElementById('deletePointBtn').textContent === '点2を削除'")
            if os.environ.get('WARITSUKE_TEST_SCREENSHOT'):
                page.screenshot(path=os.environ['WARITSUKE_TEST_SCREENSHOT'])
            page.locator('#deletePointBtn').click()
            assert page.evaluate('model.polyPoints.length') == 4
            page.locator('#deletePointBtn').click()
            assert page.evaluate('model.polyPoints.length') == 3
            assert page.locator('#deletePointBtn').is_disabled()
            page.locator('#pointUndoBtn').click()
            assert page.evaluate('model.polyPoints.length') == 4
            page.locator('#pointUndoBtn').click()
            assert page.evaluate('model.polyPoints') == original
            assert page.evaluate('mmPerLocalPx') == 1
            page.locator('#pointDoneBtn').click()
            page.locator('#polyEditDoneBtn').click()
            # New page has no calibration; revisiting page 2 restores its own state.
            page.evaluate("document.getElementById('drawingAssistBtn').click()")
            wait_ready(page)
            page.select_option('#assistPage', '3')
            wait_ready(page)
            page.locator('#assistManual').click()
            page.wait_for_function("!document.querySelector('dialog').open")
            assert page.evaluate('WaritsukeBridge.snapshot().mmPerLocalPx') == 0
            assert page.evaluate('WaritsukeBridge.snapshot().model.polyPoints.length') == 0
            page.evaluate("document.getElementById('drawingAssistBtn').click()")
            wait_ready(page)
            page.select_option('#assistPage', '2')
            wait_ready(page)
            page.locator('#assistManual').click()
            page.wait_for_function("!document.querySelector('dialog').open")
            assert page.evaluate('WaritsukeBridge.snapshot().inputs.tileWidthInput') == '457'
            # Cancelling a failed/new import must not overwrite current work.
            page.locator('#fileInput').set_input_files(broken)
            page.wait_for_function("document.getElementById('assistEmpty').textContent.includes('読み込めません')")
            page.locator('#assistClose').click()
            assert page.evaluate('WaritsukeBridge.snapshot().inputs.tileWidthInput') == '457'
            page.locator('#fileInput').set_input_files(image)
            wait_ready(page)
            assert page.locator('#assistType').inner_text() == '写真・画像'
            # Mobile controls and filenames fit without horizontal page overflow.
            page.set_viewport_size({'width': 390, 'height': 844})
            assert page.evaluate("document.querySelector('.assist-body').scrollWidth <= document.querySelector('.assist-body').clientWidth + 1")
            page.locator('#assistManual').click()
            page.wait_for_function("!document.querySelector('dialog').open")
            assert page.evaluate('WaritsukeBridge.snapshot().mmPerLocalPx') == 0
            assert not errors, errors
            browser.close()
            print('PASS: PDF pages, candidate consent, cleanup controls, hole protection, material guard, touch point selection, deletion, multi-step undo, minimum 3 points, grid, persistence, page isolation, corrupt-file recovery, image input, mobile layout')
    finally:
        server.shutdown()


if __name__ == '__main__':
    main()
