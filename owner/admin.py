"""Yandex Cloud Functions entry point. Keep the existing index.py beside it."""
import base64
import concurrent.futures as futures
import hashlib
import hmac
import json
import os
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

SITE = 'https://makeup-nk.ru'
VERSION = 'beauty-scout-2026-12-13'
DAY = 86400
env = os.environ


def response(status=200, **data):
    return {'statusCode': status, 'headers': {
        'Access-Control-Allow-Origin': SITE,
        'Access-Control-Max-Age': '600',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Session',
        'Cache-Control': 'no-store', 'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff'},
        'body': json.dumps({'ok': status == 200, **data}) if status != 204 else ''}


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


class Store:
    def __init__(self, context):
        self.base = 'https://storage.yandexcloud.net/' + env['OWNER_BUCKET'] + '/'
        self.headers = {'Authorization': 'Bearer ' + context.token['access_token']}

    def call(self, key, method='GET', data=None):
        req = urllib.request.Request(self.base + key, data, self.headers, method=method)
        with urllib.request.urlopen(req, timeout=4) as res:
            return res.read()

    def get(self, key):
        try:
            return json.loads(self.call(key))
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            return None

    def put(self, key, value):
        self.call(key, 'PUT', json.dumps(value, ensure_ascii=False).encode())

    def delete(self, key):
        self.call(key, 'DELETE')

    def keys(self, prefix):
        query = {'list-type': 2, 'prefix': prefix}
        while True:
            root = ET.fromstring(self.call('?' + urllib.parse.urlencode(query)))
            yield from (x.text for x in root.findall('.//{*}Key'))
            token = root.findtext('{*}NextContinuationToken')
            if not token:
                break
            query['continuation-token'] = token


def limit_path(action, event):
    ip = event.get('requestContext',{}).get('identity',{}).get('sourceIp') or 'shared'
    return 'temp/' + action + digest(ip) + '/' + str(int(time.time()) // 600)


def limit(db, action, event, count):
    path = limit_path(action, event)
    hits = db.get(path) or 0
    if hits >= count:
        return False
    db.put(path, hits + 1)
    return True


def valid(b):
    contact, channel = b.get('contact'), b.get('channel')
    if not isinstance(contact, str) or not isinstance(b.get('comment'), str):
        return False
    if (b.get('consent') is not True or b.get('website') or
            b.get('consentVersion') != VERSION or len(b['comment']) > 700 or
            not re.fullmatch('[a-f0-9]{32}', str(b.get('requestId')))):
        return False
    if channel in ('phone', 'max'):
        n = len(re.sub('[^0-9]', '', contact))
        return re.fullmatch(r'\+?[0-9 ()-]{1,32}', contact) and (
            n == 11 if contact.startswith('+7') else 10 <= n <= 15)
    rules = {'telegram': '@?[A-Za-z0-9_]{5,32}', 'vk': '[A-Za-z0-9_.]{2,64}',
             'instagram': '@?[A-Za-z0-9_.]{1,30}'}
    return isinstance(channel, str) and channel in rules and re.fullmatch(rules[channel], contact)


def notify(row):
    from index import send_to_max
    names = {'phone':'Телефон','max':'MAX','telegram':'Telegram','vk':'ВКонтакте','instagram':'Instagram'}
    send_to_max('Заявка с makeup-nk.ru №' + row['id'][:8] + '\n' +
                names[row['channel']] + ': ' + row['contact'] + '\n' + row['comment'])
    return True


def deliver(db, row):
    key = 'delivery/' + row['id']
    if db.get(key) == 'sent':
        return
    try:
        sent = notify(row)
    except Exception:
        sent = False
    db.put(key, 'sent' if sent else 'failed')


def booking(db, event, b):
    if not valid(b):
        return response(400)
    if not limit(db, 'booking', event, 8):
        return response(429)
    row = {k: b[k] for k in ('contact', 'channel', 'comment', 'consentVersion')}
    rid = digest(b['requestId'] + json.dumps(row))
    key = 'inbox/' + rid
    if not db.get(key):
        row.update(id=rid, created=int(time.time()))
        db.put(key, row)
        try:
            deliver(db, row)
        except Exception:
            pass  # A persisted row without a receipt is visible for manual retry.
    return response()


def report(days):
    def fetch(qr):
        params = dict(ids='114965075', date1=str(days-1)+'daysAgo' if days > 1 else 'today',
                      date2='today', metrics='ym:s:visits,ym:s:users', dimensions='ym:s:date',
                      sort='ym:s:date', accuracy='full')
        if qr:
            params['filters'] = "ym:s:lastUTMSource=='qr_efir_10s' AND ym:s:lastUTMMedium=='qr'"
            params['attribution'] = 'last'
        req = urllib.request.Request('https://api-metrika.yandex.net/stat/v1/data?' +
                                     urllib.parse.urlencode(params),
                                     headers={'Authorization': 'OAuth ' + env['METRIKA_TOKEN']})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=5) as res:
                    if res.status == 200:
                        data = json.load(res)
                        break
                    if res.status != 202:
                        raise ValueError('report')
            except urllib.error.HTTPError as error:
                if error.code < 500 or attempt == 2:
                    raise
            except OSError:
                if attempt == 2:
                    raise
            time.sleep(attempt+1)
        else:
            raise TimeoutError('report')
        return {'totals': data['totals'], 'series': {
            r['dimensions'][0]['name']: r['metrics'][0] for r in data['data']}}
    with futures.ThreadPoolExecutor(2) as pool:
        total, qr = pool.map(fetch, [False, True])
    return response(total=total, qr=qr)


