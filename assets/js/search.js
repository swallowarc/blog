// 検索。/ を押す（または「検索」のボタンを押す）と開き、題・種類・タグ・本文から部分一致で探す。fzf の作法に合わせる。
//   空白で区切った語  すべてを含む記事だけを残す
//   ↑ ↓ / C-k C-j    選択を移す
//   Enter             選んだ記事を開く
//   Esc・枠の外       閉じる
// 索引（layouts/home.json）は最初に開いたときに読み込む。題・種類・タグ・書き出しの軽い索引で先に結果を出し、
// 月ごとに分けた本文の索引は新しい月から順に裏で読んで、届くたびに本文の一致を結果に加える。
(() => {
  const dialog = document.getElementById("search");
  if (!dialog || !dialog.showModal) return;
  const input = dialog.querySelector("input");
  const list = dialog.querySelector(".search-list");
  const count = dialog.querySelector(".search-count");
  const note = dialog.querySelector(".search-note");

  // 一度に出す件数、抜き書きで語の前に置く文字数、抜き書きの長さ
  const MAX = 30, LEAD = 24, SPAN = 96;
  // 照合のための形にそろえる。大文字と小文字、全角と半角の英数字・記号を区別しない。
  // 文字数を変えないので、照合した位置をそのまま元の文字列に当てられる
  const norm = (s) => s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase();

  // todo はまだ読んでいない本文の索引の URL、
  // bodies は本文の索引の状態（none: まだ読んでいない、wait: 読み込み中、ok: すべて届いた、fail: 途中で読めなかった）
  let posts = null, todo = [], bodies = "none", shown = [], at = 0;

  // 記事ごとに、すべての語がどこかに含まれるかを調べる。題、種類・タグ、本文の順に重く数える。
  // 索引は新しい順なので、同じ点なら新しい記事が先に来る
  const find = (query) => {
    const terms = [...new Set(norm(query).split(/\s+/).filter(Boolean))];
    if (!terms.length) return { terms, hits: posts.map((p) => ({ p, from: -1 })) };
    const hits = [];
    for (const p of posts) {
      let score = 0, from = -1, all = true;
      for (const t of terms) {
        const inTitle = p.key.title.includes(t), inTerms = p.key.terms.includes(t), i = p.key.body.indexOf(t);
        if (!inTitle && !inTerms && i < 0) { all = false; break; }
        score += (inTitle ? 10 : 0) + (inTerms ? 5 : 0) + (i >= 0 ? 1 : 0);
        if (from < 0) from = i;
      }
      if (all) hits.push({ p, score, from });
    }
    return { terms, hits: hits.sort((a, b) => b.score - a.score) };
  };

  // 文字列の中の語を <mark> で囲んだ断片を作る
  const marked = (text, terms) => {
    const key = norm(text), ranges = [];
    for (const t of terms) for (let i = key.indexOf(t); i >= 0; i = key.indexOf(t, i + t.length)) ranges.push([i, i + t.length]);
    ranges.sort((a, b) => a[0] - b[0]);
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const [from, to] of ranges) {
      if (to <= pos) continue;
      const start = Math.max(from, pos);
      frag.append(text.slice(pos, start));
      const m = document.createElement("mark");
      m.textContent = text.slice(start, to);
      frag.append(m);
      pos = to;
    }
    frag.append(text.slice(pos));
    return frag;
  };

  // 本文の抜き書き。語が本文にあればその前後を、なければ書き出しを出す
  const excerpt = (body, from) => {
    const low = (i) => i > 0 && i < body.length && (body.charCodeAt(i) & 0xfc00) === 0xdc00;
    let start = Math.max(0, from - LEAD), end = Math.min(body.length, start + SPAN);
    if (low(start)) start++;
    if (low(end)) end--;
    return (start > 0 ? "…" : "") + body.slice(start, end) + (end < body.length ? "…" : "");
  };

  const el = (tag, cls, child) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (child != null) e.append(child);
    return e;
  };

  const row = ({ p, from }, terms, i) => {
    const a = el("a", "search-row");
    a.href = p.url;
    a.id = `search-row-${i}`;
    a.setAttribute("role", "option");
    const meta = el("span", "search-meta", el("time", "", p.date));
    for (const k of p.kinds) { const s = el("span", "kind", marked(k, terms)); s.dataset.kind = k; meta.append(s); }
    for (const t of p.tags) { const s = el("span", "tag", marked(t, terms)); s.prepend("#"); meta.append(s); }
    a.append(meta, el("span", "search-title", marked(p.title, terms)), el("span", "search-lead", marked(excerpt(p.body, from), terms)));
    const li = el("li", "", a);
    li.setAttribute("role", "presentation");
    return li;
  };

  const pick = (i, scroll = true) => {
    if (!shown.length) return input.removeAttribute("aria-activedescendant");
    at = Math.min(shown.length - 1, Math.max(0, i));
    shown.forEach((a, n) => { a.classList.toggle("on", n === at); a.setAttribute("aria-selected", n === at); });
    input.setAttribute("aria-activedescendant", shown[at].id);
    if (scroll) shown[at].scrollIntoView({ block: "nearest" });
  };

  const say = (text) => { note.textContent = text; note.hidden = !text; };

  // keep が true なら、選んでいた記事を選んだままにする（本文の索引が届いて結果を作り直すとき）
  const render = (keep) => {
    if (!posts) return;
    const held = keep === true && shown[at] ? shown[at].getAttribute("href") : null;
    const { terms, hits } = find(input.value);
    count.textContent = `${hits.length}/${posts.length}`;
    list.replaceChildren(...hits.slice(0, MAX).map((h, i) => row(h, terms, i)));
    if (!held) list.scrollTop = 0;
    shown = [...list.querySelectorAll("a")];
    const notes = [];
    if (!hits.length) notes.push(bodies === "wait" ? "# 題・種類・タグには見つかりません。本文を読み込んでいます…" : "# 見つかりませんでした。");
    else if (hits.length > MAX) notes.push(`# ほか ${hits.length - MAX} 件。語を足すと絞り込めます。`);
    if (hits.length && terms.length && bodies === "wait") notes.push("# 本文を読み込んでいます…");
    if (terms.length && bodies === "fail") notes.push("# 本文の索引を読み込めませんでした。一部の記事は、題・種類・タグと書き出しだけで探しています。開き直すと、もう一度試します。");
    say(notes.join("\n"));
    pick(Math.max(0, held ? shown.findIndex((a) => a.getAttribute("href") === held) : 0));
  };

  const get = (url, init) => fetch(url, init).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
  // 軽い索引が届いたら結果を出し、本文の索引が届くたびに作り直す。本文が届くまでは、書き出しを本文の代わりにする。
  // 途中で読めなかったときは、残りを todo に残して、次に開いたときに続きから読む
  const load = async () => {
    bodies = "wait";
    try {
      if (!posts) {
        say("# 索引を読み込んでいます…");
        // 軽い索引は、手元の写しが古くないかを毎回サーバーに確かめる（変わっていなければ中身は送られない）。
        // 確かめないと、記事を足したり消したりしても、ブラウザのキャッシュが切れるまで前の一覧が出る。
        // 本文の索引はファイル名に中身のハッシュが入るので、キャッシュのままでよい
        const data = await get(dialog.dataset.index, { cache: "no-cache" });
        posts = data.posts.map((p) => ({ ...p, body: p.lead, key: { title: norm(p.title), terms: norm([...p.kinds, ...p.tags].join("\n")), body: norm(p.lead) } }));
        todo = [...data.chunks];
      }
      render(true);
      while (todo.length) {
        const map = await get(todo[0]);
        todo.shift();
        for (const p of posts) if (typeof map[p.url] === "string") { p.body = map[p.url]; p.key.body = norm(p.body); }
        if (todo.length) render(true);
      }
      bodies = "ok";
    } catch {
      bodies = "fail";
    }
    if (posts) render(true);
    else say("# 索引を読み込めませんでした。開き直すと、もう一度試します。");
  };

  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    if (bodies === "none" || bodies === "fail") load();
  };

  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    // 変換を確定する Enter や、候補を選ぶ矢印は IME に任せる
    if (e.isComposing || e.metaKey || e.altKey || e.shiftKey) return;
    const k = e.key;
    if (k === "ArrowDown" && !e.ctrlKey || k === "j" && e.ctrlKey) pick(at + 1);
    else if (k === "ArrowUp" && !e.ctrlKey || k === "k" && e.ctrlKey) pick(at - 1);
    else if (k === "Enter" && !e.ctrlKey) { if (shown[at]) shown[at].click(); }
    else return;
    e.preventDefault();
  });
  list.addEventListener("pointermove", (e) => {
    const i = shown.indexOf(e.target.closest("a"));
    if (i >= 0 && i !== at) pick(i, false);
  });
  dialog.addEventListener("click", (e) => {
    // 枠の外（backdrop）と「esc」、それに記事を開いたときは閉じる。戻ってきたときに開いたままにしない
    if (e.target === dialog || e.target.closest(".search-close, .search-row")) dialog.close();
  });

  for (const b of document.querySelectorAll(".search-open")) {
    b.hidden = false;
    b.addEventListener("click", open);
  }
})();
