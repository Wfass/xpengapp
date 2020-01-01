#!/usr/bin/env python3
"""Offline regression tests for the script-layer fixes.

Never touches the network, a device, the broker or real credential files:
every input is built in memory or in a private temporary directory.
"""
import base64
import os
import stat
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

# probe.py reads these at import time; the placeholder values are not credentials.
os.environ.setdefault('XP_SECRET', 'unit-test-secret')
os.environ.setdefault('XP_DI', '0' * 32)
os.environ.setdefault('XP_UID', '1')
os.environ.setdefault('XP_VIN', '0' * 32)

import local_env  # noqa: E402
import probe  # noqa: E402
import renew  # noqa: E402
import selfclient  # noqa: E402


def _load_module(name, filename):
    """Import a script whose file name contains a hyphen."""
    import importlib.util
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, filename))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


unseal_token = _load_module('unseal_token', 'unseal-token.py')


def chunked(body: bytes) -> bytes:
    """Wrap body in a Transfer-Encoding: chunked response."""
    head = (b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n'
            b'Transfer-Encoding: chunked\r\n\r\n')
    return head + f'{len(body):x}\r\n'.encode() + body + b'\r\n0\r\n\r\n'


class DechunkTest(unittest.TestCase):
    def test_chunk_sized_in_bytes_with_multibyte_characters(self):
        # 3 Chinese characters = 9 bytes but only 3 characters: a character-count
        # slice would take 3 characters (9 bytes) and run past the chunk.
        body = '{"desc":"参数错误"}'.encode()
        raw = chunked(body)
        self.assertEqual(probe.dechunk(raw), body.decode())

    def test_multiple_chunks_keep_their_boundaries(self):
        first = '{"desc":"签名不合法，'.encode()
        second = '"code":12110005}'.encode()
        head = b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'
        raw = (head + f'{len(first):x}\r\n'.encode() + first + b'\r\n'
               + f'{len(second):x}\r\n'.encode() + second + b'\r\n0\r\n\r\n')
        self.assertEqual(probe.dechunk(raw), (first + second).decode())

    def test_plain_response_and_legacy_string_input(self):
        raw = b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}'
        self.assertEqual(probe.dechunk(raw), '{}')
        self.assertEqual(probe.dechunk(raw.decode('iso-8859-1')), '{}')

    def test_header_lines_come_from_the_head_section_only(self):
        raw = b'HTTP/1.1 200 OK\r\nSet-Cookie: a=b\r\n\r\n{"Set-Cookie":"not-a-header"}'
        self.assertEqual(probe.header_lines(raw), ['HTTP/1.1 200 OK', 'Set-Cookie: a=b'])


class LocalEnvTest(unittest.TestCase):
    def setUp(self):
        fd, self.path = tempfile.mkstemp(prefix='local-env-')
        os.close(fd)
        self._path = local_env._PATH
        local_env._PATH = self.path
        self._env = {k: os.environ.pop(k, None) for k in ('XP_T1', 'XP_T2')}

    def tearDown(self):
        local_env._PATH = self._path
        for k, v in self._env.items():
            if v is not None:
                os.environ[k] = v
        os.remove(self.path)

    def test_empty_value_is_treated_as_missing(self):
        with open(self.path, 'w') as f:
            f.write('XP_T1=\nXP_T2=  \n')
        with self.assertRaises(RuntimeError):
            local_env.get('XP_T1')
        self.assertEqual(local_env.get('XP_T1', 'fallback'), 'fallback')

    def test_non_empty_value_still_wins(self):
        with open(self.path, 'w') as f:
            f.write('XP_T1=value\n')
        self.assertEqual(local_env.get('XP_T1'), 'value')

    def test_client_header_is_not_corrupted_when_di_is_empty(self):
        with mock.patch.object(probe, 'DI', ''):
            header = selfclient.client_header_for('f' * 32)
        with mock.patch.object(probe, 'DI', ''):
            original = probe.base_headers()['Xp-Client']
        self.assertEqual(header, original)