def cached_report(db, days):
    key = 'temp/stats/' + str(days)
    cached = db.get(key)
    now = int(time.time())
    if cached and now - cached['updated'] < 300:
        return response(**cached)
    try:
        data = json.loads(report(days)['body'])
    except Exception:
        if cached and now - cached['updated'] <= DAY:
            return response(**cached, stale=True)
        raise
    data.pop('ok')
    data['updated'] = now
    db.put(key, data)
    return response(**data)


def device_secret(device):
    return hmac.digest(env['OWNER_HASH'].encode(), ('device:' + device).encode(), 'sha256')


def authenticate(db, token, body):
    now = time.time()
    if re.fullmatch('[0-9a-f]{64}', token):
        key = 'temp/session/' + digest(token)
        session = db.get(key)
        if session and session[0] > now and session[1] == digest(env['OWNER_HASH'].split(':')[1]):
            return key
        return None
    if not re.fullmatch(r'[0-9a-f]{64}:[0-9]{10}:[0-9a-f]{64}', token):
        return None
    device, stamp, signature = token.split(':')
    if abs(now - int(stamp)) > 120:
        return None
    raw = body if isinstance(body, bytes) else body.encode()
    expected = hmac.new(device_secret(device), stamp.encode() + b':' + raw, 'sha256')
    if not hmac.compare_digest(expected.hexdigest(), signature):
        return None
    key = 'trusted/' + digest(device)
    if db.get(key) == 'active':
        return key
    # Migrate only valid legacy grants after verifying their signed request.
    legacy = 'devices/' + digest(device)
    expires = db.get(legacy)
    if expires and expires > now:
        db.put(key, 'active')
        db.delete(legacy)
        return key
    if expires:
        db.delete(legacy)
    return None


def login(db, event, b):
    path = limit_path('login', event)
    failures = db.get(path) or 0
    if failures >= 6:
        return response(429)
    salt, expected = env['OWNER_HASH'].split(':')
    actual = hashlib.pbkdf2_hmac('sha256', str(b.get('password','')).encode(),
                                 bytes.fromhex(salt), 600000).hex()
    if not hmac.compare_digest(actual, expected) or b.get('login') != env['OWNER_LOGIN']:
        db.put(path, failures + 1)
        return response(401)
    if failures:
        db.delete(path)
    token = secrets.token_hex(32)
    if b.get('remember') is True:
        db.put('trusted/' + digest(token), 'active')
        return response(device=token, secret=device_secret(token).hex(), serverTime=int(time.time()))
    db.put('temp/session/' + digest(token), [int(time.time()) + 43200, digest(expected)])
    return response(token=token)


def inbox(db):
    def read(key):
        row = db.get(key)
        if not row:
            return None
        rid = row['id']
        status = db.get('status/' + rid) or 'new'
        if row['created'] + 30*DAY <= time.time() and status != 'booked':
            remove(db, rid)
            return None
        return dict(row, status=status, delivery=db.get('delivery/' + rid) or 'unknown')
    with futures.ThreadPoolExecutor(10) as pool:
        rows = list(filter(None, pool.map(read, db.keys('inbox/'))))
    return response(rows=sorted(rows, key=lambda x:x['created'], reverse=True))


def remove(db, rid):
    for prefix in ('inbox/', 'status/', 'delivery/'):
        db.delete(prefix + rid)


def gallery(db, b):
    items = db.get('gallery') or []
    rid = b.get('id')
    if b['action'] == 'editPhoto':
        tags = b.get('tags')
        title = b.get('title')
        if (not isinstance(rid,str) or not re.fullmatch('[a-f0-9]{32}|[0-9]{1,3}',rid)
                or not isinstance(tags,list) or not all(t in ('makeup','hair','look') for t in tags)
                or not isinstance(title,str) or not 0 < len(title.strip()) <= 100):
            return response(400)
        item = next((i for i in items if i['id'] == rid), None)
        if item is None:
            if len(rid) == 32:
                return response(404)
            item = dict(id=rid)
            items.append(item)
        item.update(tags=tags,title=title.strip(),hidden=not tags)
    elif b['action'] == 'upload':
        tags = b.get('tags')
        if not isinstance(tags, list) or not tags or not set(tags) <= {'makeup','hair','look'}:
            return response(400)
        title = b.get('title','').strip()
        data = base64.b64decode(b['image'], validate=True)
        if not 0 < len(title) <= 100 or len(data) > 1800000 or not data.startswith(bytes.fromhex('ffd8ff')):
            return response(400)
        rid = secrets.token_hex(16)
        db.call('photo/' + rid, 'PUT', data)
        items.insert(0, dict(id=rid, tags=tags, title=title))
    elif isinstance(rid,str) and re.fullmatch('[a-f0-9]{32}|[0-9]{1,3}', rid):
        items = [item for item in items if item['id'] != rid]
        if len(rid) < 4 and b['action'] == 'hide':
            items.append(dict(id=rid, hidden=True))
    else:
        return response(400)
    db.put('gallery', items)
    if b['action'] == 'hide' and len(rid) == 32:
        db.delete('photo/' + rid)
    return response(items=items)


