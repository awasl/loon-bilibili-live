# Loon 哔哩哔哩直播默认最高画质

[在 iPhone 上一键导入 Loon](https://www.nsloon.com/openloon/import?plugin=https%3A%2F%2Fraw.githubusercontent.com%2Fawasl%2Floon-bilibili-live%2Fmain%2FBiliLive.plugin)

也可以在 Loon 的插件页面添加以下订阅地址。

```text
https://raw.githubusercontent.com/awasl/loon-bilibili-live/main/BiliLive.plugin
```

启用插件和脚本，开启 MitM 并在 iOS 中安装、信任自己的 Loon 证书。重新进入直播间，选择自动画质。脚本成功升档时，Loon 日志会显示类似 `BiliLive qn 400 -> 10000` 的记录。

插件仅处理 `api.live.bilibili.com` 上匹配的 getRoomPlayInfo 和 playUrl 请求。自动模式下按接口提供的最高画质编号再请求一次，超时或失败时使用原响应。客户端已指定具体画质、使用其他接口或签名校验失败时，可能无法自动升档。
