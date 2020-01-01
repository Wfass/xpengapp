# P7 蓝牙钥匙抓包样本（已脱敏）

- `att-frames.json`：btsnoop 解码后的 GATT 写（句柄 0x000c）/通知（0x000f）事件序列、两组握手、四条 188 字节指令体。
- `hook-log-excerpts.txt`：Frida 挂钩 `libbledata.so`（createAuthKey / hmac_md5）与 GATT 写帧的日志节选。

脱敏规则：车辆与模块 MAC、钥匙卡标识、账号 KI、握手种子与 K1、时间戳均已替换为占位符；原始 btsnoop、数据库导出与完整挂钩日志不入库。指令体中的 180 字节服务端数据为抓包当时已被车端执行过的一次性数据，保留用于逐字节复现验证。

重新抓取的方法见 `../p7-notes.md` 与 `scripts/p7_*.js`、`scripts/p7_ble_watch.sh`。
