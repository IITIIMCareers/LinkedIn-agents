/* Browser port of skills/li-human/humanizer.py (same rules, same five checks).
   Word lists come from STUDIO_DATA.words (words.json). */
(function (root) {
  const D = () => root.STUDIO_DATA.words;
  const L = "\\p{L}\\p{N}_";
  const ODD = new Set([0x2009, 0xa0, 0x202f, 0x2008, 0x3000, 0x2007, 0x205f, 0x2006, 0x2002, 0x200a, 0x2003, 0x2004, 0x2005].map(c => String.fromCodePoint(c)));
  const LB = new Set(["\u2029", "\u2028"]);
  const EM = "\u2014", EN = "\u2013", ELL = "\u2026";
  const CURLY_S = "\u2018\u2019\u201a\u201b\u2032", CURLY_D = "\u201c\u201d\u201e\u201f\u2033";
  const MASK_OPEN = "\ue000", MASK_CLOSE = "\ue001", CAP = "\ue010";
  const URLRE = () => /(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)+\/\S*/g;
  const WORD = () => new RegExp("[A-Za-z0-9][" + L + "'-]*", "gu");
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const isUpper = ch => !!ch && ch === ch.toUpperCase() && ch !== ch.toLowerCase();
  const clamp = x => Math.max(0, Math.min(100, x));
  const lineOf = (s, pos) => s.slice(0, pos).split("\n").length;
  const phraseSrc = p => "(?<![" + L + "'])" + p.split(/\s+/).filter(Boolean).map(esc).join("\\s+") + "(?![" + L + "'])";

  function maskUrls(text) {
    const found = [];
    const out = text.replace(URLRE(), m => { found.push(m); return MASK_OPEN + (found.length - 1) + MASK_CLOSE; });
    return [out, found];
  }
  const unmask = (t, f) => t.replace(/\ue000(\d+)\ue001/g, (_, i) => f[+i]);
  const isEmojiSide = ch => ch.codePointAt(0) >= 0x2190 && !/[\p{L}\p{N}]/u.test(ch);

  function hiddenChars(text) {
    const cs = Array.from(text), out = new Set();
    cs.forEach((ch, i) => {
      if (!/^\p{Cf}$/u.test(ch)) return;
      if (ch === "\u200d" && i > 0 && i < cs.length - 1 && isEmojiSide(cs[i - 1]) && isEmojiSide(cs[i + 1])) return;
      out.add(i);
    });
    return out;
  }
  function matchCase(src, rep) {
    if (Array.from(src).length > 1 && isUpper(src[0]) && src === src.toUpperCase() && src !== src.toLowerCase()) return rep.toUpperCase();
    if (isUpper(Array.from(src)[0])) return rep[0].toUpperCase() + rep.slice(1);
    return rep;
  }
  const subn = (t, re, rep) => { const m = t.match(re); return [t.replace(re, rep), m ? m.length : 0]; };
  const stripSet = (s, set) => { let a = 0, b = s.length; while (a < b && set.includes(s[a])) a++; while (b > a && set.includes(s[b - 1])) b--; return s.slice(a, b); };

  function flags(text) {
    const found = [], lines = text.split("\n");
    const W = "[" + L + "'-]";
    const rules = [
      ["contrast", /\b(?:not|isn't|aren't|wasn't|weren't)\s+(?:just|only|merely|simply)\b/iu, 'says what it isn\'t before what it is ("not just")'],
      ["contrast", /\b(?:it's|this is|that's|this isn't|it isn't)\s+not\b[^.!?\n]{1,60}[.!?]\s+(?:it's|this is|that's)\b/iu, 'a "this isn\'t X. It\'s Y." pair'],
      ["question", /^\s*(?:thoughts|agree|agreed|who else|anyone else|am i wrong|what do you think|right)\?\s*$/iu, "a reflex closer that asks for engagement"],
      ["question", new RegExp("^\\s*(?:the\\s+)?" + W + "+(?:\\s+" + W + "+)?\\?\\s*$", "iu"), 'a one-line question used as a reveal ("The result?")'],
      ["announce", /\bhere'?s\s+(?:the\s+(?:thing|kicker|truth|catch|secret|deal|twist)|why\b|what\s+(?:happened|i\s+learned))/iu, "announces the point instead of making it"],
      ["announce", /\b(?:i'm|i am)\s+(?:thrilled|excited|humbled|honored|honoured|delighted)\s+to\s+(?:share|announce)/iu, "a stock announcement opener"],
      ["three", new RegExp("\\b[" + L + "]+,\\s+[" + L + "]+,?\\s+(?:and|or)\\s+[" + L + "]+\\b[.!]?\\s*$", "iu"), "ends on a list of three, check it isn't there for rhythm"],
    ];
    lines.forEach((line, i) => {
      const done = new Set();
      for (const [g, re, why] of rules) if (!done.has(g) && re.test(line)) { found.push([i + 1, why]); done.add(g); }
    });
    const tags = text.match(new RegExp("(?<![" + L + "#])#[" + L + "]+", "gu")) || [];
    if (tags.length > 3) found.push([0, tags.length + " hashtags, keep three at most"]);
    const loud = text.match(/[\u{1F680}\u{1F525}\u{1F4A1}\u2728\u{1F3AF}\u{1F447}\u2705\u{1F4C8}\u{1F64C}\u{1F4AF}]/gu) || [];
    if (loud.length) found.push([0, loud.length + " stock emoji (rocket, fire, bulb, sparkles and the like)"]);
    const lens = lines.map(l => Array.from(l.trim()).length).filter(n => n > 20);
    if (lens.length >= 5) {
      const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
      const sd = Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / lens.length);
      if (mean && sd / mean < 0.22) found.push([0, "every line is about the same length"]);
    }
    return found;
  }

  function clean(input) {
    const { swap, cut } = D();
    const report = { hidden: 0, spaces: 0, dashes: 0, quotes: 0, other: 0, swaps: [], cuts: [] };
    const drop = hiddenChars(input), out = [];
    Array.from(input).forEach((ch, i) => {
      if (drop.has(i)) report.hidden++;
      else if (ODD.has(ch)) { out.push(" "); report.spaces++; }
      else if (LB.has(ch)) { out.push("\n"); report.spaces++; }
      else out.push(ch);
    });
    let text = out.join(""), n;
    [text, n] = subn(text, new RegExp("^([ \\t]*)[" + EM + EN + "\u2022\u25cf\u25aa\u25e6\u2023][ \\t]*", "gm"), "$1- "); report.other += n;
    [text, n] = subn(text, new RegExp("[ \\t]*" + EM + "[ \\t]*|[ \\t]+" + EN + "[ \\t]+", "g"), ", "); report.dashes += n;
    [text, n] = subn(text, new RegExp(EN, "g"), "-"); report.other += n;
    [text, n] = subn(text, new RegExp("[" + CURLY_S + "]", "g"), "'"); report.quotes += n;
    [text, n] = subn(text, new RegExp("[" + CURLY_D + "]", "g"), '"'); report.quotes += n;
    [text, n] = subn(text, new RegExp(ELL, "g"), "..."); report.other += n;

    let urls;
    [text, urls] = maskUrls(text);
    for (const key of Object.keys(swap).sort((a, b) => b.length - a.length)) {
      const rep = swap[key];
      text = text.replace(new RegExp(phraseSrc(key), "giu"), (m, off, str) => {
        const nw = matchCase(m, rep);
        report.swaps.push([lineOf(str, off), m, nw]);
        return nw;
      });
    }
    for (const phrase of [...cut].sort((a, b) => b.length - a.length)) {
      const re = new RegExp("(,[ \\t]*)?" + phraseSrc(phrase) + "[ \\t]*([,:;.!]?)[ \\t]*", "giu");
      text = text.replace(re, (m, before, after, off, str) => {
        report.cuts.push([lineOf(str, off), stripSet(m, " ,:;.!")]);
        const first = Array.from(stripSet(m.replace(/^[, \t]+/, ""), "")).slice(0, 1)[0] || "";
        const cap = isUpper(first) ? CAP : "";
        const prev = str.slice(0, off).replace(/[ \t]+$/, "");
        const sentenceStart = !prev || ".!?\n".includes(prev.slice(-1)) || prev.endsWith(MASK_CLOSE);
        if (before) {
          if (after === ",") return " ";
          if (after && ".!:;".includes(after)) return after + " ";
          return ", ";
        }
        if (after === "." || after === "!") return sentenceStart ? cap : after + " ";
        return sentenceStart ? cap : "";
      });
    }
    text = unmask(text, urls);
    text = text.replace(/[ \t]+([,.;:!?])/g, "$1").replace(/,[ \t]*([,.;:!?])/g, "$1").replace(/([.!?])[ \t]*,/g, "$1").replace(/(?<=\S)[ \t]{2,}/g, " ");
    text = text.replace(new RegExp("((?:^|[.!?]\\s+|\\n)[ \\t]*)" + CAP + "[ \\t]*([a-z])", "g"), (_, a, b) => a + b.toUpperCase());
    text = text.split(CAP).join("");
    text = text.split("\n").map(l => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "") + "\n";
    return [text, report];
  }

  const SPELLED = /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|half|dozen|twice)\b/gi;
  const WHEN = /\b(?:january|february|march|april|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|yesterday|today|tonight)\b/gi;
  const CONTRACTION = /\b(?:i'm|i've|i'll|i'd|you're|you've|you'll|we're|we've|we'll|they're|it's|that's|there's|here's|what's|who's|let's|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|can't|couldn't|won't|wouldn't|shouldn't|haven't|hasn't|hadn't)\b/gi;
  const SPELLED_OUT = /\b(?:i am|i have|i will|you are|we are|they are|it is|that is|there is|do not|does not|did not|is not|are not|was not|were not|cannot|could not|will not|would not|should not|have not|has not|had not|let us)\b/gi;
  const PERSON = /\b(?:i|me|my|we|our|us|you|your)\b/i;
  const sentLens = text => {
    const out = [];
    for (const line of text.split("\n")) for (const s of line.trim().split(/(?<=[.!?])\s+/)) { const n = (s.match(WORD()) || []).length; if (n) out.push(n); }
    return out;
  };
  const count = (re, s) => (s.match(re) || []).length;

  function score(raw) {
    const { swap, cut, watch } = D();
    const plain = maskUrls(raw.replace(/\u2019/g, "'").replace(/\u2018/g, "'"))[0];
    const nw = Math.max((plain.match(WORD()) || []).length, 1);
    const checks = {};
    const lens = sentLens(plain);
    if (lens.length < 4) checks.BURSTINESS = [50, "too few sentences to judge"];
    else {
      const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
      const cv = Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / lens.length) / mean;
      checks.BURSTINESS = [clamp((cv - 0.2) / 0.5 * 100), cv < 0.45 ? "sentence lengths too even" : ""];
    }
    let spec = count(/\b\d/g, plain) + count(SPELLED, plain) + count(WHEN, plain);
    for (const line of plain.split("\n")) for (const s of line.trim().split(/(?<=[.!?])\s+/)) {
      const toks = s.match(new RegExp("(?<![#" + L + "])[A-Za-z][" + L + "'-]*", "gu")) || [];
      toks.forEach((tok, i) => {
        const innerCaps = Array.from(tok.slice(1)).some(isUpper);
        if (tok === "I" || ["i", "i'm", "i've", "i'll", "i'd"].includes(tok.toLowerCase())) return;
        if (innerCaps || (i > 0 && isUpper(tok[0]))) spec++;
      });
    }
    const rate = spec / nw * 100;
    checks.SPECIFICITY = nw < 25 ? [50, "too few words to judge"] : [clamp(rate / 6 * 100), rate < 3 ? "few numbers or names" : ""];
    const terms = [...Object.keys(swap), ...cut, ...watch].sort((a, b) => b.length - a.length);
    let hits = [];
    if (terms.length) hits = (plain.match(new RegExp(terms.map(phraseSrc).join("|"), "giu")) || []).map(h => h.toLowerCase());
    const per100 = hits.length / nw * 100;
    let note = "";
    if (hits.length) { const shown = [...new Set(hits)].join(", "); note = `${hits.length} AI word${hits.length > 1 ? "s" : ""}: ${shown.slice(0, 60)}${shown.length > 60 ? "..." : ""}`; }
    checks["SLOP DENSITY"] = [clamp(100 - per100 * 30), note];
    const chars = Array.from(raw);
    const hidden = hiddenChars(raw).size + chars.filter(c => ODD.has(c) || LB.has(c)).length;
    const dashes = count(new RegExp(EM, "g"), raw) + count(new RegExp("\\s" + EN + "\\s", "g"), raw);
    const curly = chars.filter(c => (CURLY_S + CURLY_D).includes(c)).length;
    const dots = count(new RegExp(ELL, "g"), raw);
    const marks = hidden * 3 + dashes + curly + dots;
    let fp = clamp(100 - marks / Math.max(chars.length, 1) * 1000 * 12);
    if (hidden) fp = Math.min(fp, 25);
    const pl = (n, w, p) => `${n} ${w}${n !== 1 ? p : ""}`;
    checks.FINGERPRINT = [fp, [[hidden, "hidden", ""], [dashes, "em dash", "es"], [curly, "curly quote", "s"], [dots, "ellipsis char", ""]].filter(x => x[0]).map(x => pl(x[0], x[1], x[2])).join(", ")];
    const c = count(CONTRACTION, plain), f = count(SPELLED_OUT, plain);
    const ratio = c + f ? c / (c + f) : 0.6, person = PERSON.test(plain) ? 1 : 0, shapes = flags(raw).length;
    const vnote = [];
    if (f > c) vnote.push('more "do not" than "don\'t"');
    if (!person) vnote.push("no I, we or you");
    if (shapes) vnote.push(`${shapes} shape${shapes > 1 ? "s" : ""} to rewrite`);
    checks.VOICE = [clamp(30 + 45 * ratio + 25 * person - 10 * shapes), vnote.join(", ")];
    const vals = Object.values(checks).map(v => v[0]);
    const overall = vals.reduce((a, b) => a + b, 0) / vals.length;
    const weakest = Object.keys(checks).reduce((a, b) => checks[a][0] <= checks[b][0] ? a : b);
    const low = checks[weakest][0];
    const verdict = nw < 25 ? "TOO SHORT TO SCORE: go by the notes" : overall >= 75 && low >= 60 ? "PASS" : overall < 55 || low < 30 ? "FLAGGED" : "REVIEW";
    return { checks, overall, weakest, verdict };
  }

  const api = { clean, score, flags };
  if (typeof module !== "undefined") module.exports = api; else root.Humanizer = api;
})(typeof window !== "undefined" ? window : globalThis);
