#!/usr/bin/env python3
"""Live proof driver: connect to the P7 from the Mac, do the V1 handshake
with official write pacing (ec11 identity frame first, WROTE between writes),
and optionally send one real unlock/lock command using a pool token.

Usage: p7_unlock_proof.py <XpVehicle.db> (handshake-only)
       p7_unlock_proof.py <XpVehicle.db> unlock|lock   (full proof, burns tokens)
"""
import base64, hashlib, hmac, json, os, select, sqlite3, subprocess, sys, time

PIPE = 'scripts/ble_pipe'
MAC = os.environ['XP_VEHICLE_MAC']  # 自己车辆的蓝牙地址
CMD = {'unlock': 0x01, 'lock': 0x02}
IDENTITY = 'ec110f0008xxxxxxxx00' + '31'*8  # 身份帧模板：卡片标识须换成自己的


def crc32_init0(data):
    crc = 0
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = (crc >> 1) ^ (0xedb88320 if crc & 1 else 0)
    return crc & 0xffffffff


def derive_auth1(app_nonce, car_nonce, mac):
    digits = ''.join(mac.split(':'))[-10:][:8]
    seed = bytes.fromhex(''.join('%x' % ((int(c, 16) + 1) % 16) for c in digits))
    return hmac.new(hashlib.md5(seed).digest(), app_nonce + car_nonce, hashlib.md5).digest()


class Pipe:
    def __init__(self):
        self.p = subprocess.Popen([PIPE, '--target', MAC], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, text=True, bufsize=1)
        os.set_blocking(self.p.stdout.fileno(), False)
        self.log = []

    def pump(self, t):
        end = time.time() + t
        while True:
            r, _, _ = select.select([self.p.stdout], [], [], max(0, end - time.time()))
            if not r:
                return
            line = self.p.stdout.readline()
            if not line:
                return
            line = line.strip()
            self.log.append(line)
            print('   ', line)
            if line.startswith('DONE'):
                return

    def wait(self, prefix, t):
        end = time.time() + t
        while time.time() < end:
            self.pump(max(0, end - time.time()))
            for l in self.log:
                if l.startswith(prefix):
                    return l
            if any(l.startswith('DONE') for l in self.log):
                return None
        return None

    def write(self, data, timeout=6):
        n = sum(1 for l in self.log if l.startswith('WROTE'))
        self.p.stdin.write('W ' + data.hex() + '\n')
        self.p.stdin.flush()
        end = time.time() + timeout
        while time.time() < end:
            self.pump(0.2)
            if sum(1 for l in self.log if l.startswith('WROTE')) > n:
                return True
        print('   write not acked:', data.hex()[:40])
        return False

    def close(self):
        try:
            self.p.stdin.write('Q\n'); self.p.stdin.flush()
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


def main():
    db_path = sys.argv[1]
    command = sys.argv[2] if len(sys.argv) > 2 else None
    pipe = Pipe()
    try:
        if not pipe.wait('READY', 45):
            print('not READY (scan/connect/notify failed or car busy)')
            return 2
        if not pipe.write(bytes.fromhex(IDENTITY)):
            print('identity frame not acked')
        app_nonce = os.urandom(4)
        pipe.write(bytes.fromhex('ef0104') + app_nonce)
        car_nonce = None
        end = time.time() + 12
        while time.time() < end and car_nonce is None:
            pipe.pump(max(0.1, end - time.time()))
            for l in reversed(pipe.log):
                if l.startswith('IND ') and len(l) == 4 + 8:
                    car_nonce = bytes.fromhex(l[4:]); break
        if car_nonce is None:
            print('no 4-byte car nonce -> car refused handshake at app level (bond/whitelist/session needed)')
            return 3
        print(f'car nonce {car_nonce.hex()} -> send auth1')
        auth = derive_auth1(app_nonce, car_nonce, MAC)
        print('   auth1 (offline computed):', auth.hex())
        pipe.write(bytes.fromhex('ef0110') + auth)
        ack = pipe.wait('IND ff000305', 10)
        print('auth ack:', ack or '(none)')
        if command not in CMD:
            return 0
        if not ack:
            print('handshake not accepted; not sending command')
            return 4
        con = sqlite3.connect(f'file:{db_path}?mode=ro', uri=True)
        counter, token_json = con.execute(
            'select counter, token_json from xp_vehicle_cert_key_message order by counter limit 1').fetchone()
        token = base64.b64decode(json.loads(token_json)['message'])
        cmd = CMD[command]
        body = bytes([0x00, 0xb5]) + crc32_init0(token + bytes([cmd])).to_bytes(4, 'big') + \
            bytes([int(time.time()) & 0x7F or 1]) + token + bytes([cmd])
        assert len(body) == 188
        seq = 0x91
        for off in range(0, len(body), 21):
            part = body[off:off + 21]
            if not pipe.write(bytes([0xed, seq, len(part)]) + part):
                print('frame write failed at seq', hex(seq))
                return 5
            seq += 1
        print(f'sent {command.upper()} with pool message #{counter}; waiting for car ACK...')
        res = pipe.wait('IND ff000306', 20)  # unlock ack seen in capture: ff 00 03 06 01 02
        print('result:', res or '(no unlock ack)')
        return 0 if res else 6
    finally:
        pipe.close()


if __name__ == '__main__':
    sys.exit(main())
