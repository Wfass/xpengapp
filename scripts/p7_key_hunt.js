// Hunt the origin of the P7 BLE handshake key (V1, libbledata.so).
//
// Known from p7_ble_observe.js runs: the handshake writes ef 01 10 <16B>, where the
// 16 bytes = hmac_md5(key, phone4||car4||?8). key = 8 bytes = LE32(arg0)||LE32(arg1)
// of createAuthKey, and it changes every handshake. This script adds a Java backtrace
// to every createAuthKey/hmac_md5 hit plus hooks on the key-token DAO/beans, so the
// two uint32s can be traced back to their server-issued or locally-stored source.
'use strict';

const LIB = 'libbledata.so';

function exp(name) {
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
  try {
    if (p.isNull()) return 'null';
    let size = Math.min(n, 4096);
    while (size > 0) {
      try { return p.readByteArray(size); } catch (e) { size = Math.floor(size / 2); }
    }
  } catch (e) {}
  return null;
}

function fmt(p, n) {
  const b = hex(p, n);
  if (b === null) return '<unreadable>';
  const u = new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i++) s += (u[i] < 16 ? '0' : '') + u[i].toString(16);
  return s;
}

function cstr(p) {
  try { return p.isNull() ? 'null' : p.readCString(); } catch (e) { return '<bad str>'; }
}

function u32(a) { return ('00000000' + (a.toUInt32 ? a.toUInt32().toString(16) : '' + a)).slice(-8); }

// Java-side frames of the thread that is about to call/return from native code.
function jbt() {
  try {
    const T = Java.use('java.lang.Thread');
    const st = T.currentThread().getStackTrace();
    const app = [];
    let other = 0;
    for (let i = 0; i < st.length; i++) {
      const s = st[i].toString();
      if (/xiaopeng/i.test(s)) app.push(s);
      else if (other < 3) { other++; app.push(s); }
    }
    return app.join(' <- ');
  } catch (e) {
    return '<bt ' + e + '>';
  }
}

function hookNative(name, fn) {
  const addr = exp(name);
  if (!addr) { send({ tag: 'missing', name }); return; }
  Interceptor.attach(addr, fn);
  send({ tag: 'info', msg: 'hooked ' + name });
}

hookNative('createAuthKey', {
  onEnter(args) {
    // Observed ABI: w0,w1 = the 8-byte key halves; x2 = vehicle BT MAC string.
    this.w0 = u32(args[0]); this.w1 = u32(args[1]);
    this.mac = cstr(args[2]);
    this.key = fmt(args[0].and(0xffffffff), 0); // placeholder, real key via hmac hook
    this.bt = jbt();
  },
  onLeave() {
    // The native code packs the key as stp w23,w22 -> bytes = LE32(w0)||LE32(w1).
    // Reverse each 8-hex-digit word's bytes to get the on-memory order.
    function le(w) { var p=[w.slice(6,8),w.slice(4,6),w.slice(2,4),w.slice(0,2)]; return p.join(''); }
    var key = le(this.w0) + le(this.w1);
    send({ tag: 'createAuthKey', key: key, w0: this.w0, w1: this.w1, mac: this.mac, bt: this.bt });
  },
});

hookNative('generateAuthKey', {
  onEnter(args) {
    this.a = [];
    for (let i = 0; i < 4; i++) this.a.push(args[i]);
    this.bt = jbt();
  },
  onLeave(ret) {
    const parts = [];
    for (let i = 0; i < 4; i++) parts.push('a' + i + '=' + this.a[i]);
    send({ tag: 'generateAuthKey', args: parts.join(' '), a0s: cstr(this.a[0]), a1s: cstr(this.a[1]),
           a2s: cstr(this.a[2]), ret: fmt(ret, 48), retI: u32(ret), bt: this.bt });
  },
});

hookNative('generateHmacKey', {
  onEnter(args) {
    this.a = [];
    for (let i = 0; i < 5; i++) this.a.push(args[i]);
    this.bt = jbt();
  },
  onLeave(ret) {
    const parts = [];
    for (let i = 0; i < 5; i++) parts.push('a' + i + '=' + u32(this.a[i]) + '/' + fmt(this.a[i], 24));
    send({ tag: 'generateHmacKey', args: parts.join(' '), ret: fmt(ret, 32), bt: this.bt });
  },
});

