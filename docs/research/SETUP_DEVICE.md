# 真机配置清单

## 买什么

**优先级排序**:

| 机型 | 二手价 | 难度 | 推荐 |
|---|---|---|---|
| **Pixel 4a (5G) / Pixel 5** | ¥300-500 | 极简 | ★★★★★ |
| Pixel 6 / 6a | ¥500-800 | 极简 | ★★★★★ |
| OnePlus 8/9 | ¥400-700 | 简单 | ★★★★ |
| Redmi K30/40 系列(刷国际版) | ¥300-500 | 中等 | ★★★ |
| 小米 Mi 9/10/11(刷国际版) | ¥400-700 | 中等 | ★★★ |

**避免**:华为/荣耀(无法解锁 bootloader)、OPPO/vivo(国行解锁麻烦)、三星(Knox 一旦触发不可逆)。

**闲鱼搜索关键词**:`Pixel 4a 5G 解锁版`、`Pixel 5 解锁版`、`美版 已解锁`。验机要点:
- bootloader 必须**可解锁**(`fastboot oem unlock` 能跑)
- 美版/日版/海外版优先
- 不要"国行联通版"那种(有些被锁)

## 收到机器后,5 分钟到 Magisk

### 1. 备份 + 解锁 bootloader

设置 → 关于本机 → 连点版本号开发者模式 → 开 OEM 解锁 + USB 调试。

```bash
adb reboot bootloader
fastboot flashing unlock   # 或 fastboot oem unlock,机器上确认
# 会清除数据
```

### 2. 下载对应版本的 boot.img

去 [factory images](https://developers.google.com/android/images) 找你机器当前版本的官方包,解压拿到 `boot.img`。

### 3. 用 Magisk APP 打补丁

```bash
# 装 Magisk Manager(从 GitHub releases 下最新 APK)
adb install Magisk-v30.x.apk

# 把 boot.img 推到手机
adb push boot.img /sdcard/Download/
```

打开 Magisk → 安装 → 选择并修补一个文件 → 选刚才推的 `boot.img` → 得到 `magisk_patched-xxx.img`。

```bash
adb pull /sdcard/Download/Download/magisk_patched-xxx.img
adb reboot bootloader
fastboot flash boot magisk_patched-xxx.img
fastboot reboot
```

开机后 Magisk 自检通过 → root 完成。

### 4. 启 Zygisk + DenyList

Magisk APP → 设置:
- Zygisk → **打开**
- 强制执行 DenyList → **打开**
- 配置 DenyList → 勾选 `com.xiaopeng.mycarinfo`(展开看到子进程 `com.xiaopeng.mycarinfo:BLE` 一起勾)

### 5. 装 Shamiko(更彻底的隐藏)

从 [LSPosed/LSPosed.github.io](https://github.com/LSPosed/LSPosed.github.io/releases) 下最新 Shamiko zip → Magisk APP → 模块 → 从存储安装 → 重启。

Shamiko 工作模式:**默认是黑名单**(DenyList 里的 App 看不到 root)。如果遇到顽固检测,创建 `/data/adb/shamiko/whitelist` 切换到**白名单模式**(更狠)。

### 6. 推 Frida server,装小鹏 App

```bash
# 工作目录已经准备好的 frida-server
cd work
adb push frida/frida-server /data/local/tmp/frida-server
adb shell "chmod 755 /data/local/tmp/frida-server"
adb shell "su -c '/data/local/tmp/frida-server &'"

# 装 App(用之前装在模拟器上的版本,直接装即可)
adb install rebuilt-aligned.apk
# 或者从应用市场装最新版,也可以
```

打开小鹏 App,**登录,绑定蓝牙钥匙**(此时需要车在身边)。

---

## 接续 Spike(到这一步叫我)

跑这个就开始抓密钥:

```bash
cd scripts
python3 run_frida.py
```

它会:
1. spawn 小鹏 App
2. 注入 `dump_authkey.js`(hook `auth0Aes128cbcEncrypt`)+ `trace_ble_writes.js`(hook GATT 写入)
3. 等你在 App 里按"蓝牙解锁"
4. 把 AuthKey + 所有报文存到 `dump.log`

把 `dump.log` 给我,后面 Python 端复现。
