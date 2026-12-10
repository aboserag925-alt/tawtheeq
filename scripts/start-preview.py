#!/usr/bin/env python3
"""Serve the built Tawtheeq preview only on the local device."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import os

ROOT = Path(__file__).resolve().parent / "app"

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)
    def list_directory(self, path):
        self.send_error(404)
        return None
    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

def main():
    parser = argparse.ArgumentParser(description="Tawtheeq local preview")
    parser.add_argument("--port", type=int, default=8123)
    args = parser.parse_args()
    if not (ROOT / "index.html").is_file():
        raise SystemExit("Preview files missing: extract the whole archive first.")
    Handler.extensions_map = dict(Handler.extensions_map, **{".mjs": "text/javascript", ".js": "text/javascript", ".webmanifest": "application/manifest+json"})
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError as exc:
        raise SystemExit(f"Cannot start on port {args.port}: {exc}")
    print(f"Open http://127.0.0.1:{args.port}/index.html in Chrome or Edge", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

if __name__ == "__main__":
    main()
