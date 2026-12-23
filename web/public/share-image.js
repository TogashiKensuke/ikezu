// シェアの共通処理（固定 URL・折り返し・画像の共有／保存）。
export const SERIF = "'Shippori Mincho B1', 'Hiragino Mincho ProN', 'Yu Mincho', serif";

// 変換画面から共有する固定 URL。web/_data/site.json の url と同じ値にする（ここはビルドを通らない・テストで固定）。
// ?q=（本音のプリフィル）は base.njk が URL から外すが、外せなかった場合にも本音を載せないよう location.href は使わない
export const SITE_URL = "https://ikezu.gatowostudio.com";

export const IMAGE_ERROR = "画像をつくれまへんどした。お手数ですがもう一度お試しください。";

// 幅に収まるように 1 文字ずつ折り返す（日本語向け）。maxLines を超えたら末尾を省略する
export function wrapText(g, text, maxWidth, maxLines = Infinity) {
  const lines = [];
  let line = "";
  for (const ch of text) {
    if (g.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = Array.from(lines[maxLines - 1]).slice(0, -1).join("") + "…";
  }
  return lines;
}

// Canvas を PNG にして共有／保存する。画像にできなければ status に案内を出して false。ほかの戻り値は shareImage と同じ
export async function shareCanvas(canvas, filename, text, status, url) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    status.textContent = IMAGE_ERROR;
    return false;
  }
  return shareImage(blob, filename, text, status, url);
}

// 画像（Blob）を url と一緒に Web Share API で共有する。使えなければダウンロードに回す。
// 戻り値: 共有・保存できたら true、ユーザーが共有を閉じただけなら false。保存した場合は status に案内を出す。
async function shareImage(blob, filename, text, status, url) {
  const file = new File([blob], filename, { type: "image/png" });
  const data = { files: [file], text, url };
  if (navigator.canShare?.(data)) {
    try {
      await navigator.share(data);
      return true;
    } catch (e) {
      if (e?.name === "AbortError") return false; // ユーザーが閉じただけ
    }
  }
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a);
  a.click();
  // 即 revoke すると一部ブラウザでダウンロードが中断されるため遅らせる
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(a.href);
  }, 1000);
  status.textContent = "画像を保存しました。お好きなSNSに貼ってシェアしておくれやす。";
  return true;
}
