"""Offline payment UI checks. All URLs intercepted, no provider or live API calls."""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
ASSETS=ROOT/'docs/account'
ORIGIN='https://slimsprint.ru'
now=1780000000000
def account(state,available=True):
    paid=state=='paid'
    return dict(id='preview-user',email='preview@example.test',name='Вадим',workspaceAllowed=paid,demo=False,accessUntil=now+2592000000 if paid else None,
      livePayment=dict(available=available,status=state,amount=79900,warningVersion='live-payment-v1',invoice='100000000000000' if state!='none' else None,previousPaidInvoice='100000000000000' if paid else None,history=[dict(invoice='100000000000000',paidAt=now,amount=79900,accessUntil=now+2592000000)] if paid else []))
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    for width in (320,390,1280):
        page=browser.new_page(viewport={'width':width,'height':900})
        errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
        current={'account':account('none')}
        def route(r):
            url=r.request.url
            if url==ORIGIN+'/account/':r.fulfill(status=200,content_type='text/html',body=(ASSETS/'index.html').read_text())
            elif url==ORIGIN+'/account/config.js':r.fulfill(status=200,content_type='application/javascript',body="window.SLIMSPRINT_ACCOUNT_API='https://slimsprint.ru/mock-api';")
            elif url==ORIGIN+'/account/account.js':r.fulfill(status=200,content_type='application/javascript',body=(ASSETS/'account.js').read_text())
            elif url==ORIGIN+'/account/account.css':r.fulfill(status=200,content_type='text/css',body=(ASSETS/'account.css').read_text())
            elif url==ORIGIN+'/mock-api/session':r.fulfill(status=200,content_type='application/json',body=json.dumps(current))
            else:r.abort()
        page.route('**/*',route)
        page.goto(ORIGIN+'/account/')
        panel=page.locator('#livePaymentPanel');panel.wait_for(state='visible')
        assert page.locator('#livePaymentStart').is_disabled()
        page.locator('#livePaymentAck').check();assert page.locator('#livePaymentStart').is_enabled()
        assert page.locator('#lockedAccess').is_hidden()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),f'overflow {width}'
        if width==390:panel.screenshot(path='/tmp/ss-live-payment-mobile.png')
        current['account']=account('pending')
        page.locator('#livePaymentRefresh').click();page.get_by_text('Ожидаем подтверждение оплаты',exact=True).wait_for()
        assert page.locator('#livePaymentStart').is_disabled()
        assert 'Продолжить текущий платёж' in page.locator('#livePaymentStart').inner_text()
        current['account']=account('paid')
        page.locator('#livePaymentRefresh').click();page.get_by_text('Доступ активен',exact=True).first.wait_for()
        assert page.locator('#liveHistory').is_visible()
        assert 'Продлить' in page.locator('#livePaymentStart').inner_text()
        current['account']=account('paid',False)
        page.locator('#livePaymentRefresh').click();page.locator('#livePaymentControls').wait_for(state='hidden')
        assert not errors,errors
        print(f'{width}px: initial, consent, pending, paid, disabled passed; no browser JS errors')
        page.close()
    browser.close()