(function hookHmac() {
  const addr = exp('hmac_md5');
  if (!addr) { send({ tag: 'missing', name: 'hmac_md5' }); return; }
  Interceptor.attach(addr, {
    onEnter(args) {
      this.keyLen = args[1].toInt32();
      this.msgLen = args[3].toInt32();
      this.out = args[4];
      this.bt = jbt();
      send({ tag: 'hmac', keyLen: this.keyLen, msgLen: this.msgLen,
             key: fmt(args[0], Math.min(this.keyLen, 64)), msg: fmt(args[2], Math.min(this.msgLen, 64)),
             bt: this.bt });
    },
    onLeave(ret) { send({ tag: 'hmac-ret', out: fmt(this.out, 16) }); },
  });
})();

hookNative('generateAuth0DataV3', {
  onEnter(args) { this.bt = jbt(); send({ tag: 'auth0v3-enter', a0: u32(args[0]), a1s: cstr(args[1]), a2s: cstr(args[2]), bt: this.bt }); },
  onLeave(ret) { send({ tag: 'auth0v3-leave', ret: fmt(ret, 64) }); },
});
hookNative('generateAuth1DataV3', {
  onEnter(args) { this.bt = jbt(); send({ tag: 'auth1v3-enter', a0: u32(args[0]), a1s: cstr(args[1]), bt: this.bt }); },
  onLeave(ret) { send({ tag: 'auth1v3-leave', ret: fmt(ret, 64) }); },
});
hookNative('calculateAuth1SessionKey', {
  onEnter(args) { this.out = args[2]; this.bt = jbt(); },
  onLeave(ret) { send({ tag: 'sessionKey', w0: u32(this.context.x0 === undefined ? ret : ret), out: fmt(this.out, 32), bt: this.bt }); },
});
hookNative('createCommandParametersWithDecodeToken', {
  onEnter(args) {
    this.cmd = args[0].toInt32(); this.len = args[2].toInt32(); this.seq = args[3].toInt32();
    this.a1s = cstr(args[1]); this.bt = jbt();
    send({ tag: 'cmd-enter', cmd: this.cmd, len: this.len, seq: this.seq,
           a1: fmt(args[1], Math.min(this.len > 0 && this.len < 4096 ? this.len : 32, 256)),
           a1s: this.a1s.slice(0, 200), bt: this.bt });
  },
});

// ---- Java side: key material stores ------------------------------------------------
function s(x) {
  try {
    if (x === null || x === undefined) return 'null';
    let t = '' + x;
    return t.length > 500 ? t.slice(0, 500) + '...' : t;
  } catch (e) { return '?'; }
}

function hookAll(cn, filter) {
  Java.perform(function () {
    let C;
    try { C = Java.use(cn); } catch (e) { send({ tag: 'java-missing', cn, err: '' + e }); return; }
    let n = 0;
    try {
      const ms = C.class.getDeclaredMethods();
      for (let i = 0; i < ms.length; i++) {
        const mn = ms[i].getName();
        if (filter && !filter.test(mn)) continue;
        let ov;
        try { ov = C[mn].overloads; } catch (e) { continue; }
        for (let j = 0; j < ov.length; j++) {
          (function (impl) {
            impl.implementation = function () {
              const args = [];
              for (let k = 0; k < arguments.length; k++) args.push(s(arguments[k]));
              const ret = impl.apply(this, arguments);
              send({ tag: 'java', cls: cn, m: mn + '/' + j, args: args.join(',').slice(0, 400), ret: s(ret).slice(0, 900) });
              return ret;
            };
          })(ov[j]);
          n++;
        }
      }
    } catch (e) { send({ tag: 'java-err', cn, err: '' + e }); }
    send({ tag: 'java-hooked', cn, methods: n });
  });
}

// Server-issued one-shot key-pool (the 180-byte cert_key_message records) and tokens.
hookAll('com.xiaopeng.link.db.dao.XpVehicleCertKeyTokenDao');
hookAll('com.xiaopeng.link.db.entity.XpVehicleCertKeyTokenEntity', /^(get|toString)/);
hookAll('com.xiaopeng.link.db.info.VehicleCertKeyTokenInfo', /^(get|toString)/);
// Key lifecycle / handshake driver.
hookAll('com.xiaopeng.common.car.digitalkey.keyservice.BleKeyManager');
hookAll('com.xiaopeng.link.vehicle.xpcar.key.XpKeyManager');

send({ tag: 'ready', pid: Process.id });
