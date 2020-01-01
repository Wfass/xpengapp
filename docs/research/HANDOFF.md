# 小鹏 P7 蓝牙解锁 → Python 移植 · 交接笔记

> 写于 Spike 中断时,所有静态分析成果在这里。真机到货后直接接着干。

---

## 目标回顾

- 研究车辆：E28 平台车型
- 用 Python(树莓派/Mac/任何带 BLE 的设备)实现"靠近自动解锁"
- 路径:**逆向 BleKeyV3 协议,Python+`bleak` 复现**(不依赖 App、不依赖手机)

---

## 关键发现(纯静态扫出)

### 协议版本
- 命名空间 `SDKBleKeyV3` → **BleKeyV3** 协议
- 多平台共享:D55 / E28 / E28a / E38 / **E28**（研究车辆所在平台）
- 同一代协议的参考实现里，状态解析在 `F30DataParser` 类；E28 平台是否沿用同一套解析尚未核对

### 握手流程(两阶段 Auth0 + Auth1)

```
Phone                                Car
  │ ─── BLE GATT connect ────────►   │
  │ ◄── Auth0 challenge (random) ──  │
  │                                  │
  │ generateAuth0Packet(             │
  │   AuthKey, nonce, ...)           │
  │   → AES-128-CBC encrypt          │
  │ ─── Auth0 Response ──────────►   │
  │ ◄── AuthResult (ok/fail) ──────  │
  │                                  │
  │ generateAuth1Packet(...)         │
  │ ─── Auth1 Request ───────────►   │
  │ ◄── Auth1 Response ────────────  │
  │                                  │
  │ calculateAuth1SessionKey()       │
  │   → SessionKey                   │
  │                                  │
  │ ─── enc(Door/Unlock cmd) ────►   │
```

### 关键事实

| 事实 | 来源 |
|---|---|
| 加密 = **AES-128-CBC** | `libbledata.so` 符号 `auth0Aes128cbcEncrypt/Decrypt` |
| **AuthKey = 16 字节(per-vehicle)** | 字符串 `"AuthKey must be 16 bytes"` |
| TLV 编码 | 符号 `getAuth0FactorTlvData`、`getAuth1FactorTlvData` |
| BLE 分片传输 | 字符串 `frameCount` / `frameIndex` |
| 会话密钥派生 | `calculateAuth1SessionKey(uint32, uint32, out_buf)` |
| 备用钥匙通道 | `BLERescueKeyData` 类(救援钥匙) |
| 车机会发自己的公钥 | `parseXpuBleRemotePk`(可能用于密钥协商或验签) |

### App 端架构
- **梆梆加固(SecNeo)** — `classes.dex` 是 stub,真实 Java 代码运行时解密
- BLE 实际写报文走 `BluetoothGatt.writeCharacteristic`
- BLE 服务进程独立:`com.xiaopeng.common.car.ble.ipc.BleService`(`:BLE` 子进程)
- 加密在 **`libbledata.so`**(`SDKBleKeyV3` 命名空间)
- 国密相关 `libCtaApiLib.so`(看起来 BLE 不走国密,可能 API 走)

---

## 真正的瓶颈(必须解决的一个问题)

**这辆车的 16 字节 AuthKey 怎么拿?**

可能性排序:
1. **绑定钥匙时服务器下发 → 本地存**(MMKV / sqlcipher / SharedPreferences)→ **可拿,成功率高**
2. 每次启动从服务器拉 → 可拿(顺便逆 API)→ **可拿,成功率中**
3. 在 TEE / StrongBox → **拿不到,项目死**

判断方式:Frida hook `auth0Aes128cbcEncrypt`,看它的 key 参数从哪来。

---

## 已完成 / 待办

- [x] APK 解包 + 静态符号分析
- [x] 协议轮廓还原
- [x] AVD + Magisk Spike(确认 emulator 路被 SecNeo 反检测+物理 BLE 缺失双重堵死)
- [ ] **真机:Pixel 4a/5 + Magisk + Zygisk-Next + Shamiko**
- [ ] Frida 抓 AuthKey + Auth0/1 报文
- [ ] 抓真实 BLE GATT 写入(write characteristic 流)
- [ ] 反推 TLV / 分片格式
- [ ] Python + `bleak` + `pycryptodome` 实现
- [ ] 实车解锁验证
- [ ] 加"靠近自动触发"逻辑(RSSI 阈值 or BLE 信标)

---

## 真机到货后,30 分钟接续清单

详见 [SETUP_DEVICE.md](SETUP_DEVICE.md)。关键脚本:

- `scripts/dump_authkey.js` — Frida 注入,hook `auth0Aes128cbcEncrypt` 抓 AuthKey + 明文
- `scripts/trace_ble_writes.js` — hook `BluetoothGatt.writeCharacteristic` 抓真实蓝牙报文
- `scripts/run_frida.py` — 驱动脚本,自动 spawn + attach + 保存日志

---

## 现存文件

```

├── HANDOFF.md                  ← 本文件
├── SETUP_DEVICE.md             ← 真机配置步骤
├── scripts/
│   ├── dump_authkey.js
│   ├── trace_ble_writes.js
│   └── run_frida.py
└── work/
    ├── apk_raw/                ← 解包后的 APK 内容
    ├── apk_apktool/            ← apktool decode 结果(含 AndroidManifest)
    ├── frida/frida-server      ← Android arm64 frida 17.15.3
    ├── rebuilt-aligned.apk     ← 重签名后可装的 APK
    ├── debug.keystore          ← 重签用的 keystore
    └── rootAVD/                ← AVD root 工具(emulator 路径用过)
```

---

## 我们在 Spike 里学到的反面教训

1. SecNeo(梆梆) + AVD = 死路。Magisk 25.2 / rootAVD 部署不完整,Zygisk 起不来。
2. 模拟器没物理 BLE,即使绕过反检测也抓不到真报文。
3. 应该一开始就推真机方案,绕了一圈是我的判断慢了。

---

## 时间预估(真机就位后)

- 抓 AuthKey + 报文 = 0.5 - 1 天
- 还原 TLV / 分片格式 = 1 - 2 天
- Python 端复现 + 实车调试 = 2 - 4 天
- 自动触发逻辑 = 0.5 天

**总计 4 - 8 天**,前提是 AuthKey 是本地存的(80% 概率)。
