const $ = s => document.querySelector(s), H = window.Humanizer, DATA = window.STUDIO_DATA;
const HUMANIZE = new Set(["li-post", "li-comment", "li-reply", "li-dm", "li-carousel", "li-repurpose", "li-human"]);
const store = { get: (k, d = "") => localStorage.getItem("studio." + k) ?? d, set: (k, v) => localStorage.setItem("studio." + k, v) };
const PREAMBLE = `You are running inside a standalone web app, not Claude Code. The skill below was written for Claude Code, so adapt it:
- You have no shell, no files and no browser. Ignore any instruction to run commands, open or save files, or use ~/.claude/... paths. The app already ran or will run the humanizer for you.
- The user's voice profile (if any) is given below under VOICE PROFILE. If it says NONE, follow the skill's "no voice yet" step: ask for three of their own posts. When you have them, write the finished voice file inside <voice>...</voice> tags (the app saves it) and tell them it is saved.
- Put the single paste-ready deliverable inside <final>...</final> tags, exactly as it should be pasted (for several comments or DMs, all of them together in one <final>). Put everything else (hook options, which one you'd use, questions, notes) outside the tags. If you need to ask a question first, ask it and write no <final>.
- Never claim you posted anything. Nothing goes on LinkedIn until the user pastes it themselves.
- Never invent numbers, clients, results or quotes; use [your number] style placeholders.`;

function systemPrompt(name) {
  const s = DATA.skills[name];
  return [PREAMBLE, "Today is " + new Date().toISOString().slice(0, 10) + ".", `=== SKILL: ${name} ===\n${s.body}`,
    s.extras ? "=== SKILL REFERENCE FILES ===\n" + s.extras : "", "=== VOICE PROFILE ===\n" + (store.get("voice").trim() || "NONE")].filter(Boolean).join("\n\n");
}

async function callModel(system, messages) {
  const prov = store.get("prov", "gemini"), key = store.get("key"), model = store.get("model") || (prov === "gemini" ? "gemini-flash-latest" : "");
  if (!key && !(prov === "openai" && /localhost|127\.0\.0\.1/.test(store.get("base")))) throw new Error("Add your API key first: click Settings.");
  let res, j;
  if (prov === "gemini") {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })), generationConfig: { temperature: 0.7, maxOutputTokens: 4000 } })
    });
    j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 429 ? "Gemini free-tier rate limit reached. Wait a minute and try again." : "Gemini: " + (j.error?.message || res.statusText));
    const c = j.candidates?.[0];
    const text = (c?.content?.parts || []).map(p => p.text || "").join("");
    if (!text) throw new Error("Gemini returned no text" + (c?.finishReason ? " (" + c.finishReason + ")" : j.promptFeedback?.blockReason ? " (blocked: " + j.promptFeedback.blockReason + ")" : "") + ".");
    return text;
  }
  res = await fetch(store.get("base").replace(/\/$/, "") + "/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) },
    body: JSON.stringify({ model, max_tokens: 4000, temperature: 0.7, messages: [{ role: "system", content: system }, ...messages] })
  });
  j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 429 ? "Rate limit reached. Wait a minute and try again." : (j.error?.message || res.statusText));
  return j.choices[0].message.content;
}

const extract = (tag, t) => { const m = t.match(new RegExp(`<${tag}>\\s*([\\s\\S]*?)\\s*(?:</${tag}>|$)`)); return m ? m[1] : null; };
function pack(r) { return { checks: Object.fromEntries(Object.entries(r.checks).map(([k, v]) => [k, { score: Math.round(v[0]), note: v[1] }])), overall: Math.round(r.overall), verdict: r.verdict }; }
function humanize(text) {
  const [cleaned, report] = H.clean(text);
  return { text: cleaned.replace(/\n+$/, ""), report, before: pack(H.score(text)), after: pack(H.score(cleaned)), rewrite: H.flags(cleaned).map(([line, why]) => ({ line, why })) };
}

async function run(skill, messages) {
  const system = systemPrompt(skill);
  const reply = await callModel(system, messages);
  const final = extract("final", reply);
  let h = null;
  if (final && HUMANIZE.has(skill)) {
    h = humanize(final);
    if (h.rewrite.length) {   // one automatic repair pass for the shapes a script can't fix
      const notes = h.rewrite.map(r => `- ${r.line ? "line " + r.line : "whole text"}: ${r.why}`).join("\n");
      try {
        const fixed = await callModel(system, [...messages, { role: "assistant", content: reply }, { role: "user", content: `[app] The humanizer cleaned your <final> and flagged shapes it can't fix by script:\n${notes}\n\nCleaned text:\n<cleaned>\n${h.text}\n</cleaned>\n\nRewrite only what is flagged, keep the meaning, facts and voice. Reply with the full text inside <final></final> and nothing else.` }]);
        const f2 = extract("final", fixed);
        if (f2) { const h2 = humanize(f2); if (h2.after.overall >= h.after.overall || h2.rewrite.length < h.rewrite.length) { h2.before = h.before; h = h2; h.repaired = true; } }
      } catch (e) { /* keep the first result if the second call fails (e.g. rate limit) */ }
    }
  }
  const voice = extract("voice", reply);
  if (voice) store.set("voice", voice.trim());
  const text = reply.replace(/<final>[\s\S]*?(?:<\/final>|$)/, "").replace(/<voice>[\s\S]*?(?:<\/voice>|$)/, "[voice profile saved]").trim();
  return { reply, text, final, humanized: h };
}

