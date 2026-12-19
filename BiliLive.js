// Loon HTTP response script. Only replace the response with validated playback data.
function playback(body, legacy) {
  const { code, data } = JSON.parse(body);
  if (code !== 0 || !data) return null;

  if (legacy) {
    if (!data.durl?.some(item => /^https?:\/\//.test(item.url))) return null;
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
        current.push(Number(codec.current_qn));
        available.push(...(codec.accept_qn || []).map(Number));
      }
    }
  }
  if (!current.length) return null;
  return { current: Math.max(...current), available };
}

function upgrade() {
  const { url, method, headers } = $request;
  if (method !== "GET" || $response.status !== 200) return $done({});
  const legacy = url.includes("/room/v1/Room/playUrl?");
  const fields = url.slice(url.indexOf("?") + 1).split("&");
  const quality = legacy ? /^(qn|quality)=/ : /^qn=/;
  const choices = fields.filter(field => quality.test(field));
  if (choices.some(field => !/^(qn|quality)=0?$/.test(field))) return $done({});

  const original = playback($response.body, legacy);
  if (!original || !Number.isFinite(original.current)) return $done({});
  const target = Math.max(...original.available.filter(Number.isSafeInteger));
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
  setTimeout(() => finish({}), 2500);
  const options = {
    url: url.slice(0, url.indexOf("?") + 1) + query.join("&"),
    headers: requestHeaders,
    "auto-redirect": false,
    insecure: false
  };
  try {
    $httpClient.get(options, (error, response, body) => {
      if (finished) return;
      if (error || response?.status !== 200) return finish({});
      try {
        const next = playback(body, legacy);
        if (next && next.current > original.current) {
          console.log("BiliLive qn " + original.current + " -> " + next.current);
          return finish({ body });
        }
      } catch {
        // A non-JSON response cannot supply playback data.
      }
      finish({});
    });
  } catch {
    finish({});
  }
}

try {
  upgrade();
} catch {
  $done({});
}
