"""Standalone Beauty Scout booking site. Serve through a trusted HTTPS proxy."""
import json
import mimetypes
import os
import re
import smtplib
import ssl
import threading
import time
from datetime import datetime, timezone
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent / "site"
LIMIT = 4096
ORIGIN = os.environ.get("PUBLIC_ORIGIN", "").rstrip("/")
POLICY = os.environ.get("POLICY_URL", "")
VERSION = os.environ.get("CONSENT_VERSION", "")
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = os.environ.get("SMTP_PORT", "465")
SMTP_MODE = os.environ.get("SMTP_MODE", "ssl")
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
FROM = os.environ.get("BOOKING_FROM", "")
TO = os.environ.get("BOOKING_TO", "")
RATE_LOCK = threading.Lock()
ATTEMPTS = []
MAILBOX = re.compile(r"[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+")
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


def configured():
    return bool(https_url(ORIGIN, origin=True) and https_url(POLICY)
                and VERSION and len(VERSION) <= 64
                and SMTP_HOST and SMTP_PORT.isdigit() and 0 < int(SMTP_PORT) < 65536
                and SMTP_MODE in {"ssl", "starttls"} and SMTP_USER and SMTP_PASSWORD
                and MAILBOX.fullmatch(FROM) and MAILBOX.fullmatch(TO))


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


def deliver(lead):
    mail = EmailMessage()
    mail["From"] = FROM
    mail["To"] = TO
    mail["Subject"] = "Beauty Scout: новая заявка на запись"
    mail.set_content(
        f"Способ связи: {CHANNELS[lead['channel']]}\nКонтакт: {lead['contact']}\n"
        f"Комментарий: {lead['comment'] or 'Не указан'}\n\n"
        f"Согласие: {VERSION}, {datetime.now(timezone.utc).isoformat(timespec='seconds')}\n"
    )
    tls = ssl.create_default_context()
    if SMTP_MODE == "ssl":
        client = smtplib.SMTP_SSL(SMTP_HOST, int(SMTP_PORT), context=tls, timeout=5)
    else:
        client = smtplib.SMTP(SMTP_HOST, int(SMTP_PORT), timeout=5)
    try:
        if SMTP_MODE == "starttls":
            client.starttls(context=tls)
        client.login(SMTP_USER, SMTP_PASSWORD)
        if client.send_message(mail):
            raise smtplib.SMTPException("Recipient refused")
    finally:
        client.close()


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
        except (smtplib.SMTPException, OSError):
            return self.json_reply(502)
        return self.json_reply(200, True)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
