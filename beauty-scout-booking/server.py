"""Standalone Beauty Scout booking site. Serve through a trusted HTTPS proxy."""
import json
import mimetypes
import os
import re
import ssl
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPSHandler, HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parent / "site"
LIMIT = 4096
ORIGIN = os.environ.get("PUBLIC_ORIGIN", "").rstrip("/")
POLICY = os.environ.get("POLICY_URL", "")
VERSION = os.environ.get("CONSENT_VERSION", "")
MAX_MESSAGES = "https://platform-api2.max.ru/messages"
MAX_TOKEN = os.environ.get("MAX_BOT_TOKEN", "")
MAX_USER_ID = os.environ.get("MAX_ALICE_USER_ID", "")
MAX_CA_PEM = os.environ.get("MAX_CA_PEM", "")
BOOKING_ENABLED = os.environ.get("BOOKING_ENABLED") == "1"
RATE_LOCK = threading.Lock()
ATTEMPTS = []
PHONE = re.compile(r"\+?[0-9 ()-]{1,32}")
HANDLES = {"telegram": re.compile(r"@?[A-Za-z0-9_]{5,32}"),
           "vk": re.compile(r"[A-Za-z0-9_.]{2,64}"),
           "instagram": re.compile(r"@?[A-Za-z0-9_.]{1,30}")}
CHANNELS = {"phone": "Позвонить", "max": "MAX", "telegram": "Telegram",
            "vk": "ВКонтакте", "instagram": "Instagram"}


def https_url(value, *, origin=False):
    try:
        url = urlsplit(value)
        return (url.scheme == "https" and bool(url.hostname) and not url.username
                and not url.password and not url.query and not url.fragment
                and (not origin or not url.path))
    except ValueError:
        return False


def delivery_configured():
    return bool(re.fullmatch(r"[!-~]{1,512}", MAX_TOKEN)
                and re.fullmatch(r"[1-9][0-9]{0,18}", MAX_USER_ID)
                and int(MAX_USER_ID) < 2**63)


def configured():
    return bool(BOOKING_ENABLED and delivery_configured()
                and https_url(ORIGIN, origin=True) and https_url(POLICY)
                and re.fullmatch(r"[A-Za-z0-9._-]{1,64}", VERSION))


def valid_lead(data):
    if not isinstance(data, dict):
        return False
    channel, contact, comment = data.get("channel"), data.get("contact"), data.get("comment")
    if not isinstance(channel, str) or channel not in CHANNELS or not isinstance(contact, str):
        return False
    if channel in {"phone", "max"}:
        usable = bool(PHONE.fullmatch(contact)) and 10 <= sum("0" <= ch <= "9" for ch in contact) <= 15
    else:
        usable = bool(HANDLES[channel].fullmatch(contact))
    return (usable and isinstance(comment, str) and len(comment) <= 700 and "\0" not in comment
            and not any(0xD800 <= ord(ch) <= 0xDFFF for ch in comment)
            and data.get("consent") is True and data.get("consentVersion") == VERSION
            and data.get("website") == "")


def reserve():
    with RATE_LOCK:
        now = time.monotonic()
        ATTEMPTS[:] = [t for t in ATTEMPTS if now - t < 60]
        if len(ATTEMPTS) >= 10:
            return False
        ATTEMPTS.append(now)
        return True


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def send_to_max(text):
    if not delivery_configured():
        raise ValueError("MAX delivery is not configured")
    tls = ssl.create_default_context()
    if MAX_CA_PEM:
        tls.load_verify_locations(cadata=MAX_CA_PEM)
    opener = build_opener(NoRedirect(), HTTPSHandler(context=tls))
    query = urlencode({"user_id": MAX_USER_ID, "disable_link_preview": "true"})
    request = Request(
        f"{MAX_MESSAGES}?{query}", method="POST",
        data=json.dumps({"text": text, "notify": True}, ensure_ascii=False).encode("utf-8"),
        headers={"Authorization": MAX_TOKEN, "Content-Type": "application/json",
                 "Accept": "application/json"},
    )
    with opener.open(request, timeout=7) as response:
        result = json.loads(response.read(65536))
        if not 200 <= response.status < 300:
            raise ValueError("MAX did not accept the message")
    message = result.get("message") if isinstance(result, dict) else None
    if not isinstance(message, dict):
        raise ValueError("MAX did not return a message")
    body, recipient = message.get("body"), message.get("recipient")
    if (not isinstance(body, dict) or not isinstance(body.get("mid"), str)
            or not body["mid"] or not isinstance(recipient, dict)
            or recipient.get("chat_type") != "dialog"
            or recipient.get("user_id") != int(MAX_USER_ID)):
        raise ValueError("MAX did not confirm delivery to the selected private chat")


