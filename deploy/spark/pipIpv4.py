"""Scope IPv4-only package resolution to this pip process, leaving the host alone."""
import runpy
import socket

original = socket.getaddrinfo

def ipv4_addresses(host, port, family=0, type=0, proto=0, flags=0):
    return original(host, port, socket.AF_INET if family == socket.AF_UNSPEC else family, type, proto, flags)

socket.getaddrinfo = ipv4_addresses
runpy.run_module("pip", run_name="__main__")
