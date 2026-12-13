// ブラウザーで書体をそろえ（ページにある @font-face か、なければ Google Fonts）、描くのと同じ SVG の <text> で字幅と kern を測る。
// 書体のファイルを読まないので、ブラウザー向けのまとめに TTF を読む処理も、字幅・kern の表も要らない（docs/rendering.md の「ブラウザーの字幅と書体」）。
import { MONO_EM } from "@kumu/core/brand";
import { FONT_VERTICAL, SINGLE_WEIGHT } from "@kumu/core/fonts.gen";
import { codePoints } from "@kumu/core/py";
import type { Glyphs, SceneDiagnostic } from "@kumu/core/scene";
import { emWidth } from "@kumu/core/text";
import { tr } from "@kumu/ui/i18n";

const NS = "http://www.w3.org/2000/svg";
const PX = 100; // 測る字の大きさ（幅は字の大きさに比例する）
const WAIT_MS = 10_000; // CSS と書体の準備全体で、描かずに待つ長さ。あとから届けば loadingdone で描き直す
const TIMED_OUT = Symbol("font-timeout");

async function before<T>(job: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([job, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(TIMED_OUT), Math.max(0, deadline - Date.now())); })]);
  } finally {
    clearTimeout(timer);
  }
}
const CSS2 = "https://fonts.googleapis.com/css2";
const single = new Set(SINGLE_WEIGHT);
const split = (key: string): [string, number] => { const i = key.lastIndexOf(":"); return [key.slice(0, i), Number(key.slice(i + 1))]; };
/** Google Fonts から取る太さ。太字のない書体は 400 を取り、ブラウザーが太字を合成する */
const fetched = (fam: string, w: number): number => (single.has(fam) ? 400 : w);
const faces = (): FontFace[] => [...(document.fonts as unknown as Iterable<FontFace>)];

