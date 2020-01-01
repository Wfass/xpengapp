#!/usr/bin/env python3
"""Drive the XPeng P7 BLE key protocol from a Mac through ble_pipe.

Usage: p7_ble.py <XpVehicle.db> <command> [--check-only]
  command: unlock | lock | status
With --check-only it connects and performs the handshake, then disconnects.
"""
import base64
import hashlib
import hmac
import json
import os
import sqlite3
import select
import subprocess
import sys
import time

PIPE = 'scripts/ble_pipe'
MAC = os.environ['XP_VEHICLE_MAC']  # 自己车辆的蓝牙地址
CMD = {'unlock': 0x01, 'lock': 0x02}


def crc32_init0(data: bytes) -> int:
    crc = 0
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0xedb88320 if crc & 1 else 0)
    return crc & 0xffffffff


def derive_auth1(app_nonce: bytes, car_nonce: bytes, key_string: str) -> bytes:
    digits = ''.join(key_string.split(':'))[-10:][:8]
    seed = bytes.fromhex(''.join('%x' % ((int(c, 16) + 1) % 16) for c in digits))
    return hmac.new(hashlib.md5(seed).digest(), app_nonce + car_nonce, hashlib.md5).digest()


def chunked(body: bytes) -> list[bytes]:
    """Split a command body into `ed <seq> <len> <data>` records of 21 data bytes."""
    out = []
    seq = 0x91
    for off in range(0, len(body), 21):
        part = body[off:off + 21]
        out.append(bytes([0xed, seq, len(part)]) + part)
        seq += 1
    return out


class Pipe:
    def __init__(self):
        self.p = subprocess.Popen([PIPE, '--target', MAC], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  text=True, bufsize=1)
        os.set_blocking(self.p.stdout.fileno(), False)
        self.log = []

    def wait(self, prefix: str, timeout: float) -> str | None:
        end = time.time() + timeout
        while True:
            remaining = end - time.time()
            if remaining <= 0:
                return None
            ready, _, _ = select.select([self.p.stdout], [], [], remaining)
            if not ready:
                return None
            line = self.p.stdout.readline()
            if not line:
                return None
            line = line.strip()
            self.log.append(line)
            if line.startswith(prefix):
                return line
            if line.startswith('DONE'):
                return None
            # CBManagerState: 3 unauthorized, 4 powered off (5 is powered on).
            if line.endswith('LOG state=3'):
                print('bluetooth permission missing for this app')
                return None
            if line.endswith('LOG state=4'):
                print('bluetooth is off on the Mac')
                return None
        return None

    def send(self, data: bytes) -> None:
        self.p.stdin.write('W ' + data.hex() + '\n')
        self.p.stdin.flush()

    def close(self) -> None:
        try:
            self.p.stdin.write('Q\n')
            self.p.stdin.flush()
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


def take_token(db_path: str) -> tuple[int, bytes]:
    """Return the lowest-numbered unused server message from the official app's pool."""
    db = sqlite3.connect(f'file:{db_path}?mode=ro', uri=True)
    rows = db.execute('select counter, token_json from xp_vehicle_cert_key_message order by counter').fetchall()
    counter, token_json = rows[0]
    return counter, base64.b64decode(json.loads(token_json)['message'])


def main() -> int:
    db_path, command = sys.argv[1], sys.argv[2]
    check_only = '--check-only' in sys.argv
    pipe = Pipe()
    try:
        ready = pipe.wait('READY', 40)
        if not ready:
            print('not connected:', ' | '.join(pipe.log[-6:]))
            return 2
        print('connected; handshaking')
        app_nonce = os.urandom(4)
        pipe.send(bytes.fromhex('ef0104') + app_nonce)
        # The car may push status records first; only a 4-byte record is the car nonce.
        car_nonce = None
        end = time.time() + 10
        while time.time() < end and car_nonce is None:
            line = pipe.wait('IND ', max(0.1, end - time.time()))
            if not line:
                break
            data = bytes.fromhex(line[4:])
            print('car:', line)
            if len(data) == 4:
                car_nonce = data
        if car_nonce is None:
            print('no car nonce:', ' | '.join(pipe.log[-4:]))
            return 3
        pipe.send(bytes.fromhex('ef0110') + derive_auth1(app_nonce, car_nonce, MAC))
        print('auth replies:', pipe.wait('IND ', 10), '|', pipe.wait('IND ', 4))
        if check_only or command not in CMD:
            return 0
        counter, token = take_token(db_path)
        cmd = CMD[command]
        body = bytes([0x00, 0xb5]) + crc32_init0(token + bytes([cmd])).to_bytes(4, 'big') + \
            bytes([1]) + token + bytes([cmd])
        for frame in chunked(body):
            pipe.send(frame)
            pipe.wait('WROTE', 5)
        print(f'sent {command} using message #{counter}; waiting for the car')
        result = pipe.wait('IND ff0003', 15)
        print('result:', result)
        time.sleep(3)
        return 0 if result else 4
    finally:
        pipe.close()


if __name__ == '__main__':
    sys.exit(main())
