"""Guided flow integration checks with synthetic drawings only."""
import os,tempfile
from pathlib import Path
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
import fitz
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
def set_dimension(page,a,b,value):
 page.locator('#edge').click()
 cv=page.locator('#scaleCanvas');cv.scroll_into_view_if_needed()
 for x,y in [a,b]:
  box=cv.bounding_box();page.mouse.click(box['x']+box['width']*x,box['y']+box['height']*y)
 page.locator('#scaleLength').fill(str(value));page.locator('#scaleApply').click()
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT)))
Thread(target=server.serve_forever,daemon=True).start()
with tempfile.TemporaryDirectory() as temp,sync_playwright() as p:
 doc=fitz.open()
 for n in range(2):
  pg=doc.new_page(width=600,height=400);pg.draw_rect(fitz.Rect(80,60,500,300),color=None,fill=(.9,.7,.8))
  if n:pg.draw_rect(fitz.Rect(200,140,260,200),color=None,fill=(1,1,1))
 pdf=Path(temp)/'test.pdf';doc.save(pdf)
 dim=fitz.open();sheet=dim.new_page(width=600,height=460)
 sheet.draw_rect(fitz.Rect(80,60,500,300),color=None,fill=(.9,.7,.8))
 for x0,x1,y,value in [(80,500,330,4200),(80,320,365,2400),(80,260,400,1800)]:
  sheet.draw_line((x0,y),(x1,y))
  for x in [x0,x1]:sheet.draw_line((x,y-5),(x,y+5))
  txt=str(value);sheet.insert_text(((x0+x1)/2-fitz.get_text_length(txt,fontsize=10)/2,y-8),txt,fontsize=10)
 dimfile=Path(temp)/'dimensioned.pdf';dim.save(dimfile)
 browser=p.chromium.launch(executable_path=os.environ['CHROMIUM_EXECUTABLE'],args=['--no-sandbox'])
 context=browser.new_context(viewport={'width':390,'height':844},has_touch=True,accept_downloads=True)
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 vendor=Path(os.environ['WARITSUKE_TEST_VENDOR'])
 page.route('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/*',lambda r:r.fulfill(path=str(vendor/r.request.url.rsplit('/',1)[-1])))
 # Cache only public PDF font support resources, never uploaded drawings.
 import urllib.request
 def font_resource(route):
  url=route.request.url
  cached=vendor/('pdf-resource-'+url.rsplit('/',1)[-1])
  if not cached.exists():
   with urllib.request.urlopen(url,timeout=30) as response:cached.write_bytes(response.read())
  route.fulfill(body=cached.read_bytes(),content_type='application/octet-stream')
 page.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@3.4.120/**',font_resource)
 page.goto(f'http://127.0.0.1:{server.server_port}/next/')
 page.locator('#demo').click();page.wait_for_function("document.querySelector('#regions').children.length>0 && !document.querySelector('#demo').disabled")
 assert page.locator('#generate').is_disabled()
 page.locator('#regionOk').check();page.locator('#generate').click();page.wait_for_selector('#results:not([hidden])')
 assert 1<=page.locator('.choice').count()<=3
 canvas=page.locator('#drawing');canvas.scroll_into_view_if_needed();box=canvas.bounding_box()
 page.touchscreen.tap(box['x']+box['width']*.375,box['y']+box['height']*(250/600))
 import re
 values=[int(v.replace(',','')) for v in re.findall(r'：([\d,]+) mm',page.locator('#measureValues').inner_text())]
 assert values==[2086,3914,1315,2686],values
 before=page.locator('#measureValues').inner_text()
 pixels=page.locator('#drawing').evaluate('(c)=>c.toDataURL()')
 page.locator('.choice').last.click()
 assert page.locator('#measureValues').inner_text()!=before
 assert page.locator('#drawing').evaluate('(c)=>c.toDataURL()')!=pixels
 assert '枚数を抑える' in page.locator('#activePlan').inner_text()
 values=[int(v.replace(',','')) for v in re.findall(r'：([\d,]+) mm',page.locator('#measureValues').inner_text())]
 assert values==[1828,4172,1371,2629],values
 page.wait_for_function("document.querySelector('.drawing').getBoundingClientRect().top>=0 && document.querySelector('.drawing').getBoundingClientRect().top<100")
 page.locator('#planTabs button').first.click()
 assert page.locator('#measureValues').inner_text()==before
 assert 'バランス' in page.locator('#activePlan').inner_text()
 with page.expect_download() as dl:page.locator('#export').click()
 assert dl.value.suggested_filename=='waritsuke-plan.png'
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 page.screenshot(path=str(ROOT.parent/'tmp/easy-mobile.png'),full_page=True)
 page.locator('#clearMeasure').click();assert 'まだ選ばれていません' in page.locator('#measureValues').inner_text()
 page.locator('#back').click();page.locator('#length').fill('0');assert page.locator('#generate').is_disabled()
 # Imported PDF pages reset confirmation and dimensions, preserve inner exclusion.
 page.locator('#file').set_input_files(pdf);page.wait_for_function("!document.querySelector('#file').disabled && document.querySelector('#filename').textContent==='test.pdf'")
 assert page.locator('#length').input_value()==''
 assert not page.locator('#regionOk').is_checked()
 page.locator('#page').select_option('2');page.wait_for_function("!document.querySelector('#page').disabled")
 set_dimension(page,(80/600,60/400),(500/600,60/400),4200)
 page.locator('#regionOk').check();page.locator('#length').fill('4200');page.locator('#generate').click();page.wait_for_selector('#results:not([hidden])')
 assert '9.72' in page.locator('#resultNote').inner_text() or '9.7' in page.locator('#resultNote').inner_text(),page.locator('#resultNote').inner_text()
 page.locator('#file').set_input_files(dimfile)
 page.wait_for_function("!document.querySelector('#file').disabled && document.querySelector('#filename').textContent==='dimensioned.pdf'")
 assert '4,200 mm' in page.locator('#scaleHint').inner_text(),page.locator('#scaleHint').inner_text()
 assert abs(float(page.locator('#length').input_value())-4200)<20
 assert page.locator('#drawing').evaluate('(c)=>Array.from(c.getContext("2d").getImageData(200,495,1,1).data).slice(0,3)')==[21,95,255]
 assert page.locator('#sourcePicture').evaluate('(img)=>img.naturalWidth')>=3000
 assert page.locator('#drawing').evaluate('(c)=>c.width')<=900
 old_length=page.locator('#length').input_value()
 page.locator('#edge').click();page.locator('#scaleCancel').click()
 assert page.locator('#length').input_value()==old_length
 page.locator('#edge').click()
 scale_canvas=page.locator('#scaleCanvas');scale_canvas.scroll_into_view_if_needed();box=scale_canvas.bounding_box()
 page.touchscreen.tap(box['x']+box['width']*(50/600),box['y']+box['height']*(30/460))
 assert '②' in page.locator('#scaleInstruction').inner_text()
 page.touchscreen.tap(box['x']+box['width']*(550/600),box['y']+box['height']*(30/460))
 assert '③' in page.locator('#scaleInstruction').inner_text()
 page.locator('#scaleLength').fill('5000')
 assert page.locator('#scaleApply').is_enabled()
 page.locator('#scaleA').click();page.locator('#scaleRight').click()
 page.screenshot(path=str(ROOT.parent/'tmp/scale-picker-mobile.png'),full_page=True)
 page.locator('#scaleApply').click()
 assert page.locator('#length').input_value()=='5000'
 page.locator('#regionOk').check();page.locator('#generate').click();page.wait_for_selector('#results:not([hidden])')
 area=float(re.search(r'施工面積 ([\d.]+)',page.locator('#resultNote').inner_text()).group(1))
 assert abs(area-10.08)<.2,area
 rooms=fitz.open();sheet=rooms.new_page(width=600,height=400)
 for x,name in [(80,'受付'),(340,'倉庫')]:
  sheet.draw_rect(fitz.Rect(x,100,x+200,300),color=None,fill=(.9,.7,.8))
  sheet.insert_text((x+70,180),name,fontname='japan',fontsize=12)
 roomfile=Path(temp)/'rooms.pdf';rooms.save(roomfile)
 spec=fitz.open();sp=spec.new_page(width=600,height=400)
 sp.insert_text((40,60),'受付 床 塩ビタイル 未定',fontname='japan',fontsize=14)
 sp.insert_text((40,100),'倉庫 既存残し',fontname='japan',fontsize=14)
 specfile=Path(temp)/'spec.pdf';spec.save(specfile)
 page.locator('#file').set_input_files(roomfile)
 page.wait_for_function("!document.querySelector('#file').disabled && document.querySelector('#filename').textContent==='rooms.pdf'")
 assert page.locator('#regions button').count()>=2
 page.locator('#specFiles').set_input_files(specfile)
 page.wait_for_function("!document.querySelector('#specFiles').disabled")
 assert '塩ビタイル' in page.locator('#reviewItems').text_content(),page.locator('#reviewItems').text_content()
 assert '既存残し' in page.locator('#reviewItems').text_content()
 page.locator('#editScope').click()
 for selector in ['#drawing','#addRoom','#excludeRoom','#outline','#finish','#scopeDone']:
  box=page.locator(selector).bounding_box();assert box['y']>=0 and box['y']+box['height']<=845,(selector,box)
 page.locator('#regions button').last.click();page.locator('#addRoom').click()
 assert '2範囲' in page.locator('#includedCount').inner_text()
 page.locator('#excludeRoom').click();assert '1範囲' in page.locator('#includedCount').inner_text()
 page.locator('#undoEdit').click();assert '2範囲' in page.locator('#includedCount').inner_text()
 page.screenshot(path=str(ROOT.parent/'tmp/scope-editor-mobile.png'))
 page.locator('#scopeDone').click()
 set_dimension(page,(80/600,100/400),(280/600,100/400),2000)
 page.locator('#regionOk').check()
 page.locator('#originalToggle').click();assert page.locator('#drawing').evaluate('(c)=>getComputedStyle(c).visibility')=='hidden'
 page.locator('#originalToggle').click()
 page.locator('#generate').click();page.wait_for_selector('#results:not([hidden])')
 area=float(re.search(r'施工面積 ([\d.]+)',page.locator('#resultNote').inner_text()).group(1))
 assert abs(area-8)<.15,area
 page.evaluate("""async()=>{for(let i=0;i<200;i++){const r=await ProjectStore.read();if(r?.name==='rooms.pdf'&&r.state.included.length===2&&r.state.inputs.length==='2000'&&r.specDocuments.length===1)return;await new Promise(resolve=>setTimeout(resolve,50));}throw Error('Latest checkpoint was not saved');}""")
 page.reload();page.locator('#resumeProject').wait_for(state='visible');page.locator('#resumeProject').click()
 page.wait_for_function("!document.querySelector('#resumeProject').disabled && document.querySelector('#filename').textContent==='rooms.pdf'")
 assert '2範囲' in page.locator('#includedCount').inner_text()
 assert page.locator('#length').input_value()=='2000'
 assert '既存残し' in page.locator('#reviewItems').text_content()
 page.locator('#generate').click();page.wait_for_selector('#results:not([hidden])')
 page.screenshot(path=str(ROOT.parent/'tmp/review-workflow-mobile.png'),full_page=True)
 assert not errors,errors
 print('PASS: mobile sample, generated variants, selection, PNG, validation, PDF pages and exclusion.');browser.close()
server.shutdown()