// FontFaceSet.check は未登録の family にも true を返すため、登録と読み込みも調べる。
export function missingFonts(required: string[], list: Iterable<Pick<FontFace, "family" | "weight" | "status">>, check: (font: string, key: string) => boolean): string[] {
  const registered = [...list];
  const norm = (s: string): string => s.replace(/^["']|["']$/g, "").toLowerCase();
  return required.filter((key) => {
    const [name, w] = split(key), want = fetched(name, w);
    const found = registered.some((face) => {
      const weights = face.weight.replace(/normal/g, "400").replace(/bold/g, "700").split(/\s+/).map(Number);
      return norm(face.family) === norm(name) && face.status === "loaded" && want >= weights[0]! && want <= (weights[1] ?? weights[0]!);
    });
    return !found || !check(`${want} 12px "${name}"`, key);
  });
}

const OVER_PT = 0.5; // ブラウザーが描いた行が、行に使える幅をこれより超えたら知らせる（測りの丸めは 0.05 pt 未満。docs/rendering.md）

/** 字幅と代替書体は、表示した SVG をブラウザーで測って初めて分かる。 */
export function measurePageText(svg: SVGSVGElement, used: string[], reasons: Record<string, string>, page: number) {
  const text = new Map<string, string>();
  for (const span of Array.from(svg.querySelectorAll("tspan[font-family]"))) {
    const key = `${span.getAttribute("font-family")!.replace(/^["']|["']$/g, "")}:${span.getAttribute("font-weight") ?? "400"}`;
    text.set(key, (text.get(key) ?? "") + span.textContent);
  }
  const bad = missingFonts(used, document.fonts as unknown as Iterable<FontFace>, (font, key) => document.fonts.check(font, text.get(key) || " "));
  const diagnostics = bad.map((f): SceneDiagnostic => ({
    rule: "layout/font-missing", layer: "layout", severity: "warn", page,
    message: tr(`Using a fallback for ${f}. ${reasons[f] ?? "This family and weight are missing from the page's @font-face rules or Google Fonts."}`,
      `書体 ${f} が使えない（代わりの書体で描いている。${reasons[f] ?? "ページの @font-face か Google Fonts に、この書体・太さがない"}）`),
  }));
  let worst: [number, string] = [0, ""];
  for (const t of Array.from(svg.querySelectorAll<SVGTextElement>("text[data-kumu-max]"))) {
    const d = t.getComputedTextLength() - Number(t.dataset.kumuMax);
    if (d > worst[0]) worst = [d, t.textContent ?? ""];
  }
  if (worst[0] > OVER_PT) {
    const sample = codePoints(worst[1].trim()).slice(0, 20).join(""), excess = worst[0].toFixed(1);
    diagnostics.push({
      rule: "layout/width-drift", layer: "layout", severity: "warn", page,
      message: tr(`“${sample}” exceeds its frame by ${excess} pt. Check for unbreakable text or differences in browser font metrics.`,
        `「${sample}」の行が、ブラウザーで枠から ${excess} pt はみ出す（切れる所のない語か、ブラウザーの字幅のずれ）`),
    });
  }
  return { bad, diagnostics };
}

export function fontUsage() {
  const out = new Map<string, Set<string>>();
  const add = (fam: string, w: number, text: string): void => {
    const key = `${fam}:${w}`;
    let set = out.get(key);
    if (!set) out.set(key, set = new Set<string>());
    for (const c of text) if (c !== "\n" && c !== "\v") set.add(c);
  };
  return { out, add };
}

/** 読み込んだ Web フォントの字幅を、描くのと同じ条件の SVG の <text> で測る。
 * ready（書体をそろえた書体・太さ）にない書体は、まだ届いていない書体で測らないよう、字幅の見積もりで測って unready に足す */
export class DomGlyphs implements Glyphs {
  readonly ready = new Set<string>();
  readonly unready = new Set<string>();
  generation = 0;
  private sig = "";
  private ids = new WeakMap<FontFace, number>();
  private nextId = 0;
  private widths = new Map<string, number>();
  private kerns = new Map<string, number>();
  private runs = new Map<string, number[]>();
  private text: SVGTextElement | null = null;

  /** 読み込んだ書体か、そろえた書体・太さが変わっていたら、覚えた幅を捨てて世代を進める。世代を返す */
  sync(): number {
    const sig = JSON.stringify([faces().map((f) => {
      if (!this.ids.has(f)) this.ids.set(f, ++this.nextId);
      return [this.ids.get(f), f.family, f.style, f.weight, f.stretch, f.unicodeRange, f.featureSettings, f.status];
    }), [...this.ready].sort()]);
    if (sig !== this.sig) {
      this.sig = sig;
      this.widths.clear();
      this.kerns.clear();
      this.runs.clear();
      this.generation++;
    }
    return this.generation;
  }
  private measure(s: string, fam: string, w: number): number {
    if (!this.text?.isConnected) {
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("aria-hidden", "true");
      // display: none では幅が 0 になるので、見えない大きさ 0 の箱に置く
      Object.assign(svg.style, { position: "absolute", left: "0", top: "0", width: "0", height: "0", overflow: "hidden", visibility: "hidden", pointerEvents: "none" });
      svg.style.setProperty("text-spacing-trim", "space-all"); // viewer と同じ（続く約物を詰めない）
      const t = document.createElementNS(NS, "text");
      t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve"); // 付けないと空白の幅が 0 になる（描く SVG も付けている）
      t.setAttribute("font-size", String(PX));
      svg.append(t);
      (document.body ?? document.documentElement).append(svg);
      this.text = t;
      // 同期のページ描画中だけ共用し、表示の更新や破棄で計測用 SVG をホストに残さない。
      queueMicrotask(() => svg.remove());
    }
    const t = this.text;
    t.setAttribute("font-family", `'${fam}'`); // svg.ts の tspan と同じ書き方（ブラウザーが同じ書体を選ぶ）
    t.setAttribute("font-weight", String(w));
    t.textContent = s;
    return t.getComputedTextLength() / PX;
  }
  glyph(c: string, fam: string, w: number): [string, number, number] {
    const key = `${fam}:${w}`;
    if (!this.ready.has(key)) {
      this.unready.add(key);
      return [fam, emWidth(c, fam in MONO_EM, w >= 700, fam), w];
    }
    const k = `${key}\u0000${c}`;
    let v = this.widths.get(k);
    if (v === undefined) this.widths.set(k, v = this.measure(c, fam, w));
    return [fam, v, w];
  }
  width(s: string, fam: string, w: number): number | undefined {
    return this.ready.has(`${fam}:${w}`) ? this.glyph(s, fam, w)[1] : undefined;
  }
  /** 字の並びを 1 つの <text> に置き、字の位置の差を送り幅にする。Chrome は文字の種類ごとに分けて字を組み、分かれ目の組には kern を当てない
   * （「バンバン (j」の「(j」）。組ごとに測った kern を足すと、描く幅とずれる */
  advances(s: string, fam: string, w: number): number[] | undefined {
    if (!this.ready.has(`${fam}:${w}`)) return undefined;
    const key = `${fam}:${w}\u0000${s}`;
    let out = this.runs.get(key);
    if (out) return out;
    out = [];
    try {
      for (const part of s.split(/([\v\n])/)) {
        if (part === "\v" || part === "\n") out.push(0);
        if (!part || part === "\v" || part === "\n") continue;
        const total = this.measure(part, fam, w) * PX, t = this.text!, cs = [...part];
        let u = 0;
        const xs = cs.map((c) => { const x = t.getStartPositionOfChar(u).x; u += c.length; return x; }); // 位置は UTF-16 の番号で数える
        xs.forEach((x, i) => out!.push(((xs[i + 1] ?? xs[0]! + total) - x) / PX));
      }
    } catch {
      return undefined; // 位置を返さない字（描かない制御文字など）があれば、組ごとの kern で測る
    }
    this.runs.set(key, out);
    return out;
  }
  kern(a: string, b: string, fam: string, w: number): number {
    if (!this.ready.has(`${fam}:${w}`)) return 0;
    const k = `${fam}:${w}\u0000${a}${b}`;
    let v = this.kerns.get(k);
    if (v === undefined) {
      v = this.measure(a + b, fam, w) - this.glyph(a, fam, w)[1] - this.glyph(b, fam, w)[1];
      if (Math.abs(v) < 1e-4) v = 0; // 測りの丸め（kern のない組）
      this.kerns.set(k, v);
    }
    return v;
  }
  vertical(fam: string): [number, number] {
    return FONT_VERTICAL[fam] ?? FONT_VERTICAL["Noto Sans JP"]!;
  }
}

// ライブラリが足した <link> の data- の属性で、取った書体と読み込みの状態を document の中で分け合う（別の viewer も、別の URL から読んだライブラリの別のコピーも読む）。
// data-kumu-font は "書体:取った太さ"、data-kumu-state は loading・loaded・error
const allLinks = (): HTMLLinkElement[] => Array.from(document.querySelectorAll<HTMLLinkElement>("link[data-kumu-font]"));
const linksOf = (key: string): HTMLLinkElement[] => allLinks().filter((l) => l.dataset.kumuFont === key);

function addLink(base: string, key: string): HTMLLinkElement {
  const [fam, w] = split(key), l = document.createElement("link");
  l.rel = "stylesheet";
  // Canvas の画像出力が @font-face を読めるように、CORS に答える Google Fonts だけ crossorigin で取る（写しは答えないことがある）。
  if (base === CSS2) l.crossOrigin = "anonymous";
  l.href = `${base}?family=${encodeURIComponent(fam).replace(/%20/g, "+")}:wght@${w}`;
  l.dataset.kumuFont = key;
  l.dataset.kumuState = "loading";
  l.addEventListener("load", () => { l.dataset.kumuState = "loaded"; });
  l.addEventListener("error", () => { l.dataset.kumuState = "error"; });
  document.head.append(l);
  return l;
}

/** <link> の CSS が読み込まれるのを待つ（読み込まれる前は @font-face がなく、document.fonts.load で書体を待てない）。読み込めたら true */
function settle(l: HTMLLinkElement): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean): void => { clearTimeout(timer); l.removeEventListener("load", on); l.removeEventListener("error", off); resolve(ok); };
    const on = (): void => done(true), off = (): void => done(false);
    const timer = setTimeout(() => done(false), WAIT_MS);
    l.addEventListener("load", on);
    l.addEventListener("error", off);
    // 待ち始める前に読み込みが終わっていることがある
    if (l.dataset.kumuState === "loaded") done(true);
    else if (l.dataset.kumuState === "error") done(false);
  });
}

