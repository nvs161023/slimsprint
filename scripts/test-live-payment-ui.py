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
        requests=[]
        def route(r):
            url=r.request.url
            if url==ORIGIN+'/account/':r.fulfill(status=200,content_type='text/html',body=(ASSETS/'index.html').read_text())
            elif url==ORIGIN+'/account/config.js':r.fulfill(status=200,content_type='application/javascript',body="window.SLIMSPRINT_ACCOUNT_API='https://slimsprint.ru/mock-api';")
            elif url==ORIGIN+'/account/account.js':r.fulfill(status=200,content_type='application/javascript',body=(ASSETS/'account.js').read_text())
            elif url==ORIGIN+'/account/account.css':r.fulfill(status=200,content_type='text/css',body=(ASSETS/'account.css').read_text())
            elif url==ORIGIN+'/mock-api/session':r.fulfill(status=200,content_type='application/json',body=json.dumps(current))
            elif url==ORIGIN+'/mock-api/payment/checkout':
                requests.append(r.request.post_data_json)
                r.fulfill(status=409,content_type='application/json',body='{"error":"conflict"}')
            else:r.abort()
        page.route('**/*',route)
        page.goto(ORIGIN+'/account/')
        panel=page.locator('#livePaymentPanel');panel.wait_for(state='visible')
        assert page.locator('#livePaymentStart').is_disabled()
        assert page.locator('#liveOfferKicker').text_content()=='Стартовое предложение'
        assert page.locator('#liveSavings').inner_text()=='Выгода 1 000 ₽'
        assert page.locator('#liveRegular').inner_text()=='Обычная цена после акции — 1 799 ₽'
        assert page.locator('.live-price strong').inner_text()=='799 ₽'
        assert 'Получить доступ за 799 ₽' in page.locator('#livePaymentStart').inner_text()
        assert page.locator('#liveOffer').evaluate('(el) => el.scrollWidth <= el.clientWidth')
        page.locator('#livePaymentAck').check();assert page.locator('#livePaymentStart').is_enabled()
        assert page.locator('#lockedAccess').is_hidden()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),f'overflow {width}'
        if width==390:panel.screenshot(path='/tmp/ss-live-payment-mobile.png')
        current['account']=account('pending')
        page.locator('#livePaymentRefresh').click();page.get_by_text('Ожидаем подтверждение оплаты',exact=True).wait_for()
        assert 'Счёт № 100000000000000' in page.locator('#livePaymentStateCopy').inner_text()
        assert 'не повторяйте оплату' in page.locator('#livePaymentStateCopy').inner_text()
        assert page.locator('#livePaymentStart').is_disabled()
        assert page.locator('#liveSavings').is_hidden()
        assert page.locator('#liveRegular').is_hidden()
        assert 'Продолжить текущий платёж' in page.locator('#livePaymentStart').inner_text()
        page.locator('#livePaymentAck').check()
        current['account']=account('closed')
        page.locator('#livePaymentRefresh').click();page.get_by_text('Предыдущий счёт закрыт',exact=True).wait_for()
        assert 'Начать новую оплату · 799 ₽' in page.locator('#livePaymentStart').inner_text()
        assert 'Можно начать новую оплату' in page.locator('#livePaymentStateCopy').inner_text()
        assert page.locator('#livePaymentStart').is_disabled()
        assert page.locator('#liveSavings').is_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),f'closed screen overflow {width}'
        page.locator('#livePaymentAck').check()
        page.locator('#livePaymentStart').click()
        page.get_by_text('Статус изменился. Нажмите «Проверить статус», прежде чем повторить оплату.',exact=True).wait_for()
        assert requests[-1]==dict(warningVersion='live-payment-v1',acknowledged=True,previousPaidInvoice=None,previousInvoice='100000000000000')
        assert page.locator('#livePaymentStart').is_disabled()
        current['account']=account('closed',False)
        page.locator('#livePaymentRefresh').click();page.locator('#livePaymentControls').wait_for(state='hidden')
        assert 'Новые платежи пока недоступны' in page.locator('#livePaymentStateCopy').inner_text()
        current['account']=account('paid')
        page.locator('#livePaymentRefresh').click();page.get_by_text('Доступ активен',exact=True).first.wait_for()
        assert page.locator('#liveHistory').is_visible()
        assert 'Продлить' in page.locator('#livePaymentStart').inner_text()
        page.locator('#liveHistory summary').click()
        current['account']=account('paid')
        current['account']['livePayment']['history'][0].update(refundedAmount=20025,terminated=False,lastRefundAt=now)
        page.locator('#livePaymentRefresh').click();page.get_by_text('Частичный возврат',exact=True).wait_for()
        assert '200,25' in page.locator('#liveHistoryList').inner_text()
        assert 'Возврат не изменил срок доступа' in page.locator('#liveHistoryList').inner_text()
        assert page.locator('#livePaymentStateTitle').inner_text()=='Доступ активен'
        current['account']=account('paid')
        current['account'].update(workspaceAllowed=False,accessUntil=None)
        current['account']['livePayment']['history'][0].update(refundedAmount=79900,terminated=True,lastRefundAt=now)
        page.locator('#livePaymentRefresh').click();page.get_by_text('Доступ по заказу прекращён',exact=True).wait_for()
        assert 'Доступ по этому заказу прекращён' in page.locator('#liveHistoryList').inner_text()
        assert page.locator('#livePaymentStart').is_disabled()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),f'refund screen overflow {width}'
        if width==390:panel.screenshot(path='/tmp/ss-live-refund-mobile.png')
        current['account']=account('paid',False)
        page.locator('#livePaymentRefresh').click();page.locator('#livePaymentControls').wait_for(state='hidden')
        assert page.locator('#liveSavings').is_hidden()
        assert page.locator('#liveRegular').is_hidden()
        assert not errors,errors
        print(f'{width}px: initial, consent, pending, closed, paid, partial/full refunds, disabled passed; no browser JS errors')
        page.close()
    browser.close()
