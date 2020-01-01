// Correlate createAuthKey(w0,w1) with the actual BLE ef01 04 / ef01 10 frames,
// to prove the per-handshake HMAC key = phone-nonce || car-nonce.
'use strict';
const LIB='libbledata.so';
function exp(n){try{const m=Process.findModuleByName(LIB);if(m){const a=m.findExportByName(n);if(a)return a;}}catch(e){}return Module.findGlobalExportByName?Module.findGlobalExportByName(n):null;}
function hexp(b){const u=new Uint8Array(b);let o='';for(let i=0;i<u.length;i++)o+=(u[i]<16?'0':'')+u[i].toString(16);return o;}
function hexb(p,n){try{if(p.isNull())return 'null';let s=Math.min(n,512);while(s>0){try{return hexp(p.readByteArray(s));}catch(e){s=Math.floor(s/2);}}}catch(e){}return '<bad>';}
function u32(a){let n=a.toUInt32?a.toUInt32():parseInt(''+a);return('00000000'+(n>>>0).toString(16)).slice(-8);}

(function(){const a=exp('createAuthKey');if(!a)return;
  Interceptor.attach(a,{onEnter(x){this.w0=u32(x[0]);this.w1=u32(x[1]);this.t=Date.now();},
    onLeave(r){const le=w=>w.slice(6,8)+w.slice(4,6)+w.slice(2,4)+w.slice(0,2);
      send({tag:'authkey',key8:le(this.w0)+le(this.w1),w0:this.w0,w1:this.w1,out:hexb(r,16),t:this.t});}});
})();
(function(){const a=exp('hmac_md5');if(!a)return;
  Interceptor.attach(a,{onEnter(x){this.kl=x[1].toInt32();this.ml=x[3].toInt32();this.out=x[4];},
    onLeave(){send({tag:'hmac',key:hexb(this.context.x0===undefined?0:0,0)||'',out:hexb(this.out,16)});}});
})();

Java.perform(function(){
  const BG = Java.use('android.bluetooth.BluetoothGatt');
  // Write path: characteristic value bytes
  const wc = BG.writeCharacteristic.overloads;
  for (const ov of wc) {
    if (ov.argumentTypes.length===1 && ov.argumentTypes[0].className==='android.bluetooth.BluetoothGattCharacteristic') {
      ov.implementation=function(c){
        try{const v=c.getValue();if(v){const b=Java.array('byte',v);let h='';for(let i=0;i<v.length;i++)h+=('0'+(v[i]&0xff).toString(16)).slice(-2);
          if(h.startsWith('ef01')||h.startsWith('ed'))send({tag:'gatt-write',hex:h});}}catch(e){}
        return ov.call(this,c);
      };
    }
  }
  // Notify path: onCharacteristicChanged
  const oc = BG.onCharacteristicChanged;
  if (oc) { const o=oc.overloads[0]; o.implementation=function(g,c){
    try{const v=c.getValue();if(v){let h='';for(let i=0;i<v.length;i++)h+=('0'+(v[i]&0xff).toString(16)).slice(-2);
      if(v.length<=32&&(h.startsWith('ff')||h.startsWith('ef')))send({tag:'gatt-notify',hex:h});}}catch(e){}
    return o.call(this,g,c);
  }; }
  send({tag:'java-hooked-gatt'});
});
send({tag:'ready',pid:Process.id});