def update_section(db, b):
    name = b.get('name')
    if name not in ('hero','makeup','hair','course','about','contacts'):
        return response(400)
    sections = db.get('sections') or {}
    old = sections.get(name, {})
    if old.get('version') != b.get('version'):
        return response(409)
    if b.get('reset') is True:
        sections.pop(name, None)
    else:
        text = b.get('text')
        if not isinstance(text, str) or not 0 < len(text.strip()) <= 500:
            return response(400)
        item = dict(text=text.strip(), version=secrets.token_hex(12))
        if b.get('image'):
            if name == 'contacts':
                return response(400)
            data = base64.b64decode(b['image'], validate=True)
            if len(data) > 1800000 or not data.startswith(bytes.fromhex('ffd8ff')):
                return response(400)
            item['photo'] = secrets.token_hex(16)
            db.call('photo/' + item['photo'], 'PUT', data)
        elif old.get('photo') and not b.get('defaultPhoto'):
            item['photo'] = old['photo']
        sections[name] = item
    db.put('sections', sections)
    if old.get('photo') and old['photo'] != sections.get(name, {}).get('photo'):
        db.delete('photo/' + old['photo'])
    return response(sections=sections)


def route(event, context):
    if event.get('httpMethod') == 'GET':
        rid = (event.get('queryStringParameters') or {}).get('photo','')
        if not re.fullmatch('[0-9a-f]{32}', rid):
            return response(404)
        data = Store(context).call('photo/' + rid)
        return {'statusCode':200, 'isBase64Encoded':True,
                'headers':{'Content-Type':'image/jpeg', 'X-Content-Type-Options':'nosniff',
                           'Cache-Control':'public, max-age=300', 'Content-Security-Policy':"default-src 'none'; sandbox"},
                'body':base64.b64encode(data).decode()}
    headers = {k.lower():v for k,v in event.get('headers', {}).items()}
    if event.get('httpMethod') == 'OPTIONS':
        return response(204)
    if (event.get('httpMethod') != 'POST' or headers.get('origin') != SITE or
            headers.get('content-type','').split(';')[0] != 'application/json'):
        return response(403)
    body = event.get('body') or ''
    if event.get('isBase64Encoded'):
        body = base64.b64decode(body)
    try:
        b = json.loads(body)
    except ValueError:
        return response(400)
    if not isinstance(b, dict):
        return response(400)
    action = b.get('action')
    if not action and b.get('consentVersion') == 'beauty-scout-2026-12-08':
        import index
        return index.handler(event, context)
    db = Store(context)
    if not action:
        from index import BOOKING_ENABLED
        if not BOOKING_ENABLED:
            return response(503)
        return booking(db, event, b)
    if action == 'gallery':
        return response(items=db.get('gallery') or [], sections=db.get('sections') or {})
    if action == 'login':
        return login(db, event, b)
    token = headers.get('x-session','')
    key = authenticate(db, token, body)
    if not key:
        return response(401, serverTime=int(time.time()))
    if action == 'session':
        return response()
    if action == 'section':
        return update_section(db, b)
    if action == 'logout':
        db.delete(key)
        return response()
    if action in ('upload','hide','restore','editPhoto'):
        return gallery(db,b)
    if action == 'inbox':
        return inbox(db)
    if action == 'report' and b.get('days') in (1,7,30):
        if not env.get('METRIKA_TOKEN'):
            return response(503, reason='token')
        return cached_report(db, int(b['days']))
    rid = b.get('id')
    if not isinstance(rid, str) or not re.fullmatch('[a-f0-9]{64}', rid):
        return response(400)
    row = db.get('inbox/' + rid)
    if not row:
        return response(404)
    if action == 'remove':
        remove(db, rid)
    elif action == 'status' and b.get('status') in ('new','active','booked'):
        db.put('status/' + rid, b['status'])
    elif action == 'retry':
        deliver(db, row)
    else:
        return response(400)
    return response()


def handler(event, context):
    try:
        return route(event, context)
    except Exception as exc:
        print('owner:', type(exc).__name__, getattr(exc,'code',''))
        return response(502)