// ---------------- UI
let skill = null, msgs = [], busy = false;
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const add = (c, x) => { const e = el("div", "msg " + c, x); $("#thread").append(e); e.scrollIntoView(); return e; };
function pick(name) {
  skill = name; msgs = []; $("#thread").innerHTML = ""; $("#title").textContent = "/" + name; $("#hint").textContent = DATA.skills[name].description;
  document.querySelectorAll(".sk").forEach(b => b.classList.toggle("on", b.dataset.n === name)); $("#in").focus();
}
function result(r) {
  const h = r.humanized, out = h ? h.text : r.final, box = el("div", "res");
  box.append(el("pre", null, out));
  const bar = el("div", "bar"), cp = el("button", "btn", "Copy"); cp.onclick = () => { navigator.clipboard.writeText(out); cp.textContent = "Copied"; }; bar.append(cp);
  const lg = el("button", "btn", "Log as posted"); lg.onclick = () => { store.set("log", store.get("log") + `- ${new Date().toISOString().slice(0, 10)}  ${skill}: ${out.split("\n")[0].slice(0, 160)}\n`); lg.textContent = "Logged"; lg.disabled = true; }; bar.append(lg);
  box.append(bar);
  if (h) {
    const v = h.after; bar.append(el("span", "pill " + v.verdict.split(":")[0].replace(/ /g, "_"), `humanizer ${h.before.overall} → ${v.overall} · ${v.verdict.split(":")[0]}`));
    if (h.repaired) bar.append(el("span", "pill", "auto-rewrote flagged lines"));
    const d = el("details"); d.append(el("summary", null, "Humanizer details"));
    for (const [k, c] of Object.entries(v.checks)) { const row = el("div", "chk"); row.append(el("span", null, k)); const i = el("i"), b = el("b"); b.style.width = c.score + "%"; i.append(b); row.append(i, el("span", null, c.score)); row.title = c.note; d.append(row); }
    const rp = h.report, ch = []; if (rp.dashes) ch.push(rp.dashes + " em dashes"); if (rp.hidden) ch.push(rp.hidden + " hidden chars");
    rp.swaps.forEach(s => ch.push(`${s[1]} → ${s[2]}`)); rp.cuts.forEach(s => ch.push(`cut "${s[1]}"`));
    if (ch.length) d.append(el("div", null, "Changed: " + ch.join(", ")));
    if (h.rewrite.length) d.append(el("div", null, "Still flagged: " + h.rewrite.map(x => x.why).join("; ")));
    d.append(el("div", null, "Five local checks, not an AI-detector. Nothing is posted for you: paste it into LinkedIn yourself.")); box.append(d);
  }
  $("#thread").append(box); box.scrollIntoView();
}
$("#f").onsubmit = async e => {
  e.preventDefault(); const t = $("#in").value.trim(); if (!t || !skill || busy) return;
  busy = true; $("#go").disabled = true; add("user", t); msgs.push({ role: "user", content: t }); $("#in").value = "";
  const w = add("bot", "Working…");
  try { const r = await run(skill, msgs); w.remove(); msgs.push({ role: "assistant", content: r.reply }); if (r.text) add("bot", r.text); if (r.final) result(r); }
  catch (x) { w.className = "msg err"; w.textContent = x.message; msgs.pop(); }
  busy = false; $("#go").disabled = false;
};
$("#in").onkeydown = e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("#f").requestSubmit(); };
$("#newBtn").onclick = () => pick(skill);
$("#voiceBtn").onclick = () => { $("#vt").value = store.get("voice"); $("#vd").showModal(); };
$("#vc").onclick = () => $("#vd").close(); $("#vs").onclick = () => { store.set("voice", $("#vt").value.trim()); $("#vd").close(); };
$("#logBtn").onclick = () => { $("#lt").textContent = store.get("log") || "Nothing logged yet."; $("#ld").showModal(); }; $("#lc").onclick = () => $("#ld").close();
const syncProv = () => { $("#burl").hidden = $("#prov").value !== "openai"; };
$("#prov").onchange = syncProv;
function openSettings() { $("#prov").value = store.get("prov", "gemini"); $("#key").value = store.get("key"); $("#model").value = store.get("model"); $("#base").value = store.get("base"); syncProv(); $("#sd").showModal(); }
$("#setBtn").onclick = openSettings; $("#sc").onclick = () => $("#sd").close();
$("#ss").onclick = () => { ["prov", "key", "model", "base"].forEach(k => store.set(k, $("#" + (k === "prov" ? "prov" : k)).value.trim())); $("#sd").close(); };
for (const n of Object.keys(DATA.skills)) { const b = el("button", "sk", n); b.dataset.n = n; b.append(el("small", null, DATA.skills[n].description.split(/\. /)[0].slice(0, 90))); b.onclick = () => pick(n); $("#skills").append(b); }
pick("li-post");
if (!store.get("key")) { add("bot", "Welcome. First step: click Settings and paste your free Gemini key from aistudio.google.com/apikey. It stays in this browser only."); }
