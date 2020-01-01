// Pin down the P7 BLE handshake key exactly.
//
// Disassembly of createAuthKey (libbledata.so) shows:
//   - strips ':' from the MAC string, keeps it
//   - strncpy(last-10-chars, 8 chars)  -> 8 hex chars (seed8)
//   - hexStringIncrement(seed8)        -> seed8+1
//   - hexStringToBytes + MD5           -> K1 (16B)   [= the HMAC *message*]
//   - malloc(8); stp w0,w1             -> key8       [= the HMAC *key*, raw regs]
//   - hmac_md5(key8,8, K1,16, out)     -> out16       [= ef 01 10 <16B>]
// This hook logs the real seed string in/out of hexStringIncrement, the exact
// MD5Update bytes, the packed key8, w0/w1, and a Java backtrace, so we can see
// where w0/w1 (the per-handshake secret) come from.
'use strict';

const LIB = 'libbledata.so';
function exp(name) {
  try { const m = Process.findModuleByName(LIB); if (m) { const a = m.findExportByName(name); if (a) return a; } } catch (e) {}
  return Module.findGlobalExportByName ? Module.findGlobalExportByName(name) : null;
}
function fmt(p, n) {
  try { if (p.isNull()) return 'null'; let s = Math.min(n, 4096);
    while (s > 0) { try { const b = p.readByteArray(s); const u = new Uint8Array(b); let o=''; for (let i=0;i<u.length;i++) o+=(u[i]<16?'0':'')+u[i].toString(16); return o; } catch (e) { s=Math.floor(s/2);} }
  } catch (e) {} return '<unreadable>';
}
function cstr(p){ try { return p.isNull()?'null':p.readCString(); } catch(e){ return '<bad>'; } }
function u32(a){ let n = a.toUInt32 ? a.toUInt32() : parseInt(''+a); return ('00000000'+(n>>>0).toString(16)).slice(-8); }
function jbt(){
  try { const T=Java.use('java.lang.Thread'); const st=T.currentThread().getStackTrace(); const app=[];
    for (let i=0;i<st.length;i++){ const s=st[i].toString(); if (/xiaopeng/i.test(s)) app.push(s); }
    return app.slice(0,12).join(' <- ');
  } catch(e){ return '<bt '+e+'>'; }
}
function hn(name, fn){ const a=exp(name); if(!a){send({tag:'missing',name});return;} Interceptor.attach(a,fn); send({tag:'info',msg:'hooked '+name}); }

hn('hexStringIncrement', { onEnter(a){ this.in=cstr(a[0]); this.bt=jbt(); },
  onLeave(r){ send({tag:'incr', in:this.in, out:cstr(r), bt:this.bt}); } });
hn('hexStringToBytes', { onEnter(a){ this.h=cstr(a[0]); },
  onLeave(r){ send({tag:'h2b', hex:this.h, bytes:fmt(r,8), outLenAt:'<sp?>'}); } });
hn('MD5Update', { onEnter(a){ const len=a[2].toInt32(); if(len>0&&len<64) send({tag:'md5upd', len, data:fmt(a[1],len)}); } });
hn('MD5Final', { onLeave(r){ send({tag:'md5final', digest:fmt(r,16)}); } });

hn('createAuthKey', {
  onEnter(a){
    this.w0=u32(a[0]); this.w1=u32(a[1]); this.mac=cstr(a[2]); this.x8=this.context.x8; this.bt=jbt();
  },
  onLeave(ret){
    function le(w){ return w.slice(6,8)+w.slice(4,6)+w.slice(2,4)+w.slice(0,2); }
    send({tag:'createAuthKey', key8:le(this.w0)+le(this.w1), w0:this.w0, w1:this.w1, mac:this.mac, bt:this.bt});
  }
});
(function(){ const a=exp('hmac_md5'); if(!a){send({tag:'missing',name:'hmac_md5'});return;}
  Interceptor.attach(a,{ onEnter(x){ this.kl=x[1].toInt32(); this.ml=x[3].toInt32(); this.out=x[4]; this.bt=jbt();
    send({tag:'hmac',keyLen:this.kl,msgLen:this.ml,key:fmt(x[0],Math.min(this.kl,64)),msg:fmt(x[2],Math.min(this.ml,64)),bt:this.bt});
  }, onLeave(){ send({tag:'hmac-ret',out:fmt(this.out,16)}); } });
})();

send({tag:'ready',pid:Process.id});
