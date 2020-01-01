"""本地私密配置：从环境变量或 work/local.env 读取。

仓库是公开的，所以客户端 secret、设备指纹、UID、VIN 都不入版本库。
`work/` 整个目录已在 .gitignore 里，把真实值写进 `work/local.env` 即可：

    XP_SECRET=<官方客户端签名 secret>
    XP_DI=<设备指纹 di>
    XP_UID=<账号 uid>
    XP_VIN=<车辆 VIN>

这些值怎么取得见 docs/research/xpeng-app-teardown.md §2.2 与 §2.6。
"""

import os

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_PATH = os.path.join(_ROOT, 'work', 'local.env')


def get(name, default=None):
    """读一个配置项；缺失且没给默认值时抛错，避免用空 secret 签出一堆无效请求。"""
    v = os.environ.get(name, '').strip()
    if v:
        return v
    if os.path.exists(_PATH):
        with open(_PATH, encoding='utf-8') as f:
            lines = f.read().splitlines()
        for line in lines:
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            k, _, val = line.partition('=')
            if k.strip() == name:
                # 空值等同于缺失：`XP_DI=` 这样的一行若返回空串，调用方拿它去
                # `.replace('', di)` 会把整个请求头搅乱，错误却表现为签名类错误码。
                if val.strip():
                    return val.strip()
                break
    if default is not None:
        return default
    raise RuntimeError(
        f'缺少配置 {name}：写进 {_PATH} 或设为环境变量。取值方法见 '
        'docs/research/xpeng-app-teardown.md §2.2')
