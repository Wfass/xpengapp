// trace_ble_writes.js
//
// Hook Android BLE GATT 的写入,抓 App 实际通过蓝牙发给车的字节流。
// 用于:
//  - 看分片/帧格式
//  - 看 service UUID / characteristic UUID
//  - 对照 dump_authkey.js 抓到的明文,确认 BleKeyV3 报文怎么落到 BLE 协议栈
//
// 用法:
//  - frida CLI:  frida -U -f com.xiaopeng.mycarinfo -l dump_authkey.js -l trace_ble_writes.js
//  - run_frida.py: 本脚本用到 require(), 不能经 Python bindings 直接加载。
//    先打包再运行(生成的 .bundle.js 不再含 require):
//      frida-compile trace_ble_writes.js -o trace_ble_writes.bundle.js
//      python3 run_frida.py

'use strict';

const Java = require('frida-java-bridge');

function bytesToHex(b) {
  if (!b) return '<null>';
  let s = '';
  for (let i = 0; i < b.length; i++) {
    s += ('0' + (b[i] & 0xff).toString(16)).slice(-2);
  }
  return s;
}

Java.perform(() => {
  console.log('[+] trace_ble_writes.js Java ready');

  const Gatt = Java.use('android.bluetooth.BluetoothGatt');
  const Chr  = Java.use('android.bluetooth.BluetoothGattCharacteristic');

  // setValue(byte[]) — App 在 write 之前会设值
  const setValueB = Chr.setValue.overload('[B');
  setValueB.implementation = function (bytes) {
    try {
      const arr = Java.array('byte', bytes);
      const jb = [];
      for (let i = 0; i < bytes.length; i++) jb.push(bytes[i]);
      send({
        tag: 'chr_setValue',
        uuid: this.getUuid().toString(),
        data: bytesToHex(jb),
        len: bytes.length,
      });
    } catch (e) {
      console.log('[!] setValue err: ' + e);
    }
    return setValueB.call(this, bytes);
  };

  // writeCharacteristic — 写入触发点
  Gatt.writeCharacteristic.overload('android.bluetooth.BluetoothGattCharacteristic')
    .implementation = function (chr) {
      try {
        const val = chr.getValue();
        const jb = [];
        if (val) { for (let i = 0; i < val.length; i++) jb.push(val[i]); }
        send({
          tag: 'gatt_write',
          uuid: chr.getUuid().toString(),
          serviceUuid: chr.getService().getUuid().toString(),
          data: bytesToHex(jb),
          len: val ? val.length : 0,
        });
      } catch (e) {
        console.log('[!] write err: ' + e);
      }
      return this.writeCharacteristic(chr);
    };

  // onCharacteristicChanged — 车机回包
  // (callback 在 App 子类里,我们找子类不易,用 Java.choose 找已有的 callback 对象)
  Java.choose('android.bluetooth.BluetoothGattCallback', {
    onMatch: (cb) => {
      console.log('[+] BluetoothGattCallback instance: ' + cb);
    },
    onComplete: () => {},
  });

  // 备用:hook BluetoothGattCallback 的具体子类,onCharacteristicChanged
  // 实际类名要 spawn 后 frida-trace -j 'android.bluetooth.BluetoothGattCallback!*' 一下
});

console.log('[+] trace_ble_writes.js loaded');
