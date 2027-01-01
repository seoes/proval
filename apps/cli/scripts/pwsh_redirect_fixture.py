import argparse
import http.server
import urllib.parse
from pathlib import Path


class FixtureHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        request = urllib.parse.urlsplit(self.path)
        if request.path == "/health":
            self.respond(200, b"ok")
            return
        if request.path.startswith("/redirect/"):
            target = request.path[len("/redirect") :]
            location = f"http://127.0.0.1:{self.server.server_port}/target{target}"
            if request.query:
                location += f"?{request.query}"
            self.send_response(302)
            self.send_header("Location", location)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if request.path.startswith("/target/"):
            with Path(self.server.log_path).open("a", encoding="utf-8") as log:
                log.write(self.path + "\n")
                log.flush()
            self.respond(404, b"redirect target must not be reached")
            return
        self.respond(404, b"not found")

    def respond(self, status: int, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        pass


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--log", required=True)
    args = parser.parse_args()
    server = http.server.HTTPServer(("127.0.0.1", args.port), FixtureHandler)
    server.log_path = args.log
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
