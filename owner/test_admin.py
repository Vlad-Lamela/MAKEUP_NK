import json
import hashlib
import unittest
from unittest.mock import patch, Mock
import admin


class Memory:
    def __init__(self):
        self.objects = {}

    def put(self, key, value):
        self.objects[key] = value

    def get(self, key):
        return self.objects.get(key)

    def keys(self, prefix):
        return [k for k in self.objects if k.startswith(prefix)]

    def delete(self, key):
        self.objects.pop(key, None)


class TestAdmin(unittest.TestCase):
    def setUp(self):
        self.db = Memory()
        self.token = ''
        self.old = Mock(BOOKING_ENABLED=True)
        for obj in [patch.object(admin, 'Store', return_value=self.db),
                    patch.dict('sys.modules', index=self.old),
                    patch.dict(admin.env, OWNER_LOGIN='test', OWNER_HASH='00:' +
                               hashlib.pbkdf2_hmac('sha256',b'test',b'\0',600000).hex())]:
            obj.start()
            self.addCleanup(obj.stop)
        self.booking = dict(channel='telegram',contact='@test_contact',comment='test',consent=True,
                            consentVersion=admin.VERSION, requestId='d'*32)

    def call(self, status=200, **payload):
        r = admin.handler(dict(headers={'Origin':admin.SITE, 'Content-Type':'application/json',
                                        'X-Session':self.token}, httpMethod='POST',
                               body=json.dumps(payload)),None)
        self.assertEqual(r['statusCode'],status)
        return json.loads(r['body'])

    def login(self):
        self.token = self.call(action='login',login='test',password='test')['token']

    def test_auth(self):
        self.call(401,action='inbox')
        self.call(401,action='login',login='test',password='bad')
        self.login()
        self.call(action='logout')
        self.call(401,action='report',days=7)

    def test_failed_delivery_and_retry(self):
        self.old.send_to_max.side_effect = OSError()
        self.call(**self.booking)
        self.call(**self.booking)
        self.old.send_to_max.assert_called_once()
        self.login()
        row, = self.call(action='inbox')['rows']
        self.assertEqual(row['delivery'],'failed')
        self.old.send_to_max.side_effect = None
        self.call(action='retry',id=row['id'])
        self.assertEqual(self.call(action='inbox')['rows'][0]['delivery'],'sent')
        self.call(action='remove',id=row['id'])
        self.assertEqual(self.call(action='inbox')['rows'],[])

    def test_invalid(self):
        for change in [dict(consent=False),dict(contact=''),dict(website='spam'),dict(comment='a'*701)]:
            self.call(400,**(self.booking | change))
        self.old.send_to_max.assert_not_called()

    def test_access(self):
        self.call(401,action='hide',id='3')
        self.login()
        self.call(action='hide',id='3')
        self.token = ''
        self.assertEqual(self.call(action='gallery')['items'],[{'id':'3','hidden':True}])

    def test_qr(self):
        with patch.object(admin.urllib.request, 'urlopen') as fetch:
            fetch.return_value.__enter__.return_value.status = 200
            fetch.return_value.__enter__.return_value.read.return_value = b'{"totals":[1,1],"data":[]}'
            with patch.dict(admin.env,METRIKA_TOKEN='mock'):
                self.login()
                self.call(action='report',days=7)
            self.assertEqual(sum('qr_efir_10s' in c.args[0].full_url for c in fetch.call_args_list),1)

    def test_last_successful_report(self):
        with patch.object(admin, 'report',return_value=admin.response(total={}, qr={})):
            admin.cached_report(self.db, 7)
        with patch.object(admin,'report',side_effect=TimeoutError()):
            self.db.objects['temp/stats/7']['updated'] -= 360
            report = admin.cached_report(self.db,7)
            self.assertTrue(json.loads(report['body'])['stale'])

    def test_sections(self):
        self.call(401,action='section',name='hero',text='draft')
        self.login()
        self.call(400,action='section',name='unknown',text='draft')
        self.call(action='section',name='hero',text='Beauty')
        hero = self.call(action='gallery')['sections']['hero']
        self.assertEqual(hero['text'],'Beauty')
        self.call(409,action='section',name='hero',text='conflict')
        self.call(action='section',name='hero',version=hero['version'],reset=True)
        self.assertEqual(self.call(action='gallery')['sections'],{})

    def test_move_photo(self):
        self.login()
        self.call(action='editPhoto',id='4',tags=['hair'],title='Curls')
        item, = self.call(action='gallery')['items']
        self.assertEqual(item['tags'],['hair'])
        self.call(action='editPhoto',id='4',tags=[],title='Curls')
        self.assertTrue(self.call(action='gallery')['items'][0]['hidden'])

    def test_device(self):
        grant = self.call(action='login',login='test',password='test',remember=True)
        def sign(action):
            stamp = str(int(admin.time.time()))
            msg = stamp + ':' + json.dumps(dict(action=action))
            sig = admin.hmac.new(bytes.fromhex(grant['secret']),msg.encode(),'sha256')
            self.token = ':'.join([grant['device'],stamp,sig.hexdigest()])
        sign('session')
        self.call(action='session')
        self.call(401,action='inbox')
        self.assertNotIn('expires', grant)
        now = int(admin.time.time())
        with patch.object(admin.time,'time',return_value=now+365*admin.DAY):
            sign('session')
            self.call(action='session')
        suffix = admin.digest(grant['device'])
        self.db.delete('trusted/' + suffix)
        self.db.put('devices/' + suffix, now-1)
        sign('session')
        self.call(401,action='session')
        self.db.put('devices/' + suffix, now+600)
        self.call(action='session')
        self.assertIsNone(self.db.get('devices/' + suffix))
        with patch.object(admin.time,'time',return_value=now+365*admin.DAY):
            sign('session')
            self.call(action='session')
        sign('logout')
        self.call(action='logout')
        sign('session')
        self.call(401,action='session')

    def test_only_wrong_passwords_count(self):
        path = admin.limit_path('login', {})
        self.db.put(path, 5)
        self.login()
        self.assertIsNone(self.db.get(path))
        self.call(401, action='login',login='test',password='wrong')
        self.assertEqual(self.db.get(path),1)
        self.db.put(path, 6)
        self.call(429,action='login',login='test',password='test')
