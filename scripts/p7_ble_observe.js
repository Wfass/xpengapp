// Observe the official XPeng app's BLE key native functions (libbledata.so).
// Read-only: logs arguments and return buffers, changes nothing.
'use strict';

const LIB = 'libbledata.so';

function exp(name) {
  // Frida 17: per-module lookup; falls back to a global search.
  try {
    const m = Process.findModuleByName(LIB);
    if (m) {
      const a = m.findExportByName(name);
      if (a) return a;
    }
  } catch (e) {}
  return Module.findGlobalExportByName ? Module.findGlobalExportByName(name) : null;
}

function hex(p, n) {
  // Read as much as possible: a buffer may end right before an unmapped page.
  try {
    if (p.isNull()) return 'null';
    let size = Math.min(n, 4096);
    while (size > 0) {
      try {
        return p.readByteArray(size);
      } catch (e) {
        size = Math.floor(size / 2);
      }
    }
  } catch (e) {}
  return '<unreadable>';
}

function fmt(p, n) {
  const b = hex(p, n);
  if (typeof b === 'string') return b;
  const u = new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i++) s += (u[i] < 16 ? '0' : '') + u[i].toString(16);
  return s;
}

function vecBytes(p) {
  // libc++ vector<byte>: {begin, end, cap}
  try {
    const begin = p.readPointer();
    const end = p.add(Process.pointerSize).readPointer();
    const n = parseInt(end.sub(begin).toString()) ;
    if (n < 0 || n > 4096) return '<vector len ' + n + '>';
    return fmt(begin, n);
  } catch (e) {
    return '<vector unreadable>';
  }
}

function argsDump(args, count, bytes) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const a = args[i];
    const asInt = parseInt(a.toString());
    out.push('a' + i + '=' + (asInt >= 0 && asInt < 0x10000 ? a : fmt(a, bytes)));
  }
  return out.join(' ');
}

function hook(name, nargs, bytes, onLeave) {
  const addr = exp(name);
  if (!addr) {
    send({ tag: 'missing', name });
    return;
  }
  Interceptor.attach(addr, {
    onEnter(args) {
      this.t = Date.now();
      send({ tag: 'call', name, args: argsDump(args, nargs, bytes) });
    },
    onLeave(ret) {
      if (onLeave) onLeave(this, ret);
    },
  });
}

function outBytes(ptr, len) {
  try {
    const n = len.readInt();
    if (n < 0 || n > 4096) return '<len ' + n + '>';
    return fmt(ptr, n);
  } catch (e) {
    return '<out unreadable>';
  }
}

hook('createAuthKey', 6, 48, function (ctx, ret) {
  send({ tag: 'ret', name: 'createAuthKey', ret: fmt(ret, 32) });
});
hook('generateHmacKey', 5, 48, function (ctx, ret) {
  send({ tag: 'ret', name: 'generateHmacKey', ret: fmt(ret, 32) });
});
(function hookHmac() {
  const addr = exp('hmac_md5');
  if (!addr) {
    send({ tag: 'missing', name: 'hmac_md5' });
    return;
  }
  Interceptor.attach(addr, {
    onEnter(args) {
      this.keyLen = args[1].toInt32();
      this.msgLen = args[3].toInt32();
      this.out = args[4];
      send({ tag: 'hmac', keyLen: this.keyLen, msgLen: this.msgLen,
             key: fmt(args[0], this.keyLen), msg: fmt(args[2], this.msgLen) });
    },
    onLeave(ret) {
      send({ tag: 'hmac-ret', ret: fmt(ret, 16), out: fmt(this.out, 16) });
    },
  });
})();

function hookAuthKey() {
  const addr = exp('createAuthKey');
  if (!addr) {
    send({ tag: 'missing', name: 'createAuthKey' });
    return;
  }
  Interceptor.attach(addr, {
    onEnter(args) {
      // Unknown signature: record raw words, then show every argument both as a
      // small integer and as the bytes it points to.
      this.a = [];
      for (let i = 0; i < 6; i++) this.a.push(args[i]);
      const parts = [];
      for (let i = 0; i < 6; i++) parts.push('a' + i + '=' + this.a[i] + ' -> ' + fmt(this.a[i], 48));
      send({ tag: 'authkey-enter', args: parts.join(' | ') });
    },
    onLeave(ret) {
      const parts = [];
      for (let i = 0; i < 6; i++) parts.push('a' + i + ' -> ' + fmt(this.a[i], 64));
      send({ tag: 'authkey-leave', ret: fmt(ret, 64), argsAfter: parts.join(' | ') });
    },
  });
}

