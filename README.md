# Loon 哔哩哔哩直播默认最高画质

[在 iPhone 上导入插件](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2Fawasl%2Floon-bilibili-live%2Fmain%2FBiliLive.plugin)

已有订阅可直接更新，确认插件说明以 V4 开头。同名插件只启用一份。手动添加订阅时使用以下地址。

```text
https://raw.githubusercontent.com/awasl/loon-bilibili-live/main/BiliLive.plugin
```

开启 Loon 的脚本和 MitM，在 iOS 安装并信任自己的 Loon 证书。进入另一个正在直播的房间，等画面出现后，在 Safari 打开[本机自检页](https://api.live.bilibili.com/robots.txt?bililive=4)。

## 查看结果

App 菜单可能继续显示「自动」。请看自检页的「HLS 列表」一行，确认播放器从该列表可以选择哪些档位。

| 页面内容 | 含义或处理方式 |
| --- | --- |
| 看不到「BiliLive V4 · 本机自检」 | 检查 V4 插件、脚本下载状态、VPN、MitM 及证书信任。 |
| 播放请求和响应都未命中 | 进房后切换一次画质并刷新页面。若仍未命中，当前请求可能走了其他接口或未被 Loon 解密。 |
| 只有播放请求命中 | 将本插件放在其他 B 站插件之前重试。Loon 对同一响应只运行第一条命中的响应脚本。 |
| 当前 250，最高 10000，返回 250 | 接口列出了原画，但这次请求取得的是超清。后续 HLS 列表可能另有更高档位。 |
| 已替换播放流 | 接口返回了更高档位，脚本已提交新的播放信息。|
| HLS 列表 · 仅保留 10000，共 2 条线路 | 交给播放器的 HLS 列表中，主备线路都是原画。 |
| HLS 列表 · 未命中 | 本次未观察到匹配的 HLS 主列表。客户端可能使用了直连播放流。 |

自检页由 Loon 在本机生成。页面只反映脚本处理结果，实际解码画质由播放器决定。

## 工作方式

脚本匹配 `api.live.bilibili.com` 的 `getRoomPlayInfo` 和 `playUrl`。首次进房或切换房间时，脚本向同一播放接口请求最高档，沿用本次请求的设备参数和登录信息。服务器实际下发更高档位时才替换播放流，并同步新版接口的 `expected_quality`。超时或失败时使用原响应。

当播放器继续请求 `xlive/play-gateway/master/url` 时，脚本会核对最近两分钟的房间记录。匹配成功且能识别全部档位时，只保留列表中最高档的各条线路。网络较慢时，播放器在这份列表内无法自动降档，可能出现缓冲。

同一房间距上次播放请求两分钟内的指定画质按手动选择处理。短时间重进同一房间也可能触发该判断。仅请求音频或未请求播放地址时跳过。
