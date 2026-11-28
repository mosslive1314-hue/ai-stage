"""Private node-world callback socket and loopback-only native Sage transport."""
import os
import pathlib
import select
import socket
import socketserver
import threading
from worldBridge import Relay


class UnixServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


class NativeTransport(socketserver.BaseRequestHandler):
    def handle(self):
        with socket.create_connection((os.environ['AI_STAGE_SAGE_HOST'], 18082), timeout=10) as target:
            target.settimeout(None)
            peers = [self.request, target]
            while True:
                ready, _, _ = select.select(peers, [], [], 180)
                if not ready:
                    return
                for source in ready:
                    content = source.recv(65536)
                    if not content:
                        return
                    (target if source is self.request else self.request).sendall(content)


if __name__ == '__main__':
    os.umask(0o077)
    root = pathlib.Path(os.environ.get('AI_STAGE_NODE_ROOT', '/home/Developer/ai-stage')).resolve()
    path = root / 'runtime/nodeWorld.sock'
    if path.exists():
        if not path.is_socket() or path.stat().st_uid != os.getuid():
            raise RuntimeError('Node-world socket path is not owned by this service user')
        with socket.socket(socket.AF_UNIX) as previous:
            try:
                previous.connect(str(path))
            except ConnectionRefusedError:
                path.unlink()  # Only the verified, owned, dead transport socket.
            else:
                raise RuntimeError('Node-world callback is already running')
    os.environ['AI_STAGE_WORLD_UPSTREAM_PORT'] = '5311'
    callback = UnixServer(str(path), Relay)
    os.chmod(path, 0o600)
    threading.Thread(target=callback.serve_forever, daemon=True).start()
    with socketserver.ThreadingTCPServer(('127.0.0.1', 15382), NativeTransport) as transport:
        transport.daemon_threads = True
        transport.serve_forever()
