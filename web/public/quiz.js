// 本音クイズの画面（出題 → 解説 → 結果カード）。採点は quiz-logic.mjs。
// 計測は quiz_start / quiz_answer / quiz_result / quiz_share の 4 イベントだけ（パラメータなし。回答内容は送らない）。
import { grade, titleFor, converterHref } from "/quiz-logic.mjs";

const questions = JSON.parse(document.getElementById("quiz-data").textContent);
const $ = (id) => document.getElementById(id);
const startBox = $("quiz-start");
const stage = $("quiz-stage");
const resultBox = $("quiz-result");

const track = (name) => window.gtag?.("event", name);

// 要素をつくる小さなヘルパー。本文は textContent で入れる（innerHTML は使わない）
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let answers = [];

function begin() {
  answers = [];
  startBox.hidden = true;
  resultBox.hidden = true;
  stage.hidden = false;
  track("quiz_start");
  showQuestion(0);
}

function showQuestion(index) {
  const q = questions[index];
  const choices = el("div", { className: "quiz-choices" });
  const feedback = el("div", { className: "quiz-feedback", hidden: true });
  feedback.setAttribute("aria-live", "polite");

  q.choices.forEach((text, i) => {
    const btn = el("button", { type: "button", className: "quiz-choice" }, text);
    btn.addEventListener("click", () => {
      answers[index] = i;
      track("quiz_answer");
      choices.querySelectorAll("button").forEach((b, j) => {
        b.disabled = true;
        if (j === q.answer) b.classList.add("is-answer");
        else if (j === i) b.classList.add("is-miss");
      });
      const last = index === questions.length - 1;
      const next = el("button", { type: "button", className: "quiz-btn" }, last ? "結果を見る" : "次の問題へ");
      next.addEventListener("click", () => (last ? showResult() : showQuestion(index + 1)));
      feedback.append(
        el("p", { className: "quiz-verdict" }, i === q.answer ? "正解どす" : "ちょっと違いましたなぁ"),
        el("p", { className: "quiz-explain" }, q.explain),
        next,
      );
      feedback.hidden = false;
      next.focus();
    });
    choices.append(btn);
  });

  stage.replaceChildren(
    el("p", { className: "quiz-progress" }, `第 ${index + 1} 問 ／ 全 ${questions.length} 問`),
    el("p", { className: "quiz-scene" }, `場面：${q.scene}`),
    el("p", { className: "quiz-phrase" }, `「${q.phrase}」`),
    el("p", { className: "quiz-ask" }, "この一言の本音は？"),
    choices,
    feedback,
  );
  stage.tabIndex = -1;
  stage.focus({ preventScroll: true });
}

function showResult() {
  const { correct, total, wrong } = grade(questions, answers);
  const title = titleFor(correct, total);
  track("quiz_result");
  stage.hidden = true;

  const share = el("button", { type: "button", className: "quiz-btn" }, "結果カードをシェア・保存");
  const status = el("p", { className: "quiz-status" });
  status.setAttribute("aria-live", "polite");
  share.addEventListener("click", () => shareCard(correct, total, title, status));

  const retry = el("button", { type: "button", className: "quiz-btn quiz-btn-sub" }, "もう一度あそぶ");
  retry.addEventListener("click", begin);

  const children = [
    el("p", { className: "quiz-score" }, `${total}問中 ${correct}問 正解`),
    el("p", { className: "quiz-title" }, title.name),
    el("p", {}, title.comment),
    el("p", { className: "quiz-note" }, "※ 意味は場面や話す人で変わります。ネタとして楽しむものどす。"),
    share,
    status,
  ];

  if (wrong.length > 0) {
    const list = el("ul", { className: "quiz-wrong" });
    for (const i of wrong) {
      const q = questions[i];
      list.append(
        el("li", {},
          el("span", { className: "quiz-wrong-phrase" }, `「${q.phrase}」`),
          el("a", { href: converterHref(q.choices[q.answer]) }, "この本音を変換所で言い換える")),
      );
    }
    children.push(
      el("h3", {}, "間違えた問題"),
      list,
      el("p", {}, el("a", { className: "quiz-link", href: "/reibun/" }, "シーン別 いけず例文集を見る")),
    );
  } else {
    children.push(
      el("p", {}, el("a", { className: "quiz-link", href: "/" }, "いけず変換所で本音を言い換える")),
      el("p", {}, el("a", { className: "quiz-link", href: "/reibun/" }, "シーン別 いけず例文集を見る")),
    );
  }
  children.push(retry);
  resultBox.replaceChildren(...children);
  resultBox.hidden = false;
  resultBox.scrollIntoView({ block: "start" });
}

// ── 結果カード画像（Canvas・1200x630） ──────────────────────
// 文字は Canvas に描くだけで外部へは送らない。フォントは読み込めなければ serif にフォールバック。
const SERIF = "'Shippori Mincho B1', 'Hiragino Mincho ProN', 'Yu Mincho', serif";

function drawCard(canvas, correct, total, title) {
  canvas.width = 1200;
  canvas.height = 630;
  const g = canvas.getContext("2d");
  g.fillStyle = "#f3ece0";
  g.fillRect(0, 0, 1200, 630);
  g.strokeStyle = "#16324f";
  g.lineWidth = 6;
  g.strokeRect(30, 30, 1140, 570);
  g.textAlign = "center";
  g.fillStyle = "#b7410e";
  g.font = `600 34px ${SERIF}`;
  g.fillText("京都弁の本音クイズ", 600, 120);
  g.fillStyle = "#16324f";
  g.font = `700 64px ${SERIF}`;
  g.fillText(`${total}問中 ${correct}問 正解`, 600, 240);
  g.font = `700 92px ${SERIF}`;
  g.fillText(title.name, 600, 380);
  g.font = `400 28px ${SERIF}`;
  g.fillStyle = "#3a352c";
  g.fillText("※ 意味は場面で変わります。ネタとして楽しむクイズどす", 600, 470);
  g.fillStyle = "#8a8170";
  g.font = `400 30px ${SERIF}`;
  g.fillText("いけず変換所  ikezu.gatowostudio.com", 600, 548);
}

async function shareCard(correct, total, title, status) {
  try {
    await document.fonts?.load(`700 40px 'Shippori Mincho B1'`);
  } catch { /* フォントなしでも描ける */ }
  const canvas = document.createElement("canvas");
  drawCard(canvas, correct, total, title);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    status.textContent = "画像をつくれまへんどした。お手数ですがもう一度お試しください。";
    return;
  }
  track("quiz_share");
  const file = new File([blob], "ikezu-quiz.png", { type: "image/png" });
  const data = { files: [file], text: `京都弁の本音クイズ：${title.name}（${total}問中${correct}問）`, url: location.href };
  if (navigator.canShare?.(data)) {
    try {
      await navigator.share(data);
      return;
    } catch (e) {
      if (e?.name === "AbortError") return; // ユーザーが閉じただけ
    }
  }
  const a = el("a", { href: URL.createObjectURL(blob), download: "ikezu-quiz.png" });
  document.body.append(a);
  a.click();
  // 即 revoke すると一部ブラウザでダウンロードが中断されるため遅らせる
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(a.href);
  }, 1000);
  status.textContent = "画像を保存しました。お好きなSNSに貼ってシェアしておくれやす。";
}

$("quiz-begin").addEventListener("click", begin);
