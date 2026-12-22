// 画像（Blob）を Web Share API で共有する。使えなければダウンロードに回す（quiz.js / card.js 共用）。
// 戻り値: 共有・保存できたら true、ユーザーが共有を閉じただけなら false。保存した場合は status に案内を出す。
export const SERIF = "'Shippori Mincho B1', 'Hiragino Mincho ProN', 'Yu Mincho', serif";

export async function shareImage(blob, filename, text, status) {
  const file = new File([blob], filename, { type: "image/png" });
  const data = { files: [file], text, url: location.href };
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