class MqttCredentialDecisionTest(unittest.TestCase):
    def test_only_explicit_authorization_failures_reissue_credentials(self):
        try:
            mqtt_send = _load_module('mqtt_send', 'mqtt-send.py')
        except ImportError:
            self.skipTest('paho-mqtt is not installed')
        self.assertFalse(mqtt_send.needs_reissue(None))  # CONNACK not received yet
        self.assertFalse(mqtt_send.needs_reissue(0))
        self.assertFalse(mqtt_send.needs_reissue(1))  # unacceptable protocol version
        self.assertFalse(mqtt_send.needs_reissue(3))  # server unavailable
        self.assertTrue(mqtt_send.needs_reissue(0x87))
        self.assertTrue(mqtt_send.needs_reissue(0x05))


class TokenFormatTest(unittest.TestCase):
    JWT = 'eyJ' + 'a' * 60

    def test_a_jwt_passes_through_untouched(self):
        login = _load_module('login', 'login.py')
        self.assertEqual(login.unwrap_token_weeb(self.JWT, pool={7: b'x' * 16}), self.JWT)

    def test_an_envelope_is_unwrapped_with_the_pool_of_that_request(self):
        login = _load_module('login', 'login.py')
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        key = bytes(range(16))
        iv = bytes(range(12))
        plain = os.urandom(32) + self.JWT.encode()
        plain += b' ' * (1000 - len(plain))
        envelope = b'XA' + bytes([1, 7, 32]) + b'0' * 32 + bytes([36]) + b'\x00' * 8 + bytes([12]) + iv
        envelope += AESGCM(key).encrypt(iv, plain, None)
        weeb = base64.b64encode(envelope).decode()
        # The plaintext is fixed-length; the JWT is followed by space padding.
        self.assertEqual(login.unwrap_token_weeb(weeb, pool={7: key}).strip(), self.JWT)

    def test_envelope_files_are_refused_instead_of_being_sent_as_tokens(self):
        self.assertTrue(renew.is_jwt(self.JWT))
        self.assertFalse(renew.is_jwt('WEEB-not-a-jwt'))
        self.assertFalse(renew.is_jwt(None))
        with mock.patch.object(renew, '_load', return_value='WEEB-not-a-jwt'), \
                mock.patch.object(renew, '_post') as post:
            with self.assertRaises(RuntimeError):
                renew.renew()
            post.assert_not_called()

    def test_get_token_renews_only_on_explicit_expiry_codes(self):
        expired = '12010101 登录状态已过期'
        self.assertIn(12010101, renew.AUTH_EXPIRED_CODES)
        self.assertNotIn(12010103, renew.AUTH_EXPIRED_CODES)  # "no token": renewal cannot fix it
        cases = [
            (200, False),
            (12010101, True),
            (12110009, False),  # key-pool contention: unrelated to the token
            (None, False),      # non-JSON / gateway failure
        ]
        for code, should_renew in cases:
            with self.subTest(code=code):
                with mock.patch.object(renew, '_load', return_value=self.JWT), \
                        mock.patch.object(renew, 'call', return_value={'code': code, 'desc': expired}), \
                        mock.patch.object(renew, 'renew', return_value=('new', 'rt')) as renew_mock:
                    if code == 200:
                        self.assertEqual(renew.get_token(), self.JWT)
                    elif should_renew:
                        self.assertEqual(renew.get_token(), 'new')
                    else:
                        with self.assertRaises(RuntimeError):
                            renew.get_token()
                    self.assertEqual(renew_mock.called, should_renew)


class KeystoreCopyTest(unittest.TestCase):
    def test_copy_lives_in_a_private_temp_dir_and_is_removed(self):
        path = unseal_token.make_ks_path()
        try:
            self.assertFalse(path.startswith('/tmp/ks.sqlite'))
            mode = stat.S_IMODE(os.stat(os.path.dirname(path)).st_mode)
            self.assertEqual(mode, 0o700)
            self.assertEqual(path, unseal_token.KS)
        finally:
            unseal_token.cleanup_ks()
        self.assertFalse(os.path.exists(os.path.dirname(path)))
        self.assertIsNone(unseal_token.KS)


if __name__ == '__main__':
    unittest.main()
