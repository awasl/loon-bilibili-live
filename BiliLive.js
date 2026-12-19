// Loon runs the request and response hooks separately. Only fixed messages,
// numeric quality/status fields and local timestamps go to the status page.
const prefix = "BiliLive.v3.";
const path = $request.url.split("?")[0];
const app = /\/app-room\//i.test(path);
const legacy = /\/room\/v1\/Room\/playUrl\/?$/i.test(path);
const source = legacy ? "旧版" : app ? "App" : "网页";

function record(key, message) {
  console.log("BiliLive v3 " + message);
  try {
    $persistentStore.write(JSON.stringify({ time: Date.now(), message }), prefix + key);
  } catch {
    console.log("BiliLive v3 本机记录写入失败");
  }
}

function last(key) {
  const entry = JSON.parse($persistentStore.read(prefix + key) || "null");
  if (!entry) return "未命中";
  const seconds = Math.max(0, Math.floor((Date.now() - entry.time) / 1000));
  return seconds + " 秒前 · " + entry.message;
}

function onRequest() {
  if (/\/robots\.txt\?bililive=3$/i.test($request.url)) {
    const body = [
      "BiliLive V3 · 本机自检",
      "Loon 已接管此网页，脚本运行正常。",
      "",
      "房间信息  " + last("room"),
      "播放请求  " + last("request"),
      "播放响应  " + last("response"),
      "",
      "请在 B 站进入一个新直播间，等出画后刷新此页。",
      "若只有播放请求命中，请将本插件移到其他 B 站插件前面。",
      "返回档位由服务器提供，实际播放以客户端为准。"
    ].join("\n");
    return $done({ response: {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      body
    } });
  }
  if (/\/getInfoByRoom\/?$/i.test(path)) {
    record("room", source);
  } else {
    record("request", source + " " + ($request.method === "GET" ? "GET" : "其他方法"));
  }
  $done({});
}

function playback(body) {
  const { code, data } = JSON.parse(body);
  if (code !== 0 || !data) return { error: "接口代码 " + Number(code) };
  if (legacy) {
    if (!data.durl?.some(item => /^https?:\/\//.test(item.url))) return { error: "无播放地址" };
    return {
      current: Number(data.current_qn ?? data.current_quality),
      available: (data.quality_description || []).map(item => Number(item.qn))
    };
  }

  const available = [];
  const current = [];
  for (const stream of data.playurl_info?.playurl?.stream || []) {
    for (const format of stream.format || []) {
      for (const codec of format.codec || []) {
        if (!codec.base_url || !codec.url_info?.some(item => /^https?:\/\//.test(item.host))) continue;
        const qn = Number(codec.current_qn);
        if (!Number.isSafeInteger(qn) || qn <= 0) continue;
        current.push(qn);
        available.push(...(codec.accept_qn || []).map(Number));
      }
    }
  }
  if (!current.length) return { error: "无可播放的视频流" };
  return { current: Math.max(...current), available, data };
}

// Keep the service, room, device capabilities and login context of the
// original request. A signature for the old query cannot be reused.
function qualityUrl(fields, target) {
  const quality = legacy ? /^(qn|quality)=/ : /^qn=/;
  const query = fields.filter(field => field && !quality.test(field) && !/^(sign|w_rid|wts)=/.test(field));
  if (app && !query.some(field => /^device_name=.+/.test(field))) {
    const blank = query.indexOf("device_name=");
    if (blank >= 0) query.splice(blank, 1);
    query.push("device_name=iPhone");
  }
  query.push("qn=" + target);
  return path + "?" + query.join("&");
}

function isRecentRoom(room) {
  if (!room) return false;
  const key = prefix + "lastRoom";
  const [lastRoom, timestamp] = ($persistentStore.read(key) || "").split(":");
  const now = Date.now();
  $persistentStore.write(room + ":" + now, key);
  return lastRoom === room && now - Number(timestamp) < 120000;
}

let finished = false;
function finish(message, result = {}) {
  if (finished) return;
  finished = true;
  record("response", source + " · " + message);
  $done(result);
}

function onResponse() {
  const status = Number($response.status ?? $response.statusCode);
  if ($request.method !== "GET" || status !== 200) return finish("跳过，HTTP " + status);
  const fields = ($request.url.split("?")[1] || "").split("&");
  if (fields.includes("only_audio=1")) return finish("仅音频");
  if (fields.includes("no_playurl=1")) return finish("客户端未请求播放地址");

  const original = playback($response.body);
  if (original.error) return finish(original.error);
  if (!Number.isFinite(original.current)) return finish("未识别当前画质");
  const room = $request.url.match(/[?&](?:room_id|cid|roomid)=(\d+)(?:&|$)/)?.[1];
  const recent = isRecentRoom(room);
  const target = Math.max(...original.available.filter(Number.isSafeInteger));
  if (!(target > 0)) return finish("当前 " + original.current + "，无可选档位");
  const summary = "当前 " + original.current + "，最高 " + target;
  if (target <= original.current) return finish(summary + "，已达最高档");
  if (recent && fields.some(field => /^(qn|quality)=[1-9]\d*$/.test(field))) {
    return finish(summary + "，保留同房指定画质");
  }

  const headers = {};
  for (const [name, value] of Object.entries($request.headers || {})) {
    if (/^(cookie|authorization|user-agent|referer|origin|accept|accept-language|x-bilibili-mid)$/i.test(name)) {
      headers[name] = value;
    }
  }
  const options = {
    url: qualityUrl(fields, target),
    headers,
    "auto-redirect": false,
    "auto-cookie": false,
    insecure: false,
    timeout: 2500
  };
  setTimeout(() => finish(summary + "，请求超时"), 3000);
  $httpClient.get(options, (error, response, body) => {
    if (finished) return;
    if (error) return finish(summary + "，网络请求失败");
    if (Number(response?.status) !== 200) return finish(summary + "，HTTP " + Number(response?.status));
    try {
      const next = playback(body);
      if (next.error) return finish(summary + "，" + next.error);
      if (!Number.isFinite(next.current)) return finish(summary + "，返回档位未知");
      const outcome = summary + "，返回 " + next.current;
      if (next.current <= original.current || !original.available.includes(next.current)) {
        return finish(outcome + "，沿用原流");
      }
      if (!legacy) {
        const originalRoom = original.data.room_id ?? room;
        if (!originalRoom || String(next.data.room_id) !== String(originalRoom)) {
          return finish(outcome + "，房间号校验失败");
        }
        const result = JSON.parse($response.body);
        const info = result.data.playurl_info;
        const updated = next.data.playurl_info;
        info.playurl = updated.playurl;
        if (Number(updated.expected_quality?.qn) === next.current) {
          info.expected_quality = updated.expected_quality;
        } else if (info.expected_quality) {
          info.expected_quality.qn = next.current;
        }
        body = JSON.stringify(result);
      }
      finish(outcome + "，已替换播放流", { body });
    } catch {
      finish(summary + "，解析返回内容失败");
    }
  });
}

if (typeof $response === "undefined" || !$response) {
  try {
    onRequest();
  } catch {
    $done({});
  }
} else {
  try {
    onResponse();
  } catch {
    finish("处理播放响应失败");
  }
}