/** 書体・太さごとに、描く字の書体をそろえる。そろわなかった書体・太さ → 理由（layout/font-missing に書く）。
 * 書体ごとに、ライブラリが <link> を足していない @font-face があればページの書体として使い、なければ Google Fonts から取る。
 * webFonts が false なら取らない。文字列なら、Google Fonts の css2 と同じ形で答える別の URL（社内の写しなど）から取る */
export async function loadWebFonts(need: Map<string, Set<string>>, webFonts: boolean | string = true): Promise<Record<string, string>> {
  const reasons: Record<string, string> = {}, base = typeof webFonts === "string" ? webFonts : CSS2;
  const norm = (s: string): string => s.replace(/^["']|["']$/g, "").toLowerCase();
  await Promise.all([...need].map(async ([key, cs]) => {
    const deadline = Date.now() + WAIT_MS;
    try {
      const [fam, w] = split(key), got = `${fam}:${fetched(fam, w)}`, text = [...cs].sort().join("");
      // ほかの viewer と同じ <link> を分け合うため、足すかを決めて足すまでは await しない
      // 誰の書体かは書体の名前ごとに決める（ライブラリが別の太さを足していれば、ライブラリの書体）
      const library = webFonts !== false && (allLinks().some((l) => split(l.dataset.kumuFont!)[0] === fam) || !faces().some((f) => norm(f.family) === norm(fam)));
      if (library) {
        // デッキの字を URL に送らず、書体の Unicode 範囲からブラウザーが必要なファイルを選ぶ
        if (!linksOf(got).length) addLink(base, got);
        let ok = (await before(Promise.all(linksOf(got).map(settle)), deadline)).every(Boolean);
        if (!ok) {
          // 取れなかった <link> は外して 1 度だけ足し直す（CSP を直したあとや、ネットが戻ったあとの ready で描けるように）。ほかが足し直したものは待つだけ
          for (const l of linksOf(got)) if (l.dataset.kumuState === "error" && l.isConnected) { l.remove(); addLink(base, got); }
          ok = (await before(Promise.all(linksOf(got).map(settle)), deadline)).every(Boolean);
        }
        if (!ok) reasons[key] = base === CSS2
          ? tr("Could not load Google Fonts. If CSP blocks it, allow fonts.googleapis.com in style-src and fonts.gstatic.com in font-src, or define @font-face on the page and use createRenderer({ webFonts: false }).",
            "Google Fonts から取れなかった。CSP なら fonts.googleapis.com（style-src）と fonts.gstatic.com（font-src）を許可するか、ページに @font-face を書いて createRenderer({ webFonts: false }) にする")
          : tr(`Could not load fonts from ${base}.`, `${base} から取れなかった`);
      }
      // CSS の load の直後は、その @font-face がまだ document.fonts にないことがある（Chrome は style を計算するときに載せる。本物の Google Fonts で 6 回に 5 回。
      // Safari はキャッシュから CSS が届くと、もっと遅れる）。載るまで短い間隔で待ってから、書体を待つ。
      // そろったかは load が返した書体と、読み込み済みの書体で決める（Safari は読み込んだ直後の check がまだ追いつかない）
      const listed = (): boolean => faces().some((f) => norm(f.family) === norm(fam));
      for (let t = 0; library && !reasons[key] && !listed() && t < 40; t++) {
        void document.documentElement.offsetWidth; // style の計算を進める
        await before(new Promise((r) => setTimeout(r, 50)), deadline);
      }
      let loaded: FontFace[] = [], failed = false;
      const missing = (): boolean => failed || missingFonts([key], [...loaded, ...faces()], (font) => loaded.length > 0 || document.fonts.check(font, text || " ")).length > 0;
      for (let i = 0; i < 2 && (i === 0 || missing()); i++) {
        if (i) await before(document.fonts.ready, deadline);
        try {
          loaded = await before(document.fonts.load(`${fetched(fam, w)} ${PX}px "${fam}"`, text || " "), deadline);
          failed = false;
        } catch (e) {
          if (e === TIMED_OUT) throw e;
          failed = true; // 同じ書体の別の Unicode 範囲が読み込み済みでも、この文字の失敗を消さない
        }
      }
      if (!reasons[key] && missing())
        reasons[key] = library ? tr("Could not load the font from Google Fonts.", "Google Fonts の書体を読み込めなかった")
          : tr(`Could not load the page's @font-face at weight ${w} for these characters.`, `ページの @font-face の太さ ${w} を、描く字の範囲で読み込めなかった（ブラウザーが代わりの書体で描く）`);
    } catch (e) {
      if (e !== TIMED_OUT) throw e;
      reasons[key] = tr("Font loading timed out after 10 seconds. The viewer will redraw when the font arrives.", "書体の準備が 10 秒で終わらなかった（あとから届けば描き直す）");
    }
  }));
  return reasons;
}
