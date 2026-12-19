# Loon 哔哩哔哩直播默认最高画质

[在 iPhone 上一键导入 Loon](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2Fawasl%2Floon-bilibili-live%2Fmain%2FBiliLive.plugin)

也可以在 Loon 的插件页面添加以下订阅地址。

```text
https://raw.githubusercontent.com/awasl/loon-bilibili-live/main/BiliLive.plugin
```

启用插件和脚本，开启 MitM 并在 iOS 中安装、信任自己的 Loon 证书。重新进入直播间，选择自动画质。脚本成功升档时，Loon 日志会显示类似 `BiliLive qn 400 -> 10000` 的记录。

插件仅处理 `api.live.bilibili.com` 上匹配的 getRoomPlayInfo 和 playUrl 请求。首次进房或切换房间时，即使客户端预选了具体画质，也会尝试最高档。同一房间距上次播放请求两分钟内的指定画质按手动选择处理。超过两分钟后手动降档也可能触发升档。

匹配到带签名的新版请求时，脚本用同域网页接口请求播放信息，沿用请求中的 Cookie。网页接口可用的档位可能受登录状态影响。超时、失败或返回画质未提升时使用原响应。

更新插件后在脚本日志中搜索 `BiliLive v2`。若有记录，可对照「当前」「最高」「请求」「返回」查看服务端实际下发的档位。反馈时只需提供 BiliLive 日志，或提供请求的域名和路径，去掉问号及其后的参数。
