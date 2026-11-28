"""Loopback-only OpenAI callback relay over a private SSH Unix socket."""
import http.client
import socket
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class PrivateConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(os.environ.get('AI_STAGE_WORLD_SOCKET', '/workspace/runtime/worldBridge.sock'))


class Relay(BaseHTTPRequestHandler):
    def upstream_connection(self, timeout):
        port = os.environ.get('AI_STAGE_WORLD_UPSTREAM_PORT')
        return http.client.HTTPConnection('127.0.0.1', int(port), timeout=timeout) if port else PrivateConnection('localhost', timeout=timeout)

    def do_GET(self):
        if self.path != '/v1/models':
            self.send_error(404)
            return
        connection = self.upstream_connection(10)
        try:
            connection.request('GET', self.path, headers={'Authorization': self.headers.get('Authorization', '')})
            response = connection.getresponse()
            body = response.read()
            self.send_response(response.status)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(body)
        except (OSError, http.client.HTTPException):
            self.send_error(502, 'Private world bridge unavailable')
        finally:
            connection.close()

    def do_POST(self):
        if self.path != '/v1/chat/completions':
            self.send_error(404)
            return
        size = int(self.headers.get('Content-Length', '0'))
        if not 0 < size <= 1024 * 1024:
            self.send_error(413)
            return
        connection = self.upstream_connection(125)
        try:
            connection.request('POST', self.path, self.rfile.read(size), {
                'Content-Type': 'application/json',
                'Authorization': self.headers.get('Authorization', ''),
            })
            response = connection.getresponse()
            body = response.read()
            self.send_response(response.status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (OSError, http.client.HTTPException):
            self.send_error(502, 'Private world bridge unavailable')
        finally:
            connection.close()

    def log_message(self, *_):
        pass  # Do not log authorization or private character queries.


if __name__ == '__main__':
    ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('AI_STAGE_WORLD_PORT', '19321'))), Relay).serve_forever()