hookAuthKey();
hook('_Z29createKeyStringCommandPayload13BLEBoxCommandPKcPm', 4, 48, function (ctx, ret) {
  send({ tag: 'ret', name: 'createKeyStringCommandPayload', ret: fmt(ret, 64) });
});
hook('createCommandParameters', 5, 256, function (ctx, ret) {
  send({ tag: 'ret', name: 'createCommandParameters', ret: fmt(ret, 256) });
});
(function hookCmd() {
  const addr = exp('createCommandParametersWithDecodeToken');
  if (!addr) {
    send({ tag: 'missing', name: 'createCommandParametersWithDecodeToken' });
    return;
  }
  Interceptor.attach(addr, {
    onEnter(args) {
      this.cmd = args[0].toInt32();
      this.len = args[2].toInt32();
      this.seq = args[3].toInt32();
      this.arg4 = args[4].toInt32();
      this.p1 = args[1];
      this.x8 = this.context.x8;
      send({ tag: 'cmd-enter', cmd: this.cmd, len: this.len, seq: this.seq, arg4: this.arg4,
             a1: fmt(this.p1, 8), a1deref: deref(this.p1, Math.min(this.len, 256)),
             x8: fmt(this.x8, 8) });
    },
    onLeave(ret) {
      send({ tag: 'cmd-leave', cmd: this.cmd, seq: this.seq, ret: fmt(ret, 8),
             retDeref: deref(ret, 256), x8deref: deref(this.x8, 256) });
    },
  });
})();

function deref(p, n) {
  try {
    const q = p.readPointer();
    if (q.isNull()) return 'null';
    return fmt(q, n) + ' (ptr ' + q + ')';
  } catch (e) {
    return '<not a pointer: ' + fmt(p, n) + '>';
  }
}
hook('createTboxMessageWithDecodeToken', 6, 256, function (ctx, ret) {
  send({ tag: 'ret', name: 'createTboxMessageWithDecodeToken', ret: fmt(ret, 256) });
});
hook('createTboxMessageWith', 6, 256, function (ctx, ret) {
  send({ tag: 'ret', name: 'createTboxMessageWith', ret: fmt(ret, 256) });
});
hook('createSendDataWithPayload', 6, 256, function (ctx, ret) {
  send({ tag: 'ret', name: 'createSendDataWithPayload', ret: fmt(ret, 256) });
});
hook('addAuthDataFrameHeader', 5, 64, function (ctx, ret) {
  send({ tag: 'ret', name: 'addAuthDataFrameHeader', ret: fmt(ret, 64) });
});

(function hookAes(name) {
  const addr = exp(name);
  if (!addr) {
    send({ tag: 'missing', name });
    return;
  }
  Interceptor.attach(addr, {
    onEnter(args) {
      this.out = args[0];
      this.key = fmt(args[2], 32);
      this.in = vecBytes(args[1]);
    },
    onLeave() {
      send({ tag: 'aes', name, key: this.key, input: this.in, output: vecBytes(this.out) });
    },
  });
})('_Z23aes_128_cbc_encrypt_jniRKNSt6__ndk16vectorIhNS_9allocatorIhEEEES5_PKh');

(function hookCrc() {
  const addr = exp('MD5Init');
  if (addr) send({ tag: 'info', msg: 'libbledata.so resolved, MD5Init at ' + addr });
})();

// ---- Network: dump decrypted TLS traffic of the app (request line, headers, JSON bodies).
// Schemes other than HTTPS (e.g. MQTT) are not covered here.
const SECRET_HEADERS = /^(authorization|x-authorization|xp-authorization|cookie|xp-signature|xp-ptoken)$/i;

function maskSecrets(text) {
  // Keep structure, hide long credential-like values in headers only.
  return text.split('\r\n').map(function (line) {
    const i = line.indexOf(':');
    if (i > 0 && SECRET_HEADERS.test(line.slice(0, i).trim())) return line.slice(0, i + 1) + ' <masked>';
    return line;
  }).join('\r\n');
}

function toText(buf) {
  try {
    return buf.ptr.readUtf8String(Math.min(buf.len, 8192));
  } catch (e) {
    return null;
  }
}

function hookSsl(dir, name) {
  const addr = Module.findGlobalExportByName ? Module.findGlobalExportByName(name) : null;
  if (!addr) {
    send({ tag: 'ssl-missing', name });
    return;
  }
  Interceptor.attach(addr, {
    onEnter(args) {
      const len = args[1].toInt32();
      if (len <= 0 || len > 65536) return;
      const text = toText({ ptr: args[1], len });
      if (text === null) return;
      const head = text.slice(0, 4);
      const isHttpRequest = dir === 'write' && /^(GET|POST|PUT|DELETE|PATCH|HEAD) /.test(head);
      const isHttpResponse = dir === 'read' && /^HTTP\/1\.[01] /.test(head);
      if (isHttpRequest || isHttpResponse) {
        send({ tag: 'http-' + dir, text: maskSecrets(text).slice(0, 6000) });
        return;
      }
      // Body or binary TLS record: log JSON-looking bodies, skip everything else.
      const first = text.trim()[0];
      if (first === '{' || first === '[') {
        send({ tag: 'body-' + dir, bytes: len, text: text.slice(0, 6000) });
      }
    },
  });
  send({ tag: 'info', msg: 'hooked ' + name });
}

hookSsl('write', 'SSL_write');
hookSsl('read', 'SSL_read');

send({ tag: 'ready', pid: Process.id, arch: Process.arch });
