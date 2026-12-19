// Loon runs the request and response hooks separately. Keep request URLs,
// headers, room identifiers and stream addresses off the status page.
const prefix = "BiliLive.v5.";
const startupMs = 3000;
const sessionMs = 120000;
const path = $request.url.split("?")[0];
const master = /\/xlive\/play-gateway\/master\/url\/?$/i.test(path);
const app = /\/app-room\//i.test(path);
const legacy = /\/room\/v1\/Room\/playUrl\/?$/i.test(path);
const source = legacy ? "旧版" : app ? "App" : "网页";

function record(key, message) {
  console.log("BiliLive v5 " + message);
  try {
    $persistentStore.write(JSON.stringify({ time: Date.now(), message }), prefix + key);
  } catch {
    console.log("BiliLive v5 本机记录写入失败");
  }
}

function last(key) {
  const entry = JSON.parse($persistentStore.read(prefix + key) || "null");
  if (!entry) return "未命中";
  const seconds = Math.max(0, Math.floor((Date.now() - entry.time) / 1000));
  return seconds + " 秒前 · " + entry.message;
}

function onRequest() {
  if (master) return onPlaylistRequest();
  if (/\/robots\.txt\?bililive=[345]$/i.test($request.url)) {
    const body = [
      "BiliLive V5 · 本机自检",
      "Loon 已接管此网页，脚本运行正常。",
      "",
      "房间信息  " + last("room"),
      "播放请求  " + last("request"),
      "播放响应  " + last("response"),
      "HLS 列表  " + last("playlist"),
      "",
      "请在 B 站进入一个新直播间，等出画后刷新此页。",
      "若只有播放请求命中，请将本插件移到其他 B 站插件前面。",
      "HLS 首选档位表示列表顺序，实际播放由客户端决定。"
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
    const qn = $request.url.match(/[?&](?:qn|quality)=(\d+)(?:&|$)/)?.[1];
    const method = $request.method === "GET" ? "GET" : "其他方法";
    record("request", source + " " + method + " · qn " + (qn ?? "未指定"));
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

function rememberSelection(room, cid, requested, current, target) {
  const key = prefix + "selection";
  const last = JSON.parse($persistentStore.read(key) || "{}");
  const now = Date.now();
  const sameRoom = room && room === last.room && cid === last.cid && now - last.time < sessionMs;
  const entered = sameRoom ? last.entered : now;
  // During startup the app can send its own preset after the automatic request.
  const preset = sameRoom ? last.preset : current;
  const repeated = requested === preset || requested === last.requested;
  const manual = !!sameRoom && requested > 0 && (now - entered >= startupMs || !repeated || last.manual);
  const selection = { room, cid, manual, entered, target, time: now, requested, preset };
  $persistentStore.write(JSON.stringify(selection), key);
  $persistentStore.write("", prefix + "playlist");
  return manual;
}

// Keep every variant and backup. Only reorder complete, adjacent tag/URI pairs.
function readPlaylist(body) {
  const newline = body.includes("\r\n") ? "\r\n" : "\n";
  const lines = body.split(newline);
  if (lines[0] !== "#EXTM3U" || lines.some(line => line.startsWith("#EXTINF:"))) return null;

  const variants = [];
  for (let i = 1; i < lines.length; i++) {
    const tag = lines[i];
    if (!tag.startsWith("#EXT-X-STREAM-INF:")) continue;
    const qn = Number(tag.match(/[:,]BILI-QN="?(\d+)"?(?:,|$)/)?.[1]);
    const uri = lines[i + 1];
    if (!Number.isSafeInteger(qn) || qn <= 0 || !uri || !/^https?:\/\/\S+$/i.test(uri)) return null;
    const uriQn = uri.match(/[?&]qn=(\d+)(?:&|$)/)?.[1];
    if (uriQn && Number(uriQn) !== qn) return null;
    variants.push({ qn, tag, uri, index: i });
    i++;
  }
  if (!variants.length) return null;
  return { variants, lines, newline };
}

function playlistSelection() {
  const cid = $request.url.match(/[?&]cid=(\d+)(?:&|$)/)?.[1];
  const selection = JSON.parse($persistentStore.read(prefix + "selection") || "{}");
  if (!cid || selection.cid !== cid || Date.now() - selection.time > sessionMs) return null;
  return selection;
}

function onPlaylistRequest() {
  const selection = playlistSelection();
  const url = $request.url;
  if (!selection || selection.manual || $request.method !== "GET" || /[?&](sign|w_rid|signature)=/i.test(url)) {
    return $done({});
  }
  const qn = Number(url.match(/[?&]qn=(\d+)(?:&|$)/)?.[1]);
  if (!(selection.target > qn)) return $done({});
  const updated = url.replace(/([?&])qn=\d+(?=&|$)/, (_, separator) => separator + "qn=" + selection.target);
  record("playlist", "入口请求 " + qn + " → " + selection.target + "，等待响应");
  $done({ url: updated });
}

function onPlaylist() {
  const selection = playlistSelection();
  if (!selection) return finish("未关联到最近的进房请求");
  if (selection.manual) return finish("保留同房指定画质");
  const status = Number($response.status ?? $response.statusCode);
  if (status !== 200 || !$response.body) return finish("跳过，HTTP " + status);
  const playlist = readPlaylist($response.body);
  if (!playlist) return finish("无法确认所有档位，保留原列表");

  const { variants, lines, newline } = playlist;
  const levels = [...new Set(variants.map(item => item.qn))].sort((a, b) => b - a);
  const highest = levels[0];
  if (!selection.target || highest < selection.target) {
    return finish("列表最高 " + highest + "，进房目标 " + (selection.target || "未知") + "，保留原列表");
  }
  const first = variants[0].qn;
  const detail = "首选 " + highest + "，保留 " + levels.length + " 档、" + variants.length + " 条线路";
  if (first === highest) return finish(detail);

  const sorted = variants.slice().sort((a, b) => b.qn - a.qn);
  for (let i = 0; i < sorted.length; i++) {
    const { tag, qn, uri } = sorted[i];
    const index = variants[i].index;
    const order = levels.indexOf(qn);
    lines[index] = tag.replace(/,BILI-ORDER=\d+(?=,|$)/, ",BILI-ORDER=" + order);
    lines[index + 1] = uri;
  }
  finish("原首选 " + first + "，" + detail, { body: lines.join(newline) });
}

let finished = false;
function finish(message, result = {}) {
  if (finished) return;
  finished = true;
  if (master) record("playlist", message);
  else record("response", source + " · " + message);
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
  const cid = String(original.data?.playurl_info?.playurl?.cid ?? original.data?.room_id ?? room ?? "");
  const requested = Number($request.url.match(/[?&](?:qn|quality)=(\d+)(?:&|$)/)?.[1] || 0);
  const available = original.available.filter(qn => Number.isSafeInteger(qn) && qn > 0);
  const target = available.length ? Math.max(original.current, ...available) : null;
  const manual = rememberSelection(room, cid, requested, original.current, target);
  if (!target) return finish("当前 " + original.current + "，无可选档位");
  const summary = "当前 " + original.current + "，最高 " + target;
  if (target <= original.current) return finish(summary + "，已达最高档");
  if (manual) {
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
      if (next.current !== target) {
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
    if (master) onPlaylist();
    else onResponse();
  } catch {
    finish("处理播放响应失败");
  }
}
