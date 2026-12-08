import json
from io import BytesIO
from urllib.error import URLError
import threading
import unittest
from http.client import HTTPConnection
from unittest.mock import patch

import server


class BookingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.worker = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.worker.join()

    def request(self, method, path, lead=None, origin="https://book.example"):
        conn = HTTPConnection(*self.httpd.server_address, timeout=4)
        try:
            if lead is None:
                conn.request(method, path)
            else:
                conn.request(method, path, json.dumps(lead),
                             {"Origin": origin, "Content-Type": "application/json"})
            response = conn.getresponse()
            return response.status, response.read()
        finally:
            conn.close()

    def setUp(self):
        server.ATTEMPTS.clear()
        self.settings = patch.multiple(
            server, ORIGIN="https://book.example", POLICY="https://book.example/privacy",
            VERSION="test-1", MAX_TOKEN="test-only", MAX_USER_ID="12345678",
            BOOKING_ENABLED=True, MAX_CA_PEM=""
        )
        self.settings.start()
        self.addCleanup(self.settings.stop)
        self.lead = {"channel": "phone", "contact": "+7 (000) 000-00-00", "comment": "Тестовая заявка",
                     "consent": True, "consentVersion": "test-1", "website": ""}

    def test_preview_cannot_submit(self):
        with patch.object(server, "BOOKING_ENABLED", False), patch.object(server, "deliver") as send:
            self.assertNotIn(b"/api/booking", self.request("GET", "/booking-config.js")[1])
            self.assertEqual(self.request("POST", "/api/booking", self.lead)[0], 503)
            send.assert_not_called()
        status, html = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertNotIn("Отправка пока не подключена".encode(), html)
        self.assertIn(b'id="booking-form" hidden', html)

    def test_ready_config_only_exposes_public_fields(self):
        status, js = self.request("GET", "/booking-config.js")
        self.assertEqual(status, 200)
        self.assertIn(b"/api/booking", js)
        self.assertNotIn(b"test-only", js)
        self.assertNotIn(b"12345678", js)

    def test_valid_lead_delivered_once(self):
        with patch.object(server, "deliver") as send:
            status, body = self.request("POST", "/api/booking", self.lead)
            self.assertEqual(status, 200)
            self.assertTrue(json.loads(body)["ok"])
            send.assert_called_once_with(self.lead)

    def test_invalid_leads_never_send(self):
        with patch.object(server, "deliver") as send:
            self.assertEqual(self.request("POST", "/api/booking", self.lead,
                                          "https://other.example")[0], 403)
            for fields in ({"consent": False}, {"consentVersion": "stale"},
                           {"contact": "12"}, {"channel": "unknown"}, {"website": "bot"}, {"comment": "x"*701}):
                self.assertEqual(self.request("POST", "/api/booking",
                                              self.lead | fields)[0], 400)
            send.assert_not_called()

    def test_preferred_channel_and_contact_type(self):
        with patch.object(server, "deliver") as send:
            for channel, contact in (("max", "80000000000"), ("telegram", "@example"),
                                     ("vk", "id123456"), ("instagram", "example.user")):
                lead = self.lead | {"channel": channel, "contact": contact}
                self.assertEqual(self.request("POST", "/api/booking", lead)[0], 200)
                send.assert_called_with(lead)
            self.assertEqual(self.request("POST", "/api/booking",
                             self.lead | {"channel": "max", "contact": "@example"})[0], 400)
            self.assertEqual(send.call_count, 4)

    def test_max_failure_is_not_success(self):
        with patch.object(server, "deliver", side_effect=URLError("MAX error")):
            status, body = self.request("POST", "/api/booking", self.lead)
            self.assertEqual(status, 502)
            self.assertFalse(json.loads(body)["ok"])

    def test_deliver_notifies_only_alice_and_preserves_selected_channel(self):
        with patch.object(server, "build_opener") as build:
            opener = build.return_value
            response = opener.open.return_value.__enter__.return_value
            response.status = 200
            response.read.side_effect = BytesIO(b'{"message":{"body":{"mid":"m1"},'
                                                b'"recipient":{"chat_type":"dialog","user_id":12345678}}}').read
            lead = self.lead | {"channel": "telegram", "contact": "@example", "user_id": "87654321"}
            status, body = self.request("POST", "/api/booking", lead)
            self.assertEqual(status, 200)
            req = opener.open.call_args.args[0]
            self.assertEqual(req.full_url, "https://platform-api2.max.ru/messages?"
                                           "user_id=12345678&disable_link_preview=true")
            self.assertEqual(req.get_header("Authorization"), "test-only")
            payload = json.loads(req.data)
            self.assertIn("Способ связи: Telegram", payload["text"])
            self.assertIn("@example", payload["text"])
            self.assertTrue(payload["notify"])
            self.assertNotIn(b"m1", body)

    def test_max_wrong_recipient_does_not_report_success(self):
        with patch.object(server, "build_opener") as build:
            response = build.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.read.return_value = (b'{"message":{"body":{"mid":"m1"},'
                                          b'"recipient":{"chat_type":"dialog","user_id":87654321}}}')
            self.assertEqual(self.request("POST", "/api/booking", self.lead)[0], 502)

    def test_rate_limit(self):
        with patch.object(server, "deliver") as send:
            for _ in range(10):
                self.assertEqual(self.request("POST", "/api/booking", self.lead)[0], 200)
            self.assertEqual(self.request("POST", "/api/booking", self.lead)[0], 429)
            self.assertEqual(send.call_count, 10)


if __name__ == "__main__":
    unittest.main()