def deliver(lead):
    send_to_max(
        "Beauty Scout: новая заявка с сайта\n\n"
        f"Способ связи: {CHANNELS[lead['channel']]}\nКонтакт: {lead['contact']}\n"
        f"Комментарий: {lead['comment'] or 'Не указан'}\n\n"
        f"Согласие: {VERSION}, {datetime.now(timezone.utc).isoformat(timespec='seconds')}"
    )


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, *_):
        # Never record phone numbers, comments, or query strings.
        pass

    def reply(self, status, body, content_type, cache="no-store", *, head=False):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def json_reply(self, status, ok=False):
        self.reply(status, json.dumps({"ok": ok}).encode(), "application/json")

    def do_HEAD(self):
        self.do_GET(head=True)

    def do_GET(self, head=False):
        path = self.path.split("?", 1)[0]
        if path == "/health":
            return self.reply(200, b"ok\n", "text/plain", head=head)
        if path == "/booking-config.js":
            config = {"endpoint": "/api/booking", "privacyUrl": POLICY,
                      "consentVersion": VERSION} if configured() else {}
            return self.reply(200, ("window.BEAUTY_SCOUT_BOOKING = "
                                    + json.dumps(config) + ";\n").encode(),
                              "text/javascript; charset=utf-8", head=head)
        if path == "/":
            path = "/index.html"
        if path in {"/index.html", "/design.css", "/booking.css", "/carousel.css", "/site.js"} \
                or re.fullmatch(r"/assets/[A-Za-z0-9_-]+\.(?:jpg|png|ttf|txt)", path):
            file = ROOT / path[1:]
            if file.is_file():
                kind = mimetypes.guess_type(file)[0] or "application/octet-stream"
                return self.reply(200, file.read_bytes(), kind,
                                  "public, max-age=86400" if path.startswith("/assets/") else "no-cache",
                                  head=head)
        self.reply(404, b"Not found\n", "text/plain", head=head)

    def do_POST(self):
        if self.path != "/api/booking":
            return self.json_reply(404)
        if not configured():
            return self.json_reply(503)
        if self.headers.get("Origin") != ORIGIN:
            return self.json_reply(403)
        if self.headers.get_content_type() != "application/json":
            return self.json_reply(415)
        length = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"[0-9]{1,5}", length) or not 0 < int(length) <= LIMIT:
            return self.json_reply(413)
        try:
            lead = json.loads(self.rfile.read(int(length)))
        except (ValueError, TimeoutError):
            return self.json_reply(400)
        if not valid_lead(lead):
            return self.json_reply(400)
        if not reserve():
            return self.json_reply(429)
        try:
            deliver(lead)
        except (OSError, ValueError, TimeoutError):
            return self.json_reply(502)
        return self.json_reply(200, True)


if __name__ == "__main__" and sys.argv[1:] == ["--test-max"]:
    try:
        send_to_max("Beauty Scout: тест доставки заявок. Данных клиента в этом сообщении нет.")
    except (OSError, ValueError, TimeoutError):
        raise SystemExit("MAX did not confirm the test message. Check recipient, token and TLS.")
    print("MAX accepted the test message. Confirm it arrived in Alice’s private MAX chat.")
elif __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
