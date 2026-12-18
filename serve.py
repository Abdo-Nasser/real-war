#!/usr/bin/env python3
"""HTTPS dev server. Phone camera + gyro only work on HTTPS, so we make a self-signed cert.
Usage: python3 serve.py   (then open the printed https://<LAN-IP>:8443 on your phone)"""
import http.server, os, socket, ssl, subprocess, sys

PORT = 8443
HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)

def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()

ip = lan_ip()
cert, key = os.path.join(HERE, ".cert.pem"), os.path.join(HERE, ".key.pem")
def cert_has_ip():
    # regenerate the certificate when the Mac's IP changed (e.g. after reconnecting to Wi-Fi)
    try:
        out = subprocess.run(["openssl", "x509", "-in", cert, "-noout", "-ext", "subjectAltName"], capture_output=True, text=True).stdout
        return f"IP Address:{ip}" in out
    except Exception:
        return False

if ip == "127.0.0.1":
    print("\n  WARNING: no network address found - connect this Mac to Wi-Fi (the same one as your phone), then restart this script.\n")

if not (os.path.exists(cert) and os.path.exists(key) and cert_has_ip()):
    subprocess.check_call([
        "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30",
        "-keyout", key, "-out", cert, "-subj", "/CN=realwar-dev",
        "-addext", f"subjectAltName=DNS:localhost,IP:127.0.0.1,IP:{ip}",
    ], stderr=subprocess.DEVNULL)

class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def log_message(self, *a):
        pass

ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(cert, key)
srv = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), H)
srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
print(f"\n  Real War prototype\n  Phone (same Wi-Fi): https://{ip}:{PORT}\n  This Mac:           https://localhost:{PORT}\n")
print("  Browser will warn about the certificate: Advanced -> proceed.\n")
try:
    srv.serve_forever()
except KeyboardInterrupt:
    sys.exit(0)
