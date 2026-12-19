// Loon HTTP response script. Only replace the response with validated playback data.
function playback(body, legacy) {
  const { code, data } = JSON.parse(body);
  if (code !== 0 || !data) {
    console.log("BiliLive API code=" + Number(code));
    return null;
  }

  if (legacy) {
    if (!data.durl?.some(item => /^https?:\/\//.test(item.url))) return null;
    return {
      current: Number(data.current_qn ?? data.current_quality),
      available: (data.quality_description || []).map(item => Number(item.qn))
    };
  }

  const available = [];
  const current = [];
  const playurl = data.playurl_info?.playurl;
  for (const stream of playurl?.stream || []) {
    for (const format of stream.format || []) {
      for (const codec of format.codec || []) {
        if (!codec.base_url || !codec.url_info?.some(item => /^https?:\/\//.test(item.host))) continue;
        current.push(Number(codec.current_qn));
        available.push(...(codec.accept_qn || []).map(Number));
      }
    }
  }
  if (!current.length) return null;
  return { current: Math.max(...current), available, data };
}

// A preset qn on the first request can be the client's remembered default.
function isRecentRoom(room) {
  if (!room) return false;
  const key = "BiliLive.lastRoom";
  const [lastRoom, timestamp] = ($persistentStore.read(key) || "").split(":");
  const now = Date.now();
  $persistentStore.write(room + ":" + now, key);
  return lastRoom === room && now - Number(timestamp) < 120000;
}

function webPlaybackUrl(room, fields, target) {
  const params = ["room_id=" + room, "platform=web", "ptype=8", "qn=" + target];
  const defaults = { protocol: "0,1", format: "0,1,2", codec: "0,1" };
  for (const [key, fallback] of Object.entries(defaults)) {
    const field = fields.find(item => item.startsWith(key + "="));
    params.push(field || key + "=" + fallback);
  }
  return "https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?" + params.join("&");
}

function upgrade() {
  const { url, method, headers } = $request;
  const status = Number($response.status ?? $response.statusCode);
  console.log("BiliLive v2 " + method + " " + url.split("?")[0] + " HTTP " + status);
  if (method !== "GET" || status !== 200) return $done({});
  const legacy = url.includes("/room/v1/Room/playUrl?");
  const fields = url.slice(url.indexOf("?") + 1).split("&");
  const quality = legacy ? /^(qn|quality)=/ : /^qn=/;
  const choices = fields.filter(field => quality.test(field));
  if (fields.includes("only_audio=1")) return $done({});

  const original = playback($response.body, legacy);
  if (!original || !Number.isFinite(original.current)) {
    console.log("BiliLive 未找到可用播放流");
    return $done({});
  }
  const room = url.match(/[?&](?:room_id|cid|roomid)=(\d+)(?:&|$)/)?.[1];
  const recent = isRecentRoom(room);
  if (recent && choices.some(field => !/^(qn|quality)=0?$/.test(field))) {
    console.log("BiliLive 保留同一直播间的指定画质");
    return $done({});
  }
  const target = Math.max(...original.available.filter(Number.isSafeInteger));
  console.log("BiliLive 当前=" + original.current + " 最高=" + (Number.isFinite(target) ? target : "未知"));
  if (target <= original.current) return $done({});

  const query = fields.filter(field => field && !quality.test(field));
  query.push("qn=" + target);
  const requestHeaders = {};
  for (const [name, value] of Object.entries(headers || {})) {
    if (/^(cookie|authorization|user-agent|referer|origin|accept|accept-language)$/i.test(name)) {
      requestHeaders[name] = value;
    }
  }

  let finished = false;
  function finish(result) {
    if (finished) return;
    finished = true;
    $done(result);
  }
  setTimeout(() => {
    if (!finished) console.log("BiliLive 请求超时");
    finish({});
  }, 2500);
  // Signed query parameters belong to the original URL. Request a fresh public
  // playback description and keep the app's own room metadata.
  const useWeb = !legacy && room && fields.some(field => /^(sign|w_rid)=/.test(field));
  if (useWeb) {
    for (const name of Object.keys(requestHeaders)) {
      if (/^authorization$/i.test(name)) delete requestHeaders[name];
    }
    requestHeaders.Referer = "https://live.bilibili.com/" + room;
  }
  const options = {
    url: useWeb ? webPlaybackUrl(room, fields, target) : url.slice(0, url.indexOf("?") + 1) + query.join("&"),
    headers: requestHeaders,
    "auto-redirect": false,
    insecure: false
  };
  try {
    $httpClient.get(options, (error, response, body) => {
      if (finished) return;
      if (error || Number(response?.status) !== 200) {
        console.log("BiliLive 请求失败 HTTP " + Number(response?.status));
        return finish({});
      }
      try {
        const next = playback(body, legacy);
        console.log("BiliLive 请求=" + target + " 返回=" + (next?.current ?? "无播放流"));
        if (next && next.current > original.current) {
          if (useWeb) {
            if (String(next.data.room_id) !== String(original.data.room_id ?? room)) return finish({});
            const result = JSON.parse($response.body);
            result.data.playurl_info.playurl = next.data.playurl_info.playurl;
            body = JSON.stringify(result);
          }
          console.log("BiliLive qn " + original.current + " -> " + next.current);
          return finish({ body });
        }
      } catch {
        console.log("BiliLive 无法解析高画质响应");
      }
      finish({});
    });
  } catch {
    console.log("BiliLive 无法发起请求");
    finish({});
  }
}

try {
  upgrade();
} catch {
  console.log("BiliLive 处理原始响应失败");
  $done({});
}
